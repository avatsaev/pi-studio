# Task 002 — Workbench: `prepareSvgImage` theme substitution (pure)

- **Sprint:** sprints/sprint-173-svg-diagrams
- **Status:** backlog
- **Type:** feature
- **Area:** packages/workbench (`src/timeline/`)
- **Priority:** P1
- **Estimated size:** S
- **Depends on:** none

## Goal
A pure function turns an agent's SVG source plus the page's resolved colours into a themed `data:` image URL,
or a reason it cannot.

## Context / why
An SVG shown through `<img>` cannot see the page's CSS (S1), so the theme reaches it by substitution (S2).
Keeping this pure makes every rule testable without a DOM (the workbench's tests run in Node).

## Scope references
- `swe/features/svg-diagram-rendering.md` § Palette, § Substitution (`prepareSvgImage` pseudocode), § Error Handling
- `packages/workbench/src/timeline/mermaid-theme.ts` (the split between a pure resolver and a `document` reader)

## What to build
- `src/timeline/svg-image.ts`:
  - `SVG_PALETTE`: palette name → workbench CSS custom property (the spec's table), and `SVG_THEME_VARS`, the list
    of custom properties a caller must read.
  - `prepareSvgImage(source: string, colors: Readonly<Record<string, string>>)` →
    `{ ok: true, src, alt, width?, height? } | { ok: false, error: "too_large" | "not_svg" }`, exactly as the
    pseudocode: 256 KiB UTF-8 cap; root `<svg>` found after an optional prolog, comments, doctype; `var()`
    substitution (palette, `--pi-color-*`, fallback substituted once, unknown → foreground, empty value →
    unknown); root tag edits without duplicating attributes (`xmlns`, `xmlns:xlink` when `xlink:` is used,
    `color`, width/height from `viewBox` only when both are missing); alt from the first `<title>`, else
    "Diagram"; `encodeURIComponent` data URL.
  - `readSvgThemeColors()`: reads `SVG_THEME_VARS` from `getComputedStyle(document.documentElement)`.
- `src/timeline/svg-image.test.ts`.

## Out of scope
The component and dispatch (task-003).

## Acceptance criteria
- [ ] Tests: each palette name incl. `--c1`…`--c6`; `--pi-color-*`; fallback (incl. a fallback that is itself a
      `var()`); unknown name; empty resolved value; `var()` inside a `<style>` element and inside `style=""`;
      `currentColor` via the root `color`; `xmlns` and `xmlns:xlink` added only when needed; existing
      `width`/`height`/`color`/`xmlns` untouched; width/height from a `viewBox` with commas or extra spaces; an
      unparseable `viewBox` adds nothing; `<title>` alt (whitespace trimmed, entities left as text);
      over-cap → `too_large`; plain text or HTML → `not_svg`; a prolog, comment and doctype before the root.
- [ ] Decoding the returned `src` gives the substituted SVG (round-trip check in the test).

## Test / verification plan
- `npx vitest run packages/workbench/src/timeline/svg-image.test.ts`; `npm run build:workbench`; scoped fmt and lint.
