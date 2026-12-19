# Task 002 — Gates, live proofs T1/T3, acceptance run, spec close

- **Sprint:** sprints/sprint-205-mcp-servers-close
- **Status:** backlog
- **Type:** test + docs
- **Area:** whole repo
- **Priority:** P1
- **Estimated size:** L
- **Depends on:** task-001

## Goal
The feature is proven end to end with real Pi on a throwaway daemon, every gate is green, and the spec records what
was and was not seen live.

## Scope references
- `swe/features/mcp-servers.md` § TODO(verify) T1, T3; § Acceptance criteria (12)
- `packages/server/docs/mcp-servers-live-results.md` (append)
- `swe/av-swe.config.json` gates; `desktop/` gate (`cd desktop && cargo fmt --all && cargo xtask ci`) because the
  workbench changed
- `scripts/build-binary.mjs`, `npm run test:binary`

## What to build
- Gates: `npm run build`, `npm run typecheck`, `npm run lint`, `npx oxfmt --check <changed files>`, `npm test`; desktop
  `cargo xtask ci`.
- **T1:** build the single binary for the host target; `pi-studio __pi mcp list --json` with a throwaway Pi home lists
  a configured server.
- **T3:** throwaway production daemon (`HOME`/`PI_STUDIO_HOME` set per command), real Pi, stdio servers launched by
  `npx`, `uvx`, `node`, `docker run -i` (if Docker is present) and a shebang script; short idle timeout: the agent is
  closed when only those run, kept while a bash-tool `sleep` child runs. macOS: record "not run" unless a Mac is
  available.
- Acceptance criteria 1–12 in a browser (and the desktop app where possible) against that daemon; record each as
  seen / not seen.
- Close: tick spec TODOs and acceptance items, set the spec status line to built with the date, update
  `swe/MAIN-SCOPE.md` row and open-questions entry, `PLAN.md` sprint notes.

## Acceptance criteria
- [ ] All npm gates and `cargo xtask ci` green after the last change.
- [ ] Live results file has T1, T3 and one line per acceptance criterion.
- [ ] Spec, MAIN-SCOPE and PLAN.md reflect what was built and what remains open.

## Test / verification plan
- The gate commands above; the live runs recorded in the results file. The user's own daemon is never restarted.
