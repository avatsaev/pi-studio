/**
 * Reasoning row (design spec § 04, sprint-059/task-003; sprint-168/task-003) — a muted disclosure
 * line (chevron, `Thinking`/`Thinking…`, line count, time) that opens onto the markdown on a faint
 * `surface2` tint, on the shared `RowShell` rail with the muted `Brain` disc. It folds by the same
 * rule as a tool call (`timeline/row-folding.ts`): the timeline passes the applied default as
 * `defaultExpanded`, and a click overrides it for as long as the row is mounted. Renders live
 * markdown while streaming, same split-by-block path and rationale as `AssistantRow`.
 *
 * **Folded, the row keeps the start of the thought** under the header: `reasoningPreview` plain
 * text clamped to three lines with an ellipsis, part of the same click target. The body and the
 * preview open and close through `Collapse`, so a fold moves the rows below by the difference, not
 * by the whole body. A thought that fits the three lines is shown whole and has nothing to open
 * (no chevron, not focusable) unless it is open already.
 *
 * **An open body nobody opened by hand is capped to its last `LIVE_TAIL_LINES` lines** (streaming,
 * or the newest row): the text keeps scrolling to its end while it streams, like a running tool's
 * tail, so a long thought does not end in a tall collapse. A click opens the whole thing.
 *
 * The toggle is a `role="button"` `div` toggled by click, Enter or Space, like the tool card's. A
 * row with no text has nothing to open: chevron hidden, not focusable.
 */

import {
  useCallback,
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
import { useFoldOverride } from "../fold-overrides.js";
import { Collapse } from "./Collapse.js";
import { reasoningHeaderLabel } from "./reasoning-header.js";
import { reasoningPreview } from "./reasoning-preview.js";
import { RowShell } from "./RowShell.js";
import shellStyles from "./RowShell.module.css";
import styles from "./rows.module.css";

export interface ReasoningRowProps {
  row: ReasoningRowModel;
  /** The timeline's applied fold default for this row (`timeline/row-folding.ts`). */
  defaultExpanded: boolean;
  owningPaneId?: string | null;
  workspaceCwd?: string | null;
  /** Draw the rail connector below this row. `false` on the timeline's last row. */
  connector: boolean;
}

const TAIL_STYLE = { "--tailLines": LIVE_TAIL_LINES } as CSSProperties & { "--tailLines": number };

export function ReasoningRow({
  row,
  defaultExpanded,
  owningPaneId = null,
  workspaceCwd = null,
  connector,
}: ReasoningRowProps) {
  const [userExpanded, setUserExpanded] = useFoldOverride(row.id);
  const hasBody = row.text.trim() !== "";
  const expanded = hasBody && (userExpanded ?? defaultExpanded);
  const time = formatMetaTime(row.timestamp);
  const lineCount = toolOutputLineCount(row.text);
  // Tied to who decided, not to `expanded`, so a body that is folding away keeps its height.
  const capped = userExpanded === null;
  const preview = useMemo(() => reasoningPreview(row.text), [row.text]);

  // Whether the clamped preview cuts the thought off, measured on the element itself (the pane's
  // width decides it). `null` until the preview has mounted: a row that mounts open has no preview.
  const [cutOff, setCutOff] = useState<boolean | null>(null);
  const observer = useRef<ResizeObserver | null>(null);
  const previewRef = useCallback((el: HTMLDivElement | null) => {
    observer.current?.disconnect();
    observer.current = null;
    if (el === null) return;
    const measure = () => setCutOff(el.scrollHeight > el.clientHeight + 1);
    measure();
    observer.current = new ResizeObserver(measure);
    observer.current.observe(el);
  }, []);
  const toggleable = hasBody && (expanded || cutOff !== false);

  // Follow the end of a capped body while the text streams, unless the reader scrolled up in it.
  const bodyRef = useRef<HTMLDivElement>(null);
  const pinnedToEnd = useRef(true);
  useLayoutEffect(() => {
    const el = bodyRef.current;
    if (el && capped && pinnedToEnd.current) el.scrollTop = el.scrollHeight;
  }, [row.text, capped]);

  function handleBodyScroll(event: UIEvent<HTMLDivElement>) {
    const el = event.currentTarget;
    pinnedToEnd.current = el.scrollHeight - el.scrollTop - el.clientHeight < 24;
  }

  function toggle() {
    if (toggleable) setUserExpanded(!expanded);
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
          <span>{reasoningHeaderLabel(row.streaming, lineCount)}</span>
          {time && <span className={shellStyles.metaTime}> · {time}</span>}
        </div>
        <Collapse open={hasBody && !expanded}>
          <div ref={previewRef} className={styles.reasoningPreview}>
            {preview}
          </div>
        </Collapse>
      </div>
      <Collapse open={expanded}>
        <div
          ref={bodyRef}
          className={styles.reasoningBody}
          style={TAIL_STYLE}
          data-capped={capped}
          data-streaming={row.streaming}
          data-cut={capped && row.streaming && lineCount > LIVE_TAIL_LINES}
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
