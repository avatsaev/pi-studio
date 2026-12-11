/**
 * Draft store — per-session composer text, lifted out of `Composer.tsx`'s local `useState`
 * (sprint-069/task-007) so a `set_editor_text` extension effect can write a session's draft even
 * when no composer for that session is currently mounted (no chat tab ever opened for it): the
 * text lands here and is picked up as the initial value the moment a composer for that session
 * first mounts. `TabPanelHost.tsx` keeps every *opened* tab's composer mounted-but-hidden for
 * life, so in practice this also just naturally survives ordinary tab switches — the same "one
 * source of truth outside the component" shape as `toast-store.ts`, not a new pattern.
 *
 * Attached images live here too (`images`, per session, never persisted): a queued-message row's
 * Edit writes the pulled-back images into the composer of a session whose `Composer` is only
 * reached through this store.
 *
 * `pendingFeedback` is the visible/deferred-note handoff for § 11's `set_editor_text` treatment:
 * `replaceDraft`'s caller decides `flash` (true only when applied while that session's composer
 * was on screen at that exact moment — never replayed later), and the border flash/note UI those
 * are rendered as is owned entirely by `Composer.tsx`, not this store. One-shot by design: § 11's
 * background-pane note "appears the first time the pane is shown, then expires" — `consumeFeedback`
 * pops the entry so a second mount/visibility-flip of the same composer sees nothing.
 *
 * Drafts persist in `host.storage` (`draft-persistence.ts`): seeded when the host is installed,
 * which is before any composer renders, written through on a 500 ms debounce, flushed on
 * `pagehide`, and dropped when the session store removes the session (delete and archive both do).
 * `pruneDraftsToLiveSessions` runs once session restore knows which sessions still exist.
 */

import { create } from "zustand";
import type { PendingImage } from "../features/chat/Attachments.js";
import { getHost, onHostInstalled } from "../host/install.js";
import { createDraftPersistence, sessionDraftKey } from "./draft-persistence.js";
import { useSessionStore } from "./session-store.js";

export interface DraftFeedback {
  /** "filled" when the prior draft was empty, "replaced" otherwise — § 11's two copy variants
   *  ("Your message was filled in" / "Your draft was replaced"), decided from the draft's PRIOR
   *  state, never from whether the incoming text itself happens to be empty. */
  copy: "replaced" | "filled";
  /** Whether to play the border flash. `false` means note-only — either because the composer was
   *  not visible at the moment of replacement (§ 11's background-pane rule), or because there is
   *  no composer mounted anywhere for this session yet. */
  flash: boolean;
}

interface DraftStoreState {
  /** Per-session draft text. A session with no entry has an empty draft — same default as the
   *  old per-composer `useState("")`. */
  drafts: Record<string, string>;
  /** Per-session attached images, in attach order. Not persisted; a session with no entry has none. */
  images: Record<string, PendingImage[]>;
  /** At most one queued `set_editor_text` feedback per session, consumed exactly once. */
  pendingFeedback: Record<string, DraftFeedback>;
  /** Ordinary user-driven draft edits (typing, slash-command completion, clearing on submit) —
   *  never produces feedback. */
  setDraft(sessionId: string, text: string): void;
  /** Replaces the session's attached images (cleared on submit). */
  setImages(sessionId: string, images: PendingImage[]): void;
  /** Appends images after the ones already attached. */
  addImages(sessionId: string, images: PendingImage[]): void;
  /** Drops the attached image at `index`. */
  removeImage(sessionId: string, index: number): void;
  /** `set_editor_text` effect application. `visible` is the target session's composer's on-screen
   *  state at the exact moment this is called — the caller (`agent-ui-store.ts`) must compute it
   *  fresh per effect, never cache it. */
  replaceDraft(sessionId: string, text: string, visible: boolean): void;
  /** Pops and returns `sessionId`'s queued feedback, or `undefined` if none is pending. */
  consumeFeedback(sessionId: string): DraftFeedback | undefined;
}

/** Stable empty list for a session with no attached images (selectors must not mint arrays). */
export const NO_IMAGES: PendingImage[] = [];

const persistence = createDraftPersistence({
  storage: () => getHost().storage,
  now: () => Date.now(),
  readDraft: (sessionId) => useDraftStore.getState().drafts[sessionId] ?? "",
  // Only a session still in the session store has an agent bound; the draft key follows it.
  keyOf: (sessionId) =>
    sessionDraftKey(sessionId, useSessionStore.getState().sessions[sessionId]?.agentId),
  onBadShape: () =>
    console.warn("[workbench] Ignoring unreadable composer drafts in storage; starting empty."),
});

export const useDraftStore = create<DraftStoreState>()((set, get) => ({
  drafts: {},
  images: {},
  pendingFeedback: {},

  setDraft(sessionId, text) {
    set((s) => ({ drafts: { ...s.drafts, [sessionId]: text } }));
    persistence.touch(sessionId);
  },

  setImages(sessionId, images) {
    set((s) => ({ images: { ...s.images, [sessionId]: images } }));
  },

  addImages(sessionId, images) {
    if (images.length === 0) return;
    set((s) => ({
      images: { ...s.images, [sessionId]: [...(s.images[sessionId] ?? []), ...images] },
    }));
  },

  removeImage(sessionId, index) {
    set((s) => ({
      images: {
        ...s.images,
        [sessionId]: (s.images[sessionId] ?? []).filter((_, i) => i !== index),
      },
    }));
  },

  replaceDraft(sessionId, text, visible) {
    const priorWasEmpty = (get().drafts[sessionId] ?? "") === "";
    const feedback: DraftFeedback = { copy: priorWasEmpty ? "filled" : "replaced", flash: visible };
    set((s) => ({
      drafts: { ...s.drafts, [sessionId]: text },
      pendingFeedback: { ...s.pendingFeedback, [sessionId]: feedback },
    }));
    persistence.touch(sessionId);
  },

  consumeFeedback(sessionId) {
    const feedback = get().pendingFeedback[sessionId];
    if (feedback === undefined) return undefined;
    set((s) => {
      const next = { ...s.pendingFeedback };
      delete next[sessionId];
      return { pendingFeedback: next };
    });
    return feedback;
  },
}));

/**
 * Seeds the store from the installed host's storage. `WorkbenchProvider` installs the host during
 * its first render, before any composer exists, so no composer ever mounts with a stale empty
 * draft. A draft already in memory wins over a stored one.
 */
onHostInstalled(() => {
  const stored = persistence.load();
  useDraftStore.setState((s) => ({ drafts: { ...stored, ...s.drafts } }));
});

// A removed session (deleted or archived: every path ends in `session-store`'s `remove`) leaves no
// draft behind, in storage or in memory. Only `order` shrinking can mean a removal, so the many
// other session-store updates (stream events) cost one comparison.
useSessionStore.subscribe((state, prev) => {
  if (state.order === prev.order || state.order.length >= prev.order.length) return;
  const gone = prev.order.filter((id) => !state.sessions[id]);
  if (gone.length === 0) return;
  for (const id of gone) persistence.forget(id, sessionDraftKey(id, prev.sessions[id]?.agentId));
  useDraftStore.setState((s) => {
    const drafts = { ...s.drafts };
    const images = { ...s.images };
    for (const id of gone) {
      delete drafts[id];
      delete images[id];
    }
    return { drafts, images };
  });
});

/**
 * Drops stored drafts of sessions the daemon no longer lists. Called by session restore once it has
 * hydrated the daemon's agent list (never when that request failed: an empty list would wipe every
 * draft).
 */
export function pruneDraftsToLiveSessions(): void {
  const { sessions } = useSessionStore.getState();
  const live = new Set(Object.values(sessions).map((s) => sessionDraftKey(s.id, s.agentId)));
  persistence.pruneToLive(live);
}

if (typeof window !== "undefined") {
  // A reload inside the write debounce would otherwise drop the last keystrokes.
  window.addEventListener("pagehide", () => persistence.flush());
}
