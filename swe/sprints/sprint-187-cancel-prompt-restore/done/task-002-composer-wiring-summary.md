# Summary — task-002-composer-wiring

New `cancel-restore-apply.ts` (composer registry, `applyTurnEnd`, `showStopFailed`, session-removal cleanup); `hooks/agent-stream-events.ts` calls `applyTurnEnd`; `Composer.tsx` records own sends (steer flag), arms on Stop, handles failed interrupt with toast 'Couldn't stop the agent'. TODO(verify): mock `#stream` honours interrupt (mock-provider.test.ts:686). Wave gate on the combined tree: `npm run build`, `npm run typecheck` green; `npm run lint` 0 errors; `npm test` 464 files / 7111 tests passed. Live/browser checks remain for the sprint close task.
