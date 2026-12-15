# Model list refresh

Status: done (folded into the context-shake PR, 2026-12-14).

## Problem

The model picker did not show models added after Pi Studio started, and restarting did not always help:

1. **Endpoint models were fetched only on save.** A custom OpenAI-compatible provider gets its `models` list from
   `GET <baseUrl>/models` when it is saved in Settings → Model Providers. Pi has no discovery for `models.json`
   entries, so a model added on the server later never appeared, whatever was restarted.
2. **A live Pi process keeps the list it read at spawn.** `get_available_models` answers from Pi's in-memory
   snapshot, and Pi 1.9.1 has no RPC to read `models.json` or `auth.json` again. The picker of a conversation with a
   live process lists that process's models (the only ones its `set_model` accepts), so after an edit or a login an
   open conversation kept its old list until the process closed (20 min idle) or the daemon restarted.

## Design

### A. Endpoint sync when the picker opens

- `list_provider_models` takes an optional `refresh: true` (no schema in `packages/protocol`; the SDK's
  `providers.listModels(provider, { agentId?, refresh? })`). The workbench model menu sends it on every open
  (`refreshProviderModels`); the composer's background query never does.
- With `refresh`, the handler first awaits `CustomProviderService.syncEndpoints()` (provider `pi` only):
  - one pass at a time; callers during a pass wait for it;
  - only custom providers (`isCustomProviderEntry`: `api: "openai-completions"`, not built in, `baseUrl`, `models`,
    no `oauth`); a `models.json` with none never loads Pi's auth runtime;
  - each endpoint (provider id + base URL) at most once per `ENDPOINT_SYNC_INTERVAL_MS` (30 s), with a 5 s timeout
    (save keeps 15 s); a failure (unreachable, HTTP error, an empty list) keeps the listed models and pauses that
    endpoint for 30 s, doubling up to `ENDPOINT_SYNC_MAX_PAUSE_MS` (5 min); a success resets the pause. The pause is
    in memory: a daemon restart allows one more attempt, and every attempt is a user opening the picker;
  - the stored key is sent as the bearer token; the keyless placeholder `none` is not sent;
  - `models.json` is written only when the endpoint's ids differ from the listed ones (in the save queue, re-read
    first, skipped when the entry changed meanwhile), keeping each listed model's own definition; then
    `reloadProvider`. An unchanged endpoint therefore costs no Pi process.
- Providers written by hand with another `api` (e.g. LiteLLM entries using `anthropic-messages`) are not synced; an
  opt-in per provider is a possible follow-up.

### B. Live processes re-read their files in place

- The built-in `maintenance.ts` extension registers the hidden command `pi-studio-refresh-models`, whose handler runs
  `ctx.modelRegistry.refresh({ allowNetwork: false })` (Pi's "reload models.json"; it also re-checks credentials).
- `PiAgentSession.reloadModels()` sends `/pi-studio-refresh-models` as a correlated `prompt`, only when the process's
  `get_commands` lists it (asked once per session): an unknown `/command` would reach the model as a prompt. The
  command is filtered out of `listCommands`, so the `/` menu never shows it.
- `ModelCatalogue.listModels` with a live session fingerprints the input files (`piModelInputFiles` for the agent's
  `cwd`) and calls `reloadModels` when they differ from what that session last read; the first list from a session
  always reloads, since what the process read at spawn is unknown. One reload per session at a time; a failed or
  unsupported reload counts as read (the session keeps its list until the next change).

### Proof (real Pi 1.9.1, throwaway home, `PI_OFFLINE=1`)

Edit `models.json` under a running `pi --mode rpc`: `get_available_models` still lists the old models and
`set_model` to the new one answers `Model not found`. Send `/pi-studio-refresh-models`: the ack is
`{disposition: "handled"}` after the handler ran (3 ms), no event is emitted and nothing reaches the model or the
session file; `get_available_models` lists the new model and `set_model` accepts it. Kept as a test in
`builtin-extensions/maintenance.pi.test.ts`.

## Safety

No process per request: an unchanged endpoint writes nothing, a live session reloads in place, and the sessionless
catalogue still spawns at most one Pi process per input-file change. Endpoint fetches are throttled per endpoint, run
one pass at a time and back off on failure. No polling: only a user opening the picker triggers a sync.

## Pi coupling (re-check on a Pi bump)

- Pi acks an extension command's `prompt` after its handler resolves (`_tryExecuteExtensionCommand` runs before
  compaction and streaming checks).
- `ExtensionContext.modelRegistry.refresh()` re-reads `models.json` and rebuilds the snapshot `get_available_models`
  answers from.
