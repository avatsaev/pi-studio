# Task 002 — Protocol and SDK: categories on the skill list, `skills_set_categories_*`, `skillCategories`

- **Sprint:** sprints/sprint-193-skill-categories-daemon
- **Status:** done
- **Type:** feature
- **Area:** protocol, client
- **Priority:** P1
- **Estimated size:** S
- **Depends on:** none

## Goal
The wire contract and SDK method for skill categories, append-only, behind the `skillCategories` flag.

## Scope references
- `swe/features/skill-categories.md` § Public contract → Wire
- `swe/architecture/pi-resource-management.md` § Wire family `skills_*`
- `packages/protocol/src/messages.ts` (`skillInfoSchema`, `piPackageInfoSchema`, `skillsSetEnabled*`, the message unions)
- `packages/protocol/src/client-capabilities.ts` (`SERVER_FEATURES`), `client-capabilities.test.ts` (pinned key list)
- `packages/client/src/pistudio-client.ts` (`listSkills`, `setSkillEnabled`)

## What to build
- `skillInfoSchema` + optional `category: string`.
- `skillCategoryInfoSchema` `{id, label, always, default, enabled, skillCount}` and `piPackageInfoSchema` + optional
  `skillCategories: {setup?: string, categories: SkillCategoryInfo[]}`; `.passthrough()` like their neighbours.
- `skills_set_categories_request {requestId, source, enabled: Record<string, boolean>}` and
  `skills_set_categories_response {requestId, ok, error?, message?, skills, packages}`, in the session message unions.
- Feature key `skillCategories` in `SERVER_FEATURES`; update the pinned key list test.
- SDK: `PiStudioClient.setSkillCategories(source, enabled)` → the response, default timeout like `setSkillEnabled`.
- `packages/protocol/AGENTS.md`, `packages/client/AGENTS.md`: list the new message and method where the skills
  family is listed.

## Out of scope
Daemon handlers (task-004), workbench use.

## Acceptance criteria
- [ ] Schemas parse a list answer with and without the new fields; the request rejects a non-boolean value.
- [ ] `client-capabilities.test.ts` lists `skillCategories`.
- [ ] `setSkillCategories` sends the request type and resolves with the response (SDK test like `setSkillEnabled`'s).

## Test / verification plan
- `npx vitest run packages/protocol packages/client/src/pistudio-client` (the relevant files)
- `npm run build:protocol && npm run build:client`

## Notes
External-client fixtures (`packages/protocol/fixtures/external-clients/`): only if a skills message is already
covered there; otherwise none to add.
