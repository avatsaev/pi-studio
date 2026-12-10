/**
 * Ref-counted, LRU-bounded view-URL cache for inline chat images and figure snapshots
 * (features/inline-image-rendering.md § Inline image fetch + cache, features/timeline-figures.md
 * § Load safety). Framework-free and module-scoped so it survives virtualized row
 * unmount/remount: `useInlineImage` (`hooks/use-inline-image.ts`) is the only consumer, but this
 * file has no React import so it is testable without one.
 *
 * Deliberately NOT `useFileDownload`'s retention policy (`staleTime: Infinity, gcTime: 0`,
 * release-on-unmount) — that model is correct for a file tab (one exclusive viewer at a time) and
 * wrong here: the timeline virtualizes rows, so an image scrolled out of view and back would
 * release its URL and re-download on every scroll past. This cache instead releases a view URL
 * only on LRU eviction (bounded at `MAX_INLINE_IMAGE_ENTRIES`), when a refresh replaces it, or on
 * `clearInlineImageCache()` (connection teardown) — never on a mount's own unmount. Do not "fix"
 * this into a `useQuery`; TanStack Query's cache has no way to express "release only on LRU
 * eviction, not on unmount".
 *
 * Load safety (the daemon's host may be shared): one queue serves every caller, so at most
 * `MAX_CONCURRENT_DOWNLOADS` downloads are open per connection; a download nobody holds any more
 * (every acquirer released before it finished) is cancelled through the `AbortSignal` handed to
 * `open` (the host turns it into `file_download_cancel_request`); a failure is remembered for
 * `FAILURE_MEMORY_MS`, during which an acquire returns it without a request, until `retryInlineImage`
 * or `forgetInlineImageFailures()` (reconnect) or `clearInlineImageCache()` clears it. Nothing
 * retries by itself.
 *
 * Refresh (features/timeline-figures.md § Inline image refresh): a file rewritten after it was
 * shown is shown again without a download of the files that did not change. A record keeps the size
 * and modification time its download reported; `refreshInlineImages()` (the debounced files-changed
 * signal) and a later acquire ask the daemon for those two numbers only (`InlineImageStat`, no
 * bytes) for each record a row shows, at most once per `REFRESH_INTERVAL_MS`, and download only when
 * they differ. A signal that arrives inside a record's interval is answered when the interval ends,
 * so the last of several quick rewrites is not missed. An immutable record is never asked about; a
 * file that is gone, or a host that cannot ask, keeps the image on screen; the new download goes
 * through the same queue and is cancelled when no row shows the record any more.
 *
 * URLs come from the host's `files.openForView` (injected; browser: `Blob` object URLs).
 */

import { type FileStamp, type ViewableFile } from "../host/types.js";

export interface InlineImageEntry {
  objectUrl: string;
  mimeType?: string;
}

/** Opens `path` for viewing. Aborting `signal` must stop the download and reject it. */
export type InlineImageOpen = (path: string, signal: AbortSignal) => Promise<ViewableFile>;

/** Asks the daemon for the size and modification time of `path`, and for no bytes. */
export type InlineImageStat = (path: string) => Promise<FileStamp>;

export interface InlineImageAcquireOptions {
  /** The file never changes (a figure snapshot): nothing ever revalidates it while cached. */
  immutable?: boolean;
  /** How refresh asks about `path`. Absent: the host cannot ask, so the image is never refreshed. */
  stat?: InlineImageStat;
}

/** Bounded LRU size, exported so tests can assert against it directly. */
export const MAX_INLINE_IMAGE_ENTRIES = 32;

/** Downloads open at once, across every caller. */
export const MAX_CONCURRENT_DOWNLOADS = 2;

/** How long a failed download is answered from memory instead of being asked for again. */
export const FAILURE_MEMORY_MS = 5 * 60 * 1000;

/** The least time between two asks about one file's size and time. */
export const REFRESH_INTERVAL_MS = 5000;

/** Why a download runs: a record's first image, or the replacement of the image it already has. */
type JobKind = "load" | "refresh";

/** One download, from the moment it is queued until it settles. */
interface Job {
  path: string;
  record: CacheRecord;
  kind: JobKind;
  open: InlineImageOpen;
  controller: AbortController;
  /** False while waiting in `queue`. */
  started: boolean;
  resolve: (entry: InlineImageEntry) => void;
  reject: (error: unknown) => void;
}

interface CacheRecord {
  refs: number;
  immutable: boolean;
  /** Set once the open settles successfully; `null` while in flight or after a failure. */
  entry: InlineImageEntry | null;
  /** Frees `entry.objectUrl`; set together with `entry`. */
  release: (() => void) | null;
  /** The file's size and modification time when `entry` was downloaded; set together with `entry`. */
  stamp: FileStamp | null;
  /** Set when the open failed; acquires inside `FAILURE_MEMORY_MS` get `error` without a request. */
  failure: { error: unknown; at: number } | null;
  /** The queued or in-flight first open, shared by every concurrent acquirer of the same path. */
  pending: Promise<InlineImageEntry> | null;
  /** Set together with `pending`. */
  job: Job | null;
  /** How the latest acquirer opens the file; used to download its replacement. */
  open: InlineImageOpen;
  /** How the latest acquirer asks about the file; `undefined` when its host cannot. */
  stat: InlineImageStat | undefined;
  /** When the file was last asked about, or `null` when it has not been since it was loaded. */
  checkedAt: number | null;
  /** An ask, or the download it led to, is under way. */
  refreshing: boolean;
  /** A signal came in that no ask has answered yet. */
  recheck: boolean;
  /** The queued or in-flight download of the replacement image. */
  refreshJob: Job | null;
  /** Told with the new entry when a refresh replaces `entry`. */
  listeners: Set<(entry: InlineImageEntry) => void>;
}

/** Keyed by absolute resolved path. Map insertion order doubles as LRU order — every acquire
 *  re-inserts its key to mark it most-recently-used. */
const cache = new Map<string, CacheRecord>();

/** Jobs waiting for one of the `MAX_CONCURRENT_DOWNLOADS` slots, oldest first. */
const queue: Job[] = [];

/** Downloads currently open (started and not yet settled). */
let running = 0;

/** Wakes `sweep` when the first record inside its interval is due again. */
let sweepTimer: ReturnType<typeof setTimeout> | undefined;

function abortError(): DOMException {
  return new DOMException("The image download was cancelled", "AbortError");
}

/** Evicts the least-recently-used entry with `refs === 0` that holds a URL or a remembered
 *  failure, until the cache is back at or under the bound. An entry still referenced by a mounted
 *  consumer, or still queued or opening, is never evicted — the cache is allowed to exceed the
 *  bound rather than release a URL something is still displaying. */
function evictOverBound(): void {
  while (cache.size > MAX_INLINE_IMAGE_ENTRIES) {
    let evictedPath: string | null = null;
    for (const [path, record] of cache) {
      if (record.refs === 0 && (record.entry || record.failure)) {
        record.release?.();
        evictedPath = path;
        break;
      }
    }
    if (evictedPath === null) return; // every entry is live (or still opening) — allow overflow
    cache.delete(evictedPath);
  }
}

/** Starts queued jobs while a slot is free. */
function pump(): void {
  while (running < MAX_CONCURRENT_DOWNLOADS) {
    const job = queue.shift();
    if (!job) return;
    run(job);
  }
}

/** Whether `job` still has a record to deliver to: not evicted or cleared, not cancelled. */
function isCurrent(job: Job): boolean {
  const { record } = job;
  if (cache.get(job.path) !== record) return false;
  return job.kind === "load" || record.refreshJob === job;
}

/** Makes `file` the image of `record`. */
function install(record: CacheRecord, file: ViewableFile): InlineImageEntry {
  const entry: InlineImageEntry = { objectUrl: file.url, mimeType: file.mimeType };
  record.entry = entry;
  record.release = () => file.release();
  record.stamp = { size: file.size, mtimeMs: file.mtimeMs };
  return entry;
}

/** Makes `file` the image `record` already had a different one of, tells its listeners, and only
 *  then frees the old URL, so nothing displays a URL that is already gone. */
function replace(record: CacheRecord, file: ViewableFile): InlineImageEntry {
  const previous = record.release;
  const entry = install(record, file);
  for (const listener of record.listeners) listener(entry);
  previous?.();
  return entry;
}

function run(job: Job): void {
  const { path, record } = job;
  job.started = true;
  running += 1;
  job
    .open(path, job.controller.signal)
    .then((file) => {
      if (!isCurrent(job)) {
        // Cancelled or cleared while this open was in flight — nothing owns this URL anymore,
        // so release it immediately instead of leaking it.
        file.release();
        job.reject(abortError());
        return;
      }
      if (job.kind === "load") {
        const entry = install(record, file);
        record.pending = null;
        record.job = null;
        job.resolve(entry);
      } else {
        record.refreshJob = null;
        job.resolve(replace(record, file));
      }
    })
    .catch((error: unknown) => {
      // A record no longer in the cache was cancelled or cleared: that is not a failure to remember.
      // A failed refresh keeps the image on screen and remembers nothing: the next ask tries again.
      if (job.kind === "load") {
        if (cache.get(path) === record) {
          record.failure = { error, at: Date.now() };
          record.pending = null;
          record.job = null;
        }
      } else if (record.refreshJob === job) {
        record.refreshJob = null;
      }
      job.reject(error);
    })
    .finally(() => {
      running -= 1;
      pump();
    });
}

/** Queues a download of `path` for `record`, which for a `load` has no entry, failure or pending
 *  open. Resolves with the entry the download made. */
function enqueue(
  path: string,
  record: CacheRecord,
  open: InlineImageOpen,
  kind: JobKind,
): Promise<InlineImageEntry> {
  const job: Job = {
    path,
    record,
    kind,
    open,
    controller: new AbortController(),
    started: false,
    resolve: () => {},
    reject: () => {},
  };
  const pending = new Promise<InlineImageEntry>((resolve, reject) => {
    job.resolve = resolve;
    job.reject = reject;
  });
  // Every acquirer attaches its own handlers; this one only keeps a cancelled download that
  // nobody listens to from being reported as unhandled.
  pending.catch(() => {});
  if (kind === "load") {
    record.pending = pending;
    record.job = job;
  } else {
    record.refreshJob = job;
  }
  queue.push(job);
  pump();
  return pending;
}

/** Stops `job`: aborts it when open, takes it off the queue when still waiting. */
function stopJob(job: Job): void {
  if (job.started) {
    job.controller.abort();
  } else {
    queue.splice(queue.indexOf(job), 1);
  }
  job.reject(abortError());
}

/** Stops the download of `record` (no acquirer is left) and forgets the record. */
function cancelDownload(path: string, record: CacheRecord): void {
  const job = record.job!;
  if (cache.get(path) === record) cache.delete(path);
  stopJob(job);
}

/** Stops the download of `record`'s replacement (no row shows it any more) and keeps the image
 *  it has. The file is asked about again when a row shows it, whatever the interval. */
function cancelRefresh(record: CacheRecord): void {
  const job = record.refreshJob!;
  record.refreshJob = null;
  record.checkedAt = null;
  record.recheck = true;
  stopJob(job);
}

/** A row shows `record`, it can change, and its host can say whether it did. */
function isRefreshable(record: CacheRecord): boolean {
  return record.refs > 0 && !record.immutable && record.entry !== null && record.stat !== undefined;
}

/** Milliseconds until `record` may be asked about again (0: now). */
function dueIn(record: CacheRecord, now: number): number {
  if (record.checkedAt === null) return 0;
  return Math.max(0, record.checkedAt + REFRESH_INTERVAL_MS - now);
}

/**
 * Asks for `path`'s size and modification time; when either differs from what the shown image was
 * downloaded from, downloads the file and shows it. A file that is gone, an answer that does not
 * come, and a failed download all keep the image on screen.
 */
async function check(path: string, record: CacheRecord): Promise<void> {
  const known = record.stamp!; // `isRefreshable`: the record has an entry, and so a stamp
  record.checkedAt = Date.now();
  record.recheck = false;
  record.refreshing = true;
  try {
    const current = await record.stat!(path);
    if (cache.get(path) !== record) return; // evicted or cleared while asking
    if (current.size === known.size && current.mtimeMs === known.mtimeMs) return;
    if (record.refs === 0) {
      record.checkedAt = null; // nothing shows it: ask again when something does
      return;
    }
    await enqueue(path, record, record.open, "refresh");
  } catch {
    // Gone, unreadable, or the host could not answer: the image stays, and the next signal asks.
  } finally {
    record.refreshing = false;
    // A signal came in while this ran: its ask is due once the interval from this one has passed.
    if (record.recheck && cache.get(path) === record) sweep();
  }
}

/** Asks about every record a signal marked that is due, and wakes again for the first that is not. */
function sweep(): void {
  clearTimeout(sweepTimer);
  sweepTimer = undefined;
  const now = Date.now();
  let wait = Infinity;
  for (const [path, record] of cache) {
    // A record in the middle of an ask sweeps again when it ends.
    if (!record.recheck || record.refreshing || !isRefreshable(record)) continue;
    const due = dueIn(record, now);
    if (due === 0) void check(path, record);
    else wait = Math.min(wait, due);
  }
  if (wait !== Infinity) sweepTimer = setTimeout(sweep, wait);
}

/**
 * The files-changed signal: some tool call may have rewritten a file. Every record a row shows
 * that can change is asked about once its interval allows — now, or when the interval ends.
 */
export function refreshInlineImages(): void {
  for (const record of cache.values()) {
    if (isRefreshable(record)) record.recheck = true;
  }
  sweep();
}

/**
 * Acquire (opening if needed) and increment the ref count. Concurrent callers of the same path
 * share one queued or in-flight open and both resolve to the same URL; a path whose last open
 * failed less than `FAILURE_MEMORY_MS` ago rejects with that failure and requests nothing. A
 * cached image whose file has not been asked about for `REFRESH_INTERVAL_MS` is asked about now
 * (`options.stat`), and replaced if it changed: `onInlineImageRefreshed` reports it. `open` and
 * `stat` are injected (never imported) so this module is testable with no host or daemon.
 */
export function acquireInlineImage(
  path: string,
  open: InlineImageOpen,
  options: InlineImageAcquireOptions = {},
): Promise<InlineImageEntry> {
  let record = cache.get(path);
  if (record) {
    cache.delete(path);
    cache.set(path, record); // touch: mark most-recently-used
    if (record.failure && Date.now() - record.failure.at >= FAILURE_MEMORY_MS)
      record.failure = null;
  } else {
    record = {
      refs: 0,
      immutable: false,
      entry: null,
      release: null,
      stamp: null,
      failure: null,
      pending: null,
      job: null,
      open,
      stat: options.stat,
      checkedAt: null,
      refreshing: false,
      recheck: false,
      refreshJob: null,
      listeners: new Set(),
    };
    cache.set(path, record);
    evictOverBound();
  }
  record.refs += 1;
  record.open = open;
  record.stat = options.stat;
  if (options.immutable) record.immutable = true;

  if (record.failure) return Promise.reject(record.failure.error);
  if (record.entry) {
    if (isRefreshable(record) && !record.refreshing && dueIn(record, Date.now()) === 0) {
      void check(path, record);
    }
    return Promise.resolve(record.entry);
  }
  if (!record.pending) void enqueue(path, record, open, "load");
  return record.pending!;
}

/**
 * Calls `listener` with the new entry each time a refresh replaces the image of `path`, until the
 * returned function is called. The old URL is freed after the listeners ran.
 */
export function onInlineImageRefreshed(
  path: string,
  listener: (entry: InlineImageEntry) => void,
): () => void {
  const record = cache.get(path);
  if (!record) return () => {};
  record.listeners.add(listener);
  return () => void record.listeners.delete(listener);
}

/**
 * Decrement the ref count. Never releases a URL — retention past zero refs is the LRU's job — but
 * a download nobody holds any more is cancelled (a refresh's too, keeping the image it would have
 * replaced).
 */
export function releaseInlineImage(path: string): void {
  const record = cache.get(path);
  if (!record) return;
  record.refs = Math.max(0, record.refs - 1);
  if (record.refs > 0) return;
  if (record.job) cancelDownload(path, record);
  else if (record.refreshJob) cancelRefresh(record);
  else if (!record.entry && !record.failure) cache.delete(path); // emptied by `retryInlineImage`
}

/**
 * Forget the remembered failure of `path` so the next acquire asks the daemon again (the rows'
 * **Retry**). Acquirers already holding the failure are not notified: the caller re-acquires.
 */
export function retryInlineImage(path: string): void {
  const record = cache.get(path);
  if (!record?.failure) return;
  record.failure = null;
  if (record.refs === 0) cache.delete(path);
}

/** Forget every remembered failure (a reconnect), keeping the loaded images. */
export function forgetInlineImageFailures(): void {
  for (const [path, record] of cache) {
    if (!record.failure) continue;
    record.failure = null;
    if (record.refs === 0) cache.delete(path);
  }
}

/** Release every URL, cancel every download, forget every failure and clear the map (connection
 *  teardown / tests). */
export function clearInlineImageCache(): void {
  const records = [...cache.values()];
  cache.clear();
  queue.length = 0;
  clearTimeout(sweepTimer);
  sweepTimer = undefined;
  for (const record of records) {
    record.release?.();
    for (const job of [record.job, record.refreshJob]) {
      if (!job) continue;
      if (job.started) job.controller.abort();
      job.reject(abortError());
    }
  }
}
