# Task 008 — Live check of stream subscriptions, and the documents

- **Sprint:** sprints/sprint-166-agent-stream-subscriptions
- **Status:** backlog
- **Type:** test
- **Area:** packages/*, docs
- **Priority:** P1
- **Estimated size:** S
- **Depends on:** task-004, task-006, task-007

## Goal
The frame and byte counts before and after are measured on a real Pi, the workbench is seen unchanged, and
every document that describes the wire is true again.

## Context / why
The gain of Part B is frames and bytes, and the audit did not measure it. The workbench is not changed in
this sprint beyond two call sites, so it must look and behave as before.

## Scope references
- `swe/features/daemon-performance.md` § Acceptance criteria Part B
- `swe/av-swe.config.json` `gateNotes.liveChecks`
- Documents: root `AGENTS.md` (§ Protocol overview: the sprint-098 bullet on `hello.agentStreams`, the
  fixtures bullet), `packages/protocol/AGENTS.md`, `packages/server/AGENTS.md` and `README.md`,
  `packages/client/AGENTS.md` and `README.md`, `packages/cli/AGENTS.md`, `packages/workbench/AGENTS.md`,
  `docs/agent-stream-events.md`, `docs/desktop-client-handoff.md`, `desktop/docs/architecture.md`,
  `desktop/docs/development.md`, `swe/features/timeline-streaming.md`,
  `swe/features/desktop-client-protocol-followups-2.md` (mark the `agentStreams` section replaced),
  `swe/architecture/websocket-protocol.md`

## What to build
- A live run on a throwaway `PI_STUDIO_HOME` and Pi home, another port than the owner's daemon, real
  bundled Pi, only the `litellm` API key copied:
  1. Baseline on the commit before the sprint: two clients connected, two agents, one long streamed answer
     on one agent. Per client: `agent_stream` frames received and their bytes.
  2. The same on the sprint's tree, one client watching the streaming agent, the other watching the other
     agent: the second receives no `agent_stream` frame; the first's frame count and bytes.
  3. The same through a local relay (`docker compose` or `pi-studio` relay): frames forwarded by the relay.
  4. A client that subscribes mid-answer: its text equals the first client's.
  5. A socket dropped and reopened mid-answer (the TCP proxy of sprint 152's live check): the text is
     whole, nothing twice.
  6. The workbench in headless Chromium: a streamed answer, a tool call with partial output, a fork seen
     from two windows, a steer message. `web-client` looks unchanged.
  7. The CLI: `agent run`, `agent send`, `agent attach` against the same daemon.
- Record dated results in `packages/server/docs/` (a new `stream-subscriptions-live-results.md`).
- Update the documents listed above; tick the Part B criteria in the spec and set its status line.

## Out of scope
macOS and Windows; the desktop app's window beyond what `cargo xtask ci` covers (state both as not run).

## Acceptance criteria
- [ ] The results file holds the numbers of steps 1–3 and the observations of steps 4–7.
- [ ] No document in the list describes `hello.agentStreams`, `agentStreamsMode` or a broadcast of
      `agent_stream` to every session as current behaviour.
- [ ] The spec's Part B criteria are ticked or carry the reason they are not.

## Test / verification plan
- The live run above (orchestrator, after the wave gate).
- Sprint gate: `npm run build`, `npm run typecheck`, `npm run lint`, `npm test`;
  `cd desktop && cargo fmt --all && cargo xtask ci`.

## Notes
Never restart or query the owner's daemon. Historical sections that describe sprint 098 as built at the
time stay; they gain one line saying what replaced it.
