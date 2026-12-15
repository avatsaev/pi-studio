# Context shake — live results

What the live checks of manual and automatic shake proved on Linux with a real bundled Pi (1.9.1) and real models. Spec:
`swe/features/context-shake.md` (§ TODO(verify) T2, T6, T8); sprints 191 and 192
(`swe/sprints/sprint-191-manual-shake/`, `swe/sprints/sprint-192-auto-maintenance-settings/`). macOS and Windows were not
run.

## 2026-12-14 — manual and automatic shake on Anthropic and OpenAI (sprint-191/task-007, sprint-192/task-007)

**Verdict.** Shake works end to end on both providers. A manual shake of a session with three large tool results
replaced the older results with placeholders; the next request carried them, the model quoted the placeholder, and
read the spill file back with its read tool. The context meter dropped (Anthropic: 72,081 → 30,347 real tokens), the
divider survived a daemon restart, and a fork kept the reduced context. Automatic shake fired at the configured
threshold with an "(auto)" divider and no summary; when shake alone was not enough, exactly one summary followed.
With Auto-Compact off nothing ran, and a change made from a second window took effect on the next turn of a running
agent. **Findings for the owner** are listed at the end.

### Setup

- Repository at the sprint-192/005 commit, the tree's `dist` as built, daemon 0.3.22 (source), Node 24.22.2, bundled
  Pi 1.9.1, host Linux 7.0.14 x64.
- Throwaway `PI_STUDIO_HOME` and `PI_STUDIO_PI_HOME` under `/tmp/shake-live`, loopback `127.0.0.1:6791`,
  `PI_STUDIO_EXTENSIONS_AUTOSYNC=false`. Of the owner's Pi home only the two `api_key` entries of `auth.json` and
  `models.json` (the `litellm.*` providers) were copied, mode 600; the key was never printed; the copies were deleted
  at the end. Nothing of the owner's daemon (`:6767`, binary 0.3.31), `~/.pi-studio` or `~/.pi` was touched.
- Models: `litellm.anthropic/azure_ai/claude-sonnet-5-5` and `litellm.responses/azure_ai/gpt-6.1-sol`. **`createAgent`
  needs `config.modelProvider` to pick the variant**; without it the daemon used the `responses` provider for every
  model id, so the first runs of this check were on OpenAI and were repeated on Anthropic.
- Drivers: throwaway Node scripts on `@av-pi-studio/client` (`createAgent`, `agent(id).send/waitForIdle/shake/
  sessionStats/fork/timeline.subscribe`, `setContextSettings`, `onContextSettingsUpdate`) and the session files read
  back for usage. Browser check: `packages/web-client` through vite with a same-origin `/daemon-ws` proxy and
  `PI_STUDIO_DEV_ALLOWED_ORIGINS`.
- Load: three `bash` calls each printing 1,200 lines (about 12.8k estimated tokens each; Pi's bash tool keeps only the
  last ~50 KB, so each output starts near line 432).

### Manual shake (sprint-191/task-007)

| Check | Anthropic | OpenAI (Responses) |
|---|---|---|
| `shake()` answer | `shaken`, 2 regions, tokensBefore 38,658, estimatedTokensAfter 13,108 | `shaken`, 2 regions, tokensBefore 38,667, estimatedTokensAfter 13,117 |
| Real context before / after the first reply | 72,081 → 30,347 (T6 confirmed) | 47,105 → 19,666 (T6 confirmed) |
| Model sees placeholders (T2) | quoted `[shaken ~12813 tokens — recover: …log (region 1)]` and the file | same |
| Spill read back | model read the file with `read`; region 1 starts at `alpha 432` (Pi's own output cut) | same |
| First request after the shake | cacheRead 8,660, cacheWrite 21,236 | cacheRead 5,218, cacheWrite 14,289 |
| After a daemon restart | one completed `compaction` row, `method:"shake"`, `reason:"manual"`, 38,658 → 13,108, 2 regions | same |
| Fork at the last user message | quoted the placeholder; first request cacheRead 29,896, cacheWrite 480 | quoted the placeholder; cacheWrite 19,691 |

Browser: the context meter popover shows the outlined **Shake** button beside **Compact now** with its description, and
**Shake** on a session with nothing eligible shows "Nothing to shake: no heavy content outside the last ~4k tokens".

### Automatic shake (sprint-192/task-007)

| Scenario | Result |
|---|---|
| Trigger 70K, three results in one Anthropic message (72,080 real) | one `custom pi-studio-shake {auto:true, before 72,080, after 59,305, regions 1}`; one live divider `completed/shake/threshold`; **no summary**; next request 50,971 real tokens (below the 56K band) |
| Trigger 45K, OpenAI | one auto shake (46,028 → 33,420, 1 region), no summary |
| Trigger 30K, Anthropic (shake cannot free enough) | auto shake (47,381 → 34,606), then **exactly one** `manual` summary (50,951 → 5,858); the next turn answered normally |
| Auto-Compact off, trigger 30K | no shake, no compaction entry, no divider after a 72K turn |
| Second window turns Auto-Compact on while the agent runs | the first window received `context_settings_update`; the next turn produced the auto shake with no restart |
| A send while the settle-time summary runs | `rpc_error busy: … is compacting`, agent status `idle` |
| Summary of a session that is one huge user message | Pi refuses: "Nothing to compact (session too small)"; two `failed` dividers (one per turn) — see findings |

**T8 (prompt-cache cost of one automatic shake).** The first request after the shake re-read only the prefix before
the edited result and re-wrote the rest: Anthropic cacheRead 8,660 / cacheWrite 42,303 (the request before it had
72,080 in context); OpenAI cacheRead 5,218 / cacheWrite 28,624. The request after that read it back (OpenAI
cacheRead 33,842, cacheWrite 18). So one automatic shake costs one prompt re-write of everything after the first
shaken result; the shake itself saves that much context on every later request.

Browser: Settings → **Context** shows Auto-Compact on, Compaction Method Order "Shake, then summarize" with its
description, Compaction Threshold "Default", Compaction Token Limit "30K" (the value the daemon held), and the trigger
line; the timeline shows "Context shaken · 47.4k → ~34.6k · 1 region (auto)" followed by "Context compacted · 51k before".

### Findings for the owner

1. **The token estimate is low on Anthropic.** Shake plans with a chars/4 estimate; Anthropic counted this repetitive
   text at about twice that (38,658 estimated vs 72,081 real), so a divider's "→ ~13k" was 30,347 real. The trigger and
   the recovery check use Pi's real usage when it exists; only the figures on the divider and the planner's own target
   are estimates.
2. **Protected tail.** With 12–14k-token results the 16k automatic tail protection covers the last two, so an
   automatic shake frees one region and a 30K trigger needs a summary after it. That is omp's rule, kept as is.
3. **Failed summary dividers.** When Pi cannot summarize (a session of one huge message) the extension's settle-time
   `ctx.compact()` fails once per turn and each failure shows a "failed" divider. It is a single attempt per settle, not a
   loop.
4. **`modelProvider` is required** in `createAgent` to select between providers that share model ids.
5. **Not run:** Windows and macOS; the T1 reasoning-block question (thinking blocks are never removed, per the spec
   decision); a threshold given as a percentage (only token limits were exercised live; the percentage path has unit
   and real-Pi proofs in `maintenance.pi.test.ts`); the desktop app.
