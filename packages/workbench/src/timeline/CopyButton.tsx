/**
 * The timeline's copy affordance: `CopyButton` writes text through the host's clipboard and shows
 * `Copied` (check icon, success colour) for `COPIED_MS`, or `Copy failed` when the host refuses —
 * no toast. `CodeFrame` is the header bar (language label + actions + Copy) that code, mermaid and
 * SVG blocks share; the header sits outside the scrolling body, so it stays put while the code
 * scrolls sideways. Behaviour: swe/features/timeline-copy-actions.md.
 */

import { Check, Copy } from "lucide-react";
import { useEffect, useRef, useState, type MouseEvent, type ReactNode } from "react";
import { getHost } from "../host/install.js";
import styles from "./CopyButton.module.css";

/** How long the `Copied` / `Copy failed` state stays on the button. */
export const COPIED_MS = 1500;

type CopyState = "idle" | "copied" | "failed";

/** What gets copied: a fixed string, or one read at click time (e.g. a table serialized on demand). */
type CopySource = { text: string; getText?: never } | { getText: () => string; text?: never };

export type CopyButtonProps = CopySource & {
  /** The visible word while idle (`Copy`). */
  label: string;
  /** The accessible name while idle (`Copy code`). */
  ariaLabel: string;
  /** `bordered` for header bars (default); `ghost` for hover actions without a frame. */
  variant?: "bordered" | "ghost";
};

const STATE_LABEL: Record<Exclude<CopyState, "idle">, string> = {
  copied: "Copied",
  failed: "Copy failed",
};

export function CopyButton({
  text,
  getText,
  label,
  ariaLabel,
  variant = "bordered",
}: CopyButtonProps) {
  const [state, setState] = useState<CopyState>("idle");
  const timer = useRef<number | undefined>(undefined);
  // Only the newest click may set the state, so a slow earlier write cannot overwrite it.
  const latest = useRef(0);

  useEffect(
    () => () => {
      latest.current += 1;
      window.clearTimeout(timer.current);
    },
    [],
  );

  const copy = async (event: MouseEvent<HTMLButtonElement>): Promise<void> => {
    event.stopPropagation();
    const click = (latest.current += 1);
    window.clearTimeout(timer.current);
    let next: Exclude<CopyState, "idle">;
    try {
      await getHost().clipboard.writeText(getText ? getText() : text);
      next = "copied";
    } catch {
      next = "failed";
    }
    if (click !== latest.current) return;
    setState(next);
    timer.current = window.setTimeout(() => setState("idle"), COPIED_MS);
  };

  const className = [
    styles.button,
    variant === "ghost" ? styles.ghost : styles.bordered,
    state === "copied" ? styles.copied : state === "failed" ? styles.failed : "",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <button
      type="button"
      className={className}
      aria-label={state === "idle" ? ariaLabel : STATE_LABEL[state]}
      onClick={(event) => void copy(event)}
    >
      {state === "copied" ? (
        <Check size={12} aria-hidden="true" />
      ) : (
        <Copy size={12} aria-hidden="true" />
      )}
      <span>{state === "idle" ? label : STATE_LABEL[state]}</span>
    </button>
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

/** A block with a header bar: language label at the left, `actions` and Copy at the right. */
export function CodeFrame({ language, text, actions, className, children }: CodeFrameProps) {
  return (
    <div className={className ? `${styles.frame} ${className}` : styles.frame}>
      <div className={styles.header}>
        <span className={styles.language}>{language}</span>
        <div className={styles.actions}>
          {actions}
          <CopyButton text={text} label="Copy" ariaLabel="Copy code" />
        </div>
      </div>
      <div className={styles.body}>{children}</div>
    </div>
  );
}
