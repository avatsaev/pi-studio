# Task 002 — Remove relay and pairing from the CLI

- **Sprint:** sprints/sprint-208-sunset-daemon-cli
- **Status:** done
- **Type:** refactor
- **Area:** cli
- **Priority:** P1
- **Estimated size:** M
- **Depends on:** task-001

## Goal
`pi-studio` has no relay group, pairing link, QR code or key rotation.

## Scope references
- `packages/cli/src/{relay-commands,relay-control,pairing,qr,daemon-commands,daemon-control,binary-main,binary-dispatch,program,index}.ts`
- `scripts/{build-binary.mjs,binary-container-check.sh}`, `scripts/daemon-update-check/`

## What to build
- Delete `relay *`, `daemon pair`, `daemon rotate-key`, `__relay`.
- `daemon start` and `onboard` print where the daemon listens; `--json` loses `pairingUrl` and `relay`.
- Drop `qrcode` from the CLI (the workbench keeps its own).

## Acceptance criteria
- [x] `daemon start --json` answers `{up, started, host, port}`.
- [x] The desktop's `cli_answers` tests pass unchanged.

## Test / verification plan
- `npx vitest run packages/cli`; `npm run build:binary && npm run test:binary`; `cargo test -p pistudiodesktop-shell`.
