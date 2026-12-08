# Summary — task-003-markup-and-summary

custom-markup.ts and custom-summary.ts with 153 tests. Spec gaps filled: empty flat XML is code; unknown entities stay literal; child text verbatim; lineCount counts newlines of trimmed text. Memoising is task-005's useMemo.

## Wave gate
`npm run build`, `npm run typecheck`, `npm run lint` (no new warnings in changed files), vitest on workbench, protocol, server agent + bootstrap: 276 files, 4167 tests passed.
