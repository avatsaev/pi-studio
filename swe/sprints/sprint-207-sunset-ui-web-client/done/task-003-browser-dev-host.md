# Task 003 — Browser development on the desktop frontend

- **Sprint:** sprints/sprint-207-sunset-ui-web-client
- **Status:** done
- **Type:** feature
- **Area:** workbench + desktop frontend
- **Priority:** P1
- **Estimated size:** S
- **Depends on:** task-001, task-002

## Goal
A developer can run the UI in a plain browser against a daemon without `packages/web-client`.

## Scope references
- `packages/workbench/src/host/browser-{connection,launch,host}.ts`
- `packages/web-client/vite.config.ts` (the `/daemon-ws` proxy to move)
- `desktop/apps/pistudiodesktop/{vite.config.ts,src/main.tsx}`

## What to build
- Remove `LITE_REFUSAL`, `?pair=` and `#offer=`.
- Dev-only `/daemon-ws` proxy in the desktop frontend's Vite config; `devDirect` from `import.meta.env.DEV`.
- `npm run dev:ui` at the root.

## Acceptance criteria
- [x] With `npm run dev:daemon`, a browser tab chats with the mock provider.
- [x] A production build has no direct browser connection.

## Test / verification plan
- Open it in a browser and send a prompt.
