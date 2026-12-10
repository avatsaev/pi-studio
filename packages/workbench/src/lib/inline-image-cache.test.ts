import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type FileStamp, type ViewableFile } from "../host/types.js";
import {
  acquireInlineImage,
  clearInlineImageCache,
  FAILURE_MEMORY_MS,
  forgetInlineImageFailures,
  type InlineImageStat,
  MAX_CONCURRENT_DOWNLOADS,
  MAX_INLINE_IMAGE_ENTRIES,
  onInlineImageRefreshed,
  REFRESH_INTERVAL_MS,
  refreshInlineImages,
  releaseInlineImage,
  retryInlineImage,
} from "./inline-image-cache.js";

function stubObjectUrls(): { revoked: string[] } {
  let counter = 0;
  const revoked: string[] = [];
  vi.stubGlobal("URL", {
    createObjectURL: () => `blob:mock-${++counter}`,
    revokeObjectURL: (url: string) => revoked.push(url),
  });
  return { revoked };
}

/** A fake `files.openForView`: each open mints a stubbed object URL whose release revokes it. */
function fakeDownload(mimeType = "image/png") {
  const calls: string[] = [];
  const download = vi.fn((path: string) => {
    calls.push(path);
    const url = URL.createObjectURL(new Blob());
    return Promise.resolve({
      url,
      mimeType,
      size: 1,
      mtimeMs: 1,
      release: () => URL.revokeObjectURL(url),
    });
  });
  return { download, calls };
}

beforeEach(() => {
  clearInlineImageCache();
  stubObjectUrls();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

/** A host whose downloads stay open until the test settles them, and which honours the abort. */
function manualHost() {
  const opened: string[] = [];
  const aborted: string[] = [];
  const settle = new Map<string, { ok: () => void; fail: (error: Error) => void }>();
  const download = vi.fn((path: string, signal: AbortSignal) => {
    opened.push(path);
    return new Promise<ViewableFile>((resolve, reject) => {
      signal.addEventListener("abort", () => {
        aborted.push(path);
        reject(new DOMException("aborted", "AbortError"));
      });
      settle.set(path, {
        ok: () =>
          resolve({
            url: `blob:${path}`,
            mimeType: "image/png",
            size: 1,
            mtimeMs: 1,
            release: () => {},
          }),
        fail: reject,
      });
    });
  });
  return { download, opened, aborted, settle };
}

/** Lets promise callbacks (and the queue's `finally`) run. */
const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

describe("acquireInlineImage", () => {
  it("dedupes concurrent acquires of the same path into one download", async () => {
    const { download, calls } = fakeDownload();
    const [a, b] = await Promise.all([
      acquireInlineImage("/repo/a.png", download),
      acquireInlineImage("/repo/a.png", download),
    ]);
    expect(calls.length).toBe(1);
    expect(a.objectUrl).toBe(b.objectUrl);
  });

  it("hits the cache after release without re-downloading", async () => {
    const { download, calls } = fakeDownload();
    const first = await acquireInlineImage("/repo/a.png", download);
    releaseInlineImage("/repo/a.png");
    const second = await acquireInlineImage("/repo/a.png", download);
    expect(calls.length).toBe(1);
    expect(second.objectUrl).toBe(first.objectUrl);
  });

  it("evicts the LRU entry when a new path exceeds the bound and every prior entry is released", async () => {
    const { revoked } = stubObjectUrls();
    const { download } = fakeDownload();
    for (let i = 0; i < MAX_INLINE_IMAGE_ENTRIES; i++) {
      await acquireInlineImage(`/repo/${i}.png`, download);
    }
    for (let i = 0; i < MAX_INLINE_IMAGE_ENTRIES; i++) {
      releaseInlineImage(`/repo/${i}.png`);
    }
    expect(revoked.length).toBe(0);

    await acquireInlineImage("/repo/33.png", download);
    expect(revoked.length).toBe(1); // exactly one eviction for the one path over the bound

    // The evicted entry was the least-recently-used one (path 0) — re-acquiring it now
    // triggers a fresh download rather than a cache hit.
    const { download: download2, calls } = fakeDownload();
    await acquireInlineImage("/repo/0.png", download2);
    expect(calls.length).toBe(1);
  });

  it("evicts nothing when every entry is still referenced", async () => {
    const { revoked } = stubObjectUrls();
    const { download } = fakeDownload();
    for (let i = 0; i < MAX_INLINE_IMAGE_ENTRIES; i++) {
      await acquireInlineImage(`/repo/${i}.png`, download);
    }
    await acquireInlineImage("/repo/33.png", download); // all 32 prior entries still referenced
    expect(revoked.length).toBe(0);
  });
});

describe("clearInlineImageCache", () => {
  it("revokes every object URL and empties the map", async () => {
    const { revoked } = stubObjectUrls();
    const { download } = fakeDownload();
    await acquireInlineImage("/repo/a.png", download);
    await acquireInlineImage("/repo/b.png", download);

    clearInlineImageCache();
    expect(revoked.length).toBe(2);

    // Nothing left to hit — the next acquire re-downloads.
    const { download: download2, calls } = fakeDownload();
    await acquireInlineImage("/repo/a.png", download2);
    expect(calls.length).toBe(1);
  });
});

describe("download queue", () => {
  it("opens two downloads for ten distinct paths and starts the next when one ends", async () => {
    const host = manualHost();
    const results = Array.from({ length: 10 }, (_, i) =>
      acquireInlineImage(`/repo/${i}.png`, host.download),
    );
    await flush();
    expect(MAX_CONCURRENT_DOWNLOADS).toBe(2);
    expect(host.opened).toEqual(["/repo/0.png", "/repo/1.png"]);

    host.settle.get("/repo/0.png")!.ok();
    await flush();
    expect(host.opened).toEqual(["/repo/0.png", "/repo/1.png", "/repo/2.png"]);

    host.settle.get("/repo/1.png")!.fail(new Error("gone"));
    await flush();
    expect(host.opened.length).toBe(4); // a failure frees its slot too

    clearInlineImageCache();
    await Promise.allSettled(results);
  });

  it("shares one queue between acquirers that bring different opens", async () => {
    const a = manualHost();
    const b = manualHost();
    const results = [
      acquireInlineImage("/repo/a.png", a.download),
      acquireInlineImage("/repo/b.png", b.download),
      acquireInlineImage("/repo/c.png", a.download),
    ];
    await flush();
    expect(a.opened.length + b.opened.length).toBe(2);

    clearInlineImageCache();
    await Promise.allSettled(results);
  });

  it("cancels a download once every acquirer released it, and sends one cancel", async () => {
    const host = manualHost();
    const first = acquireInlineImage("/repo/a.png", host.download);
    const second = acquireInlineImage("/repo/a.png", host.download);
    const settled = Promise.allSettled([first, second]);
    await flush();
    expect(host.opened).toEqual(["/repo/a.png"]);

    releaseInlineImage("/repo/a.png");
    await flush();
    expect(host.aborted).toEqual([]); // one acquirer is still waiting

    releaseInlineImage("/repo/a.png");
    await flush();
    expect(host.aborted).toEqual(["/repo/a.png"]);
    const [r1, r2] = await settled;
    expect(r1).toMatchObject({ status: "rejected", reason: { name: "AbortError" } });
    expect(r2).toMatchObject({ status: "rejected", reason: { name: "AbortError" } });
  });

  it("does not remember a cancelled download as a failure", async () => {
    const host = manualHost();
    const cancelled = acquireInlineImage("/repo/a.png", host.download);
    releaseInlineImage("/repo/a.png");
    await cancelled.catch(() => {});
    await flush();

    const again = acquireInlineImage("/repo/a.png", host.download);
    await flush();
    expect(host.opened).toEqual(["/repo/a.png", "/repo/a.png"]);
    host.settle.get("/repo/a.png")!.ok();
    await expect(again).resolves.toMatchObject({ objectUrl: "blob:/repo/a.png" });
  });

  it("drops a queued download that every acquirer released, without opening it", async () => {
    const host = manualHost();
    const running = [
      acquireInlineImage("/repo/0.png", host.download),
      acquireInlineImage("/repo/1.png", host.download),
    ];
    const queued = acquireInlineImage("/repo/2.png", host.download);
    releaseInlineImage("/repo/2.png");
    await queued.catch(() => {});

    host.settle.get("/repo/0.png")!.ok();
    await flush();
    expect(host.opened).toEqual(["/repo/0.png", "/repo/1.png"]); // 2.png never opened
    expect(host.aborted).toEqual([]); // nothing was open to cancel

    host.settle.get("/repo/1.png")!.ok();
    await Promise.all(running);
  });

  it("cancels every download of the connection on clear", async () => {
    const host = manualHost();
    const results = [
      acquireInlineImage("/repo/0.png", host.download),
      acquireInlineImage("/repo/1.png", host.download),
      acquireInlineImage("/repo/2.png", host.download),
    ];
    await flush();
    clearInlineImageCache();
    await flush();
    expect(host.aborted).toEqual(["/repo/0.png", "/repo/1.png"]);
    expect(host.opened.length).toBe(2);
    await Promise.allSettled(results);
  });
});

describe("failure memory", () => {
  it("asks once for a failing path acquired ten times, and again after retry", async () => {
    const download = vi.fn().mockRejectedValue(new Error("boom"));
    for (let i = 0; i < 10; i++) {
      await expect(acquireInlineImage("/repo/broken.png", download)).rejects.toThrow("boom");
      releaseInlineImage("/repo/broken.png");
    }
    expect(download).toHaveBeenCalledTimes(1);

    retryInlineImage("/repo/broken.png");
    await expect(acquireInlineImage("/repo/broken.png", download)).rejects.toThrow("boom");
    expect(download).toHaveBeenCalledTimes(2);
  });

  it("asks again once five minutes have passed", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const download = vi.fn().mockRejectedValue(new Error("boom"));
    await expect(acquireInlineImage("/repo/broken.png", download)).rejects.toThrow("boom");

    vi.setSystemTime(Date.now() + FAILURE_MEMORY_MS - 1);
    await expect(acquireInlineImage("/repo/broken.png", download)).rejects.toThrow("boom");
    expect(download).toHaveBeenCalledTimes(1);

    vi.setSystemTime(Date.now() + 1);
    await expect(acquireInlineImage("/repo/broken.png", download)).rejects.toThrow("boom");
    expect(download).toHaveBeenCalledTimes(2);
  });

  it("forgets every failure on a reconnect but keeps loaded images", async () => {
    const { download: good, calls } = fakeDownload();
    await acquireInlineImage("/repo/good.png", good);
    const bad = vi.fn().mockRejectedValue(new Error("boom"));
    await expect(acquireInlineImage("/repo/bad.png", bad)).rejects.toThrow("boom");

    forgetInlineImageFailures();
    await expect(acquireInlineImage("/repo/bad.png", bad)).rejects.toThrow("boom");
    expect(bad).toHaveBeenCalledTimes(2);
    await acquireInlineImage("/repo/good.png", good);
    expect(calls.length).toBe(1);
  });

  it("forgets every failure on clear", async () => {
    const bad = vi.fn().mockRejectedValue(new Error("boom"));
    await expect(acquireInlineImage("/repo/bad.png", bad)).rejects.toThrow("boom");
    clearInlineImageCache();
    await expect(acquireInlineImage("/repo/bad.png", bad)).rejects.toThrow("boom");
    expect(bad).toHaveBeenCalledTimes(2);
  });

  it("does not let a stale release cancel the download a retry started", async () => {
    const failing = vi.fn().mockRejectedValueOnce(new Error("boom"));
    await expect(acquireInlineImage("/repo/a.png", failing)).rejects.toThrow("boom");

    retryInlineImage("/repo/a.png");
    const host = manualHost();
    const retried = acquireInlineImage("/repo/a.png", host.download);
    releaseInlineImage("/repo/a.png"); // the first row, whose acquire failed, lets go
    await flush();
    expect(host.aborted).toEqual([]);

    host.settle.get("/repo/a.png")!.ok();
    await expect(retried).resolves.toMatchObject({ objectUrl: "blob:/repo/a.png" });
  });
});

describe("immutable records", () => {
  it("never fetches a cached immutable record again", async () => {
    const { download, calls } = fakeDownload();
    await acquireInlineImage("/repo/fig.png", download, { immutable: true });
    releaseInlineImage("/repo/fig.png");
    await acquireInlineImage("/repo/fig.png", download, { immutable: true });
    await acquireInlineImage("/repo/fig.png", download);
    expect(calls.length).toBe(1);
  });
});

const PLOT = "/repo/plot.png";
const BEFORE: FileStamp = { size: 10, mtimeMs: 1000 };
const AFTER: FileStamp = { size: 12, mtimeMs: 2000 };

/**
 * A daemon with a file per path. `open` downloads what is there now and `stat` reports it; a test
 * rewrites a file by setting its stamp and removes one by deleting it. `hold` makes downloads
 * hang until aborted, and `failDownloads` fails that many of them.
 */
function fakeDaemon(initial: Record<string, FileStamp> = {}) {
  const files = new Map(Object.entries(initial));
  const daemon = {
    files,
    downloads: [] as string[],
    asks: [] as string[],
    aborted: [] as string[],
    hold: false,
    failDownloads: 0,
    open: async (path: string, signal: AbortSignal): Promise<ViewableFile> => {
      daemon.downloads.push(path);
      if (daemon.hold) {
        await new Promise<never>((_, reject) => {
          signal.addEventListener("abort", () => {
            daemon.aborted.push(path);
            reject(new DOMException("aborted", "AbortError"));
          });
        });
      }
      if (daemon.failDownloads > 0) {
        daemon.failDownloads -= 1;
        throw new Error("boom");
      }
      const stamp = files.get(path);
      if (!stamp) throw new Error("not_found");
      const url = URL.createObjectURL(new Blob());
      return { url, ...stamp, release: () => URL.revokeObjectURL(url) };
    },
    stat: async (path: string): Promise<FileStamp> => {
      daemon.asks.push(path);
      const stamp = files.get(path);
      if (!stamp) throw new Error("not_found");
      return { ...stamp };
    },
  };
  return daemon;
}

/** A `stat` whose asks stay out until the test answers the oldest one. */
function manualStat() {
  const out: ((stamp: FileStamp) => void)[] = [];
  const stat = vi.fn<InlineImageStat>(
    () =>
      new Promise<FileStamp>((resolve) => {
        out.push(resolve);
      }),
  );
  return { stat, answer: (stamp: FileStamp) => out.shift()?.(stamp) };
}

/** Lets promise callbacks run on the fake clock without moving it. */
const drain = () => vi.advanceTimersByTimeAsync(0);

describe("refresh", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  it("shows the new image after one ask and one download, then frees the old URL", async () => {
    const { revoked } = stubObjectUrls();
    const daemon = fakeDaemon({ [PLOT]: BEFORE });
    const first = await acquireInlineImage(PLOT, daemon.open, { stat: daemon.stat });
    const told: { url: string; revokedByThen: string[] }[] = [];
    onInlineImageRefreshed(PLOT, (entry) =>
      told.push({ url: entry.objectUrl, revokedByThen: [...revoked] }),
    );

    daemon.files.set(PLOT, AFTER);
    refreshInlineImages();
    await drain();

    expect(daemon.asks).toEqual([PLOT]);
    expect(daemon.downloads).toEqual([PLOT, PLOT]);
    // The listener ran while the old URL was still alive; it was freed right after.
    expect(told).toEqual([{ url: "blob:mock-2", revokedByThen: [] }]);
    expect(revoked).toEqual([first.objectUrl]);
    // A later acquire gets the new image from the cache.
    await expect(
      acquireInlineImage(PLOT, daemon.open, { stat: daemon.stat }),
    ).resolves.toMatchObject({
      objectUrl: "blob:mock-2",
    });
  });

  it("downloads nothing again for 100 signals that leave the file alone", async () => {
    const daemon = fakeDaemon({ [PLOT]: BEFORE });
    await acquireInlineImage(PLOT, daemon.open, { stat: daemon.stat });
    for (let i = 0; i < 100; i++) {
      vi.advanceTimersByTime(REFRESH_INTERVAL_MS);
      refreshInlineImages();
      await drain();
    }
    expect(daemon.downloads).toEqual([PLOT]);
    expect(daemon.asks.length).toBe(100); // a size-and-time ask each, never the bytes
  });

  it("asks about a file once in 5 seconds and answers a signal inside the interval when it ends", async () => {
    const daemon = fakeDaemon({ [PLOT]: BEFORE });
    await acquireInlineImage(PLOT, daemon.open, { stat: daemon.stat });
    refreshInlineImages();
    await drain();
    expect(daemon.asks.length).toBe(1);

    // Rewritten right after the ask, and signalled twice inside the interval.
    daemon.files.set(PLOT, AFTER);
    await vi.advanceTimersByTimeAsync(1000);
    refreshInlineImages();
    refreshInlineImages();
    await vi.advanceTimersByTimeAsync(REFRESH_INTERVAL_MS - 1000 - 1);
    expect(daemon.asks.length).toBe(1);

    await vi.advanceTimersByTimeAsync(1);
    await drain();
    expect(daemon.asks.length).toBe(2);
    expect(daemon.downloads).toEqual([PLOT, PLOT]);

    // Nothing asks again by itself.
    await vi.advanceTimersByTimeAsync(10 * REFRESH_INTERVAL_MS);
    expect(daemon.asks.length).toBe(2);
  });

  it("does not ask while an ask is out, and asks again once the interval has passed", async () => {
    const daemon = fakeDaemon({ [PLOT]: BEFORE });
    const { stat, answer } = manualStat();
    await acquireInlineImage(PLOT, daemon.open, { stat });

    refreshInlineImages();
    await drain();
    refreshInlineImages(); // the file may have changed since the ask went out
    await drain();
    expect(stat).toHaveBeenCalledTimes(1);

    answer(BEFORE);
    await vi.advanceTimersByTimeAsync(REFRESH_INTERVAL_MS);
    expect(stat).toHaveBeenCalledTimes(2);
    answer(BEFORE);
    await drain();
    expect(daemon.downloads).toEqual([PLOT]);
  });

  it("never asks about an immutable record", async () => {
    const daemon = fakeDaemon({ [PLOT]: BEFORE });
    await acquireInlineImage(PLOT, daemon.open, { immutable: true, stat: daemon.stat });
    daemon.files.set(PLOT, AFTER);
    refreshInlineImages();
    await vi.advanceTimersByTimeAsync(10 * REFRESH_INTERVAL_MS);
    // A figure shown again is not asked about either.
    releaseInlineImage(PLOT);
    await acquireInlineImage(PLOT, daemon.open, { immutable: true, stat: daemon.stat });
    expect(daemon.asks).toEqual([]);
    expect(daemon.downloads).toEqual([PLOT]);
  });

  it("does not refresh an image whose host cannot ask", async () => {
    const daemon = fakeDaemon({ [PLOT]: BEFORE });
    await acquireInlineImage(PLOT, daemon.open);
    daemon.files.set(PLOT, AFTER);
    refreshInlineImages();
    await vi.advanceTimersByTimeAsync(10 * REFRESH_INTERVAL_MS);
    expect(daemon.asks).toEqual([]);
    expect(daemon.downloads).toEqual([PLOT]);
  });

  it("keeps the shown image when the file is gone, and follows it when it comes back", async () => {
    const { revoked } = stubObjectUrls();
    const daemon = fakeDaemon({ [PLOT]: BEFORE });
    const shown = await acquireInlineImage(PLOT, daemon.open, { stat: daemon.stat });
    const told: string[] = [];
    onInlineImageRefreshed(PLOT, (entry) => told.push(entry.objectUrl));

    daemon.files.delete(PLOT);
    refreshInlineImages();
    await drain();
    expect(daemon.asks.length).toBe(1);
    expect(daemon.downloads).toEqual([PLOT]);
    expect(told).toEqual([]);
    expect(revoked).toEqual([]);
    await expect(acquireInlineImage(PLOT, daemon.open, { stat: daemon.stat })).resolves.toBe(shown);

    daemon.files.set(PLOT, AFTER);
    vi.advanceTimersByTime(REFRESH_INTERVAL_MS);
    refreshInlineImages();
    await drain();
    expect(told.length).toBe(1);
    expect(revoked).toEqual([shown.objectUrl]);
  });

  it("keeps the shown image when the new download fails, remembers no failure, and tries at the next signal", async () => {
    const daemon = fakeDaemon({ [PLOT]: BEFORE });
    const shown = await acquireInlineImage(PLOT, daemon.open, { stat: daemon.stat });
    const told: string[] = [];
    onInlineImageRefreshed(PLOT, (entry) => told.push(entry.objectUrl));

    daemon.files.set(PLOT, AFTER);
    daemon.failDownloads = 1;
    refreshInlineImages();
    await drain();
    expect(told).toEqual([]);
    await expect(acquireInlineImage(PLOT, daemon.open, { stat: daemon.stat })).resolves.toBe(shown);

    vi.advanceTimersByTime(REFRESH_INTERVAL_MS);
    refreshInlineImages();
    await drain();
    expect(told.length).toBe(1);
    expect(daemon.downloads).toEqual([PLOT, PLOT, PLOT]);
  });

  it("asks about a record no row shows only when it is shown again", async () => {
    const daemon = fakeDaemon({ [PLOT]: BEFORE });
    await acquireInlineImage(PLOT, daemon.open, { stat: daemon.stat });
    releaseInlineImage(PLOT);
    daemon.files.set(PLOT, AFTER);
    refreshInlineImages();
    await vi.advanceTimersByTimeAsync(10 * REFRESH_INTERVAL_MS);
    expect(daemon.asks).toEqual([]);

    const shownAgain = acquireInlineImage(PLOT, daemon.open, { stat: daemon.stat });
    const told: string[] = [];
    onInlineImageRefreshed(PLOT, (entry) => told.push(entry.objectUrl));
    await shownAgain;
    await drain();
    expect(daemon.asks).toEqual([PLOT]);
    expect(daemon.downloads).toEqual([PLOT, PLOT]);
    expect(told.length).toBe(1);
  });

  it("cancels the replacement download when the last row leaves, and keeps the image it has", async () => {
    const { revoked } = stubObjectUrls();
    const daemon = fakeDaemon({ [PLOT]: BEFORE });
    const shown = await acquireInlineImage(PLOT, daemon.open, { stat: daemon.stat });
    daemon.hold = true;
    daemon.files.set(PLOT, AFTER);
    refreshInlineImages();
    await drain();
    expect(daemon.downloads).toEqual([PLOT, PLOT]);

    releaseInlineImage(PLOT);
    await drain();
    expect(daemon.aborted).toEqual([PLOT]);
    expect(revoked).toEqual([]);

    // Shown again at once, with no interval to wait out: asked about, and downloaded.
    daemon.hold = false;
    const shownAgain = acquireInlineImage(PLOT, daemon.open, { stat: daemon.stat });
    const told: string[] = [];
    onInlineImageRefreshed(PLOT, (entry) => told.push(entry.objectUrl));
    await expect(shownAgain).resolves.toBe(shown);
    await drain();
    expect(daemon.asks.length).toBe(2);
    expect(told.length).toBe(1);
    expect(revoked).toEqual([shown.objectUrl]);
  });

  it("still replaces the image when its row leaves and returns in the same turn", async () => {
    const daemon = fakeDaemon({ [PLOT]: BEFORE });
    await acquireInlineImage(PLOT, daemon.open, { stat: daemon.stat });
    daemon.hold = true;
    daemon.files.set(PLOT, AFTER);
    refreshInlineImages();
    await drain();
    expect(daemon.downloads.length).toBe(2); // the replacement is on its way

    // An effect re-run: the row's cleanup, then its acquire, with no turn in between.
    releaseInlineImage(PLOT);
    daemon.hold = false;
    const returned = acquireInlineImage(PLOT, daemon.open, { stat: daemon.stat });
    const told: string[] = [];
    onInlineImageRefreshed(PLOT, (entry) => told.push(entry.objectUrl));
    await returned;
    await drain();

    expect(daemon.aborted).toEqual([PLOT]);
    expect(daemon.downloads.length).toBe(3);
    expect(told.length).toBe(1);
  });

  it("downloads the replacement through the queue, behind the downloads already open", async () => {
    const daemon = fakeDaemon({ [PLOT]: BEFORE });
    await acquireInlineImage(PLOT, daemon.open, { stat: daemon.stat });
    const host = manualHost();
    const others = [
      acquireInlineImage("/repo/b.png", host.download),
      acquireInlineImage("/repo/c.png", host.download),
    ];
    await drain();
    expect(host.opened.length).toBe(MAX_CONCURRENT_DOWNLOADS);

    daemon.files.set(PLOT, AFTER);
    refreshInlineImages();
    await drain();
    expect(daemon.asks.length).toBe(1); // asking costs no slot
    expect(daemon.downloads).toEqual([PLOT]); // the download waits for one

    host.settle.get("/repo/b.png")!.ok();
    await drain();
    expect(daemon.downloads).toEqual([PLOT, PLOT]);
    host.settle.get("/repo/c.png")!.ok();
    await Promise.all(others);
  });

  it("ignores an answer that lands after the cache was cleared", async () => {
    const daemon = fakeDaemon({ [PLOT]: BEFORE });
    const { stat, answer } = manualStat();
    await acquireInlineImage(PLOT, daemon.open, { stat });
    refreshInlineImages();
    await drain();

    clearInlineImageCache();
    answer(AFTER);
    await drain();
    expect(daemon.downloads).toEqual([PLOT]);
  });
});
