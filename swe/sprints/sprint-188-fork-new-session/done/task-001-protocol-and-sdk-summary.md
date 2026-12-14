# Summary — task-001-protocol-and-sdk

Protocol: exported `agentListEntrySchema`; `agentForkResponseSchema.payload` gained optional `agent` and `images`; `SERVER_FEATURES.forkNewSession` + COMPAT entry; SDK `fork()` doc updated. Tests in protocol capabilities and session-messages. Gates (wave gate on the combined tree): `npm run build`, `npm run typecheck` green; `npm run lint` 0 errors (pre-existing warnings); `npm test` 460 files / 7094 tests passed.
