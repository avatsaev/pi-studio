# Task 001 — Proofs: live boundary entries (T7), cancelled compactions (T10), summary at settle (T11)

- **Sprint:** sprints/sprint-192-auto-maintenance-settings
- **Status:** done            # backlog | in_progress | blocked | done — MUST match the folder the file is in
- **Type:** test
- **Area:** research (throwaway harness)
- **Priority:** P1
- **Estimated size:** S
- **Depends on:** none

## Goal
Answer the three open questions the automatic path depends on, with the P1/P2 harness, and record the
answers in the spec before the extension is built.

## Scope references
- `swe/features/context-shake.md` § Ground truth P1/P2 (harness procedure), § Automatic maintenance,
  § TODO(verify) T7, T10, T11
- `node_modules/@earendil-works/pi-coding-agent/dist/core/agent-session.js` (`_checkCompaction`,
  `compact`), `docs/extensions.md` (`turn_end`, `agent_settled`, `session_before_compact`,
  `ctx.compact()`), `docs/rpc.md`

## What to build
A throwaway harness under `/tmp` (isolated `PI_CODING_AGENT_DIR`, `PI_CODING_AGENT_SESSION_DIR`,
`HOME`; fake OpenAI-compatible provider; Pi started as `pi --mode rpc` with a test extension via `-e`):
- **T7:** an extension's `turn_end` draft `custom` entry → does the RPC client receive `entry_appended`
  for it? If not, what tells the daemon (turn-end session-file read)?
- **T10:** `session_before_compact` returning `{cancel: true}` for `threshold` → exact RPC events
  (`compaction_start`/`compaction_end` with what fields), and whether any error or retry follows.
- **T11:** `ctx.compact()` from an `agent_settled` handler → starts without aborting anything, the run
  state while it runs, events emitted, a prompt during it refused or queued. Also check whether Pi's
  own mid-run threshold compaction (P2) makes the settle-time summary unnecessary when the trigger
  equals Pi's point, and when it is lower.
Record procedure, results and any design change in the spec (§ Ground truth P3, P4, P5; § Automatic
maintenance adjusted). Delete the harness.

## Acceptance criteria
- [ ] T7, T10, T11 answered in the spec with observed events; design text updated where the answers
      change it; no throwaway files left in the repo.

## Test / verification plan
- Run the harness; paste the pass/fail summary into the task summary.
