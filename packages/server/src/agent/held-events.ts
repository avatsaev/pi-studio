/**
 * Events a session emits before anything has subscribed to it (features/extension-activity-timeline.md
 * § Provider contract): Pi runs its extensions' `session_start` handlers while the daemon is still
 * creating the session, so a message, a status or a notification can come before the first
 * subscriber. They are held, at most {@link MAX_HELD_EVENTS}, and handed to that first subscriber, in
 * order, before anything newer. When more arrive the oldest are dropped and one warning is logged.
 * After the first hand-over nothing is held again.
 */

/** Most events held for a first subscriber. */
export const MAX_HELD_EVENTS = 256;

export class HeldEvents<T> {
  private held: T[] | undefined = [];
  private warned = false;

  constructor(private readonly onOverflow: () => void) {}

  /** Keeps `event` for the first subscriber; false (and keeps nothing) once there has been one. */
  hold(event: T): boolean {
    if (!this.held) return false;
    if (this.held.length >= MAX_HELD_EVENTS) {
      this.held.shift();
      if (!this.warned) {
        this.warned = true;
        this.onOverflow();
      }
    }
    this.held.push(event);
    return true;
  }

  /** What was held, oldest first; from now on nothing is held. */
  takeAll(): T[] {
    const events = this.held ?? [];
    this.held = undefined;
    return events;
  }
}
