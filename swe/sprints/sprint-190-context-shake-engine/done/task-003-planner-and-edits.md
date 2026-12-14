# Task 003 — Planner, presets and `context_edit` drafts

- **Sprint:** sprints/sprint-190-context-shake-engine
- **Status:** done            # backlog | in_progress | blocked | done — MUST match the folder the file is in
- **Type:** feature
- **Area:** server / agent providers / built-in extensions (pure)
- **Priority:** P1
- **Estimated size:** M
- **Depends on:** task-002

## Goal
`planShake(entries, preset, estimate, {spillPath})` returns the regions to elide, compact or collapse,
the `context_edit` drafts that apply them, and the token totals.

## Context / why
One pure function serves both manual shake (daemon) and automatic shake (extension). Edits must be
cumulative per entry because Pi keeps only the latest `context_edit` per target.

## Scope references
- `swe/features/context-shake.md` § Planner step 3 and the replacement-mechanics table, D6 (manual
  preset), § Automatic maintenance (target = recovery band), § Ground truth (omp presets)
- omp `shake.ts` (`DEFAULT_SHAKE_CONFIG`, `AGGRESSIVE_SHAKE_CONFIG`, progressive plan)
- New: `packages/server/src/agent/providers/pi/builtin-extensions/shake/plan.ts`,
  `shake/presets.ts`, `shake/index.ts` (+ tests)

## What to build
- Presets as constants: `MANUAL_PRESET` (omp aggressive: protect 4,000, no minimum saving) and
  `AUTO_PRESET` (omp default: protect 16,000, minimum saving 4,000, fences ≥ 400 tokens).
- Plan in ascending score order: dead weight elided first; otherwise compact structurally when
  task-001 accepts it, else elide; oversized exchanges collapsed (call `arguments` → `{}`, result →
  collapse note). Without `targetTokens`: compact at most the top 30 % of non-dead-weight regions and
  elide the rest. With `targetTokens`: stop once the estimate reaches it.
- Region numbers start at 1 per plan; every placeholder names `spillPath` and its region number.
- Output: `{items: {region, label, text}[] (originals for the spill file), drafts: {type:"context_edit",
  targetId, replacement:{content}}[], tokensBefore, tokensAfter, savedTokens}`. One draft per entry,
  holding all of that entry's replacements on top of its current projected content; image blocks kept.
- Empty plan when nothing is eligible or savings are under the preset minimum.

## Out of scope
Writing the spill file (task-004) and appending edits (sprint-191 / sprint-192).

## Acceptance criteria
- [ ] On the task-002 fixture, the manual preset elides dead weight, compacts or elides the rest, and
      `tokensAfter < tokensBefore`; the automatic preset with a target stops at the target.
- [ ] A message with two regions gets one draft containing both replacements; an entry already edited
      by an earlier shake keeps that edit's replacements.
- [ ] Collapse writes two drafts (assistant `toolCall.arguments` = `{}`, tool result = note) and keeps
      the `toolCallId` pairing.
- [ ] Applying the drafts with Pi's `buildSessionProjection` (SDK, temp session file) gives a context
      whose tool calls still pair with their results.
- [ ] Below the minimum saving the plan is empty.

## Test / verification plan
- `npx vitest run packages/server/src/agent/providers/pi/builtin-extensions/shake`
- `npm run build:server`; lint/fmt on changed files.
