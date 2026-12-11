/**
 * Global keymap: Ctrl/Cmd+T new terminal, Ctrl/Cmd+W close active tab, Esc close overlays
 * (POC `document.addEventListener("keydown", …)`, POC_TO_APP_PLAN_UI.md §4.8), and Ctrl/Cmd + = / − / 0
 * zoom when the host has `zoom` (a browser keeps its own zoom keys), Alt+] / Alt+[ cycling the
 * active chat's model through the favourites, and Alt+↑ / Alt+↓ stepping the active chat to the
 * previous / next message the user sent.
 */

import { useEffect } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { stepToPrompt } from "../features/chat/prompt-navigator.js";
import { cycleFavouriteModel } from "../features/chat/switch-model.js";
import { useConnectionStore } from "../lib/connection/connection-store.js";
import type { PromptStep } from "../timeline/prompt-step.js";
import { useTabStore, openNewTerminal, closeTab, type ChatTabData } from "../stores/tab-store.js";
import { useUiStore } from "../stores/ui-store.js";
import { useZoomStore, zoomShortcut } from "../stores/zoom-store.js";
import { getHost } from "../host/install.js";
import { useToastStore } from "@av-pi-studio/ui-library";

/**
 * Alt+] (`1`, next favourite) / Alt+[ (`-1`, previous). Matched on `event.code`, not the
 * character, so macOS Option (which types `'`/`"`) and non-US layouts work; `altKey` alone.
 */
function cycleDirection(ev: KeyboardEvent): 1 | -1 | null {
  if (!ev.altKey || ev.ctrlKey || ev.metaKey || ev.shiftKey) return null;
  if (ev.code === "BracketRight") return 1;
  if (ev.code === "BracketLeft") return -1;
  return null;
}

/** Alt+↑ (`"previous"`) / Alt+↓ (`"next"`), `altKey` alone. */
function promptStep(ev: KeyboardEvent): PromptStep | null {
  if (!ev.altKey || ev.ctrlKey || ev.metaKey || ev.shiftKey) return null;
  if (ev.key === "ArrowUp") return "previous";
  if (ev.key === "ArrowDown") return "next";
  return null;
}

/** A text field with something in it: there Alt+↑ / Alt+↓ move the caret (macOS: to the start / end
 * of the paragraph), and the reader editing a draft keeps them. */
function editsText(target: EventTarget | null): boolean {
  if (target instanceof HTMLTextAreaElement || target instanceof HTMLInputElement) {
    return target.value !== "";
  }
  return target instanceof HTMLElement && target.isContentEditable && target.textContent !== "";
}

/** The chat session of the focused pane's active tab; `null` for any other kind of tab. */
function activeChatSessionId(): string | null {
  const { activeTabId, tabs } = useTabStore.getState();
  const tab = tabs.find((t) => t.id === activeTabId);
  return tab?.kind === "chat" ? (tab.data as ChatTabData).sessionId : null;
}

export function useShortcuts(): void {
  const queryClient = useQueryClient();
  useEffect(() => {
    function onKeyDown(ev: KeyboardEvent) {
      const ui = useUiStore.getState();

      if (ev.key === "Escape") {
        ui.closeCwdPicker();
        ui.closeSessionMenu();
        // A Radix `Dialog`/`AlertDialog` (`role="dialog"`/`"alertdialog"`) handles its own Escape
        // via `DismissableLayer`'s capture-phase listener, which runs before this bubble-phase one
        // and does not call `stopPropagation()` — so without this guard, dismissing a dialog and
        // dismissing the top toast would both fire on the same keystroke. § 11/task-005's
        // "with a dialog open, Esc closes the dialog first" means the dialog gets this keystroke
        // exclusively; the toast waits for the next one. Cards (sprint-068's `AskCard.tsx`) need no
        // such guard here — they call the real native `stopPropagation()` on their own Escape
        // handler, which prevents this listener from observing the event at all.
        if (!document.querySelector('[role="dialog"], [role="alertdialog"]')) {
          useToastStore.getState().dismissTop();
        }
        return;
      }

      const direction = cycleDirection(ev);
      if (direction !== null) {
        // A focused terminal keeps its own Alt+] / Alt+[ (xterm sends them to the shell).
        if ((ev.target as Element | null)?.closest?.(".xterm")) return;
        const sessionId = activeChatSessionId();
        if (sessionId === null) return;
        // Also when nothing is cycled: the key never types a character into the composer.
        ev.preventDefault();
        if (!ev.repeat) {
          void cycleFavouriteModel(
            queryClient,
            useConnectionStore.getState().client,
            sessionId,
            direction,
          );
        }
        return;
      }

      const step = promptStep(ev);
      if (step !== null) {
        // Whoever took the key first keeps it (Settings' Alt+↑/↓ reorder calls `preventDefault`),
        // and a dialog over the chat keeps every key from reaching the timeline behind it.
        if (ev.defaultPrevented) return;
        if (document.querySelector('[role="dialog"], [role="alertdialog"]')) return;
        // A focused terminal keeps its own Alt+arrows (shells use them for word and history motion).
        if ((ev.target as Element | null)?.closest?.(".xterm")) return;
        if (editsText(ev.target)) return;
        const sessionId = activeChatSessionId();
        // Only a chat with a timeline takes the key; in any other tab it stays.
        if (sessionId === null || !stepToPrompt(sessionId, step)) return;
        ev.preventDefault();
        return;
      }

      const mod = ev.ctrlKey || ev.metaKey;
      if (mod && ev.key.toLowerCase() === "t") {
        ev.preventDefault();
        // Captured synchronously here, not inside the terminal's mount effect — a rapid
        // workspace-switch-then-Ctrl+T must never race the async `create_terminal_request`.
        openNewTerminal(useTabStore.getState().activeWorkspaceCwd || "~");
        return;
      }

      if (mod && ev.key.toLowerCase() === "w") {
        const { activeTabId, tabs } = useTabStore.getState();
        if (!activeTabId) return;
        const tab = tabs.find((t) => t.id === activeTabId);
        if (tab?.closable !== false) {
          ev.preventDefault();
          closeTab(activeTabId);
        }
      }
    }

    // Capture phase, so a focused terminal or editor never sees the keys: xterm turns Ctrl+− into a
    // control character and would swallow it.
    function onZoomKey(ev: KeyboardEvent) {
      if (!getHost().zoom) return;
      const action = zoomShortcut(ev);
      if (!action) return;
      ev.preventDefault();
      ev.stopPropagation();
      useZoomStore.getState().apply(action);
    }

    document.addEventListener("keydown", onKeyDown);
    document.addEventListener("keydown", onZoomKey, true);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("keydown", onZoomKey, true);
    };
  }, [queryClient]);
}
