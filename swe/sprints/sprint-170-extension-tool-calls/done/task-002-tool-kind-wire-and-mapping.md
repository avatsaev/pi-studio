# Task 002 — The `tool` kind on the wire; built-in names narrowed

- **Sprint:** sprints/sprint-170-extension-tool-calls
- **Status:** done (server part done; other halves pending)
- **Type:** feature
- **Area:** packages/protocol, packages/server, packages/workbench (tables only), packages/cli
- **Priority:** P1
- **Estimated size:** M
- **Depends on:** task-001

## Goal
Extension tools reach clients as `{kind: "tool", name, arguments, argumentsCut, output, images, imagesOmitted}`,
only Pi's own tool names map to built-in kinds, and `fetch`/`task` are gone.

## Context / why
`mapToolCall` turns every unknown name into `task` with no arguments and no images (P7), and claims names
that are not Pi tools (`subagent`, `search`, `fetch`, …). D5: only Pi's built-ins keep built-in cards.

## Scope references
- `swe/features/extension-tool-calls.md` § `ToolCallDetail`, § Name mapping, § CLI, § Behavior & algorithms
- `packages/protocol/src/messages.ts` (`toolCallDetailSchema` `:271-301`)
- `packages/protocol/fixtures/external-clients/` (`manifest.json` `formatVersion`, `CHANGELOG.md`, README rules)
- `packages/server/src/agent/providers/pi/event-mapper.ts` (`mapToolCall`, `outputOf`),
  `session-hydration.ts` (tool blocks and results)
- `packages/workbench/src/timeline/tool-mapping.ts` (`ICON_BY_KIND`, `BADGE_BY_KIND`, `toolBadge`),
  `timeline/row-model.ts` (`toolDetailText`)
- `packages/cli/src/agent-commands.ts` (`tool_call` formatting `:89-99`)

## What to build
- Protocol: add `tool` with `ArgumentsCut`; remove `fetch` and `task`.
- Fixtures: `agent_stream.tool_call.tool.json`; `formatVersion` 3 → 4; dated `CHANGELOG.md` entry for the
  removal; `npm run fixtures:update -w @av-pi-studio/protocol`; Layer B scenario emits a `tool` call through
  the mock (extend `#tool` with a `#tool ext` recipe that names a non-built-in tool with arguments and an image).
- Mapper: exact, case-sensitive table (`bash`/`powershell` → shell, `read`, `edit`, `write`, `grep`/`find` →
  search with `query` from `pattern`); everything else → `tool` with `trimArguments` on start and hydrated
  blocks, `stripAnsi` on output, `pickImages` on end and hydrated results. Hydration through the same path.
- Workbench tables: `tool` → `Wrench`, `{label: "TOOL", token: "foregroundMuted"}`; fallback is `tool`'s;
  `toolDetailText` for `tool` is the name. (The full card is task-003.)
- CLI: `[tool <status>] <name>`.

## Out of scope
The argument list, preview, labels and images in the card (task-003).

## Acceptance criteria
- [ ] Mapper tests: every built-in name; `ls`, `Bash`, `subagent`, `fetch` → `tool` with arguments; images
      on end only; ANSI removed.
- [ ] Hydration test: the same detail from a session file.
- [ ] `rg -n '"fetch"|"task"' packages/protocol/src packages/server/src/agent/providers packages/workbench/src/timeline packages/cli/src`
      finds no tool-kind use.
- [ ] Layer A and Layer B fixture tests pass with `formatVersion` 4.

## Test / verification plan
- `npx vitest run packages/protocol packages/server packages/workbench/src/timeline packages/cli`;
  `npm run build`; `npm run typecheck`; lint/format.

## Notes
Breaking wire change with no compatibility path (owner rule). The version floor is raised in task-004.
