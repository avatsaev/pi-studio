/**
 * What an empty timeline shows. An agent with a conversation whose window has not been loaded yet
 * (restored at connect, its tab just opened) is waiting for its first snapshot, not empty: saying
 * "No messages yet" there is wrong for as long as the request takes.
 */

export type EmptyTimelineView = "none" | "loading" | "nudge" | "empty";

export interface EmptyTimelineInput {
  /** The session's `hasHistory`: the agent has a conversation. */
  hasHistory: boolean;
  /** The session's window holds a snapshot. */
  loaded: boolean;
  running: boolean;
  /** The "connect a model provider" affordance applies. */
  showNudge: boolean;
}

export function emptyTimelineView({
  hasHistory,
  loaded,
  running,
  showNudge,
}: EmptyTimelineInput): EmptyTimelineView {
  if (hasHistory && !loaded) return "loading";
  // A turn in flight fills the list with its own rows in a moment: nothing to say meanwhile.
  if (running) return "none";
  return showNudge ? "nudge" : "empty";
}
