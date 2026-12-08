# Task 001 — Protocol and daemon: `svg_diagram_markdown` and its instruction

- **Sprint:** sprints/sprint-173-svg-diagrams
- **Status:** backlog
- **Type:** feature
- **Area:** packages/protocol, packages/server
- **Priority:** P1
- **Estimated size:** S
- **Depends on:** none

## Goal
A session created by a client that advertises `svg_diagram_markdown` gets a short SVG instruction in its
system prompt, after the mermaid one.

## Context / why
Mirror of the mermaid instruction half (`mermaid-diagram-rendering.md` § Agent instruction). Without the
instruction the agent does not know it may draw, which palette names to use, or when to prefer Mermaid.

## Scope references
- `swe/features/svg-diagram-rendering.md` § Capability flag, § Agent instruction, § Palette
- `packages/protocol/src/client-capabilities.ts` (+ `.test.ts`)
- `packages/server/src/agent/mermaid-diagram-instructions.ts`, `compose-system-prompt.ts`
- `packages/server/src/agent/create-run.test.ts` (mermaid cases near line 241),
  `packages/server/src/daemon/bootstrap.test.ts` (mermaid case near line 611)

## What to build
- `CLIENT_CAPS.svg_diagram_markdown` with a doc comment like mermaid's.
- `packages/server/src/agent/svg-diagram-instructions.ts`: `SVG_DIAGRAM_INSTRUCTIONS` meeting every content
  requirement of the spec (prefer Mermaid; viewBox ≤ 1000 wide, 1 unit ≈ 1 px, font-size 14; colours only via
  `currentColor` and the palette names `--fg --muted --border --surface --accent --success --warning --error
  --c1…--c6`; no background; static and self-contained; generic font families). At most ~10 lines. Header
  comment naming the spawn-time asymmetry, as mermaid's.
- `CAPABILITY_INSTRUCTIONS` gains the pair after mermaid; its order comment updated.
- Docs: `packages/protocol/AGENTS.md` and `packages/server/AGENTS.md` where the mermaid flag and instruction are
  listed.

## Out of scope
Advertising the flag in the workbench (task-003).

## Acceptance criteria
- [ ] `client-capabilities.test.ts` covers the flag.
- [ ] `create-run.test.ts`: SVG alone; all four in order image, file-link, mermaid, SVG; with and without a caller
      prompt.
- [ ] `bootstrap.test.ts`: the hello → session → create chain persists the SVG instruction.

## Test / verification plan
- `npx vitest run packages/protocol/src/client-capabilities.test.ts packages/server/src/agent/create-run.test.ts packages/server/src/daemon/bootstrap.test.ts`
- `npm run build:protocol && npm run build:server`; scoped `npx oxfmt` and `npx oxlint`.
