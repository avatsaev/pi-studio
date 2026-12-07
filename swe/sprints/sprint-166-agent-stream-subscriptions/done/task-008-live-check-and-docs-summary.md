# Task 008 — Live check of stream subscriptions, and the documents — Summary

- **Sprint:** sprints/sprint-166-agent-stream-subscriptions
- **Completed:** 2026-12-07
- **Status:** done

## What was implemented
The live check of Part B on a real bundled Pi 1.4.0 (`litellm.anthropic/global.anthropic.claude-sonnet-5-5`, only the `litellm`
credential copied into throwaway homes), the results file, the document sweep and the spec's Part B criteria. No source
code changed; the check found no defect in the sprint's code.

Headline numbers (full tables in `packages/server/docs/stream-subscriptions-live-results.md`):

| | Baseline `c94b37e1` | Sprint tree `3697b51b` |
|---|---|---|
| `agent_stream` frames per answer, client watching the streaming agent | 283–346 (3 runs) | 38–48 (10 runs): about 8× fewer per 1000 characters |
| bytes per answer, same client | 60 121–74 651 | 11 825–16 284: about 5× fewer per 1000 characters |
| frames, client watching the other agent | the same 283–346 | **0** (10 runs) |
| relay → clients, two clients, one answer | 762 frames, 175 892 bytes | 42 frames, 15 316 bytes (18× / 11.5×) |

Mid-answer subscribe: page + frames equal the first client's text in 7 of 7 runs. Sockets killed mid-answer (TCP proxy, once with
reconnects blocked 6 s): text whole and nothing twice in 3 of 3 runs. Workbench in headless Chromium (two windows): streamed
answer, tool call with growing partial output, steer (once in both windows), fork (second window ends on the new timeline and keeps
streaming) all as before. CLI `run`, `send`, `attach --until-idle`, `agent wait`: as before, with the reason of a failed turn
(rejected key: exit 1, the gateway's 401 text).

## Files created / changed
| File | Change |
|------|--------|
| `packages/server/docs/stream-subscriptions-live-results.md` | created |
| `AGENTS.md` | fixtures bullet: sprint 166 fixture change (`formatVersion` 3) |
| `swe/architecture/websocket-protocol.md` | hello without `agentStreams`; the subscribe family and the `agent_stream` row |
| `docs/desktop-client-handoff.md` | "Agent streams" bullet rewritten for subscriptions; sprint-098 row and transfer line |
| `swe/features/desktop-client-protocol-followups-2.md` | note at the top and at § 2: replaced in sprint 166 |
| `docs/agent-stream-events.md`, `packages/protocol/AGENTS.md`, `packages/workbench/AGENTS.md` | "broadcast" wording where it described `agent_stream` |
| `packages/server/AGENTS.md` | pointer to the results file |
| `swe/features/daemon-performance.md` | status note and Part B criteria ticked with evidence (one open: documents outside the task's list) |

Already true from tasks 001–007 and left as they were: `packages/server/{AGENTS,README}.md`, `packages/client/{AGENTS,README}.md`,
`packages/cli/AGENTS.md`, `desktop/docs/{architecture,development}.md`, `swe/features/timeline-streaming.md`, root `AGENTS.md`
sprint-098 bullet (marked replaced), `packages/protocol/AGENTS.md` fixtures text.

## How it satisfies the scope
Steps 1–7 of the task, each recorded with its numbers or observations. Deviations: the baseline comparison for step 6 is by eye on
screenshots (same tool-call turn on the baseline workbench), not pixel diffs; step 3 counts at the relay with a preload that wraps
`ws`'s `send` (the relay keeps bytes per pair, not frames); the tree under test is HEAD, so the workbench is the one that already
holds sprint 167's lazy history.

## Build & test results
```
Live run only; no source changed, no build or test command run in the main tree.
Baseline: git worktree /tmp/s166-base (c94b37e1): npm run build:protocol|relay|server|client|cli -> success; removed afterwards.
rg -n "agentStreams|agentStreamsMode|agent_streams_mode" packages/*/src desktop/crates desktop/apps packages/protocol/fixtures (non-md) -> no match
```
All processes started were stopped; `/tmp/s166*` and the worktree were deleted.

## Acceptance criteria
- [x] The results file holds the numbers of steps 1–3 and the observations of steps 4–7
- [x] No document in the list describes `hello.agentStreams`, `agentStreamsMode` or a broadcast of `agent_stream` to every session as current behaviour
- [x] The spec's Part B criteria are ticked or carry the reason they are not (6 of 7 ticked; the documents criterion carries the files still open)

## Follow-ups / TODO(verify)
- Documents outside the task's list that still describe `hello.agentStreams` / `agentStreamsMode` as current: `swe/features/daemon-status-rpc.md:100`
  (`daemon_status` client entry `agentStreams?`), `swe/features/desktop-transfer-engine.md` (D6, the `hello` and `server_info` rows,
  lines 59, 168–169, 430, 453, 491, 527–529, 586, 667), `docs/daemon-audit-handoff.md:1216`, `swe/grills/*`, `swe/MAIN-SCOPE.md`. Not edited (outside the list).
- A gap of 9 ms and one of 25 ms between two text frames appeared in 2 of the first 6 sprint-tree runs; the harness had not kept the
  `final` flag then, and 4 later runs show none. Expected for a `final` frame (delivered at once, spec B6), not confirmed.
- The `unchanged` answer was seen as "no snapshot" at the SDK, not on the wire, in the live run.
- Not run: macOS, Windows, the desktop window, `cargo xtask ci`.
