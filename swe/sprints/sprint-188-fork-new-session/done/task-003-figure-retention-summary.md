# Summary — task-003-figure-retention

`agentRecordSchema.figureSources` (optional); `AgentManager.keepsFigures(id)`; `deleteAgent` removes the figures folder only when no record lists it; start-up sweep uses `keepsFigures`. Test in agent-manager.test.ts. Task-004 must set `figureSources = [...(source.figureSources ?? []), source.id]`. Gates (wave gate on the combined tree): `npm run build`, `npm run typecheck` green; `npm run lint` 0 errors (pre-existing warnings); `npm test` 460 files / 7094 tests passed.
