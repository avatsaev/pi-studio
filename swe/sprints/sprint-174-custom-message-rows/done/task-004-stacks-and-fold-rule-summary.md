# Summary — task-004-stacks-and-fold-rule

custom fold kind, custom-stacks.ts, formatMetaTimeSeconds, 58 tests. Deviation: sharedPrefix(members, isProse) takes the prose predicate (task-006 passes markupView(t).kind === 'prose'). Open state is a ReadonlySet of member ids. Spec-literal: shared last word stays in the header.

## Wave gate
`npm run build`, `npm run typecheck`, `npm run lint` (no new warnings in changed files), vitest on workbench, protocol, server agent + bootstrap: 276 files, 4167 tests passed.
