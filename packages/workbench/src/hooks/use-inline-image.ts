/**
 * `use-inline-image` — fetches (via the shared ref-counted `inline-image-cache`) and hands back
 * a view URL (host `files.openForView`) for an inline chat image (features/inline-image-rendering.md § Inline image fetch
 * + cache). Consumed by the markdown `img` node override (task-004) once a `classifyImageSrc`
 * result is `local`, and by the figure card for its snapshot (`immutable`).
 *
 * A mounted image follows its file: when a tool call rewrites it, the cache downloads the new
 * bytes (after asking the host's `files.stat` for size and time, never downloading to find out)
 * and this hook reports `ready` with the new URL (features/timeline-figures.md § Inline image
 * refresh). A host without `files.stat` never refreshes; `immutable` images never do.
 *
 * Deliberately NOT a TanStack Query hook, and therefore no `rpcKeys` entry: the whole point of
 * `inline-image-cache.ts` is a retention policy (revoke only on LRU eviction, never on unmount)
 * that Query's cache cannot express. Do not "fix" this into a `useQuery` — see that module's
 * header for why.
 *
 * `loadInlineImage` is the actual effect body, extracted for direct unit testing without
 * rendering — this package has no jsdom/React-Testing-Library environment (`AGENTS.md`'s testing
 * convention; mirrors `use-file-watch.ts`'s `watchFile` extraction).
 */

import { useCallback, useEffect, useState } from "react";
import { getHost } from "../host/install.js";
import { useConnectionStore } from "../lib/connection/connection-store.js";
import {
  acquireInlineImage,
  type InlineImageAcquireOptions,
  type InlineImageOpen,
  type InlineImageStat,
  onInlineImageRefreshed,
  releaseInlineImage,
  retryInlineImage,
} from "../lib/inline-image-cache.js";

export type InlineImageState =
  | { status: "idle" } // no client yet, or path is null
  | { status: "loading" }
  | { status: "ready"; objectUrl: string }
  | { status: "error"; message: string };

/**
 * Runs one effect cycle: `open === null` (no live connection, or no path) is the idle case —
 * nothing to acquire, nothing to clean up. Otherwise acquires `path`, reports the loading →
 * ready/error transition via `onStateChange` (and `ready` again with the new URL each time a
 * refresh replaces the image), and returns a cleanup that stops listening, releases the path and
 * ignores a resolution that lands after it (the `cancelled` flag pattern used across the existing
 * hooks, e.g. `use-checkout-status.ts`). The release is also what cancels a download no other
 * mount is waiting for (`inline-image-cache.ts`).
 */
export function loadInlineImage(
  path: string | null,
  open: InlineImageOpen | null,
  onStateChange: (state: InlineImageState) => void,
  options?: InlineImageAcquireOptions,
): (() => void) | void {
  if (!path || !open) {
    onStateChange({ status: "idle" });
    return;
  }

  let cancelled = false;
  onStateChange({ status: "loading" });

  const acquired = acquireInlineImage(path, open, options);
  // Registered in the same turn as the acquire, so no replacement can land in between.
  const stopListening = onInlineImageRefreshed(path, (entry) =>
    onStateChange({ status: "ready", objectUrl: entry.objectUrl }),
  );
  acquired
    .then((entry) => {
      if (!cancelled) onStateChange({ status: "ready", objectUrl: entry.objectUrl });
    })
    .catch((error: unknown) => {
      if (!cancelled) {
        onStateChange({
          status: "error",
          message: error instanceof Error ? error.message : String(error),
        });
      }
    });

  return () => {
    cancelled = true;
    stopListening();
    releaseInlineImage(path);
  };
}

/** The host's download of `path`; aborting `signal` cancels it on the daemon. */
function openThroughHost(path: string, signal: AbortSignal) {
  return getHost().files.openForView(path, { signal });
}

/** The host's size-and-time check, or `undefined` when the host cannot make it. */
function hostStat(): InlineImageStat | undefined {
  const { files } = getHost();
  return files.stat?.bind(files);
}

export interface UseInlineImageResult {
  state: InlineImageState;
  /** Forgets a remembered failure and asks the daemon again; the only way to retry before the
   *  cache's failure memory runs out. */
  retry(): void;
}

export function useInlineImage(
  path: string | null,
  options: Pick<InlineImageAcquireOptions, "immutable"> = {},
): UseInlineImageResult {
  const client = useConnectionStore((s) => s.client);
  const daemon = useConnectionStore((s) => s.daemon);
  const [state, setState] = useState<InlineImageState>({ status: "idle" });
  const [attempt, setAttempt] = useState(0);
  const immutable = options.immutable ?? false;

  useEffect(() => {
    const open = client && daemon ? openThroughHost : null;
    return loadInlineImage(path, open, setState, { immutable, stat: hostStat() });
    // `attempt` re-runs the effect after a retry: release the failed acquire, acquire again.
  }, [client, daemon, path, immutable, attempt]);

  const retry = useCallback(() => {
    if (path) retryInlineImage(path);
    setAttempt((n) => n + 1);
  }, [path]);

  return { state, retry };
}
