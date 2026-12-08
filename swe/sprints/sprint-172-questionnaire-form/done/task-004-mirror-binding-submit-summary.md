# Task 004 — Workbench: the mirror, binding and submit logic (pure) — Summary

- **Sprint:** sprints/sprint-172-questionnaire-form
- **Completed:** 2026-12-08
- **Status:** done

## What was implemented
The pure half of the questionnaire form in `packages/workbench/src/features/questionnaire/`: the mirror of rpiv-ask-user-question 2.16.0's RPC walker, the binding of calls and dialogs, the draft, and the Submit sequence (pure state machine plus a thin runner over an injected environment). No React, no store.

Decisions beyond the spec's pseudocode (all fail closed):
- A call row without a usable `timestamp` never owns a dialog; a pending dialog with `timeoutMs` is never owned (resolved entries carry no deadline, so a timed dialog that later resolves can become owned: unavoidable with the SDK's entry shape).
- A dialog matching two questions/steps of one call is ambiguous and not owned by it.
- `unrecognised` **and** `generic` calls give their dialogs back to the ask list (spec § Recognition: "render exactly as today"); `open`, `answered`, `declined` keep them owned, including after the call finished.
- `answersFromDetails` also cross-checks `question` text and kind against `multiSelect`; `detailsCut` is tolerated only on `/answers/N/{answer,question,preview,notes}` (answer cut → `cut: true`, preview cut → `previewCut: true`); any other cut (e.g. `/answers`) → `null`.
- `sentBefore` with nothing pending: after a resolved multi-select or own-step dialog, question + 1; after a resolved single-select "choose" step, question + 1 only when this window's retained `answer.value` is a non-sentinel line, otherwise the question still counts as open (conservative; it is a transient of milliseconds).
- `isRecovered` and `mergeAskEntries` are reused from `agent-ui/ask-list.ts` (read-only import).
- A local `isRecord` guard lives in `rpiv-walker.ts` (the workbench has no shared type-guard module; `timeline/tool-arguments.ts` has its own private one). Single use inside the mirror.

## Files created / changed
| File | Change |
|---|---|
| packages/workbench/src/features/questionnaire/rpiv-walker.ts | The mirror (header names the rpiv files; re-check on a bump) |
| packages/workbench/src/features/questionnaire/binding.ts | `bindQuestionnaires` |
| packages/workbench/src/features/questionnaire/submit.ts | Submit state machine + `runSubmit` |
| packages/workbench/src/features/questionnaire/draft.ts | Draft type, updates, `isComplete`, `draftAnswer` |
| packages/workbench/src/features/questionnaire/ask-fixtures.ts | Test fixtures: literal copies of rpiv's dialogs for the owner's three questions + header-less (tests only) |
| packages/workbench/src/features/questionnaire/{rpiv-walker,binding,submit,draft}.test.ts | 83 tests |
| packages/workbench/AGENTS.md | `questionnaire/` entry in the source layout |

## Exported API (for task 005/006)
All paths under `features/questionnaire/`. `AgentUiResponse` is from `@av-pi-studio/protocol`; entries from `@av-pi-studio/client`.

**rpiv-walker.ts**
```ts
const ASK_TOOL_NAME = "ask_user_question";
type Step = "choose" | "own";                       // multi-select has only "choose"
interface QuestionOption { label; description; preview?: string; previewCut: boolean }   // readonly fields
interface Question { question: string; header: string /* "" = none */; options: readonly QuestionOption[]; multiSelect: boolean }
interface DialogPosition { questionIndex: number; step: Step }
interface DialogLike { method: string; payload: Readonly<Record<string, unknown>> }
interface ExpectedDialog { method: "select"|"input"; titlePrefix: string; optionLines?: readonly string[] }
type Answer =
  | { kind: "option"; label: string; preview?: string; previewCut?: boolean }
  | { kind: "custom"; text: string; cut?: boolean }
  | { kind: "multi"; labels: readonly string[]; text: string /* "" = none */; cut?: boolean };
type QuestionnaireOutcome = { declined: true } | { declined: false; answers: readonly (Answer | null)[] };  // null = unanswered
normalize(text: string): string
dialogOrder(position: DialogPosition): number
parseQuestionnaire(tool: ToolCallDetail): readonly Question[] | null
optionLine(option: {label; description}, index: number): string
expectedDialog(q: Question, step: Step): ExpectedDialog | null
matchDialog(questions: readonly Question[], dialog: DialogLike): DialogPosition | null
encodeMulti(checked: readonly number[], own: string): string
responseFor(draft: QuestionDraft, q: Question, dialog: DialogLike, step: Step): AgentUiResponse | null
answersFromDetails(details: unknown, questions: readonly Question[], detailsCut?: readonly ArgumentsCut[]): QuestionnaireOutcome | null
```
**binding.ts**
```ts
interface OwnedPending extends DialogPosition { readonly entry: AgentUiPendingEntry }
type QuestionnaireView =
  | { kind: "open"; questions; current: number; sentBefore: number; pending: readonly OwnedPending[]; recovered: boolean }
  | { kind: "answered"; questions; answers: readonly (Answer | null)[] }
  | { kind: "declined"; questions }
  | { kind: "unrecognised" } | { kind: "generic" };
interface QuestionnaireBinding { byCallId: ReadonlyMap<string, QuestionnaireView>; owned: ReadonlySet<string> }
bindQuestionnaires(rows: readonly TimelineRow[], pending: readonly AgentUiPendingEntry[], resolved: readonly AgentUiResolvedEntry[]): QuestionnaireBinding
```
`byCallId` holds only rows whose arguments parse; other `ask_user_question` rows are absent (render as ordinary tool rows). `pending` is oldest-first, strictly in question/step order (the spec's `pendingByStep` is this array; find by `questionIndex`+`step`). `sentBefore` is the number of leading questions already sent (locked "Sent" chip); `sentBefore === questions.length` = all sent, call about to finish; `current = min(sentBefore, n-1)`. `pending: []` = "Waiting for the extension…". "Another window answered" while not submitting = `sentBefore` grows without this window sending.

**draft.ts**
```ts
interface SingleDraft { multi: false; option: number | null; own: string }
interface MultiDraft  { multi: true; checked: readonly number[] /* ascending, unique */; own: string }
type QuestionDraft = SingleDraft | MultiDraft;  type Draft = readonly QuestionDraft[];
emptyQuestionDraft(q): QuestionDraft;  emptyDraft(questions): Draft;  isBlank(text): boolean
chooseOption(d: SingleDraft, i): SingleDraft;  chooseOwn(d: SingleDraft): SingleDraft;  toggleChecked(d: MultiDraft, i): MultiDraft
typeOwn(d: QuestionDraft, text): QuestionDraft            // non-blank text on a single-select clears the option
isComplete(q: Question, d: QuestionDraft): boolean;  isDraftComplete(questions, draft): boolean   // Submit enabled
draftAnswer(q: Question, d: QuestionDraft): Answer | null  // Review / tab chip, same shape as a finished answer
```
**submit.ts**
```ts
const DIALOG_WAIT_MS = 10_000;
type SubmitStopReason = "stopped_asking" | "respond_failed" | "answered_elsewhere";
stopMessage(reason): string          // "The extension stopped asking." / "Could not send the answer. It may have been answered in another window." / "Answered in another window."
type SubmitCursor = DialogPosition;
type SubmitAction = { kind: "send"; requestId: string; response: AgentUiResponse } | { kind: "wait" } | { kind: "stop"; reason: SubmitStopReason };
interface SubmitInput { questions; draft; cursor; pending: readonly OwnedPending[]; waitedMs: number; waitLimitMs?: number }
nextSubmitAction(input: SubmitInput): SubmitAction
nextCursor(questions, draft, cursor): SubmitCursor | null     // null after the last answer
type SubmitOutcome = { kind: "sent" } | { kind: "stopped"; reason: SubmitStopReason };
interface SubmitEnv {
  pending(): readonly OwnedPending[] | null;                  // view.pending now; null if the call is no longer an open form
  respond(requestId: string, response: AgentUiResponse): Promise<boolean>;   // respondToUi → ok
  changed(ms: number): Promise<void>;                         // next dialog change or ms, whichever first
  now(): number;
  onCursor?(cursor: SubmitCursor): void;                      // "Sending answers… (k of n)": k = cursor.questionIndex + 1
}
runSubmit(env: SubmitEnv, questions, draft: Draft, from = 0, waitLimitMs = DIALOG_WAIT_MS): Promise<SubmitOutcome>   // throws if the draft from `from` is incomplete
```
Decline (not in this module): `respondToUi(view.pending[0].entry.requestId, { cancelled: true })`. `from` = `view.sentBefore` when the form was opened mid-submit.

## How it satisfies the scope
Each pseudocode block of the spec maps to one function (parse/expected/response/encode/answers → `rpiv-walker.ts`; recognition/ownership/states → `binding.ts`; submit/stop → `submit.ts`). All fail-closed cases are decided here and tested: two running calls, out-of-order dialogs, unmatched/drifted dialogs, cut options (parse → null), details that do not parse.

## Build & test results
- `npx vitest run packages/workbench/src/features/questionnaire`: 4 files, 83 tests passed.
- `npm run build:workbench`: built, `check-dist: ok` (includes `tsc -b`).
- Tests are excluded from the workbench `tsc` project, so I typechecked them with a throwaway tsconfig (`tsc -p`, `src/features/questionnaire/*.ts`): no errors; the temp file was deleted.
- `npx oxfmt` and `npx oxlint` on `src/features/questionnaire/*.ts`: clean.

## Acceptance criteria
- [x] `rpiv-walker.test.ts`: header-less question; CRLF normalised; cut preview accepted, cut option rejected; select matched with a localised sentinel (and localised multi instructions); responses for option, own text (number-like, label-equal, with `;`), multi (none, some, text only), plus a round trip through a copy of rpiv's multi-select reply parser; `answersFromDetails` for each answer kind, declined, partial, malformed → null, and `detailsCut` — vitest.
- [x] `binding.test.ts`: ownership; two running calls → unrecognised; out-of-order dialog → unrecognised; reload mid-submit → `current`/`sentBefore`/`recovered`; finished call with/without `details` — vitest.
- [x] `submit.test.ts`: full sequence (the owner's three questions, own text via sentinel then input); stop on timeout; stop on failed respond; another window — vitest.
- [x] `draft.test.ts` (extra): completeness and updates.

## Follow-ups / TODO(verify)
- Fixtures are derived from rpiv 2.16.0's source (`rpc-fallback.ts`), not from task 002's `ask-script.test.ts` (it did not exist yet); when it lands, check its dialog sequences equal `ask-fixtures.ts`.
- Spec edits wanted (not made, per rules): § Recognition pseudocode should say that `generic` releases its dialogs and that a dialog with `timeoutMs` / a row without a timestamp is never owned; the view fields are `pending` (array) instead of `pendingByStep`.
- `respond_failed`'s text is mine ("Could not send the answer. It may have been answered in another window."); the spec's "Answered in another window." is `answered_elsewhere`. Adjust in task 005 if the owner wants one string.
