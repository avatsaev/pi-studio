/**
 * Reasoning row (design spec § 04, sprint-059/task-003; sprint-168/task-003) — a muted disclosure
 * line (chevron, `Thinking`/`Thinking…`, line count, time) that opens onto the markdown on a faint
 * `surface2` tint, on the shared `RowShell` rail with the muted `Brain` disc. It folds by the same
 * rule as a tool call (`timeline/row-folding.ts`): the timeline holds the applied default and the
 * reader's click over it (`use-row-folds.ts`), so both outlast the row being unmounted by the
 * virtualiser. Renders live markdown while streaming, same split-by-block path and rationale as
 * `AssistantRow`.
 *
 * **Folded, the row keeps the start of the thought** under the header: `reasoningPreview` plain
 * text clamped to three lines with an ellipsis, part of the same click target. The body and the
 * preview open and close through `Collapse`, so a fold moves the rows below by the difference, not
 * by the whole body. A thought the preview shows whole has nothing to open (no chevron, not
 * focusable) unless it is open already: the clamp did not cut it and the preview was made from all
 * of its text (`previewOmitsText`).
 *
 * **An open body nobody opened by hand is capped to its last `LIVE_TAIL_LINES` lines** (streaming,
 * or the newest row): the text keeps scrolling to its end while it streams, like a running tool's
 * tail, so a long thought does not end in a tall collapse. A click opens the whole thing.
 *
 * The toggle is a `role="button"` `div` toggled by click, Enter or Space, like the tool card's. A
 * row with no text has nothing to open: chevron hidden, not focusable.
 */

import {
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type UIEvent,
} from "react";
import { Brain, ChevronRight } from "lucide-react";
import { clsx } from "clsx";
import { Icon } from "@av-pi-studio/ui-library";
import { formatMetaTime } from "../../../timeline/format-meta-time.js";
import { LIVE_TAIL_LINES } from "../../../timeline/live-tail.js";
import type { ReasoningRow as ReasoningRowModel } from "../../../timeline/row-model.js";
import { Markdown, StreamingMarkdown } from "../../../timeline/markdown.js";
import { toolOutputLineCount } from "../../../timeline/tool-mapping.js";
import { useRowFold } from "../use-row-folds.js";
import { Collapse } from "./Collapse.js";
import { reasoningHeaderLabel } from "./reasoning-header.js";
import { previewOmitsText, reasoningPreview } from "./reasoning-preview.js";
import { RowShell } from "./RowShell.js";
import shellStyles from "./RowShell.module.css";
import styles from "./rows.module.css";

export interface ReasoningRowProps {
  row: ReasoningRowModel;
  owningPaneId?: string | null;
  workspaceCwd?: string | null;
  /** Draw the rail connector below this row. `false` on the timeline's last row. */
  connector: boolean;
}

const TAIL_STYLE = { "--tailLines": LIVE_TAIL_LINES } as CSSProperties & { "--tailLines": number };

/**
 * The folded row's preview. A component so the text is only stripped while the preview shows
 * (`Collapse` mounts it). `onCutOff` reports whether the three-line clamp cuts the text off,
 * measured on the element itself (the pane's width decides it) on mount, on a new text and on a
 * resize; a `ResizeObserver` reports once when it starts observing, before paint.
 */
function ThoughtPreview({ text, onCutOff }: { text: string; onCutOff: (cutOff: boolean) => void }) {
  const preview = useMemo(() => reasoningPreview(text), [text]);
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (el === null) return;
    const observer = new ResizeObserver(() => onCutOff(el.scrollHeight > el.clientHeight + 1));
    observer.observe(el);
    return () => observer.disconnect();
  }, [preview, onCutOff]);
  return (
    <div ref={ref} className={styles.reasoningPreview}>
      {preview}
    </div>
  );
}

export function ReasoningRow({
  row,
  owningPaneId = null,
  workspaceCwd = null,
  connector,
}: ReasoningRowProps) {
  const fold = useRowFold(row.id);
  const hasBody = row.text.trim() !== "";
  const expanded = hasBody && fold.open;
  const time = formatMetaTime(row.timestamp);
  // Tied to who decided, not to `expanded`, so a body that is folding away keeps its height.
  const capped = !fold.decidedByUser;

  // Whether the clamped preview cuts the thought off. `null` until the preview has mounted: a row
  // that mounts open has no preview.
  const [cutOff, setCutOff] = useState<boolean | null>(null);
  const toggleable = hasBody && (expanded || cutOff !== false || previewOmitsText(row.text));

  // Follow the end of a capped body while the text streams, unless the reader scrolled up in it.
  // `aboveFold`: lines have scrolled out above the cap, so the first one shown is a cut one.
  const bodyRef = useRef<HTMLDivElement>(null);
  const pinnedToEnd = useRef(true);
  const [aboveFold, setAboveFold] = useState(false);
  useLayoutEffect(() => {
    const el = bodyRef.current;
    if (el === null || !capped) return;
    if (pinnedToEnd.current) el.scrollTop = el.scrollHeight;
    setAboveFold(el.scrollTop > 0);
  }, [row.text, capped]);

  function handleBodyScroll(event: UIEvent<HTMLDivElement>) {
    const el = event.currentTarget;
    pinnedToEnd.current = el.scrollHeight - el.scrollTop - el.clientHeight < 24;
  }

  function toggle() {
    if (toggleable) fold.setOpen(!expanded);
  }

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      toggle();
    }
  }

  return (
    <RowShell
      disc={<Icon icon={Brain} size="xs" color="var(--pi-color-foregroundMuted)" />}
      discClassName={styles.reasoningDisc}
      connector={connector}
    >
      <div
        role="button"
        tabIndex={toggleable ? 0 : -1}
        aria-expanded={toggleable ? expanded : undefined}
        aria-disabled={!toggleable}
        className={styles.reasoningToggle}
        onClick={toggle}
        onKeyDown={handleKeyDown}
      >
        <div className={styles.reasoningHeader}>
          {toggleable && (
            <ChevronRight
              size={12}
              className={clsx(styles.reasoningChevron, expanded && styles.reasoningChevronOpen)}
            />
          )}
          <span>{reasoningHeaderLabel(row.streaming, toolOutputLineCount(row.text))}</span>
          {time && <span className={shellStyles.metaTime}> · {time}</span>}
        </div>
        <Collapse open={hasBody && !expanded}>
          <ThoughtPreview text={row.text} onCutOff={setCutOff} />
        </Collapse>
      </div>
      <Collapse open={expanded}>
        <div
          ref={bodyRef}
          className={styles.reasoningBody}
          style={TAIL_STYLE}
          data-capped={capped}
          data-streaming={row.streaming}
          data-cut={capped && row.streaming && aboveFold}
          onScroll={handleBodyScroll}
        >
          {row.streaming ? (
            <StreamingMarkdown
              text={row.text}
              owningPaneId={owningPaneId}
              workspaceCwd={workspaceCwd}
            />
          ) : (
            <Markdown text={row.text} owningPaneId={owningPaneId} workspaceCwd={workspaceCwd} />
          )}
        </div>
      </Collapse>
    </RowShell>
  );
}
