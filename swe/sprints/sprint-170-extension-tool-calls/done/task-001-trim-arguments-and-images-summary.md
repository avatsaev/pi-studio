# Task 001 summary — trim-arguments-and-images

Built: `providers/pi/tool-arguments.ts` (`trimArguments`, `pickImages`, caps STRING_CAP 8 KiB, TOTAL_CAP 80 KiB, MAX_IMAGES 4, MAX_IMAGE_BYTES 512 KiB; cuts as protocol `ArgumentsCut`, cuts inside later-dropped items forgotten) + 17 tests.

Commands (scoped): `npm run build:server` ok; `npm run build:cli` ok; `npx vitest run packages/server/src/agent packages/server/src/daemon packages/protocol packages/cli` — 136 files, 2254 tests pass (run twice); `npx oxlint` and `npx oxfmt` on the changed files clean.

Acceptance criteria: met for the part named above.

TODO(verify): live check by the orchestrator (dev daemon / real Pi probe).
