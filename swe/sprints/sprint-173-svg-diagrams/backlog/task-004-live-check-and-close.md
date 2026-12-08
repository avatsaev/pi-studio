# Task 004 — Live check (browser and desktop webview, hostile SVGs); documents; spec close

- **Sprint:** sprints/sprint-173-svg-diagrams
- **Status:** backlog
- **Type:** test
- **Area:** workbench, desktop webview, docs, swe
- **Priority:** P1
- **Estimated size:** S
- **Depends on:** task-001, task-003

## Goal
SVG diagrams are seen working, safely, in the browser and in the desktop app's webview, and every document
says what was built.

## Scope references
- `swe/features/svg-diagram-rendering.md` § Security, § Acceptance Criteria, § TODO(verify)
- `swe/av-swe.config.json` § `gateNotes.liveChecks`
- `swe/features/questionnaire-form.md` § Appendix (four real SVG mockups)

## What to build
- Browser check on the dev daemon (spare port; its mock echoes the prompt as the assistant's markdown), in
  light and dark themes: the four questionnaire mockups; a theme switch recolours without a reload; the Source
  toggle; a 300 KiB SVG; malformed XML; an SVG without `xmlns`; hostile SVGs: `<script>`, `onload`,
  `<image href="http://127.0.0.1:<port>/x.png">`, `<use href="http://…#a">`, `@import url(...)` in `<style>`,
  `<foreignObject>` with a form. Watch a local HTTP server's log and the browser's network log: no request may
  reach it. Screenshots under `docs/screenshots/svg-diagrams/`.
- Desktop webview (Linux, WebKitGTK): the same hostile set and one mockup, through the app built from this tree
  against the same dev daemon (or a throwaway one), never the owner's daemon.
- A real Pi session created from the workbench has the SVG instruction in its persisted `systemPrompt` (read the
  agent record in a throwaway `PI_STUDIO_HOME`).
- Results in `packages/workbench/docs/` or `packages/server/docs/svg-diagrams-live-results.md` (match where the
  repo keeps UI live results), with the TODO(verify) answers.
- Documents: root `AGENTS.md` where client capabilities/mermaid are listed (if any), `README.md` and
  `fern/pages/welcome.mdx` where Mermaid diagrams are named as a feature; spec status, MAIN-SCOPE row and PLAN.md
  coverage row → built.

## Acceptance criteria
- [ ] Every § Acceptance criterion of the spec seen or explicitly marked not seen.
- [ ] Full gates once: `npm run build`, `npm run typecheck`, `npm run lint`, `npm test`, `npm run fmt:check`, and
      `cd desktop && cargo fmt --all && cargo xtask ci` (the desktop frontend builds the workbench).

## Test / verification plan
- The live checks above; the full gates once at sprint end.
