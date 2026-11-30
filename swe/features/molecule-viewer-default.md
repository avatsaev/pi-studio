# Feature — The molecule viewer is off by default

> **Status: built 2026-11-30 (sprints 159–163).** From the grill
> [../grills/desktop-onboarding.md](../grills/desktop-onboarding.md) (confirmed by the owner on 2026-11-30):
> D10 (the owner's, against the agent's recommendation), P1 and P2. V1–V5 are proposed in this document.
> **Compatibility is not a concern** (owner, 2026-11-22): no migration.

> Part of: [../MAIN-SCOPE.md](../MAIN-SCOPE.md)
> Dependencies: `docs/MOLVIEWER_DECOUPLING.md` § 4.4 (the viewer-settings contract; amended when built),
> [pdf-file-preview.md](pdf-file-preview.md) (the other toggled viewer, unchanged)
> Consumed by: [desktop-onboarding.md](desktop-onboarding.md) ("Scientist" turns it on)

## Purpose

The molecule viewer is on for everyone today: a daemon with no stored row for it means "enabled". The owner
wants it off unless someone turned it on (D10); the onboarding's "Scientist" persona and Settings → Viewers
turn it on. The PDF viewer stays on by default.

## Decisions

| # | Decision | Why |
|---|----------|-----|
| D10 | The molecule viewer is off unless it was turned on. "Coding" writes nothing; "Scientist" turns it on | Owner |
| P1 | The default lives in the workbench: a default per viewer (molecule off, PDF on) used when the daemon has no row. The daemon keeps knowing nothing about viewers and stores a row only when a switch changes | `MOLVIEWER_DECOUPLING.md` § 4.4: the daemon's record is open by design |
| P2 | No migration. Every daemon where nobody changed the switch has the viewer off after the update. A damaged settings file, a daemon without viewer settings, and the state before the settings load also mean off | The project's no-migration rule; a default is a default in every direction |
| V1 | The default table | `VIEWER_DEFAULTS: Record<string, boolean>` next to the store, `{ molviewer: false }`; any id not listed defaults to `true`. `isViewerEnabled(id) = viewers[id]?.enabled ?? VIEWER_DEFAULTS[id] ?? true`, both the store method and the module-level export | One rule, one place |
| V2 | Writing a row must not turn the viewer on by accident | `setConfig(id, config)` on a viewer with no row sends `enabled: isViewerEnabled(id)` in the same patch | The daemon gives a new row `enabled: true` when the patch omits it (`applyViewerSettingsPatch`); a config write would otherwise switch the molecule viewer on |
| V3 | Without viewer settings (an old daemon, an RPC failure) | Defaults apply (molecule off), and the Viewers panel stays read-only with its "Requires a newer daemon." note | P2 |
| V4 | Tabs open when the setting flips, and saved tabs | Unchanged mechanisms: a saved `molecule:<path>` tab reopens as a text tab while the viewer is off (`tabFromIdentity`); a molecule file opens as text; the "+" menu and the file menu hide the molecule entries | The existing gate points already handle "off" |
| V5 | Settings → Viewers | Unchanged rows; the molecule row's description gains "Off by default" | So the switch's off state does not look like a fault |

## Public contract

- Workbench only (`packages/workbench/src/viewer-plugins/viewer-settings-store.ts`): `VIEWER_DEFAULTS`,
  `isViewerEnabled` per V1, `setConfig` per V2.
- No wire, daemon or SDK change. `viewer-settings.json` is untouched.
- Applies to every client of the workbench (the desktop app and the browser client).

## Error handling & edge cases

| Condition | Behavior |
|-----------|----------|
| A daemon with no `molviewer` row (every existing daemon where nobody touched it, including the owner's) | Off after the update until turned on (P2) |
| A row `enabled: true` written earlier | Stays on |
| Viewer settings fail to load | Off (V3) |
| An open molecule tab at the moment of the update | Reopens as text (V4) |
| A config write for the molecule viewer with no row | Keeps it off (V2) |

## Acceptance criteria

- [x] With no row, `isViewerEnabled("molviewer")` is false and `isViewerEnabled("pdfviewer")` is true, before
  and after hydration, with an incapable client and after an RPC failure; an unknown id is true.
- [x] `setEnabled("molviewer", true)` turns it on and persists through the daemon; a later load reads true.
  Seen live 2026-11-30: off with no row, on after the toggle, kept across a reload.
- [x] `setConfig("molviewer", …)` with no row writes `enabled: false`.
- [x] A molecule file opens as text with no row; a saved molecule tab reopens as a text tab.
- [x] The existing tests asserting "absent row = enabled" for the molecule viewer are updated
  (`viewer-settings-store.test.ts`); the daemon's tests (`viewer-settings-state.test.ts`,
  `viewer-settings-rpc.test.ts`) are unchanged, since the daemon's rule does not change.
- [ ] Docs: `docs/MOLVIEWER_DECOUPLING.md` § 4.4 ("Absent row = enabled", "degrade to enabled") rewritten to
  "absent row = the viewer's default"; `packages/workbench/AGENTS.md`; root `AGENTS.md`'s `viewer_settings_*`
  bullet ("Every degrade direction means *enabled*").

## TODO(verify)

- [ ] Whether anything calls `setConfig("molviewer", …)` today (V2 matters only if so; keep it either way).
