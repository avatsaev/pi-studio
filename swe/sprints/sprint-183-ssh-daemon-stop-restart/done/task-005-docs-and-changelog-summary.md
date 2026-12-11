# Task 005 — Docs and changelog for SSH Stop and Restart — Summary

- **Sprint:** sprints/sprint-183-ssh-daemon-stop-restart
- **Completed:** 2026-12-11
- **Status:** done

## What was implemented
Control-protocol, architecture and quickstart docs describe `daemon.remote.stop`/`.restart`, the `stopping` state and the two new reasons; a changelog fragment announces the feature.

## Files created / changed
- `desktop/docs/control-protocol.md` (new row, remote state list)
- `desktop/docs/architecture.md` (allow list incl. previously missing `install`, state/queue paragraph, new "Stop and Restart" paragraph, `connection_resume` sentence)
- `changes/ssh-daemon-stop-restart.md` (new, `type: added`, `products: desktop`)
- `fern/pages/quickstart.mdx` (Daemons screen line)
- `desktop/AGENTS.md`: checked, already correct

## How it satisfies the scope
No document lists the remote commands without the two new ones; remaining `daemon.remote` mentions in `development.md`/`platform-checks.md` are historical test logs.

## Build & test results
Task-level (run by the implementing agent):
```
$ grep -rn "daemon.remote" desktop/docs desktop/AGENTS.md -> new commands present everywhere relevant
$ node scripts/release/changelog.mjs check --base origin/main -> fails: "adds no file to changes/" (fragment uncommitted)
$ node scripts/release/changelog.mjs check --base origin/main --allow-none -> exit 0 (fragment parses)
```
Sprint-end gate (run by the orchestrator on the combined tree, after every code task):
```
$ npm run build            -> success
$ npm run typecheck        -> success (tsc -b)
$ npm run lint             -> 0 errors (pre-existing warnings only: daemon-client.ts no-underscore-dangle, Attachments.tsx prefer-add-event-listener)
$ npm run fmt:check        -> All matched files use the correct format (1484 files)
$ npm test                 -> 455 files, 7040 tests passed
$ cd desktop && cargo fmt --all && cargo xtask ci -> all 8 steps passed (fmt, web, clippy, layers, test, panic_hunt, doctest, wasm)
```

## Acceptance criteria
- [x] No document lists the remote commands without the two new ones.
- [~] Fragment passes the `Changelog` check: format validated; the committed-count check passes once the file is committed.

## Follow-ups / TODO(verify)
- Re-run the plain changelog check after committing.
