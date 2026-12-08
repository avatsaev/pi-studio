/**
 * The timeline's copy affordance, icon-only and built on the same `IconButton` as the row's Fork
 * action so every copy control looks alike. `useCopyState` writes text through the host's clipboard
 * and holds `copied` / `failed` for `COPIED_MS` (check icon in the success colour, cross in the
 * danger colour) — no toast, no label. `CodeFrame` is the header bar (language label + actions +
 * Copy) that code, mermaid and SVG blocks share; the header sits outside the scrolling body, so it
 * stays put while the code scrolls sideways. Behaviour: swe/features/timeline-copy-actions.md.
 */

import { IconButton } from "@av-pi-studio/ui-library";
import { Check, Copy, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { getHost } from "../host/install.js";
import styles from "./CopyButton.module.css";

/** How long the copied / failed state stays on the button. */
export const COPIED_MS = 1500;

export type CopyState = "idle" | "copied" | "failed";

/** What gets copied: a fixed string, or one read at click time (e.g. a table serialized on demand). */
type CopySource = { text: string; getText?: never } | { getText: () => string; text?: never };

/**
 * Clipboard write with a timed result. Only the newest `copy` may set the state, so a slow earlier
 * write cannot overwrite it; the state resets on unmount.
 */
export function useCopyState(): { state: CopyState; copy: (read: () => string) => Promise<void> } {
  const [state, setState] = useState<CopyState>("idle");
  const timer = useRef<number | undefined>(undefined);
  const latest = useRef(0);

  useEffect(
    () => () => {
      latest.current += 1;
      window.clearTimeout(timer.current);
    },
    [],
  );

  const copy = useCallback(async (read: () => string): Promise<void> => {
    const click = (latest.current += 1);
    window.clearTimeout(timer.current);
    let next: Exclude<CopyState, "idle">;
    try {
      await getHost().clipboard.writeText(read());
      next = "copied";
    } catch {
      next = "failed";
    }
    if (click !== latest.current) return;
    setState(next);
    timer.current = window.setTimeout(() => setState("idle"), COPIED_MS);
  }, []);

  return { state, copy };
}

/** The icon for a copy state: the clipboard, then a check or a cross for the result. */
export function CopyStateIcon({ state }: { state: CopyState }) {
  if (state === "copied") return <Check size={13} strokeWidth={1.8} aria-hidden="true" />;
  if (state === "failed") return <X size={13} strokeWidth={1.8} aria-hidden="true" />;
  return <Copy size={13} strokeWidth={1.8} aria-hidden="true" />;
}

const STATE_LABEL: Record<Exclude<CopyState, "idle">, string> = {
  copied: "Copied",
  failed: "Copy failed",
};

/** The class that colours an `IconButton` for a copy state. */
export function copyStateClass(state: CopyState): string {
  if (state === "copied") return styles.copied ?? "";
  if (state === "failed") return styles.failed ?? "";
  return "";
}

export type CopyButtonProps = CopySource & {
  /** The accessible name and tooltip while idle (`Copy code`). */
  ariaLabel: string;
  /** The hover background's base token, for a button on a non-panel surface (see `IconButton`). */
  hoverBase?: string;
};

export function CopyButton({ text, getText, ariaLabel, hoverBase }: CopyButtonProps) {
  const { state, copy } = useCopyState();
  const label = state === "idle" ? ariaLabel : STATE_LABEL[state];
  return (
    <IconButton
      className={copyStateClass(state)}
      hoverBase={hoverBase}
      title={label}
      aria-label={label}
      onClick={(event) => {
        event.stopPropagation();
        void copy(getText ?? (() => text));
      }}
    >
      <CopyStateIcon state={state} />
    </IconButton>
  );
}

export interface CodeFrameProps {
  /** The label at the header's left; `text` for a block without a language. */
  language: string;
  /** What the header's Copy button copies: the block's source, no fences. */
  text: string;
  /** Extra header controls, shown before Copy (the SVG block's Source toggle). */
  actions?: ReactNode;
  /** Merged onto the frame, for the caller's own structural rules (`markdown.module.css`). */
  className?: string;
  children: ReactNode;
}

/** A block with a header bar: language label at the left, `actions` and the copy icon at the right. */
export function CodeFrame({ language, text, actions, className, children }: CodeFrameProps) {
  return (
    <div className={className ? `${styles.frame} ${className}` : styles.frame}>
      <div className={styles.header}>
        <span className={styles.language}>{language}</span>
        <div className={styles.actions}>
          {actions}
          <CopyButton text={text} ariaLabel="Copy code" hoverBase="var(--pi-color-surface2)" />
        </div>
      </div>
      <div className={styles.body}>{children}</div>
    </div>
  );
}
