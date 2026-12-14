/**
 * ForkDialog — the "Fork from…" picker (`swe/features/conversation-fork.md` § Workbench): a list of
 * the session's user messages, opened when a clicked row cannot be matched to a Pi entry safely or
 * from the session "⋮" menu. Choosing a message forks it at once (no confirm step): the dialog
 * closes and the new session opens (`fork-run.ts` `forkFromPicker`, `fork-result.ts`). Mounted once
 * for the whole app (`TabPanelHost`, alongside `TabContextMenu` — the same "one global overlay"
 * precedent), driven entirely by `stores/fork-store.ts`; only one instance is ever open.
 *
 * Keyboard/assistive tech (visual spec § 11): the first row is focused on open and ↑/↓ move between
 * rows (`handlePickerKeyDown`); closing without forking restores focus to the control that opened
 * the flow (`triggerElement`, captured by the caller at click-time), falling back to that session's
 * composer when the control is gone. Choosing a message leaves focus alone: the new session's
 * composer takes it.
 */

import { useEffect, useRef } from "react";
import { GitFork } from "lucide-react";
import { Dialog, EmptyState, Icon } from "@av-pi-studio/ui-library";
import { useForkStore } from "../../stores/fork-store.js";
import { useSessionStore } from "../../stores/session-store.js";
import { nextPickerFocusIndex } from "./fork-picker-nav.js";
import { useForkFromPicker } from "./use-fork-action.js";
import styles from "./ForkDialog.module.css";

/** Moves focus between picker rows on ↑/↓ — see `fork-picker-nav.ts` for the pure clamping rule
 * this wraps around live DOM state (`document.activeElement`, the rendered `<button>`s). */
function handlePickerKeyDown(event: React.KeyboardEvent<HTMLDivElement>): void {
  if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
  event.preventDefault();
  const buttons = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>("button"));
  const currentIndex = buttons.indexOf(document.activeElement as HTMLButtonElement);
  const nextIndex = nextPickerFocusIndex(currentIndex, event.key, buttons.length);
  if (nextIndex >= 0) buttons[nextIndex]?.focus();
}

export function ForkDialog() {
  const dialog = useForkStore((s) => s.dialog);
  const close = useForkStore((s) => s.close);
  const forkFromPicker = useForkFromPicker();
  const listRef = useRef<HTMLDivElement>(null);

  // Remembers the last known trigger/agent while the dialog is open (rendered during, not after,
  // the commit that flips `dialog.status` to "closed" — `onCloseAutoFocus` fires once that value
  // is already gone from the store, so it reads these refs instead).
  const lastTriggerRef = useRef<HTMLElement | null>(null);
  const lastAgentIdRef = useRef<string | null>(null);
  // A row was chosen: the new session's composer takes focus, so closing must not give it back.
  const chosenRef = useRef(false);
  if (dialog.status !== "closed") {
    lastTriggerRef.current = dialog.triggerElement;
    lastAgentIdRef.current = dialog.agentId;
  }

  // Opened scrolled to the bottom (most recent) since that is where forks happen (§ 07).
  useEffect(() => {
    if (dialog.status === "picker") {
      chosenRef.current = false;
      if (listRef.current) listRef.current.scrollTop = listRef.current.scrollHeight;
    }
  }, [dialog]);

  // § 11 "initial focus" — Radix's own `onOpenAutoFocus` default always lands on this dialog's
  // first focusable descendant in DOM order, which is `Dialog.tsx`'s own header Close button, not
  // the first picker row (a native-attribute commit does not reliably win a race against Radix's
  // `FocusScope` mount effect — verified against a real Chromium instance, not assumed).
  function handleOpenAutoFocus(event: Event): void {
    event.preventDefault();
    listRef.current?.querySelector<HTMLButtonElement>("button")?.focus();
  }

  // § 11 "closing returns focus to the invoking control, or a stable fallback when it's gone."
  function handleCloseAutoFocus(event: Event): void {
    if (chosenRef.current) {
      event.preventDefault();
      return;
    }
    const trigger = lastTriggerRef.current;
    if (trigger?.isConnected) {
      event.preventDefault();
      trigger.focus();
      return;
    }
    // The control that opened this is gone — fall back to that session's composer.
    const agentId = lastAgentIdRef.current;
    const session = agentId ? useSessionStore.getState().findByAgentId(agentId) : undefined;
    const fallback = session
      ? document.querySelector<HTMLElement>(`[data-session-id="${session.id}"]`)
      : null;
    if (fallback) {
      event.preventDefault();
      fallback.focus();
    }
    // Otherwise let Radix's own default happen (a harmless no-op onto `document.body`).
  }

  if (dialog.status !== "picker") return null;

  return (
    <Dialog
      open
      onOpenChange={(next) => !next && close()}
      title="Fork from…"
      width={460}
      onCloseAutoFocus={handleCloseAutoFocus}
      onOpenAutoFocus={handleOpenAutoFocus}
    >
      {dialog.messages.length === 0 ? (
        <EmptyState className={styles.pickerEmpty}>
          <Icon icon={GitFork} size="lg" />
          <div>Nothing to fork yet</div>
        </EmptyState>
      ) : (
        <div className={styles.pickerList} ref={listRef} onKeyDown={handlePickerKeyDown}>
          {dialog.messages.map((message, index) => (
            <button
              key={message.entryId}
              type="button"
              className={styles.pickerRow}
              onClick={() => {
                chosenRef.current = true;
                forkFromPicker(dialog.agentId, message.entryId);
              }}
            >
              <span className={styles.pickerOrdinal}>#{index + 1}</span>
              <span className={styles.pickerText}>{message.text}</span>
            </button>
          ))}
        </div>
      )}
    </Dialog>
  );
}
