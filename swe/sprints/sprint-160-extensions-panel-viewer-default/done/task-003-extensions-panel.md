# Task 003 — Settings → Extensions panel

- **Sprint:** sprints/sprint-160-extensions-panel-viewer-default
- **Status:** done
- **Type:** feature
- **Area:** packages/workbench (settings, extensions)
- **Priority:** P1
- **Estimated size:** M
- **Depends on:** task-002, sprint-159/task-001

## Goal
A Settings category "Extensions" lists the connected daemon's packs with their entries' states, switches a
pack on (install) and off (confirm, then remove), follows syncs from anywhere, and offers "Sync now".

## Context / why
Grill D14, D22, P13–P15; `extension-packs-settings.md` E9–E11, § Public contract 4. Replaces Phase A of
`extensions-manager.md`. No workbench code uses the pack RPCs today.

## Scope references
- `swe/features/extension-packs-settings.md` E9–E11, § Public contract 4, § Error handling
- `packages/workbench/src/features/settings/settings-categories.ts` (`SettingsCategoryCapabilities`, `buildSettingsCategoryCapabilities`, `SETTINGS_CATEGORIES`), `settings-categories.test.ts`, `SettingsDialog.tsx`, `features/connection/ConnectionBar.tsx` (both build the caps)
- Pattern: `packages/workbench/src/features/skills/SkillsPanel.tsx`, `use-skills.ts` (query + broadcast invalidation, per-target pending/errors, `getHost().dialogs.confirm`)
- The query-key module used by `use-skills.ts` (`rpcKeys`)
- Create `packages/workbench/src/features/extensions/ExtensionsPanel.tsx` (+ `.module.css`), `use-extension-packs.ts`

## What to build
- Caps gain `extensionPacks` from `serverInfo.features`; category `{ id: "extensions", label: "Extensions", after "skills", available: caps.extensionPacks }`, lazy-loaded.
- `rpcKeys.extensionPacks()`; a query over `listExtensionPacks()`; `onExtensionPacksChanged` invalidates it for the connection's lifetime.
- Panel per § Public contract 4: header note (autoSync off), last sync; a section per pack; `core` "Always on"; a switch per other pack; entry rows with expandable `lastError`; "Sync now"; footnote.
- Switch on: `setExtensionPacks([...selected, id])`; off: confirm text of E10, then `setExtensionPacks(selected − id)`. One pack operation at a time; "Installing…"/"Removing…" and "This can take several minutes"; the answer replaces the cache; report lines inline (task-002).
- While `syncInProgress` and no request of this panel is in flight: "A sync is running on this daemon", switches disabled.
- Tokens only for font sizes and colours (`rem`, no fallbacks); buttons reset background, border and cursor.

## Acceptance criteria
- [ ] Category present with `extensionPacks`, absent without (category test).
- [ ] Against `npm start` in a browser (web-client dev or the desktop app): the list renders; `science` on shows the in-flight state until the answer, then its entry state; off asks first; "Sync now" runs; a second window updates on the broadcast.
- [ ] A request longer than 30 s neither times out nor re-enables early.

## Test / verification plan
- `npx vitest run packages/workbench/src/features/settings packages/workbench/src/features/extensions`
- `npm run typecheck && npm run lint`
- Manual: the browser check above (screenshot in the summary).

## Notes
The dev daemon advertises `extensionPacks` but does not register the family: the panel shows its error
state there, as Skills does. Use `npm start` for the check.
