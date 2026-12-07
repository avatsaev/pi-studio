import type { AgentStreamEvent } from "@av-pi-studio/protocol";

/**
 * Batches the streamed text of one turn before it is recorded and sent
 * (features/daemon-performance.md § B6): a model streams an answer token by token, and each token
 * would otherwise be one sequence number and one frame of about 170 bytes for a few characters. A
 * run of `assistant_message` / `reasoning` chunks is joined and delivered at most every
 * {@link STREAM_BATCH_MS} (25 frames a second per agent). The stored rows are unchanged: the
 * timeline store already merges consecutive chunks into one row (`mergeChunk`), so only the
 * sequence numbers a message spends and the frames a client receives are fewer.
 *
 * One batcher per turn sits in front of `appendStreamEvent`. The rules, which keep the order of
 * events:
 *
 * - a chunk that continues the held batch (an `assistant_message` of the same `messageId`, or a
 *   `reasoning` chunk, the held one not final) joins its text to it; a `final` chunk delivers the
 *   batch at once, with `final: true`; otherwise a timer is started if none runs;
 * - any other event delivers the held batch first, then goes on itself (a non-final chunk starts a
 *   new batch instead);
 * - {@link StreamDeltaBatcher.flush} delivers what is held (the turn ended).
 *
 * The timer is unref'd: a pending batch never keeps the daemon alive. Timers are injectable so
 * tests assert timing without real waiting.
 */

/** Longest a text chunk waits for its batch to be delivered. */
export const STREAM_BATCH_MS = 40;

type TextEvent = Extract<AgentStreamEvent, { kind: "assistant_message" | "reasoning" }>;

/** Cancels a callback scheduled through {@link StreamDeltaBatcherOptions.schedule}. */
export type CancelTimer = () => void;

export interface StreamDeltaBatcherOptions {
  /** Receives every event, in order: a batch as one joined event, anything else unchanged. */
  deliver: (event: AgentStreamEvent) => void;
  /** Runs `callback` after `delayMs` and returns its canceller; defaults to an unref'd `setTimeout`. */
  schedule?: (callback: () => void, delayMs: number) => CancelTimer;
}

export interface StreamDeltaBatcher {
  /** Route one provider event. */
  accept(event: AgentStreamEvent): void;
  /** Deliver the held batch, if any. */
  flush(): void;
}

function isTextEvent(event: AgentStreamEvent): event is TextEvent {
  return event.kind === "assistant_message" || event.kind === "reasoning";
}

/** Whether `next` is a chunk of the open block `held`: the rule `mergeChunk` applies to rows. */
function continues(held: TextEvent, next: AgentStreamEvent): next is TextEvent {
  if (held.kind === "assistant_message") {
    return next.kind === "assistant_message" && held.messageId === next.messageId;
  }
  return next.kind === "reasoning";
}

function joinText(a: string | undefined, b: string | undefined): string | undefined {
  return a === undefined && b === undefined ? undefined : (a ?? "") + (b ?? "");
}

function scheduleTimeout(callback: () => void, delayMs: number): CancelTimer {
  const handle = setTimeout(callback, delayMs);
  handle.unref();
  return () => clearTimeout(handle);
}

export function createStreamDeltaBatcher(options: StreamDeltaBatcherOptions): StreamDeltaBatcher {
  const { deliver } = options;
  const schedule = options.schedule ?? scheduleTimeout;
  let held: TextEvent | undefined;
  let cancelTimer: CancelTimer | undefined;

  const flush = (): void => {
    cancelTimer?.();
    cancelTimer = undefined;
    const event = held;
    held = undefined;
    if (event) deliver(event);
  };

  return {
    accept(event: AgentStreamEvent): void {
      if (held && continues(held, event)) {
        // `held` is not final, so this chunk extends it; a new object: `held` may be the provider's own.
        const joined: TextEvent = { ...held, text: joinText(held.text, event.text) };
        if (event.final !== undefined) joined.final = event.final;
        held = joined;
        if (event.final === true) flush();
        else cancelTimer ??= schedule(flush, STREAM_BATCH_MS);
        return;
      }
      flush();
      if (isTextEvent(event) && event.final !== true) {
        held = event;
        cancelTimer = schedule(flush, STREAM_BATCH_MS);
      } else {
        deliver(event);
      }
    },
    flush,
  };
}
