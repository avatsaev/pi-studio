# Task 002 — Live proofs T2, T4, T5, T6 against Pi 1.11.0

- **Sprint:** sprints/sprint-201-mcp-servers-wire-proofs
- **Status:** backlog
- **Type:** research + test
- **Area:** packages/server (docs only)
- **Priority:** P0
- **Estimated size:** M
- **Depends on:** none

## Goal
Answer the four open checks the later sprints build on, with the bundled real Pi 1.11.0 in a throwaway Pi home, before
any daemon code is written. T2 decides whether D15 (reload running agents) stands.

## Context / why
`swe/features/mcp-servers.md` § TODO(verify). The spec assumes: `ctx.reload()` from a hidden extension command is safe
in RPC mode (T2); the `pi mcp list --json` shape and exit codes read from `dist/extensions/mcp/cli.js` (T4);
`pi mcp logout` behaviour without credentials (T5); `parentToolCallId` on live codemode calls (T6). Each wrong answer
changes a later task.

## Scope references
- `swe/features/mcp-servers.md` § Ground truth, § Applying changes to agents, § Timeline, § TODO(verify) T2, T4–T6
- `node_modules/@earendil-works/pi-coding-agent/dist/extensions/mcp/cli.js`, `index.js`; `docs/extensions.md` § ctx.reload
- `packages/server/src/agent/providers/pi/builtin-extensions/maintenance.ts` (`pi-studio-refresh-models`, the pattern to copy in a throwaway extension)
- `packages/server/src/agent/providers/pi/builtin-extensions/figures.ts`

## What to build
- A throwaway Pi home (`PI_CODING_AGENT_DIR=<tmp>/agent`, copy only `api_key` entries of `auth.json`), set per command,
  never exported. One stdio test server (e.g. `npx -y @modelcontextprotocol/server-everything` or a 30-line local
  stdio server) and one HTTP server that answers 401 (needs-auth) and one that never answers (hang).
- **T4:** `pi mcp list --json` with: no file, valid servers, one invalid entry, one hang, one needs-auth, a server
  with many tools. Record exact JSON, `state` values seen, exit codes, stdout size, duration of the hang row.
- **T5:** `pi mcp logout <name>` for a server without stored credentials and for an unknown name: exit code, output.
- **T2:** a throwaway extension registering a hidden command whose handler is `await ctx.reload(); return;`, loaded
  with `-e` next to `figures.ts`, `maintenance.ts` and the `rpiv-todo` pack, in `pi --mode rpc`. Send the command as
  a `prompt`: record the ack (`data.disposition`), the events, whether MCP servers reconnect with a changed
  `mcp.json`, and that after `session_start {reason:"reload"}` a `show_figure` call, a `todo` call and the
  maintenance command still work. Also: what Pi answers to another `prompt` and to `get_state` sent during the
  reload.
- **T6:** a codemode turn calling two MCP tools in RPC mode: record whether nested `tool_execution_*` events carry
  `parentToolCallId`, the nested id shape, and the `nestedCalls` record in the session file. Also a call to a server
  that is still connecting (pending namespace, since Pi 1.10.0, e.g. a stdio server with a 5 s start delay): what the nested
  `tool_execution_*` events show while it waits, and what `nestedCalls` records. Also one direct model call of a
  codemode-only MCP tool (1.11.0 answers it with a "call it from a codemode script" error): the events it emits.
- **T2 addition (pending namespaces):** after the reload, are the re-read servers pending namespaces (a codemode call to one waits
  instead of failing)?
- Write results to `packages/server/docs/mcp-servers-live-results.md` (commands, outputs trimmed, verdicts) and tick
  T2, T4, T5, T6 in the spec's § TODO(verify) with a one-line answer each. If T2 fails, say so at the top of the
  results and in the spec: D15 falls back to "applies to agents started after the change" (s203/t001–t002 change).

## Out of scope
T1 (built binary) and T3 (the argv matcher) are proven in sprint 205; T7 is iteration 2. No daemon source change.

## Acceptance criteria
- [ ] `packages/server/docs/mcp-servers-live-results.md` holds T2, T4, T5, T6 with the commands run and their outputs.
- [ ] The spec's T2, T4, T5, T6 items are ticked or rewritten with the found behaviour; any spec section the answers
      contradict is corrected (with the date).
- [ ] No file under the user's real `~/.pi` or `~/.pi-studio` changed.

## Test / verification plan
- The commands above, each with `PI_CODING_AGENT_DIR` set on the command line. Pass = every question has an observed
  answer recorded.
