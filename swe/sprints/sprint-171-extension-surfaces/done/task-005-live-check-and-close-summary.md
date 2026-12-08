# Task 005 summary — live check and close

Real Pi: the `session_start` `setStatus` (styled with `theme.fg`) shows as the plain chip `styled status`; the `session_start` three-line `notify` is a notice row; a `select` with `theme.fg` options renders as `Alpha`/`Beta` and the extension received its own styled string back. Mock daemon: chip, widgets above and below the composer, a 20-line notice cut at 12 lines with "Show all". Evidence in `packages/server/docs/extension-activity-live-results.md` and `docs/screenshots/extension-compat/`. Docs: root and workbench `AGENTS.md` no longer call the surfaces unrendered; spec status set to built.

Acceptance: met. Not seen live: a widget on the real Pi (mock only), toast-versus-notice with two panes (unit-tested only).
