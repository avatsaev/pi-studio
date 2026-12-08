/**
 * Persisted composer drafts (`swe/features/composer-prompt-history.md` § Drafts). The pure half
 * (`parseDrafts`, `pruneDrafts`, `serializeDrafts`) decides what the `host.storage` record holds;
 * `createDraftPersistence` is the small debounced writer `draft-store.ts` wires to the store, with
 * every dependency injected so it is unit tested without a host, a store or a clock.
 *
 * Only text is stored: images are never persisted. The record is keyed by session id, with one
 * wrinkle (`sessionDraftKey`): a chat created in this page lifetime has a local id that dies with the
 * page, while the same chat comes back after a reload under the id session restore derives from its
 * agent, so a bound session is stored under that restored id.
 */

import type { KeyValueStore } from "@av-pi-studio/ui-library";

export const DRAFTS_STORAGE_KEY = "pi-studio-composer-drafts";
export const DRAFT_WRITE_DEBOUNCE_MS = 500;
export const DRAFT_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;
export const DRAFT_MAX_ENTRIES = 200;

export interface PersistedDraft {
  text: string;
  updatedAt: number;
}

export type PersistedDrafts = Record<string, PersistedDraft>;

export interface ParsedDrafts {
  drafts: PersistedDrafts;
  /** False when the record (or any entry of it) had a wrong shape and was dropped. */
  ok: boolean;
}

interface RawRecord {
  version?: unknown;
  drafts?: unknown;
}

interface RawDraft {
  text?: unknown;
  updatedAt?: unknown;
}

function isObject(value: unknown): value is object {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Corrupt JSON, a wrong version, or a non-object `drafts` yields no drafts; an entry that is not
 * `{ text: string, updatedAt: finite number }` is dropped on its own. Never throws. A missing
 * record (`null`) is the normal first run, not a bad shape.
 */
export function parseDrafts(raw: string | null): ParsedDrafts {
  if (raw === null) return { drafts: {}, ok: true };
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return { drafts: {}, ok: false };
  }
  if (!isObject(value)) return { drafts: {}, ok: false };
  const { version, drafts: rawDrafts } = value as RawRecord;
  if (version !== 1 || !isObject(rawDrafts)) return { drafts: {}, ok: false };
  const drafts: PersistedDrafts = {};
  let ok = true;
  for (const [sessionId, entry] of Object.entries(rawDrafts)) {
    const { text, updatedAt } = (isObject(entry) ? entry : {}) as RawDraft;
    if (typeof text === "string" && typeof updatedAt === "number" && Number.isFinite(updatedAt)) {
      drafts[sessionId] = { text, updatedAt };
    } else {
      ok = false;
    }
  }
  return { drafts, ok };
}

/**
 * Drops empty (blank) drafts, drafts of sessions not in `liveSessionIds` (`null`: the live set is
 * not known yet, keep them), drafts older than 30 days, and everything past the newest 200.
 * Returns the input untouched when nothing is dropped.
 */
export function pruneDrafts(
  drafts: PersistedDrafts,
  liveSessionIds: ReadonlySet<string> | null,
  now: number,
): PersistedDrafts {
  const kept = Object.entries(drafts).filter(
    ([sessionId, draft]) =>
      draft.text.trim() !== "" &&
      (liveSessionIds === null || liveSessionIds.has(sessionId)) &&
      now - draft.updatedAt <= DRAFT_MAX_AGE_MS,
  );
  if (kept.length > DRAFT_MAX_ENTRIES) {
    kept.sort((a, b) => b[1].updatedAt - a[1].updatedAt);
    kept.length = DRAFT_MAX_ENTRIES;
  }
  return kept.length === Object.keys(drafts).length ? drafts : Object.fromEntries(kept);
}

export function serializeDrafts(drafts: PersistedDrafts): string {
  return JSON.stringify({ version: 1, drafts });
}

/**
 * The key a session's draft is stored under. A session bound to an agent is stored under the id
 * `use-session-restore.ts` gives the restored session (`s-` + the first 12 characters of the agent
 * id), because that is the id the chat has after a reload or an app restart; any other session
 * keeps its own id.
 */
export function sessionDraftKey(sessionId: string, agentId: string | null | undefined): string {
  return agentId ? `s-${agentId.slice(0, 12)}` : sessionId;
}

export interface DraftPersistenceDeps {
  /** Resolved per call: the installed host's storage is not known when the store is created. */
  storage(): KeyValueStore;
  now(): number;
  /** The session's current in-memory draft text. */
  readDraft(sessionId: string): string;
  /** The storage key of a live session (`sessionDraftKey`). */
  keyOf(sessionId: string): string;
  /** Called once per process when the stored record had a wrong shape. */
  onBadShape(): void;
}

export interface DraftPersistence {
  /** Reads, prunes and returns the stored drafts as `key → text`, replacing what it held. */
  load(): Record<string, string>;
  /** `sessionId`'s draft changed: persist it on the debounce. */
  touch(sessionId: string): void;
  /** The session is gone (deleted or archived): drop its stored draft. */
  forget(sessionId: string, key: string): void;
  /** Drops stored drafts whose key is not in `liveKeys`. */
  pruneToLive(liveKeys: ReadonlySet<string>): void;
  /** Writes now if anything changed, cancelling the pending debounce (`pagehide`, tests). */
  flush(): void;
}

export function createDraftPersistence(deps: DraftPersistenceDeps): DraftPersistence {
  let persisted: PersistedDrafts = {};
  /** Sessions edited since the last write, with the time of their latest edit. */
  const dirty = new Map<string, number>();
  let changed = false;
  let cancelTimer: (() => void) | null = null;
  let warned = false;

  const schedule = (): void => {
    changed = true;
    cancelTimer?.();
    const handle = setTimeout(flush, DRAFT_WRITE_DEBOUNCE_MS);
    cancelTimer = () => clearTimeout(handle);
  };

  function flush(): void {
    cancelTimer?.();
    cancelTimer = null;
    if (!changed) return;
    changed = false;
    const next: PersistedDrafts = { ...persisted };
    for (const [sessionId, updatedAt] of dirty) {
      const text = deps.readDraft(sessionId);
      const key = deps.keyOf(sessionId);
      if (text.trim() === "") delete next[key];
      else next[key] = { text, updatedAt };
    }
    dirty.clear();
    persisted = pruneDrafts(next, null, deps.now());
    deps.storage().set(DRAFTS_STORAGE_KEY, serializeDrafts(persisted));
  }

  return {
    load() {
      const parsed = parseDrafts(deps.storage().get(DRAFTS_STORAGE_KEY));
      if (!parsed.ok && !warned) {
        warned = true;
        deps.onBadShape();
      }
      persisted = pruneDrafts(parsed.drafts, null, deps.now());
      return Object.fromEntries(Object.entries(persisted).map(([key, d]) => [key, d.text]));
    },

    touch(sessionId) {
      dirty.set(sessionId, deps.now());
      schedule();
    },

    forget(sessionId, key) {
      dirty.delete(sessionId);
      if (key in persisted) {
        const { [key]: _gone, ...rest } = persisted;
        persisted = rest;
        schedule();
      }
    },

    pruneToLive(liveKeys) {
      const next = pruneDrafts(persisted, liveKeys, deps.now());
      if (next === persisted) return;
      persisted = next;
      schedule();
    },

    flush,
  };
}
