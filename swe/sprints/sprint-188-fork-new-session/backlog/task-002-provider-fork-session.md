# Task 002 — Providers: `forkSession` and `forkMessages` from the session file

- **Sprint:** sprints/sprint-188-fork-new-session
- **Status:** backlog
- **Type:** feature
- **Area:** server / agent providers
- **Priority:** P1
- **Estimated size:** M
- **Depends on:** none

## Goal
A provider can branch a session file up to (excluding) a user message and list a session's user
messages, both without a running process.

## Context / why
Pi's `fork` RPC rebinds the live process in place, so it cannot create a second session. The Pi SDK's
`SessionManager.open(path, sessionDir, cwd).createBranchedSession(leafId)` does the same file work
without a process (it is what Pi's own `fork()` calls).

## Scope references
- `swe/features/conversation-fork.md` § Ground truth, § Provider contract, § Pi provider: `forkSession`,
  § Pi provider: `forkMessages`, § TODO(verify) (migration rewrite, `appendSessionInfo`)
- `packages/server/src/agent/provider-contract.ts` (`AgentClient`)
- `packages/server/src/agent/providers/pi/agent.ts` (`PiAgentClient`; `hydrateTimeline` ~l.1016 as the
  pattern), `providers/pi/session-hydration.ts` (existing `SessionManager.open` use)
- `node_modules/@earendil-works/pi-coding-agent/dist/core/agent-session-runtime.js` `fork()` (logic to
  mirror), `dist/core/session-manager.d.ts` (`createBranchedSession`, `appendSessionInfo`, `open`)
- `packages/server/src/agent/providers/mock/mock-provider.ts` (current inert `fork`/`getForkMessages`
  stubs ~l.369, `#stream` scripts)

## What to build
- Contract (optional methods on `AgentClient`):
  `forkSession?(source: PersistenceHandle, entryId, {cwd, title}) → {handle: PersistenceHandle | null, text, images}`
  and `forkMessages?(source: PersistenceHandle) → {entryId, text}[]`.
- Pi: open the source with `sessionDir = dirname(source file)` and `cwd`; validate the entry is a user
  message on the active branch (else throw an error carrying code `invalid_entry`); extract text
  (text parts joined) and images (`{mimeType, data}`); `leaf = parentId`; `null` leaf or a branch with
  no user/assistant message → `handle: null`; else `createBranchedSession(leaf)`, then
  `appendSessionInfo(title)` on the new file; return the new handle (same shape `persistence` uses
  today). `forkMessages` = user messages of `getBranch()` in order.
- Resolve the two SDK TODO(verify) items (migration rewrite of the source; `appendSessionInfo`
  writes the new file) and record the answers in the spec.
- Mock: implement both so the dev daemon forks: a new mock handle whose resumed timeline holds the
  scripted rows before the message; `forkMessages` lists the mock's user rows.
- Mirror note: add `providers/pi/` fork logic to the root AGENTS.md "places that mirror Pi internals"
  list (done in task-007; leave a note in the summary).

## Out of scope
The RPC handler, titles, records (task-004).

## Acceptance criteria
- [ ] Unit tests against real temp JSONL files (written with the SDK): forking the 3rd user message
      gives a file whose branch holds messages 1–2 and replies, `parentSession` = source, the session
      name = title; the source file's bytes are unchanged.
- [ ] Forking the first user message returns `handle: null` with the text.
- [ ] A non-user or unknown entry throws `invalid_entry`.
- [ ] Images in the message are returned.
- [ ] Mock provider: fork then resume shows the truncated scripted rows.

## Test / verification plan
- `npx vitest run packages/server/src/agent/providers`; `npm run build:server`; lint/fmt on changed
  files.
