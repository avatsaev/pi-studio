# Task 001 — Protocol: `custom_message` stream event and `stripAnsi`

- **Sprint:** sprints/sprint-169-extension-activity
- **Status:** backlog
- **Type:** feature
- **Area:** packages/protocol
- **Priority:** P1
- **Estimated size:** S
- **Depends on:** none

## Goal
The wire has a `custom_message` stream event, and every package can remove ANSI escape sequences with one
shared helper.

## Context / why
Extensions' `pi.sendMessage({display: true})` messages never reach a client (probe P1, P4). The daemon needs
an event kind for them. Pi's `theme.fg()` puts ANSI codes into extension text in RPC mode (P8); the daemon
strips them, and `server` does not depend on `client`, so the helper lives in `protocol`.

## Scope references
- `swe/features/extension-activity-timeline.md` § Wire, § Shared helper
- `swe/notes/extension-compat-survey.md` (P1, P4, P8; D3, D4, D8)
- `packages/protocol/src/messages.ts` (`agentStreamEventSchema`, `imageAttachmentSchema`), `src/index.ts`
- `packages/protocol/fixtures/external-clients/` (README, manifest, `.signatures.json`)
- `docs/agent-stream-events.md` (the kinds table)

## What to build
- `agentStreamEventSchema` gains `{kind: "custom_message", customType: string, text?: string, images?: ImageAttachment[]}`.
- `packages/protocol/src/ansi.ts`: `stripAnsi(text: string): string` removing CSI (`ESC [ … final byte`) and
  OSC (`ESC ] … BEL` or `ESC \`) sequences, plus lone `ESC` + one character; exported from the index.
- Additive fixture `agent_stream.custom_message.json` (manifest entry, `since` the release that ships it),
  `npm run fixtures:update -w @av-pi-studio/protocol`.
- `docs/agent-stream-events.md`: the new kind.

## Out of scope
Producing the event (task-002), rendering it (task-006).

## Acceptance criteria
- [ ] The schema accepts the event with and without `text`/`images` and rejects a missing `customType`.
- [ ] `stripAnsi` removes `\u001b[38;5;5m…\u001b[39m`, 24-bit colour, bold/dim, OSC 8 hyperlinks (keeping
      their text), and leaves plain text and non-ASCII untouched.
- [ ] Layer A fixture test passes with the new file.

## Test / verification plan
- `npx vitest run packages/protocol`; `npm run build:protocol`; lint/format on changed files.

## Notes
No feature flag: an older client ignores an unknown kind (`docs/agent-stream-events.md`).
