# Task 001 summary — custom_message wire and stripAnsi

Built by the orchestrator: `custom_message` branch of `agentStreamEventSchema` (`customType`, `text?`, `images?`), `stripAnsi` in `packages/protocol/src/ansi.ts` (CSI and OSC sequences, two-character escapes; exported from the package index; built from `ESC`/`BEL` constants so the control-regex lint rule needs no suppression), fixture `agent_stream.custom_message.json`, `.signatures.json`, `packages/protocol/AGENTS.md`.

Commands: `npx vitest run packages/protocol` 396 passed (then 114 in the two touched files after the lint fix); `npm run build:protocol` ok; `oxlint`/`oxfmt` clean on the files. Acceptance: met (4 `stripAnsi` cases incl. OSC 8 with BEL and ST terminators; schema accepts/rejects).
