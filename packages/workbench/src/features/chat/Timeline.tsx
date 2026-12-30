/**
 * Virtualized timeline viewport — TanStack Virtual over `session.timeline.rows` with
 * variable-size rows (POC `.chat-area`, POC_TO_APP_PLAN_UI.md §4.3/§6).
 *
 * **Following the live agent output is split in two, along the line of what can be done from an
 * effect.** Staying pinned while *existing* content grows — a streamed assistant message appends
 * into the row it already owns, a tool card's output tail grows in place, an image/mermaid/
 * highlighted block resolves late, an estimated row is replaced by its real measured height — has
 * to be corrected inside the virtualizer's own resize handling, before paint; that is exactly what
 * `anchorTo: "end"` does, so it is the library's job and none of this file's. Deciding *whether*
 * the view should be following at all is a user-intent question the library cannot answer, and
 * that is `timeline/bottom-anchor.ts` + `use-bottom-anchor.ts` (one boolean: only a gesture
 * detaches, only proximity to the bottom re-attaches).
 *
 * What is left here is three lines of wiring: follow the tail whenever the row set changes, pin on
 * the user's own new message, and render the jump-to-latest affordance while detached.
 *
 * Note that neither half needs the row *count* diffed across renders. The count-growth heuristic
 * this replaced could not see a streaming row grow (same count, more text — the reported "doesn't
 * follow live output"), and its cross-render tracking ref needed a cleanup that undid itself to
 * survive StrictMode's double-invoke. Re-asserting the bottom is idempotent, so both are gone.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowDown } from "lucide-react";
import { measureElement as measureElementDefault, useVirtualizer } from "@tanstack/react-virtual";
import type { SessionEntry } from "../../stores/session-store.js";
import { Button, EmptyState } from "@av-pi-studio/ui-library";
import { normalizeCwd } from "../sessions/workspace-grouping.js";
import { useHomeDir } from "../../hooks/use-home-dir.js";
import { useProviderAuthList } from "../../hooks/use-provider-auth-list.js";
import { useConnectionStore } from "../../lib/connection/connection-store.js";
import { useLayoutStore } from "../../stores/layout-store.js";
import { useSessionStore } from "../../stores/session-store.js";
import { useNotices, type Notice } from "../../stores/notice-store.js";
import { useUiStore } from "../../stores/ui-store.js";
import { AT_BOTTOM_THRESHOLD_PX, lastRowUserId } from "../../timeline/bottom-anchor.js";
import { estimateRowHeight } from "../../timeline/row-estimate.js";
import { stepPrompt, type PromptStep } from "../../timeline/prompt-step.js";
import {
  closeStack,
  customStackKey,
  isStackOpen,
  openStack,
  stackCustomRows,
  type CustomStackItem,
} from "../../timeline/custom-stacks.js";
import type { FoldInput } from "../../timeline/row-folding.js";
import type { CustomRow, TimelineRow, ToolRow } from "../../timeline/row-model.js";
import { groupToolRows } from "../../timeline/tool-grouping.js";
import { AskCard, AskMoreRow } from "../agent-ui/AskCard.js";
import {
  askEntryKey,
  layoutAskEntries,
  mergeAskEntries,
  type AskEntry,
} from "../agent-ui/ask-list.js";
import { mergeTimedLists, placeTimedItems, type TimedItem } from "../agent-ui/ask-placement.js";
import { useAgentUiPending, useAgentUiResolved } from "../agent-ui/agent-ui-store.js";
import { FigureCard } from "../figures/FigureCard.js";
import { toolFoldInput } from "../figures/figure-folding.js";
import { parseFigure } from "../figures/figure-details.js";
import { bindQuestionnaires, type QuestionnaireView } from "../questionnaire/binding.js";
import { useStoppedCalls } from "../questionnaire/draft-store.js";
import { AnsweredGroup } from "../questionnaire/AnsweredGroup.js";
import { QuestionnaireCard } from "../questionnaire/QuestionnaireCard.js";
import { shouldShowProviderOnboardingNudge } from "./onboarding-nudge.js";
import { AssistantRow } from "./rows/AssistantRow.js";
import { CustomStack } from "./rows/CustomStack.js";
import { ReasoningRow } from "./rows/ReasoningRow.js";
import { ToolCard } from "./rows/ToolCard.js";
import { UserRow } from "./rows/UserRow.js";
import { ErrorRow } from "./rows/ErrorRow.js";
import { SystemRow } from "./rows/SystemRow.js";
import { CompactionRow } from "./rows/CompactionRow.js";
import { CustomMessageRow, markupViewOf } from "./rows/CustomMessageRow.js";
import { createDeferredScroll } from "./deferred-scroll.js";
import { registerPromptNavigator } from "./prompt-navigator.js";
import { createScrollInput } from "./scroll-input.js";
import { NoticeRow } from "./rows/NoticeRow.js";
import { emptyTimelineView, type EmptyTimelineView } from "./timeline-empty.js";
import { useBottomAnchor } from "./use-bottom-anchor.js";
import { useOlderPages } from "./use-older-pages.js";
import { RowFoldsProvider, useRowFolds } from "./use-row-folds.js";
import { type ForkRowWiring, useForkAction } from "./use-fork-action.js";
import { type QueueRowWiring, useQueueRowActions } from "./use-queue-actions.js";
import styles from "./Timeline.module.css";

export interface TimelineProps {
  session: SessionEntry;
  owningPaneId: string | null;
  workspaceCwd: string;
}

/** What an unmeasured item that is not a timeline row (a dialog card, a notice, a stack) is assumed
 * to be high; rows have their own estimate (`timeline/row-estimate.ts`). The further a guess sits
 * from reality the further a restored conversation's first jump-to-bottom lands from the real bottom. */
const ESTIMATED_ROW_HEIGHT_PX = 160;

// Extension-UI dialogs (sprint-068/task-005, extended by task-006 for resolved-collapsed and
// task-007 for the past-four collapse) are never persisted `TimelineRow`s — they're composed into
// the virtualized list at render time as a discriminated union alongside it, so the virtualizer
// measures/scrolls them like any other row. `ask-placement.ts` decides *where*: chronologically
// among the rows, trailing only when no row is newer (they were unconditionally appended until a
// real-`pi` turn showed an answered dialog rendering below the reply that consumed it).
// `"ask-more"` is the § 06 "N more waiting" marker `layoutAskEntries` splices into the sequence —
// it carries no dialog identity of its own, so it gets a synthetic, always-unique key rather than
// `askEntryKey`. Extension notices (sprint-171/task-003) are composed in the same way, from
// `stores/notice-store.ts`, placed by their `createdAt` among the rows and the dialogs.
type ComposedItem =
  | { kind: "row"; row: TimelineRow }
  | { kind: "ask"; item: AskEntry; collapsed: boolean }
  | { kind: "ask-more"; count: number }
  | { kind: "notice"; notice: Notice }
  | CustomStackItem;

function composedItemKey(item: ComposedItem): string {
  if (item.kind === "ask") return `ask:${askEntryKey(item.item)}`;
  if (item.kind === "ask-more") return "ask-more";
  if (item.kind === "notice") return item.notice.id;
  if (item.kind === "custom-stack") return customStackKey(item);
  return item.row.id;
}

/** The tool, thinking and markup custom rows of the composed list as fold inputs (`timeline/row-folding.ts`).
 * `isNewest` is the composed list's last item: any row kind, dialog card or notice; a stack member is
 * newest only when the stack is that item and the member is its last. A custom row whose text is
 * prose never folds. */
function foldInputs(
  composed: readonly ComposedItem[],
  childrenByParent: ReadonlyMap<string, readonly ToolRow[]>,
): (FoldInput & { id: string })[] {
  const inputs: (FoldInput & { id: string })[] = [];
  const addTool = (row: ToolRow, isNewest: boolean): void => {
    // A figure row has no folded state and joins no group (`features/figures/`).
    const input = toolFoldInput(row, isNewest);
    if (input !== null) inputs.push(input);
    for (const child of childrenByParent.get(row.callId) ?? []) addTool(child, false);
  };
  composed.forEach((item, index) => {
    const isNewest = index === composed.length - 1;
    if (item.kind === "custom-stack") {
      item.members.forEach((member, i) => {
        if (markupViewOf(member).kind === "prose") return;
        inputs.push({
          id: member.id,
          kind: "custom",
          isNewest: isNewest && i === item.members.length - 1,
        });
      });
      return;
    }
    if (item.kind !== "row") return;
    const { row } = item;
    if (row.kind === "tool") {
      addTool(row, isNewest);
    } else if (row.kind === "reasoning") {
      inputs.push({ id: row.id, kind: "reasoning", streaming: row.streaming, isNewest });
    } else if (row.kind === "custom" && markupViewOf(row).kind !== "prose") {
      inputs.push({ id: row.id, kind: "custom", isNewest });
    }
  });
  return inputs;
}

const NO_STACKS_OPEN: ReadonlySet<string> = new Set();

/** The timeline-owned open state of the custom message stacks, and how a click changes it. */
interface StackWiring {
  open: ReadonlySet<string>;
  onToggle: (members: readonly CustomRow[], open: boolean) => void;
}

/** What a tool row needs to render as a questionnaire form (`features/questionnaire/`): the view of each
 * recognised `ask_user_question` call, and the focus rule the first owned dialog follows. */
interface QuestionnaireWiring {
  agentId: string | null;
  views: ReadonlyMap<string, QuestionnaireView>;
  autoFocusRequestId: string | null;
  sessionTitle: string;
}

function renderRow(
  row: TimelineRow,
  isLast: boolean,
  assetBase: string | null,
  owningPaneId: string | null | undefined,
  workspaceCwd: string | undefined,
  fork: ForkRowWiring,
  queue: QueueRowWiring,
  questionnaire: QuestionnaireWiring,
  childrenByParent: ReadonlyMap<string, readonly ToolRow[]>,
) {
  switch (row.kind) {
    case "user": {
      const ordinal = fork.ordinalByRowId.get(row.id);
      const forkButton =
        ordinal !== undefined
          ? {
              onFork: () => fork.onForkFromRow(ordinal),
              pending: fork.pendingOrdinal === ordinal,
              disabled: fork.busy && fork.pendingOrdinal !== ordinal,
            }
          : null;
      return (
        <UserRow
          row={row}
          connector={!isLast}
          fork={forkButton}
          queueActions={queue.actionsFor(row)}
        />
      );
    }
    case "assistant":
      return (
        <AssistantRow
          row={row}
          assetBase={assetBase}
          owningPaneId={owningPaneId}
          workspaceCwd={workspaceCwd}
          connector={!isLast}
        />
      );
    case "reasoning":
      return (
        <ReasoningRow
          row={row}
          owningPaneId={owningPaneId}
          workspaceCwd={workspaceCwd}
          connector={!isLast}
        />
      );
    case "tool": {
      const form = questionnaire.views.get(row.callId);
      if (form?.kind === "open" && questionnaire.agentId !== null) {
        return (
          <QuestionnaireCard
            agentId={questionnaire.agentId}
            row={row}
            view={form}
            connector={!isLast}
            autoFocus={
              form.pending[0] !== undefined &&
              form.pending[0].entry.requestId === questionnaire.autoFocusRequestId
            }
            sessionTitle={questionnaire.sessionTitle}
          />
        );
      }
      if (form?.kind === "answered" || form?.kind === "declined") {
        return <AnsweredGroup row={row} view={form} connector={!isLast} />;
      }
      const figure = parseFigure(row);
      if (figure !== null) {
        return (
          <FigureCard
            figure={figure}
            assetBase={assetBase}
            owningPaneId={owningPaneId}
            workspaceCwd={workspaceCwd}
            connector={!isLast}
          />
        );
      }
      return (
        <ToolCard
          row={row}
          assetBase={assetBase}
          owningPaneId={owningPaneId}
          workspaceCwd={workspaceCwd}
          connector={!isLast}
          children={childrenByParent.get(row.callId)}
          childrenByParent={childrenByParent}
          questionnaire={questionnaire}
        />
      );
    }
    case "error":
      return <ErrorRow row={row} connector={!isLast} />;
    case "system":
      return <SystemRow row={row} />;
    case "custom":
      return (
        <CustomMessageRow
          row={row}
          assetBase={assetBase}
          owningPaneId={owningPaneId}
          workspaceCwd={workspaceCwd}
          connector={!isLast}
        />
      );
    case "compaction":
      return (
        <CompactionRow
          row={row}
          assetBase={assetBase}
          owningPaneId={owningPaneId}
          workspaceCwd={workspaceCwd}
        />
      );
  }
}

function renderComposedItem(
  item: ComposedItem,
  isLast: boolean,
  assetBase: string | null,
  owningPaneId: string | null | undefined,
  workspaceCwd: string | undefined,
  onExpandMoreAsks: () => void,
  autoFocusRequestId: string | null,
  sessionTitle: string,
  fork: ForkRowWiring,
  queue: QueueRowWiring,
  questionnaire: QuestionnaireWiring,
  stacks: StackWiring,
  childrenByParent: ReadonlyMap<string, readonly ToolRow[]>,
) {
  if (item.kind === "ask")
    return (
      <AskCard
        item={item.item}
        collapsed={item.collapsed}
        connector={!isLast}
        autoFocus={item.item.kind === "pending" && item.item.entry.requestId === autoFocusRequestId}
        sessionTitle={sessionTitle}
      />
    );
  if (item.kind === "ask-more")
    return <AskMoreRow count={item.count} connector={!isLast} onExpand={onExpandMoreAsks} />;
  if (item.kind === "notice") return <NoticeRow notice={item.notice} connector={!isLast} />;
  if (item.kind === "custom-stack")
    return (
      <CustomStack
        members={item.members}
        open={isStackOpen(stacks.open, item.members)}
        onToggle={(open) => stacks.onToggle(item.members, open)}
        assetBase={assetBase}
        owningPaneId={owningPaneId}
        workspaceCwd={workspaceCwd}
        connector={!isLast}
      />
    );
  return renderRow(
    item.row,
    isLast,
    assetBase,
    owningPaneId,
    workspaceCwd,
    fork,
    queue,
    questionnaire,
    childrenByParent,
  );
}

function renderEmpty(view: EmptyTimelineView, openSettings: () => void) {
  switch (view) {
    case "loading":
      return (
        <div className={styles.empty} role="status">
          Loading conversation…
        </div>
      );
    case "nudge":
      return (
        <EmptyState className={styles.nudge}>
          <span>No messages yet — connect a model provider to get started.</span>
          <Button size="xs" variant="secondary" onClick={() => openSettings()}>
            Connect a model provider
          </Button>
        </EmptyState>
      );
    case "empty":
      return <div className={styles.empty}>No messages yet — say something to start.</div>;
    case "none":
      return null;
  }
}

export function Timeline({ session, owningPaneId, workspaceCwd }: TimelineProps) {
  const rows = session.timeline.rows;
  const running = session.status === "running";
  const homeDir = useHomeDir();
  const assetBase = normalizeCwd(session.cwd, homeDir);
  const scrollRef = useRef<HTMLDivElement>(null);
  const fork = useForkAction(session);
  const queue = useQueueRowActions(session);

  // Extension-UI dialogs for THIS pane's own session/agent only (task-005's "cards render only
  // for the session the pane is showing" — a background session's dialog is invisible until that
  // session is opened, per this sprint's accepted intermediate state). Pending and resolved
  // (collapsed-in-place, task-006) are merged into one ordered list by `mergeAskEntries`, which
  // keeps a card's slot stable across that transition; `layoutAskEntries` (task-007) then applies
  // the § 06 "past four" limit and splices in the "N more waiting" marker. `expandedAsks` is
  // per-pane UI-only state (never persisted, never SDK-derived) — `TabPanelHost` keeps each pane's
  // `Timeline` mounted for the life of its tab, so this naturally resets only when the tab itself
  // is closed and recreated, never on an unrelated re-render. `useAgentUiPending`/
  // `useAgentUiResolved` already return an empty, stable array with no `session.agentId`
  // (deferred-draft chat) or no capability, so no extra gating is needed here.
  const pendingAsks = useAgentUiPending(session.agentId ?? "");
  const resolvedAsks = useAgentUiResolved(session.agentId ?? "");
  const [expandedAsks, setExpandedAsks] = useState(false);
  // § 07 initial focus — "Active session only, first pending card only" — gated on BOTH halves of
  // "a background session or pane never steals focus": the globally active sidebar session, AND
  // this pane being the one that currently owns keystrokes (a pane can show the active session
  // while some *other* pane holds focus — e.g. the user clicked into a terminal). `pendingAsks` is
  // already sorted oldest-first (`pendingForAgent`'s own comparator), so index 0 is exactly the
  // "first pending card" — no re-deriving order here.
  const isActiveSession = useSessionStore((s) => s.activeSessionId === session.id);
  const isFocusedPane = useLayoutStore(
    (s) => s.layouts[workspaceCwd]?.focusedPaneId === owningPaneId,
  );
  const autoFocusRequestId =
    isActiveSession && isFocusedPane ? (pendingAsks[0]?.requestId ?? null) : null;
  const notices = useNotices(session.agentId);
  // Questionnaire forms (`features/questionnaire/`): a recognised running `ask_user_question` renders
  // as one form, and the dialogs it owns leave the ask layout. A call whose Submit stopped in this
  // window is released: its form shows the reason and what is left of its dialogs are ordinary cards.
  const stoppedCalls = useStoppedCalls(session.agentId);
  const questionnaires = useMemo(
    () => bindQuestionnaires(rows, pendingAsks, resolvedAsks, stoppedCalls, running),
    [rows, pendingAsks, resolvedAsks, stoppedCalls, running],
  );
  const grouped = useMemo(() => groupToolRows(rows), [rows]);
  const composed: ComposedItem[] = useMemo(() => {
    const { owned } = questionnaires;
    const askLayout = layoutAskEntries(
      mergeAskEntries(
        owned.size === 0 ? pendingAsks : pendingAsks.filter((e) => !owned.has(e.requestId)),
        owned.size === 0 ? resolvedAsks : resolvedAsks.filter((e) => !owned.has(e.requestId)),
      ),
      expandedAsks,
    );
    const asks = askLayout.map((layoutItem): TimedItem<ComposedItem> => {
      if (layoutItem.kind === "more")
        return { kind: "glued", value: { kind: "ask-more", count: layoutItem.count } };
      return {
        kind: "timed",
        at: layoutItem.item.entry.createdAt,
        value: { kind: "ask", item: layoutItem.item, collapsed: layoutItem.collapsed },
      };
    });
    const timedNotices = notices.map(
      (notice): TimedItem<ComposedItem> => ({
        kind: "timed",
        at: notice.createdAt,
        value: { kind: "notice", notice },
      }),
    );
    return stackCustomRows<ComposedItem>(
      placeTimedItems<ComposedItem>(grouped.rows, mergeTimedLists(asks, timedNotices), (row) => ({
        kind: "row",
        row,
      })),
    );
  }, [grouped, pendingAsks, resolvedAsks, questionnaires, expandedAsks, notices]);

  // Onboarding nudge (sprint-065/task-006): the empty-timeline slot doubles as the "you have no
  // model provider configured" affordance. Mirrors `ConnectionBar`'s own capability check — see
  // its comment for why `serverInfo` (a tracked field) is read reactively here instead of the
  // imperative `client.hasProviderAuthCapability()`.
  const connectionOpen = useConnectionStore((s) => s.status === "open");
  const serverInfo = useConnectionStore((s) => s.serverInfo);
  const providerAuthCapable = Boolean(serverInfo?.features?.["providerAuth"]);
  const openSettings = useUiStore((s) => s.openSettings);
  // Gated on capability so a daemon without the feature never sees this RPC issued from this
  // path; gated on `rows.length === 0` because that is the only state this nudge can ever show
  // in, keeping the query idle for the rest of a conversation's lifetime.
  const { data: providersForNudge } = useProviderAuthList(
    rows.length === 0 && connectionOpen && providerAuthCapable,
  );
  const showOnboardingNudge = shouldShowProviderOnboardingNudge(
    providerAuthCapable,
    providersForNudge,
  );

  // The reader's input on the scroller, tracked once (`scroll-input.ts`) for the two that ask whose
  // scroll a scroll is. Scroll corrections wait for the user's scroll to end (`deferred-scroll.ts`):
  // Safari shows a `scrollTop` write a frame apart from the moved rows, which flashed the whole timeline.
  const [scrollInput] = useState(createScrollInput);
  const [deferredScroll] = useState(() => createDeferredScroll(scrollInput));
  useEffect(() => {
    const el = scrollRef.current;
    return el ? scrollInput.observe(el) : undefined;
  }, [scrollInput]);
  // Both stable while the row set is: the virtualizer rebuilds every measurement from the first row
  // when `getItemKey` changes identity, and asks `estimateSize` for each row nobody measured yet.
  const getItemKey = useCallback(
    (index: number) => {
      const item = composed[index];
      return item ? composedItemKey(item) : index;
    },
    [composed],
  );
  const estimateSize = useMemo(() => {
    // The width is read once per row set, on the first estimate, not once per row.
    let width: number | undefined;
    return (index: number): number => {
      const item = composed[index];
      if (item?.kind !== "row") return ESTIMATED_ROW_HEIGHT_PX;
      width ??= scrollRef.current?.clientWidth ?? 0;
      return estimateRowHeight(item.row, width);
    };
  }, [composed]);
  const virtualizer = useVirtualizer({
    count: composed.length,
    getScrollElement: () => scrollRef.current,
    estimateSize,
    overscan: 8,
    observeElementOffset: deferredScroll.observeElementOffset,
    scrollToFn: deferredScroll.scrollToFn,
    getItemKey,
    // `TabPanelHost` keeps inactive chat tabs mounted under `display:none` rather than
    // unmounting them (so switching tabs preserves scroll position — see its own doc comment).
    // But a `display:none` ancestor collapses every row to a 0×0 border box, and the default
    // `measureElement` would cache that bogus 0 height — shrinking `.inner`'s total height to
    // ~0 and permanently clamping the scroll container's `scrollTop` to 0 in the process, which
    // survives the tab becoming visible again (the browser never un-clamps a scroll offset just
    // because content grows back). Skip the measurement while hidden and keep whatever size is
    // already cached (or the `estimateSize` default on first mount) instead.
    measureElement: (element, entry, instance) => {
      if ((element as HTMLElement).offsetParent !== null)
        return measureElementDefault(element, entry, instance);
      const index = instance.indexFromElement(element);
      const key = instance.options.getItemKey(index);
      return instance.itemSizeCache.get(key) ?? instance.options.estimateSize(index);
    },
    // Keeps the view pinned to the bottom through every change that is NOT a new row: streamed
    // text appended into the assistant row that already exists, a tool card's growing output
    // tail, a late image/mermaid/highlight resolve, and — the one that made restored
    // conversations open mid-history — an estimated height being replaced by its real measured
    // one. All of those must be compensated inside `resizeItem`, before paint; an effect only
    // ever sees them after the fact, which is why this cannot be app code.
    anchorTo: "end",
    // Same number the controller detaches/re-attaches on, so "at the end" means one thing here.
    scrollEndThreshold: AT_BOTTOM_THRESHOLD_PX,
    // Row positions and the inner height are written to the DOM inside the resize callback, before
    // paint, instead of through a React render a frame later: a row that animates its height (a
    // folding card) moves every row below it in the same frame, with no gap or overlap.
    directDomUpdates: true,
  });

  const { pinned, followTail, pinToBottom, leaveTail } = useBottomAnchor(
    virtualizer,
    scrollRef,
    scrollInput,
  );
  const olderPages = useOlderPages(session.id, scrollRef, deferredScroll.scrollTop);
  const innerRef = useCallback(
    (node: HTMLDivElement | null) => {
      virtualizer.containerRef(node);
      deferredScroll.setInner(node);
    },
    [virtualizer, deferredScroll],
  );

  // Fold state of the tool, thinking and markup rows (`use-row-folds.ts`), held here so a virtualised
  // row that unmounts and mounts again comes back as it was: rows that stop being newest fold only
  // while the view is pinned to the bottom, a tool call that appears at the tail is held to its header
  // while a burst lasts (never the rows a restored conversation loads with), and the reader's own
  // click wins over both.
  const foldRows = useMemo(
    () => foldInputs(composed, grouped.childrenByParent),
    [composed, grouped.childrenByParent],
  );
  const rowFolds = useRowFolds(foldRows, pinned, session.timeline.loaded);
  // Stack open state (`timeline/custom-stacks.ts`): member ids, owned here for the same reason. Nothing
  // closes a stack but a click on it, so scrolling up and older pages never change it.
  const [openStacks, setOpenStacks] = useState<ReadonlySet<string>>(NO_STACKS_OPEN);
  const toggleStack = (members: readonly CustomRow[], open: boolean): void =>
    setOpenStacks((current) => (open ? openStack(current, members) : closeStack(current, members)));
  // A trailing user row is the user's own brand-new message (`Composer`'s optimistic echo): always
  // pull back to it, even from a detached state.
  const trailingUserRowId = lastRowUserId(rows);

  useEffect(() => {
    followTail();
  }, [composed.length, followTail]);

  useEffect(() => {
    if (trailingUserRowId !== null) pinToBottom();
  }, [trailingUserRowId, pinToBottom]);

  // Alt+↑ / Alt+↓ (`hooks/use-shortcuts.ts`): the view goes to the previous or next message the user
  // sent, and past the last one to the end. The reader asked for it, so it leaves the tail like a
  // wheel would and is written at once. Registered once per chat: the rows are read when a key comes.
  const composedRef = useRef(composed);
  useEffect(() => {
    composedRef.current = composed;
  }, [composed]);
  useEffect(() => {
    return registerPromptNavigator(session.id, (step: PromptStep) => {
      const promptIndexes: number[] = [];
      composedRef.current.forEach((item, index) => {
        if (item.kind === "row" && item.row.kind === "user") promptIndexes.push(index);
      });
      const starts = promptIndexes.map((index) => virtualizer.measurementsCache[index]?.start ?? 0);
      const target = stepPrompt(starts, virtualizer.scrollOffset ?? 0, step);
      if (target === null) return;
      if (target === "end") {
        pinToBottom();
        return;
      }
      leaveTail();
      deferredScroll.jump(() =>
        virtualizer.scrollToIndex(promptIndexes[target] ?? 0, { align: "start" }),
      );
    });
  }, [session.id, virtualizer, pinToBottom, leaveTail, deferredScroll]);

  return (
    <div className={styles.root}>
      {/* One scroller for both states, never a conditional element: swapping it out would detach
          and re-attach the virtualizer (and its listeners) on the first message of a chat. */}
      <div className={styles.viewport} ref={scrollRef}>
        {composed.length === 0 ? (
          renderEmpty(
            emptyTimelineView({
              hasHistory: session.hasHistory,
              loaded: session.timeline.loaded,
              running,
              showNudge: showOnboardingNudge,
            }),
            openSettings,
          )
        ) : (
          <div className={styles.inner} ref={innerRef}>
            <RowFoldsProvider value={rowFolds}>
              {virtualizer.getVirtualItems().map((virtualRow) => {
                const item = composed[virtualRow.index];
                if (!item) return null;
                return (
                  <div
                    key={virtualRow.key}
                    ref={virtualizer.measureElement}
                    data-index={virtualRow.index}
                    className={styles.rowWrap}
                  >
                    {renderComposedItem(
                      item,
                      virtualRow.index === composed.length - 1,
                      assetBase,
                      owningPaneId,
                      workspaceCwd,
                      () => setExpandedAsks(true),
                      autoFocusRequestId,
                      session.title,
                      fork,
                      queue,
                      {
                        agentId: session.agentId,
                        views: questionnaires.byCallId,
                        autoFocusRequestId,
                        sessionTitle: session.title,
                      },
                      { open: openStacks, onToggle: toggleStack },
                      grouped.childrenByParent,
                    )}
                  </div>
                );
              })}
            </RowFoldsProvider>
          </div>
        )}
      </div>
      {/* Over the scroller, not in its flow: a row that appears and goes above the first one would
          move everything under it. Nothing shows when there is nothing older or nothing pending. */}
      {olderPages.status === "loading" && (
        <div className={styles.olderStatus} role="status">
          Loading earlier messages…
        </div>
      )}
      {olderPages.status === "failed" && (
        <div className={styles.olderStatus} role="status">
          <span>Couldn't load earlier messages.</span>
          <button type="button" className={styles.olderRetry} onClick={olderPages.retry}>
            Retry
          </button>
        </div>
      )}
      {!pinned && composed.length > 0 && (
        <button
          type="button"
          className={styles.jumpToLatest}
          onClick={pinToBottom}
          title="Jump to latest"
          aria-label="Jump to latest"
        >
          <ArrowDown size={16} aria-hidden="true" />
        </button>
      )}
    </div>
  );
}
