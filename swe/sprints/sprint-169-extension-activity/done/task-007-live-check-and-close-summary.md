# Task 007 summary — live check and close

Done by the orchestrator against a real Pi 1.4.0 (throwaway home, port 6799, local stub model): P1–P6 seen working, the busy refusal and Interrupt on an extension-started turn, hydration after a daemon restart, and the steering TODO answered. Results with evidence and three findings: `packages/server/docs/extension-activity-live-results.md`. Docs updated: root `AGENTS.md` (new "Extension activity in the timeline" bullet), `docs/agent-stream-events.md`, `packages/protocol/AGENTS.md`, `packages/server/AGENTS.md`, `packages/cli/AGENTS.md`, `packages/workbench/AGENTS.md`; spec status set to built.

Commands: see the sprint gate in the final report (build, typecheck, lint, fmt:check, vitest, node --test scripts/release, desktop `cargo xtask ci`). Acceptance: met; finding 1 (a 1–2 ms `idle` between a command's turn and the run it starts) is recorded, not changed.
