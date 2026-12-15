# Task 001 — Shake text helpers (port of omp `shake-text.ts`)

- **Sprint:** sprints/sprint-190-context-shake-engine
- **Status:** done            # backlog | in_progress | blocked | done — MUST match the folder the file is in
- **Type:** feature
- **Area:** server / agent providers / built-in extensions (pure)
- **Priority:** P1
- **Estimated size:** S
- **Depends on:** none

## Goal
Pure text helpers that find large fenced/XML blocks in message text, structurally compact a long text,
and format shake placeholders and footers with omp's exact wording.

## Context / why
Both the daemon (manual shake) and the built-in Pi extension (automatic shake) run the same planner, so
the helpers must be self-contained Pi-loadable modules: Node built-ins and relative imports only, no
workspace packages, no `@av-pi-studio/*`. Wording must match omp so a model reads placeholders the same
in either tool.

## Scope references
- `swe/features/context-shake.md` § Planner (block ranges, structural compaction rule, placeholder
  wording), § Ground truth (built-in extensions are self-contained), § TODO(verify) T5
- omp source (MIT, © Mario Zechner, Can Bölük, Stencil Labs): `packages/utils/src/shake-text.ts`,
  `packages/agent/src/compaction/shake.ts` (header and helpers) at https://github.com/can1357/oh-my-pi
- New: `packages/server/src/agent/providers/pi/builtin-extensions/shake/text.ts` (+ `text.test.ts`)

## What to build
- First, read omp `shake.ts` in full and `shake-text.ts` (T5). Record in the spec's § TODO(verify) T5
  what the full read changed (size of the port, anything the spec misses).
- `blockRanges(text, minTokens, estimate)` → `{start, end, kind: "fence" | "xml", tokens}[]`: fenced
  (```` ``` ```` / `~~~`) and column-zero XML blocks at or above `minTokens`.
- `compactStructurally(text, estimate)` → `{text, savedTokens} | null`: head lines, tail lines and
  anchor lines (error, diff, heading, declaration) plus a footer; `null` unless it saves ≥ 35 % and
  ≥ 48 tokens.
- Formatters: `shakenPlaceholder(tokens, spillPath, region)`, `compactedFooter(lines, tokens, spillPath, region)`,
  `collapsedNote(count, toolName, spillPath, region)` producing exactly:
  `[shaken ~1234 tokens — recover: <path> (region 3)]`,
  `[… 412 lines compacted (~5120 tokens) — recover: <path> (region 4)]`,
  `[collapsed 1 tool call (write) — recover: <path> (region 5)]`.
- `isShakePlaceholder(text)` for the "never re-shake" rule.
- A MIT attribution header naming omp's authors in each ported file.

## Out of scope
Region collection, scoring, planning (task-002, task-003); file I/O.

## Acceptance criteria
- [ ] Unit tests cover fence and XML detection (nested, unterminated, indented XML ignored), the
      35 % / 48-token gate, anchor lines kept, and the three placeholder strings byte for byte.
- [ ] `isShakePlaceholder` recognises all three forms and nothing else in a sample transcript.
- [ ] The module imports only `node:` built-ins and relative files (a test greps its imports).

## Test / verification plan
- `npx vitest run packages/server/src/agent/providers/pi/builtin-extensions/shake`
- `npm run build:server`; `npx oxlint` and `npx oxfmt --check` on the changed files.

## Notes
Token estimate: chars/4 like Pi's `estimateTokens`; take the estimator as a parameter so tests pass a
fixed one.
