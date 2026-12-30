# `@av-pi-studio/workbench` — AGENTS.md

The Pi-Studio client application as a library, consumed by the desktop app
(`desktop/apps/pistudiodesktop`, which also serves it to a plain browser for UI development).
**Private workspace package, not published to npm**
(`"private": true`, absent from `PUBLISH_ORDER`); the app builds it from source through Vite aliases. Spec: `swe/architecture/workbench-package.md`,
`swe/architecture/workbench-host-adapter.md`. Plan: sprints 091–095 in `swe/sprints/PLAN.md`, all on
the `feat/workbench` branch, merged once.

**Current state (sprint 094 done):** the application code lives here. `src/index.ts` is the supported public
API (`public-api.test.ts` pins the exact value exports): components `Workbench`,
`WorkbenchProvider`, `WorkbenchBoot`, `WorkspaceShell`, `ConnectionBar`, `SessionList`, `PaneArea`
(= internal `TabPanelHost`), `RightSidebar`, `StatusBar`, `OpenWorkspaceDialog`, `SettingsDialog`
(lazy chunk); hooks `useConnection`, `useShellLayout`, `useSettingsDialog`; `createBrowserHost` and
every host type. All browser-bound code is behind the host adapter (see
"Host adapter" below; `src/host/host-guard.test.ts` fails the build if `localStorage`,
`window.confirm`, `navigator.clipboard`, `new WebSocket(` and the like reappear outside
`host/browser-*.ts`); no source uses a Vite-only construct (`?worker`, `import.meta.env`,
build-time `define`s). The library build and `check-dist` are in place.

Feature-level documentation (layout, stores, hooks, invariants) is in "Application reference"
below. User-facing docs: `README.md`. A change users
see gets a changelog fragment in `changes/` (`changes/README.md`), product `desktop`.

---

## Host adapter

Spec: `swe/architecture/workbench-host-adapter.md`. `src/host/`:

- `types.ts` — `WorkbenchHost`. Members: `app` (`{title, version, platform?}`, shown in the connection
  bar; `platform` is passed to the SDK as `hello.platform`), `storage` (ui-library's **synchronous** `KeyValueStore`), `clipboard.writeText` (rejects on
  failure), `dialogs.confirm/alert` (promises; dismissal → `false`; no host provides a text prompt:
  session rename is the workbench's own `RenameSessionDialog`),
  `links.openExternal?`, `launch` (`initialConnect()` → `ConnectIntent | null`, read once at
  boot; `agentDeepLink.{current, subscribe, consume}`), `connection`
  (`createTransport(target, options)` → `Transport | undefined`, called once per `connect()`;
  `timers` for `ReconnectionManager`; `onResume(listener)`) and `files` (`upload(dir, source, options?)`,
  `saveToDisk(path, options?)` — `options` is a `TransferOptions {onProgress?(done, total?), onStateChange?(state),
  signal?}` with `TransferState` = `"queued" | "running" | "waiting"`, both exported from the root; a host
  calls neither callback of a save before the user has chosen a destination and a `signal` that aborts
  rejects with an error named `AbortError` — `openForView(path, options?)` (`options.signal` aborts the download, which the SDK turns into `file_download_cancel_request`; same `AbortError`) → `ViewableFile {url, size, mtimeMs, mimeType?, fileName?, release()}` (`size`/`mtimeMs` are the file's when the download began, a `FileStamp`, exported from the root), optional
  `stat(path)` → `FileStamp {size, mtimeMs}` with none of the file's bytes (the browser host asks with a `file_download_request` of `length: 0`; the desktop host inherits it; a host without `stat` never refreshes an inline image), optional `pickUploads()`; `UploadSource` = `{name, size?}`, a `File` satisfies it) and the
  optional `pdf` (`createWorker()`, `assetBaseUrl`; absent → `PdfUnavailableError` → the PDF
  viewer's error state). The browser host takes `pdf` as a `createBrowserHost` option because only
  the application bundle can build the worker. Optional `preview` (sprint-105, `HostPreview`):
  `{kind:"origin", mount(html) → {url, release()}}` makes `HtmlViewer` load its frame from `url`
  (same sandbox tokens; mounts only a settled document; `release` on supersede and unmount; a
  rejected mount shows the error state; bookkeeping in the pure `features/files/preview-mounts.ts`),
  `{kind:"inert"}` keeps `srcdoc` with a "Scripts are disabled" line; absent = unchanged.
  Optional `daemons` (sprint-109, `HostDaemons`: the desktop daemon registry — snapshot without
  secrets, local daemon actions, `resolveCurrent`, `switchTo`; milestone 4: SSH entries
  (`DaemonEntryView.kind: "ssh"`, `ssh`), `snapshot().remote` (`RemoteDaemonState`),
  `remote.start/refresh/install/update/stop/restart`, `local.update`, `sshHosts()`) and `app.minDaemonVersion`; read by
  the workbench (switcher, Daemons screen, outdated notice). `DaemonError` is exported as a type only (`shell/public-api.test.ts`
  pins the runtime exports): a host rejects with an `Error` carrying `code`.
  `HostDaemons.cliTool` (single-binary daemon, task 143/005; required on `HostDaemons`): `state()` and `install()`, each
  answering a `CliToolState` (`absent`, `installed`, `not_on_path`, `shadowed {path}`, `occupied`, `unavailable`; the type is
  exported) for the `pi-studio` link `~/.local/bin/pi-studio` → the daemon's installed binary. The state is not in
  `snapshot()`: the host looks when asked. `install()` over the app's own link makes nothing and reads the login shell
  again (the screen's "Check again"); it rejects with an `Error` whose message is the words for the person (a file the
  app did not make is at the link: refused, never replaced). The in-memory `createTestDaemons` has `cliTool`,
  `cliToolInstall` (a state or an `Error`), `cliToolInstalls` and `setCliToolState`.
  Optional `updates` (`HostUpdates`: `current()`, `subscribe`, `check`/`install`/`restart`; types
  `AppUpdateState` — idle, checking, up_to_date, available, downloading, restart_needed,
  cannot_install, failed — `AppUpdateUnavailableReason`, `AppUpdateFailureCode`): read only by the
  connection bar's update indicator; absent in a browser, which then draws nothing.
  Optional `reloadPage()` (set by the browser host only): the update dialog's Reload button, shown after
  an update when the page's version differs from the daemon's; absent → no button.
  Optional `zoom` (`HostZoom`: `set(factor)`, the window's native page zoom; set by the desktop host only,
  through its `window_set_zoom` command): the workbench owns the level (`stores/zoom-store.ts`), applies it
  at install and on each change, and binds Ctrl/Cmd + = / − / 0. Absent (the browser) → the browser's own
  zoom and keys are left alone, and Settings → Appearance says so.
  Optional `usageData` (`HostUsageData`: `current(): UsageDataView` `{enabled, sending, blocked?, id?}`,
  `setEnabled(enabled): Promise<void>`; set by the desktop host only, `swe/features/desktop-usage-data.md`
  § 6): gates Settings → Privacy (`SettingsCategoryCapabilities.usageData`, passed by `SettingsDialog`
  and `ConnectionBar` as the second argument of `buildSettingsCategoryCapabilities`). Absent (the browser)
  → no Privacy category. `test-host.ts` takes `usageData` (e.g. `createTestUsageData`).
  Optional `onboarding` (`HostOnboarding`: `current()` `{stage: "new"|"existing"|"done", forced,
  localDownloadBytes?}`, `setAttempt(id|null)`, `select(id)`, `finish()`, `setAppName("pi-studio"|"molagent")` (stores the name
  the window title and toolbar show; `AppName`), `onTourRequest(listener)`;
  desktop only, `swe/features/desktop-onboarding.md` § 3). Absent (the browser) → no onboarding.
  `DaemonForm` takes optional `kind` (fixes the kind, hides the selector; name prefill: address → its host
  until the name is edited, link → "Paired daemon"), `initialName` and `formId` (an embedding screen
  submits the form itself by that id: no heading, Cancel or submit button, only a hidden submit that keeps
  Enter working); `onSaved(reconnect, added?)` gets the added `DaemonEntryView` on add.
- `browser-files.ts` — the browser `files` (upload hands the `File` itself to the SDK, which slices and
  paces it, so nothing is held in memory, and passes it `onProgress` and `signal`;
  the SDK's `downloadTo` chunks collected straight into a `Blob` (never concatenated into one array first) for
  both save (anchor click) and view (`Blob` object URL + idempotent revoke)), reaching the
  live connection only through `lib/connection/live-file-transfer.ts`'s `currentFileTransfer()`.
  Every viewer, `lib/inline-image-cache.ts` and every "Download" action (`features/files/
  SaveFileButton.tsx`, the explorer menu, the PDF toolbar) go through it; the explorer's upload
  flow is `features/files/upload-sources.ts`. Both register as activities in
  `stores/transfer-activity-store.ts` (see the stores entry): `uploadSources` registers one
  activity per picked batch after the overwrite question, owns one `AbortController` (Cancel aborts
  the file being sent and starts none of the rest) and ends with `Uploaded N files` / `Upload
  cancelled` / `Upload failed: <message>`; it has no status dep — the outcome is the store's
  `lastResult`. Only in-memory *byte reads* (HTML preview assets)
  still call `FileTransferClient.download` directly. With `createBrowserHost({ saveTarget })`
  (sprint-104), save goes through `saveIntoTarget` instead: 8 MiB ranges via `downloadTo`
  (`ifUnchanged` after the first), each range's chunks awaited through `SaveTarget.write` before
  the next range is requested (the SDK sink is synchronous, so ranges are the only backpressure),
  `finish` after the last, `discard` once on any failure; a `null` target is a silent cancel. A save
  reports `onProgress(written, totalBytes)` after each `write` (`(0, 0)` once for an empty file) and checks
  the signal before each range and each write (the SDK checks it inside a range): an abort discards the
  target once, never finishes it, and rejects with an `AbortError`. The `Blob` path forwards the SDK's
  `onProgress` and `signal`, and an abort that raced the last chunk rejects before the anchor is clicked.
  The browser host never calls `onStateChange`. `src/test/test-host.ts` records every upload and save in
  `transfers` (kind, target, options, plus `progress`, `state`, `finish`, `fail` to drive a call;
  `holdTransfers: true` keeps calls pending; a signal that aborts rejects the call with an `AbortError`).
- `browser-connection.ts` — the browser `connection`: every target throws `DIRECT_REFUSAL` ("A
  browser cannot connect to a daemon directly. Use the desktop app."), so the bearer subprotocol is
  never offered. Developer switch: `createBrowserHost({ devDirect })` (the shell passes
  `import.meta.env.DEV`) lets the page's same-origin `/daemon-ws` URL through (default socket,
  `undefined`; the desktop app's Vite dev server proxies it to the daemon); `timers` from
  `browser-worker-timers.ts` (worker-backed, `setTimeout` fallback); `onResume` = `visibilitychange`
  (to visible) + `online`. `WorkbenchBoot` subscribes once with
  `lib/connection/resume-handler.ts`'s `createResumeHandler()` (probe/reconnect decision unchanged).
  A throwing `createTransport` fails that `connect()` and sets the store's `error`.
- `browser-launch.ts` — the browser `launch`: no URL grammar for connecting; under `devDirect` it
  connects to the same-origin `/daemon-ws`, otherwise there is no connect intent. Reads `#agent=<id>` via
  `hashchange`, consumed with `history.replaceState`. `hooks/use-connection.ts`'s
  `applyConnectIntent` pre-fills the bar and connects to its host field (no password anywhere); `hooks/use-agent-deep-link-boot.ts`'s `startAgentDeepLinkBoot` feeds the pending-target store.
- `install.ts` — `installHost` (first install wins; the same host again is silent, a different one
  is ignored with one dev-only warning), `getHost()` (the installed host, else a lazily created
  browser host), `onHostInstalled` (for module-level stores that read storage at module load),
  `resetHostForTests`.
- `browser-host.ts` — `createBrowserHost({ app })`: `localStorageKvStore`, `copyText` from
  `browser-clipboard.ts` (Clipboard API with the `execCommand` fallback), `window.confirm/alert`
  wrapped in promises, no `openExternal`. Default app `{title: "Pi-Studio", version: ""}` (the bar
  hides an empty version).
- `external-link.tsx` — `ExternalAnchor` (an `<a target="_blank">` whose click goes to
  `links.openExternal` when the host has one; middle-click/copy-link stay native) and
  `routeExternalLinkClick`.

Dialog-gated actions call `await getHost().dialogs.*` in their (async) handlers; message texts are
unchanged. Session rename is not a host dialog: the session menu opens
`features/sessions/RenameSessionDialog.tsx` through `stores/session-rename-store.ts`, and the pure
`features/sessions/rename-title.ts#resolveRenameTitle` decides the title (trimmed; `null` for blank
or unchanged). The rename and workspace-delete flows live in `features/sessions/session-actions.ts`
(`applySessionRename`, `deleteWorkspaceConversations`) so they are testable outside React.
`host-guard.test.ts` forbids `window.prompt` and `dialogs.prompt`. Tests use
`test/test-host.ts`'s `createTestHost` (in-memory storage, scripted dialog answers, recorded calls).

Rules: non-React code reads the host with `getHost()` **at call time**, never captures it at module
load. `WorkbenchProvider` installs its `host` prop (or the fallback) synchronously in a `useState`
initializer, before children render, and hands `host.storage` to `ThemeBoundary`. Storage keys:
`pi-studio-pane-layout`, `pi-studio-agent-todos-ui` (re-read on install via `onHostInstalled`),
`pi-studio-appearance` (ThemeBoundary).

---

## Source layout

```
src/
  index.ts             The public API (nothing else is supported).
  host/                Host adapter: types, install/getHost, browser host + `browser-*` members
                       (clipboard, launch, connection, worker timers), `external-link.tsx`, tests.
  env.d.ts             Ambient `process.env.NODE_ENV` (dev-only warnings; the consumer's bundler replaces it).
  shell/               `Workbench` = `WorkbenchProvider` + `WorkbenchBoot` + `WorkspaceShell`.
    context.ts             `WorkbenchContext`; `useRequireWorkbench(name)` (every public region/hook
                           throws "<name> must be rendered inside <WorkbenchProvider>…" outside it);
                           `warnOnce` (dev-only).
    WorkbenchProvider.tsx  Installs the host; context + ThemeBoundary + QueryClientProvider; imports `global.css`.
    WorkbenchBoot.tsx      Boot hooks in their load-bearing order; renders nothing. Only the first
                           mounted instance runs them (released on unmount, StrictMode-safe); a
                           second warns once and is a no-op.
    Workbench.tsx          Provider + content; a second mounted instance warns once. The content is the lazy
                           `Onboarding` while the host's `onboarding` member says the stage (read once at mount,
                           `onboarding-gate.ts`) is `new`/`existing`, then `WorkbenchBoot` + `WorkspaceShell`.
                           Neither is mounted during the onboarding, so `useConnectionBoot`, `useResumeSignal`
                           and the daemon lifecycle reactions are idle and nothing connects (O10, D17). No
                           member (the browser) or stage `done`: boot + shell as before.
    onboarding-gate.ts     `onboardingRunStage(host)`: the stage to run or `null` (+ test).
    WorkspaceShell.tsx     Default 3-column shell (+ `.module.css`); mounts ToastViewport/Announcer and `WelcomeTourMount` (the tour replay).
    regions.tsx            The public region components: guarded wrappers over the internal ones.
    hooks.ts               `useConnection`, `useShellLayout`, `useSettingsDialog` (shallow views over
                           the private connection/ui stores).
  global.css           Application-wide rules (drag-guard iframe rule; `lib/drag-guard.test.ts` pins it).
  fonts.css  fonts/    Bundled terminal font faces (Cascadia Mono NF, two unicode-range files) + license.
                       Copied verbatim into `dist/` by the build (`./fonts.css` export).
  features/ stores/ hooks/ timeline/ lib/ viewer-plugins/
                       The application.
  test/                Shared test helpers (`reset-stores.ts`, `test-host.ts`, `test-daemons.ts` — an
                       in-memory `HostDaemons` with the registry's rules, sprint-109); excluded from the build.
                       `test-updates.ts` — a scripted `HostUpdates` (`createTestUpdates`).
  design-tokens.test.ts  Token guard over this package's sources.
  css-modules.d.ts     Ambient `*.module.css` / `*.css` typings.
  asset-modules.d.ts   Ambient `*.webp` typing (the bundler resolves an import to a URL).
vite/index.ts          `pdfjsAssetsPlugin()` — Node-side Vite plugin serving/emitting pdf.js data
                       under `<base>/pdfjs/`; typed structurally (no `vite` type import). Published as
                       `./vite` (`dist/vite/index.{js,d.ts}`); the desktop app's Vite config imports it.
vite.config.ts         Vite 6 library mode, entries `index` + `vite/index`: ES, every dependency/peer
                       and `node:*` external (deep subpaths too), CSS Modules scoped as
                       `piwb-<Component>_<class>_<hash>`, one `styles.css`, lazy chunks under
                       `chunks/`; `noBundledDependencies` fails the build if a `node_modules` module
                       lands in a chunk; `copyFonts` copies `fonts.css` + `fonts/`.
tsconfig.json          Declarations for `src` only (`emitDeclarationOnly`), `react-jsx`, tests and
                       `src/test` excluded, no Node types.
tsconfig.vite.json     Declarations for `vite/` with Node types (kept apart from the UI sources).
scripts/check-dist.mjs Asserts `dist`: required files; no inlined fonts / large base64; no `?worker`,
                       `import.meta.env`, `__APP_VERSION__`, `__BRAND_TITLE__`; the font and image
                       files are there; dynamic imports ≥
                       the sources'; `react/jsx-runtime` used; every class selector anchored on
                       `piwb-`. Prints file count and size. Last step of `build`; `npm run
                       check-dist -w @av-pi-studio/workbench [-- <dir>]` runs it alone.
```

## Build

`npm run build:workbench` (= `vite build && tsc -b tsconfig.json tsconfig.vite.json && node
scripts/check-dist.mjs`) emits `index.js`/`index.d.ts`, `styles.css`, `fonts.css` + `fonts/`,
`vite/index.{js,d.ts}`, the lazy `chunks/` and per-module declarations. `exports`: `.`,
`./styles.css`, `./fonts.css`, `./vite`, `./package.json` — nothing else. It runs in the root
`npm run build` right after `build:ui-library`.

Always build through the package's own `vite` devDependency (Vite 6): the repo root
`node_modules/vite` is 5.x. Packaging rules established by the spike
(`swe/notes/workbench-packaging-spike.md`): any third-party module the workbench imports must be a
`dependency` so it stays external; assets referenced from bundled CSS or imported by a module get
inlined as base64, so fonts are copied verbatim and the `*.webp` imports are emitted as files under
`dist/assets/` by the config's `emitWebpAssets()` plugin (each import becomes a URL relative to its chunk).

## Development workflow

The desktop app (`npm run dev:ui` at the repo root) and the root `vitest.config.ts` resolve
`@av-pi-studio/workbench` to `src/index.ts` through an alias, as they do for `ui-library`. The
built `dist` is therefore only what `build:workbench` and `check-dist` assert; nothing packs or
publishes it (there is no pack smoke).

## Invariants

- Relative imports only inside the package (no path alias): emitted `.d.ts` files must
  resolve for a consumer.
- Workspace dependencies use `*` (this package is private; `npm run version:set` moves its version in
  lockstep but never rewrites its ranges).

---

# Application reference

Paths below are relative to `packages/workbench/src/` unless they start with
`packages/`. Older entries name the code's pre-move homes (`Boot` → `shell/WorkbenchBoot.tsx`,
`AppProviders` → `shell/WorkbenchProvider.tsx`, `WorkspacePage` → `shell/WorkspaceShell.tsx`);
sprint history references (`sprint-0NN`) are kept as written.

## Application source layout

```
src/
  (moved to ui-library: `ui/` framework-free logic, `platform/breakpoints`, and
   `components/primitives/` — the design-system React components, incl. ToastViewport and
   Announcer, the app's one § 08/§ 11 `aria-live` region, see § Invariants "Announcements";
   the primitive list is in `packages/ui-library/AGENTS.md`)
  lib/compaction-trigger.ts where Auto-Compact starts (`compactionTrigger(settings, window)`, `percentTrigger`,
                           the 16,384-token default reserve; mirrors the daemon's `triggerTokens`), shared by
                           Settings → Context's sentence and the context meter (+ test)
  lib/connection/          connection-store (Zustand + DaemonClient/PiStudioClient; constructs
                           ReconnectionManager with createWorkerTimers()'s injected timers (`disconnect()`
                           detaches the daemon's state listener first, so a late close stays `idle`) —
                           sprint-050), normalize-url (accepts
                           ws/wss/http/https/bare-host, maps http→ws / https→wss; its cases are
                           `normalize-url.vectors.json`, which the desktop's Rust address rule
                           (`desktop/crates/model/src/address_rule.rs`) runs too — change a vector
                           and both tests must pass), query-client
                           (TanStack Query), rpc-keys, files-changed (cache-invalidation
                           signaling; its debounced pass also calls `refreshInlineImages()`), resume-action (resolveResumeAction — pure decision core:
                           status/managerActive/managerStarted/probeInFlight →
                           none/reconnect-now/probe/connect-again — sprint-050)
                           (+ test, full decision table), resume-handler (createResumeHandler —
                           executes the decision; subscribed to the host's `connection.onResume`
                           by `WorkbenchBoot` — sprint-093, see Invariants "Connection resume
                           triggers"). The worker-backed reconnect timers moved to the workbench's
                           `host/browser-worker-timers.ts` (sprint-093).
  lib/protocol/            events.ts (protocol event helpers: `flattenTimelineItems`, which the
                           timeline window replays)
  lib/agent-deep-link.ts   parseAgentDeepLink / stripAgentParam / applyAgentDeepLink — `#agent=` grammar,
                           cleanup, one-shot apply with injected effects (sprint-082)
  lib/agent-status.ts      nextAgentStatus — the one pure rule that moves a session's status from
                           `turn_started`, an `agent_update`'s status (the only thing that ends a
                           turn) and the daemon's acceptance of a send (see Invariants "One status
                           rule") (+ test)
  lib/paths.ts             resolveWorkspacePath — shared relative-path + base joiner (moved out
                           of use-file-live-refresh.ts, task-002 sprint-045; also used by
                           timeline/image-src.ts's relative-path branch); dirOf (parent directory
                           of an absolute path) and relativeToRoot (strip a workspace root prefix)
                           — file-explorer quick-wins-1, used by FileContextMenu.tsx's Copy Path
                           actions and the explorer's focused-folder targeting;
                           collapseDotSegments (sprint-051) — lexical `.`/`..` segment collapser,
                           no filesystem access, applied by timeline/href-resolution.ts's shared
                           classifier-resolution step (never by resolveWorkspacePath itself, which
                           stays byte-identical for its existing callers)
  (clipboard)              copyText moved to the workbench's `host/browser-clipboard.ts` (the browser
                           host's `clipboard.writeText`, sprint-093)
  lib/drag-guard.ts        armDragGuard/disarmDragGuard + DRAG_GUARD_ATTR — sets `data-pi-dragging`
                           on <body> for the duration of ANY drag, which global.css pairs with
                           `body[data-pi-dragging] iframe { pointer-events: none }` so a
                           cross-document child (HtmlViewer's preview) stops hit-testing and the
                           pane drop targets beneath it stay reachable; armed by use-pane-drag's
                           dnd-kit callbacks and by use-external-pane-drop's document-level
                           dragstart/dragend/drop listeners (+ test — guards the attribute against
                           drifting from the CSS selector)
  lib/random-id.ts         randomId — portable id generator (pane ids, optimistic-echo
                           `clientMessageId`s, Mermaid DOM ids) using crypto.getRandomValues
                           (works in non-secure contexts, unlike crypto.randomUUID) with a
                           timestamp+Math.random fallback when crypto itself is unavailable;
                           same non-secure-context LAN-access rationale as host/browser-clipboard.ts —
                           never call crypto.randomUUID() directly in this package, use this
  lib/inline-image-cache.ts ref-counted, LRU-bounded (32-entry) object-URL cache for inline chat
                           images and figure snapshots (task-003 sprint-045); revokes only on LRU
                           eviction or connection teardown, never on row unmount — deliberately NOT
                           use-file-download's single-consumer/revoke-on-unmount policy. Load safety
                           (sprint-180): one queue of `MAX_CONCURRENT_DOWNLOADS` (2) shared by every
                           caller; a queued or open download whose acquirers all released is
                           cancelled; a failure is remembered `FAILURE_MEMORY_MS` (5 min) and
                           answered without a request until `retryInlineImage(path)`,
                           `forgetInlineImageFailures()` (connection-store `onReconnected`) or
                           `clearInlineImageCache()`; `acquireInlineImage(path, open, {immutable?, stat?})`.
                           Refresh (sprint-180): a record keeps the size and mtime of the download it
                           shows; `refreshInlineImages()` (the debounced files-changed signal) and a
                           later acquire ask `stat` — size and time only, never the bytes — for each
                           non-immutable record a row shows (`refs > 0`), at most once per
                           `REFRESH_INTERVAL_MS` (5 s; a signal inside the interval is answered when
                           it ends), and only a differing stamp downloads (through the same queue,
                           cancelled when the last row leaves). A gone file, a failed ask or download,
                           and a host without `stat` keep the shown image; `onInlineImageRefreshed(path,
                           listener)` hears the replacement, and the old URL is freed after it
  lib/pane-layout-persistence.ts
                           versioned, client-local pane-layout record (localStorage key
                           `pi-studio-pane-layout` via ui-library's `localStorageKvStore`) keyed by stable
                           **tab identity**, not tab id (`tabIdentity`, in tab-store — a terminal's
                           tab id changes across a reconnect, `term-new-<n>` → `term-<slot>`, and a
                           chat's session id is re-minted on every load, so a chat is keyed on its
                           daemon-side `agent:<agentId>`); trailing-debounced writes on THREE
                           triggers — a layout mutation, plus tab-store and session-store for
                           identity acquisition (a terminal's slot arriving, a draft chat's
                           `bindAgent`), each compared against an identity signature so a rename or
                           status change writes nothing; also carries top-level
                           `activeWorkspaceCwd` (which workspace was in view — geometry is per
                           workspace, so without it restore lands on whatever the session inventory
                           activates); writes layer live tabs OVER unconsumed claims so a mid-restore
                           write cannot orphan a pane; `loadPaneLayout` returns a `LoadedPaneLayout`
                           (`{ workspaces, activeWorkspaceCwd }`) validated via pane-tree's
                           `parsePaneTree` (sprint-048/049) (+ test)
  stores/                  zoom-store (+ test — the window's zoom level: `ZOOM_LEVELS` ladder 50–200%,
                           `parseZoom`/`stepZoom`/`zoomShortcut` pure; stored under host storage
                           `pi-studio-zoom`, applied through `host.zoom` at install and on change;
                           Ctrl/Cmd + = / − / 0 bound in use-shortcuts' capture phase, only when
                           the host has `zoom`, so a focused terminal cannot swallow Ctrl+−).
                           Zustand slices: ui-store (`appTitle`: the toolbar's brand, read from `host.app.title`
                           when the host is installed and changed by the onboarding's end; fileMenu carries a `background` flag for the
                           Files tree's empty-space context menu; `collapsedWorkspaces` seeded in
                           bulk via setCollapsedWorkspaces, not just toggled one at a time;
                           `daemonUpdateDialogOpen` + `openDaemonUpdateDialog`/`closeDaemonUpdateDialog`
                           — set by the daemon update pill, read by the update dialog),
                           tab-store (`activeTabId` is DERIVED — a cached projection of
                           layout-store's focused pane and its active tab, written only by
                           `syncActiveFromLayout()`; every lifecycle method routes through
                           layout-store, and `useIsTabVisible(tabId)` — not `=== activeTabId` — is
                           what panels ask, since with splits several tabs are visible at once
                           (`isTabVisible(tabId)` is the same rule's non-hook counterpart, for
                           callers outside React — agent-ui-store.ts's `set_editor_text` effect
                           routing, sprint-069/task-007); `tabIdentity()` lives here because `open`
                           calls it on every open to resolve a persisted claim; the `openNew*`
                           helpers take an optional target pane; openNewChat materializes eagerly;
                           closeTab wraps the store's close action + materialize.ts's
                           discardIfEmpty; closeByPathPrefix closes every file/diff/molecule tab
                           nested under a deleted path), session-store
                           (SessionEntry.timeline is a `TimelineWindow` and SessionEntry.hasHistory says whether
                           the agent has a conversation, loaded or not; applySnapshot/prependPage/
                           markHasHistory;
                           SessionEntry.model/modelProvider/thinkingLevel, poll-reconciled + live-updated by
                           agent_update; applyStatusSignal/applyStatusSignalByAgentId — the status
                           actions over lib/agent-status.ts, written only on a change),
                           notice-store (+ test — extension `notify` calls kept per agent as transcript
                           notices, newest 100, memory only, dropped with the agent's last session;
                           `useNotices(agentId)`, sprint-171/task-003),
                           model-favourites-store (+ test — per-device favourite models in `host.storage`, sprint-178),
                           model-switch-notice-store (one-shot `Model: <label>` note or refusal per session for the
                           Alt+] / Alt+[ shortcut), draft-persistence (+ test — pure parse/prune/serialize and the
                           debounced writer behind draft-store, sprint-176),
                           queue-action-store (in-flight Edit / Send now / Send all now requests: per row and per
                           agent, hides the row buttons and disables the bar's),
                           draft-store (per-session composer draft text, persisted via draft-persistence, lifted out
                           of Composer.tsx's own useState — sprint-069/task-007 — plus the per-session attached
                           `images` (not persisted; Edit on a queued row writes them) and a one-shot
                           `pendingFeedback` queue Composer.tsx consumes to show the § 11
                           `set_editor_text` border-flash/note; exists precisely so an extension
                           effect can write a session's draft even with no composer for it
                           currently mounted) (+ test), materialize (eager draft materialization +
                           default-model resolution + discardIfEmpty, + test), git-store (branch/ahead/behind/
                           detached/upstream/conflictCount alongside changes[]; plus `ignored[]`,
                           the projection's gitignored paths — kept OUT of `changes[]` so it can
                           never inflate the Changes tab or the status bar's dirty count, and read
                           only by the Files tree), stats-store
                           (per-sessionId context/tokens/cost/model — sprint-042;
                           `applyCompactionEstimate` seeds the post-compaction estimate),
                           compaction-store (sprint-074/task-007 — `compactSession`/
                           `cancelCompaction`, local pending flag, last error), explorer-store
                           (`selection`/`anchor`/`focus` — the selected rows, the fixed end of a
                           Shift range and the last-clicked row whose folder is the target for
                           "New File"/"New Folder"/keyboard paste; `clipboard` — the window-local
                           cut/copy `{mode, paths}`; `applySelection`; `repathAfterMove` — rewrites
                           `expanded`, selection, anchor and focus after a move so tree state
                           follows the moved subtree to its new prefix (the clipboard keeps its
                           source paths); `forgetDeleted(paths, focusDir)` — drops deleted paths
                           from `expanded`, selection and clipboard and resets focus to their common
                           parent — sprint-046/189) (+ test), conflict-store (sprint-189 — the
                           pending "items already exist" request: `ask(request)` resolves with
                           `replace | skip | cancel`, `resolve(choice)` settles it; one request at a
                           time, a new one cancels a stale one; read by `ConflictDialog`) (+ test), layout-store (pane structure per workspace:
                           pane tree, tab→pane `placement`, per-pane active tabs, focused pane,
                           plus the restore claim/settle-point machinery — sprint-048) (+ test),
                           announcer-store (MOVED to `@av-pi-studio/ui-library`'s `stores/` — the
                           app's one § 08/§ 11 `aria-live` region's current
                           text — `speak`/`clearWhenIdle`, sprint-069/task-008 — see AGENTS.md §
                           Invariants "Announcements"), fork-store (sprint 188 — the "Fork from…" picker's
                           state (`closed` | `picker`) and the fork in flight per source agent
                           (`pending`, one per agent: its row button's spinner, the session's other
                           fork controls disabled); driven by `features/chat/fork-run.ts`), transfer-activity-store (the
                           running uploads and saves, oldest first — `{ id, kind, label, percent,
                           state, cancel }` — with `add`/`update`/`remove`; `update` ignores a
                           patch that changes nothing; `remove(id, outcome)` also records the
                           outcome as `lastResult` (`{ text, error, seq }`), the explorer's
                           transient status, kept in the store so it survives the explorer not
                           being mounted; `report` records one for a transfer that never had an
                           activity; `isAbortError` tells a cancel from a failure) and
                           transfer-activity-text (pure: `activityText` — `<label>… P%`, no
                           percentage when unknown, `waiting for the connection` for `waiting`,
                           `waiting` for `queued` — `percentOf`, the four-line cap
                           `visibleActivities` with `hiddenActivitiesText` (`and N more`), and
                           `cancelActivityName` (`Cancel: <label>`)) (+ tests)
  viewer-plugins/          Viewer settings — the per-viewer enable/disable store.
                           New in sprint-073;
                           phase 1 of the decoupling plan fills this directory with the plugin
                           contract/registry, so it lands here first rather than under `stores/`.
                           viewer-settings-store.ts (useViewerSettingsStore — `loaded`/`capable`/
                           `viewers`, `isViewerEnabled(id)` as both a store action and a
                           module-level `getState()` read for non-React callers, optimistic
                           `setEnabled`/`setConfig` with exact-prior-value rollback including
                           "no row at all", daemon-backed not `localStorage` — a second local copy
                           would disagree with the daemon the first time a phone toggles a viewer)
                           (+ test). `isViewerEnabled` is consumed directly (module-level
                           `getState()`, not the hook) by every dispatch point a viewer can be
                           reached from — sprint-073/task-005, see § Invariants "Viewer-disable gate"
  timeline/                streaming/render model: reducer, row-model, window.ts (+ test — the session's
                           timeline as a WINDOW: `TimelineWindow` = `TimelineState` + `timelineId`/
                           `seqStart`/`seqEnd`/`hasOlder`/`loaded`, with `fromSnapshot`, `prependPage`,
                           `applyLive` — see § Invariants "Timeline window"), compaction.ts (+ test — pure
                           `isCompactionPending(rows)` and `compactionLabel(row)`, sprint-074/task-005),
                           row-folding.ts (+ test — the fold rule for tool and thinking rows:
                           `defaultOpen`, `applyFolds` (the pinned/unpinned application, sprint-168),
                           `appendedToolRows` (the calls the dwell holds closed) and the timeline's
                           whole fold state as one value: `FoldState` (`applied`, `held`, `overrides`,
                           `primed`), `syncFolds`, `releaseHeld`, `setFoldOverride`, `resolveFold`,
                           `DWELL_MS`; see § Invariants "Row folding"),
                           row-estimate.ts (+ test — `estimateRowHeight(row, width)`, the height an
                           unmeasured row is assumed to have, by kind and text length; cached per row
                           object and width),
                           prompt-step.ts (+ test — `stepPrompt`: which prompt Alt+↑ / Alt+↓ lands on),
                           live-tail.ts (+ test — `LIVE_TAIL_LINES` = 12 and the pure `liveTail(output)`
                           the running-tool card renders, sprint-058),
                           tool-mapping.ts (+ test — kind → icon/badge/labelled body sections `COMMAND`/`PATH`/
                           `DIFF`/`QUERY`/`ARGUMENTS`/`OUTPUT`/`IMAGES`, header preview, strip text with image
                           count; kinds are shell/read/edit/write/search/`tool`, an unknown kind falls back to
                           `tool`'s treatment; `toolLabel` maps `mcp__<server>__<tool>` to `<server> › <tool>`
                           (split at the first `__` after the prefix) and `toolBadge` returns the `MCP` badge
                           for `mcp__*` names and `list_mcp_resources` /
                           `list_mcp_resource_templates` / `read_mcp_resource`),
                           tool-grouping.ts (+ test — pure `groupToolRows`: moves each tool row whose
                           `parentCallId` names an existing tool row and whose parent chain is acyclic into
                           that parent's `childrenByParent` list (original order); a missing parent or a
                           cycle leaves the row flat), tool-arguments.ts (+ test — pure layout model of an extension
                           tool's arguments: value rules, depth limit two, `argumentsCut` JSON-Pointer notes,
                           `argumentPreview`, `argumentsJson`), markdown
                           (react-markdown wrapper; `Markdown` for finalized text and
                           `StreamingMarkdown` for a row still being written; `img` node →
                           InlineImage, `a` node → FileLink), streaming-split
                           (splitStreamingMarkdown — pure block/tail split that makes live markdown
                           affordable during streaming; see § Invariants) (+ test),
                           InlineImage (task-004 sprint-045, click/drag wiring converged in
                           sprint-051 — the `![alt](src)` renderer: remote passthrough, local fetch
                           via use-inline-image, click-to-open + drag-to-split via the shared
                           file-open-target/external-drag helpers), FileLink (sprint-051 — the
                           `[label](href)` renderer: external passthrough, local click-to-open +
                           drag-to-split, sibling to InlineImage), inline-image-view
                           (selectInlineImageView — pure render-decision selector InlineImage
                           switches on, extracted per the no-jsdom convention below),
                           href-resolution (resolveHrefCandidate — the scheme/tilde/relative
                           resolution step image-src and file-link-src share; normalizes via
                           lib/paths.ts's collapseDotSegments and percent-decodes, sprint-051),
                           file-open-target (resolveFileOpenTarget — pure workspaceCwd/targetPaneId
                           resolution FileLink and InlineImage's click handlers share, sprint-051),
                           highlight, image-src (classifyImageSrc — pure markdown image-source
                           classification: remote/local/unresolvable, task-002 sprint-045),
                           file-link-src (classifyFileLinkSrc — pure markdown link-source
                           classification: local/external, sprint-051), bottom-anchor
                           (nextAnchorState/isLaidOut/lastRowUserId + AT_BOTTOM_THRESHOLD_PX —
                           the pure follow-the-bottom policy Timeline drives through
                           features/chat/use-bottom-anchor; see AGENTS.md § Invariants "Timeline
                           bottom anchor") (+ tests)
  hooks/                   use-context-settings (`useContextSettings()`: the daemon-wide compaction
                           settings, loaded on mount + `context_settings_update` broadcast; nothing
                           requested without the `contextSettings` flag; used by ContextSettingsPanel
                           and ContextMeterPopover), use-connection (boot), use-agent-todos (useAgentTodosBoot — one
                           `agent_todos_update` subscription per open connection + `refetchTracked()`
                           on every open; a daemon without the `agentTodos` flag gets `clear()` and
                           zero requests), use-viewer-settings (useViewerSettingsBoot —
                           hydrates viewer-plugins/viewer-settings-store.ts on connect, subscribes
                           to `viewer_settings_update` for the connection's lifetime, resets on
                           disconnect; mounted after use-connection and before use-pane-layout,
                           though ordering is legibility only — the layout replay gates on the
                           store's `loaded` flag, not hook order), use-pane-layout (usePaneLayoutBoot
                           — installs the persisted layouts as pending claims, replays the
                           client-side tabs (reopen-client-tabs.ts), and wires the persistence
                           writer; the replay effect MUST run after the connection boot but before
                           the restore hooks, so a restored tab finds its claim, AND is gated on
                           viewer-settings hydration (`shouldReplayPaneLayout`, exported pure per the
                           jsdom-less convention below, `usePaneLayoutBoot`'s only consumer) so a
                           persisted `molecule:<path>` identity cannot race the settings fetch and
                           reopen as a molecule tab the user disabled — sprint-073/task-005, see §
                           Invariants "Viewer-disable gate") (+ test), use-pane-drag (the shared pane
                           drag-and-drop session: pointer tracking, live drop resolution via
                           pane-dnd, and the commit), use-external-pane-drop (the NATIVE-DnD
                           counterpart: a chat dragged out of the session list or a file out of the
                           Files tree onto a pane body — `applyExternalDrop` is exported for direct
                           unit testing) (+ test), use-session-restore (session directory restore
                           — `list_agents_request` ONLY: each agent is hydrated with an unloaded
                           window and the list's `hasHistory`, nothing fetched or subscribed for a
                           session with no mounted tab,
                           reopens EVERY hydrated chat a persisted pane still claims (falling back to
                           the most recent one when nothing is claimed; hydrated as listed),
                           + a connection-lifetime `agent_update` listener (`applyAgentUpdate`, exported
                           for tests) that keeps session-store.model live on an explicit `/model` set
                           and applies the update's `status` through `applyStatusSignalByAgentId`), use-session-stats
                           (per-session context/token/cost/model poll — sprint-042, see AGENTS.md
                           § Invariants "Status bar"), use-terminal-restore
                           (one-shot reopen of every daemon-side terminal as a tab on connect —
                           the safety net for terminals that outlive their tab, e.g. a daemon
                           restart or a terminal created outside this UI; both restore hooks
                           export their one-shot body as `runSessionRestore`/`runTerminalRestore`,
                           each reporting its half of layout-store's initial-hydration settle
                           point in a `finally` — restore-hydration.test.ts), use-terminal-exit-watch
                           (sprint-053/task-003 — connection-lifetime `terminals_update` listener;
                           marks a terminal tab `exited` once its known slot disappears from the
                           daemon's live list, exporting the pure reconcile step
                           `reconcileLiveTerminals` for direct testing, same pattern as
                           `runTerminalRestore` above), use-session-resync (every open of the
                           connection after the first: each shown session's status from
                           `list_agents_request`, nothing else — a mounted tab's stream is
                           subscribed again by the SDK; `runSessionResync` is exported for direct
                           testing) (+ test), use-shortcuts (Esc, Ctrl/Cmd+T/W, zoom, Alt+] / Alt+[ model
                           cycling, Alt+↑ / Alt+↓ previous/next prompt of the active chat, left alone
                           in a dialog, a terminal or a text field holding text),
                           use-explorer, use-explorer-tree (one query per expanded tree directory,
                           feeds FileExplorer's flattened row list), use-file-read/-diff/-download
                           (download = host `files.openForView`, URL released when superseded and
                           on unmount), use-file-transfer (upload + save-to-disk through the host's
                           `files`; uploadAndRefresh refreshes the explorer; `saveToDiskActivity`
                           gives the host a signal and both callbacks, registers one activity at
                           the host's first `onProgress`/`onStateChange`, removes it when the call
                           settles with `Downloaded <name>` / `Download cancelled` / `Download
                           failed: <message>`, and rethrows — a cancel as the host's `AbortError`;
                           a call that settles with no callback leaves no result) (+ test), use-checkout-status,
                           use-file-watch (ref-counted, resolved-path-aware `file_changed`
                           subscription shared by the molecule viewer's reload gate and
                           use-file-live-refresh below), use-explorer-watch (live file-tree
                           subscription, one per expanded directory), use-file-live-refresh
                           (drives live refetch for FilePanel tabs whose `ViewerKind` is in the
                           registry-derived `LIVE_REFRESH_KINDS` set — sprint-044, see AGENTS.md
                           § Invariants "Live file watching"),
                           use-file-text (tier-2 streamed-text fallback: decodes a chunked binary
                           download to text, decode query keyed on the download's object URL so
                           it follows a live refetch automatically), use-file-source (task-002
                           sprint-063 — the shared three-tier size ladder every text-shaped viewer
                           now goes through: `useFileRead` → `useFileText` when over the inline
                           cap and under `MAX_DISPLAY_BYTES` → for anything larger, a terminal
                           too-large state whose only action is `SaveFileButton` (host
                           `files.saveToDisk`); decision core is the pure `text-viewer-state.ts` selector,
                           unmoved; consumed by TextViewer, MarkdownFileViewer, and HtmlViewer),
                           use-inline-image (loadInlineImage — the framework-free effect core,
                           per the jsdom-less testing convention below — over
                           inline-image-cache, task-003 sprint-045; returns `{state, retry}`;
                           consumed by timeline/InlineImage.tsx, task-004)
  use-agent-stream (`attachSessionStream` — one `timeline.subscribe` per mounted chat tab with
                           `limit: TIMELINE_PAGE_LIMIT`, `known` from the session's window and
                           `onSnapshot` → `applySnapshot`; exported with a test against the SDK's
                           scripted daemon) (+ agent-stream-events), use-home-dir (one-line selector over
                           `connection-store`'s `serverInfo.homeDir` — see AGENTS.md § Invariants
                           "Home directory"), use-provider-models (model-picker RPC
                           query), use-thinking-levels (sprint-070 — live-session
                           `agent_thinking_levels_request` query keyed `[agentId, model]`,
                           gated on menu open), use-agent-commands (composer `/` picker RPC query — cached
                           identically to use-provider-models, see AGENTS.md § Invariants
                           "Slash-command picker"), use-provider-auth-list (sprint-065/task-006 —
                           wraps `listProviderAuth()` under `rpcKeys.providerAuthList()`; shared by
                           `ModelProvidersPanel` and `Timeline`'s onboarding nudge so a login/logout
                           in either surface invalidates one cache, never two fetch paths)
  features/
    daemons/               (sprint-110, desktop registry; nothing renders without `host.daemons`). Invariants: the registry is
                            `host.daemons` and this feature holds no copy of it; a password is never
                            read back (the edit form shows a "Saved" marker and an empty field); one
                            `connectCurrent` runs at a time (boot, Retry and the lifecycle's connect share
                            it); a local daemon that comes up from a start while the window is connected to
                            nothing is connected to (not after a restart, which keeps the connection, and
                            not for one started from a terminal); the workbench never starts a daemon
                            itself
                            daemon-presentation.ts (pure: `localStateView` — label/tone/actions per
                            local state; `daemonErrorView` — message/detail/command/isError per code,
                            `DAEMON_ERROR_CODES`, install/update commands) (+ test), connect-current.ts
                            (pure `connectCurrent`: `resolveCurrent()` → connect, or the rejection
                            code; shared by boot, Retry and "Reconnect now") (+ test),
                            daemons-store.ts (`useDaemonsStore`: screen open, error, links marked
                            invalid; memory only) (+ test), use-daemons.ts (`useDaemons()`: the
                            registry snapshot, fresh through `subscribe`; `null` without a registry).
                            Boot: with `host.daemons`, `useConnectionBoot` → `bootConnection` calls
                            `connectCurrent()` once; the secret never reaches the UI store's
                            host/password fields; a rejection dials nothing and opens the screen.
                            DaemonsScreen.tsx (modal, mounted once in WorkspaceShell; open state and
                            banner from `useDaemonsStore`; `local.refresh()` once per opening, except after a
                            failed install, `refreshesOnOpen`: the refresh installs too, so it would download the
                            archive again before Retry is pressed),
                            daemons-screen-view.ts (pure: rows and their actions, the local row's
                            state/actions/notice, `truncateOutput`, `bannerView`, and
                            `secretStoreNote` — `FILE_SECRET_STORE_NOTE` when `snapshot.secretStore`
                            is `"file"`, `null` for `"keychain"` or an absent field; drawn as one
                            muted line under the settings) (+ test),
                            daemons-screen-actions.ts (host calls → failure code or `null`: open,
                            local actions, `refreshesOnOpen`, remove after `dialogs.confirm`, settings;
                            `runRemoteActionAsking` asks through `dialogs.confirm` before an SSH Stop
                            (`STOP_CONFIRM_MESSAGE`) or Restart (`RESTART_CONFIRM_MESSAGE`) — whatever the
                            connection is, since the row exists only for the current entry — and calls
                            nothing and reports nothing on no; `remoteNeedsConfirm`/`remoteConfirmMessage`) (+ test),
                            DaemonForm.tsx (add/edit, swapped in for the list; values in component
                            state only, secrets in `type="password"` fields and never pre-filled;
                            "Reconnect now" after a saved address/password/link change on the current
                            entry), daemon-form.ts (pure: fields per kind, `buildNewDaemon` /
                            `buildPatch` — only changed fields, typed password beats Clear —
                            `refusalErrors` code → field, `needsReconnect`) (+ test),
                            daemon-form-actions.ts (`submitAdd`/`submitEdit`, never throw),
                            daemon-lifecycle.ts (pure `lifecycleReactions(prev, next)`: leave —
                            manual disconnect + open the screen — when the current local or SSH entry goes
                            `stopping` (an SSH Stop reports `stopping` only once the host's facts allow it, so
                            `checking` keeps the window) or the current entry is removed; `local.refresh()` once per dropped local connection, except while a
                            restart is expected (`restartExpected`); the page connects when the local
                            entry reaches `running` from `starting`, `updating`, `downloading` or
                            `installing`, and when the current SSH entry reaches `running` from `starting`,
                            `installing` or `checking` (`checking` is the way back from `failed(stop_failed)`:
                            Retry looks at the host, finds the daemon the app saw up, and the window that left
                            connects again) while the connection is `idle`; a restart
                            changes nothing; `watchDaemonLifecycle` applies it and opens the screen on
                            `onManageRequest`) (+ test), use-daemon-lifecycle.ts (mounted once in
                            WorkspaceShell). Stop on the current local entry while connected asks
                            first (`stopNeedsConfirm`); the workbench never starts a daemon by itself
                            SSH (milestone 4, `desktop-relay-ssh.md` § 9–10): the form's third kind
                            (name, host, user, port, key file, jump host, daemon port — empty is 6767 —
                            SSH password, key passphrase, daemon password; each secret has its own
                            "saved" marker, Clear and Keep, a typed secret beats a pending Clear;
                            `sshHosts()` fills a select above Host when an SSH form opens (absent when
                            the config does not parse), `chooseSshHost` sets the host and, when empty,
                            the name, and `sshPlaceholders` shows the config's user, port, key and jump
                            host as placeholders when the typed host matches an alias; the host's
                            refusals `invalid_host/user/port/path/jump` land on their own fields).
                            `needsReconnect`: saving the current entry offers "Reconnect now" for any
                            change but a rename (a secret-only change too). The row of an SSH entry shows
                            `user@host:port`; for the current one `remoteStateView` (daemon-presentation.ts:
                            label/tone/actions per `RemoteDaemonState`): `running` Stop and Restart (`remote.stop()`,
                            `remote.restart()`, each asked first); `stopping` "Stopping…", busy, no actions; `stopped` Start and Update (SSH only); `not_installed`
                            "pi-studio is not installed on this host" with Install (`remote.install()`) and a
                            line saying nothing is installed until the click; `outdated` "The pi-studio daemon X
                            on this host is too old" with Update, Stop and Retry (`remote.refresh`); `unsupported`
                            "This system is not supported (<system>)" with no button; `installing` the stage
                            ("Downloading the daemon", "Sending the daemon to the host", "Unpacking the daemon on the
                            host", "Starting the daemon", with " · 42 %" while `done`/`total` are known), busy with no
                            actions; `failed` Retry only: `remote.install()` for `download_failed`,
                            `checksum_mismatch`, `send_failed`, `install_failed` (`isRemoteInstallFailure`; a line
                            saying what Retry does, and the host's last lines in `LocalNotice.output`, a `<pre>`, cut by
                            `truncateOutput` to the last 8 lines and 600 characters), `remote.refresh()` for
                            `foreign_daemon` ("This daemon was not started by the app": the app only stops and restarts
                            the daemon it installed) and `stop_failed` ("The daemon is still running": the port still
                            answers after the stop), each with a notice from `NOT_STOPPED_TEXTS`, `remote.start()` for the others
                            (`timeout` reads "The host did not answer in time"); `stop_not_offered` and
                            `restart_not_offered` (what `remote.stop()`/`remote.restart()` reject with) are
                            `DaemonErrorCode`s with a banner message;
                            `unknown` Retry (`remote.refresh`). No row or banner shows a shell command or an npm
                            instruction (`copyCommand` stays for the command-line tool block only).
                            `runRemoteAction` calls `remote.start/refresh/install/update/stop/restart`. Update (daemon self-update,
                            desktop only): the local row offers Update beside Retry for `outdated` only (a `stopped` row has Start,
                            which installs the pin when it is missing; Update there did nothing with a newer binary); an SSH row
                            offers it for `outdated` and `stopped` (`REMOTE_UPDATE`; it installs
                            the app's binary on the host and restarts the daemon on it).
                            `runLocalAction(daemons, "update")` calls `local.update()`.
                            The local row's install states (single-binary daemon, S10): `downloading`
                            "Downloading the daemon · 42 %" (no percentage while `total` is 0),
                            `installing` "Installing the daemon", both busy with no actions;
                            `outdated` "The pi-studio daemon X is too old" with Update and Retry
                            (probe); every `failed` reason has Retry only (`local.start()`, which
                            installs the pinned binary first when it is missing): `download_failed`
                            "The download failed", `checksum_mismatch` "The file did not match its
                            checksum and was deleted", `install_failed` "Installing the daemon failed"
                            with the install's last lines under it; `spawn_failed`/`bad_output` read
                            "The daemon could not be run" / "The daemon printed something unexpected".
                            A daemon that refused to start (`unprotected_bind`, `config_unreadable`; the CLI's
                            `error` on its `{up:false}` line, for a local entry and for an SSH host alike) has its
                            own label ("Not started: no password on a network address" / "Not started: the
                            configuration file is damaged") and a notice from `refusedNotice` (set a password or listen
                            on 127.0.0.1 only; repair or remove the file, with its path on that machine in
                            `LocalNotice.output`, taken from the state's `output`); Retry starts again. The same two
                            codes are `DaemonErrorCode`s with a banner message. No view prints a raw code (tested).
                            There is no CLI-missing view and no `cliPath` setting; the switcher shows
                            the same labels (an error with Retry for `failed`/`outdated`).
                            The command-line tool (single-binary daemon, D11/S11): `CliToolBlock.tsx` in the
                            local daemon's settings, under the auto-start switch. `DaemonsScreen` reads
                            `host.daemons.cliTool.state()` once per opening and again when the local daemon's state
                            changes (`readCliTool`: a host that cannot say is `unavailable`, nothing drawn), and holds
                            it in component state; `cli-tool-presentation.ts` (pure, + test: `cliToolView(state)`:
                            one sentence per state, `null` for `unavailable` and before the first answer; `absent`
                            the button "Install the command-line tool" (`install`); `not_on_path` the sentence, the
                            line `export PATH="$HOME/.local/bin:$PATH"` with a Copy button and "Check again" (`install`,
                            which reads the login shell's PATH again); `shadowed` the other pi-studio's path and "Check
                            again"; `occupied` that a file is in the way and is never replaced, and "Check again"
                            (`state`, which only looks); `installed` a confirmation and "Check again" (`install`: a later `shadowed` or `not_on_path` shows without a restart);
                            `cliToolFailureText`), `cli-tool-actions.ts` (`readCliTool`, `runCliTool(daemons, call)` →
                            `{state}` or `{failure}`, never throw) (+ test). The app never edits a shell file.
                            `daemon-lifecycle.ts` also opens the screen by itself when the current SSH
                            entry's state becomes `stopped`, `not_installed`, `outdated`, `unsupported` or `failed`
                            (`remoteNeedsScreen`, also on mount); the workbench still never starts a
                            daemon by itself, Start is the user's button.
    connection/            With `host.daemons`, ConnectionBar draws DaemonSwitcher.tsx instead of the
                            url/password fields and Connect: the pill is a menu of entries + "Manage
                            daemons…"; picking another entry calls `switchTo` (page reloads), the
                            current one while down and Retry call `connectCurrent()`;
                            daemon-switcher-presentation.ts (pure `daemonSwitcherView`/`daemonChoice`)
                            (+ test). Without a registry the bar is unchanged.
                            With an SSH entry current and its daemon not `running`/`unknown`, the
                            switcher shows the remote state's label (`remoteStateView`); its Retry reuses
                            `connectCurrent`.
                            outdated-daemon.ts (pure `parseVersion`/`outdatedDaemonNotice`: numeric
                            semver compare; unparsable = absent) + use-outdated-daemon-notice.ts
                            (mounted in WorkspaceShell: one toast per established connection — `open`
                            + `serverInfo` — when `app.minDaemonVersion` is set and the daemon is older
                            or silent; informational only, features stay gated by `server_info.features`;
                            a reconnect reuses the first handshake's `serverInfo`; its "Open Daemons"
                            toast action (`noticeToastOptions`, only with `host.daemons`) opens the
                            Daemons screen, where Update is) (+ tests)
                            ConnectionBar (the 42px top row: brand (`ui-store.appTitle`)/version, status pill, url+password
                            fields, one primary connect/disconnect action, the two panel toggles —
                            design spec § 08; replaced Toolbar + ConnectionStatus),
                            connection-presentation.ts (+ test — `connectionBarView`/
                            `connectionDot`/`shortConnectionReason`/`isDialableTarget`, the single
                            ConnectionState→bar-state module)
                            AppUpdateIndicator.tsx + .module.css (U14's text as a small pill at the bar's
                            far right after the panel toggles, shaped like the daemon switcher: orange for an offer or a
                            restart, red for a failure, quiet for progress and "cannot install", with an
                            icon for what a click does; a button, a release-page `ExternalAnchor`, or
                            plain progress with a spinner; drawn only
                            when `host.updates` exists, so the browser bar is unchanged),
                            app-update-presentation.ts (+ test — `appUpdateView(state)` →
                            `{text, tooltip, tone, action}`, `null` for idle/checking/up_to_date;
                            `failed` retries `install` when it has a version, else `check`),
                            app-update-actions.ts (+ test — `runAppUpdateCommand`: install /
                            restart / check on the host, a rejection dropped because the host shows
                            it through its state), use-app-update.ts (`host.updates` as React state),
                            daemon update pill (`swe/features/self-update.md` § Workbench, sprint-137):
                            `UpdatePill` (in AppUpdateIndicator.tsx — the app pill's component given
                            `{text, tooltip, tone}`, an icon and an activation: button, link or none;
                            `AppUpdateIndicator` is its app binding) is drawn a second time by
                            DaemonUpdateIndicator.tsx, left of the app's pill, from
                            daemon-update-store.ts (`status: DaemonUpdateStatus | null` + a `revision`
                            that drops a `getDaemonUpdateStatus()` answer a broadcast or a disconnect
                            overtook; `restartAnnouncedAt` — set when a status says `restarting`, kept
                            across the disconnect's `reset()`, `isRestartExpected` for 4 minutes — so
                            the lifecycle does not probe the local daemon for the drop the restart
                            causes; `hydrate` sends nothing without the `daemonUpdate` capability)
                            kept by use-daemon-update.ts (`bindDaemonUpdate(status, client)` — open +
                            capable: subscribe to `onDaemonUpdateStatus`, then fetch; otherwise clear;
                            `useDaemonUpdateBoot` runs it per connection, mounted in WorkbenchBoot after
                            the viewer-settings boot), daemon-update-presentation.ts (+ test —
                            `daemonUpdateView(status)` → `{text, tooltip, tone, icon}`: available "Daemon
                            X" orange; installing/updating_extensions/restarting "Daemon updating" grey
                            spinner; failed "Daemon update failed" red; cannot_update with a version
                            "Daemon X available" grey; `null` for idle, checking and cannot_update
                            without a version; also `unavailableReasonText`/`failureCodeText`). Every
                            pill click calls `ui-store.openDaemonUpdateDialog()`. The status is cleared
                            while the socket is down, so the pill hides during a restart's reconnect.
    daemon-update/          The daemon update dialog (`swe/features/self-update.md` § Workbench, sprint-137
                            task-002), `DaemonUpdateDialog.tsx` (+ css) mounted in ConnectionBar, always,
                            so its result watcher runs while closed; opened by the pill via
                            `ui-store.daemonUpdateDialogOpen`. Pure modules with tests:
                            daemon-update-dialog-view.ts (`daemonUpdateDialogView({status, impact,
                            pageVersion, hostKind, result, wasUpdating})` → confirm (versions + counts:
                            "N agents running, M terminals open will stop" / "No agents are running and
                            no terminals are open.") | progress (3 stages) | restarting (status gone after
                            a running update, or `restarting`) | result (updated / rolled back / failed;
                            reload note only for a browser host, `updated`, and a page version that differs
                            from the daemon's) | cannot_update (reason + command; `link` when the
                            command is a web address, e.g. `unmanaged_binary`'s release page) | failed (message,
                            `MANUAL_UPDATE_COMMAND`, Retry) | none; a result wins over everything),
                            daemon-update-actions.ts (`startDaemonUpdate(client, applyStatus, {check})`:
                            Retry = check, then apply; a refusal `in_progress` re-fetches the status and
                            returns no error), daemon-update-shown.ts (per-`serverId` marker of the last
                            shown result `at` in `host.storage`, key `pi-studio-daemon-update-shown`;
                            unseen = newer than the marker, no marker = unseen). `use-update-impact.ts`:
                            agents from the daemon's `list_agents_request` on open and whenever this
                            client's own running count changes (`countRunningListedAgents`; the session
                            store alone misses an agent another client started after this one connected;
                            the store's count stands in until the answer or when it fails), terminals from
                            `list_terminals_request` on open and `terminals_update` (a broadcast beats a
                            slower list answer). The dialog keeps its own `result`/`wasUpdating` state
                            across the reconnect (the status store is cleared on disconnect); Escape
                            closes it except while restarting. Host kind: `app.platform === "desktop"` or
                            no `host.reloadPage` → desktop; the browser host sets `reloadPage`
                            (`window.location.reload()`, the only reload; `host-guard.test.ts` forbids it
                            elsewhere).
    sessions/               SessionList (handleDeleteWorkspace — loops `client.agent(id).delete()`
                            over a workspace's sessions, confirms conversations-only/files-
                            untouched, closes their tabs — file-explorer quick-wins-1; its rows are
                            also the drag source for chat→pane drops, and only for the workspace in
                            view; also renders the per-workspace "+ New session" row and the
                            pinned "+ Add workspace" footer, sprint-062), session-presentation.ts
                            (+ test — `sidebarSessionView`/`workspaceAttentionDot`, the single
                            SessionEntry→sidebar-row-state module, sprint-062), SessionItem
                            (presentational frameless row — status-only meta, `draggable` decided
                            by SessionList, sprint-062 redesign), SessionContextMenu,
                            WorkspaceGroupHeader (transparent 34px row, `surface1` on hover — plain chevron/avatar/medium
                            name/collapsed-only attention dot/count pill, v2 sidebar redesign; its
                            "⋮" keeps the per-workspace delete button alongside "New
                            conversation"), open-chat-tab.ts (shared "open a session as a chat
                            tab" dispatch — the sibling of files/open-file-tab.ts, and required
                            for the same reason: three call sites had grown their own copy of the
                            tab literal that `tabIdentity` keys the persisted layout off),
                            open-workspace, status-map,
                            workspace-grouping (+ collapseInactiveWorkspaces, used by
                            use-session-restore.ts to seed the sidebar's collapsed set on connect
                            — file-explorer quick-wins-1) (+ test)
    workspace/              TabStrip (ONE PER PANE — soft-pill tabs that shrink and ellipsise their
                            own label before the tab list scrolls (sprint-061 redesign); trailing
                            chrome (the "+" menu — New chat / New terminal / New molecule (hidden
                            when the molviewer plugin is disabled — sprint-073/task-005), all
                            targeting THIS pane — then a `.stripActions` cluster: SplitActions' Split
                            right / Split down, each disabled with a reason from pane-tree's
                            `canSplit`) stays outside that scroll container so it's reachable in a
                            narrow pane — sprint-049), tab-attention.ts (pure: which chat tab, if
                            any, gets the background `StatusDot` — running/error from session
                            status, or needs-input from sprint-068's agent-ui store, sourced by the
                            caller; sprint-069/task-004) (+ test), TabContextMenu (per-tab
                            right-click menu — single Close action, Radix cursor-anchored like
                            SessionContextMenu, mounted once in TabPanelHost; sprint-069/task-004),
                            TabPanelHost (flat host:
                            every open tab's panel is mounted
                            exactly once and absolutely positioned at its pane's fractional rect, so
                            rearranging panes never remounts a panel — sprint-049), PaneDividers
                            (one hit target per divider from pane-tree's `dividers()`; dragging
                            calls layout-store.resizeDivider, with the gesture pinned to the handle
                            via setPointerCapture so it survives crossing an iframe — see
                            § Invariants), DropPreview (drag chip + the resolved
                            drop region's ghost rect), pane-dnd.ts (pure drop resolution: pointer →
                            pane + region, and whether that means split, move, reorder, or nothing,
                            plus `containsPoint` for the native drag's own hit-testing)
                            (+ test), external-drag.ts (the sidebar→pane transport: one MIME per
                            dragged kind, payload decode, and the shared already-degraded region
                            resolution; documents why that half is native DnD and not dnd-kit. Also
                            the composer-only path-ref drag (`PATH_REF_MIME` + helpers, deliberately
                            NOT an `ExternalDragKind`), the `composerDropProps` marker and the pure
                            `yieldsToComposer` predicate the pane host consults — § Invariants
                            "Composer path drop")
                            (+ test), pane-layout-view.ts (pure store-tree → renderable
                            rects/dividers projection) (+ test), reopen-client-tabs.ts
                            (`tabFromIdentity` — the exact inverse of `tabIdentity` for the kinds no
                            daemon inventory can rebuild, replayed at boot from the persisted record:
                            file/diff/molecule; takes `isViewerEnabled` as an injected predicate
                            (`reopenClientTabs`'s only caller reads the store's module-level
                            `getState().isViewerEnabled`) so a disabled viewer's persisted
                            `molecule:<path>` reopens as the file-branch tab shape instead —
                            sprint-073/task-005, see AGENTS.md § Invariants "Who reopens a tab" and
                            "Viewer-disable gate")
                            (+ test), restore-active-workspace.ts (one-shot switch back to the
                            workspace that was in view, armed on connect and fired at the hydration
                            settle point — earlier would be overwritten by the next arriving tab,
                            since every open brings its own workspace into view) (+ test),
                            panel-registry,
                            pane-tree.ts (pure split-pane algebra: leaf/split node model, canSplit/
                            splitPane/removePane with per-branch depth cap and flat-run collapse,
                            paneRects/dividers/resizeAtDivider geometry, effectiveTree, and
                            parsePaneTree for untrusted persisted trees — no React, no store,
                            sprint-048) (+ test),
                            StatusBar (extension status chips after the segments; + status-bar-format.ts pure formatters, ContextMeter.tsx +
                            context-meter.ts pure meter state — sprint-074/task-006) — bottom
                            powerline bar, see AGENTS.md § Invariants "Status bar"
    workspace-picker/       OpenWorkspaceDialog (directory browser; sprint-186: a fixed
                            640 × `min(560px, 80vh)` card — `.card.card` beats the Dialog's own
                            max-height — whose `.listing` area is `flex: 1; min-height: 0;
                            position: relative` around a scrolling `.scroller`, so the path row and
                            footer never move and a loading spinner overlays without scrolling.
                            The browsed listing comes from `useExplorer(path, { enabled,
                            keepPrevious })` (`retry: false`; `keepPrevious` →
                            `placeholderData: keepPreviousData`, per observer, so the explorer
                            panel's own queries are unaffected): the previous rows stay, dimmed and
                            inert, until the next listing arrives, and after a 150 ms delay
                            (`use-delayed-flag.ts`'s `useDelayedFlag`) a spinner appears over them.
                            `fetchExplorerListing` now returns the daemon's `kind`
                            (`text`/`binary` for a file path, which has no entries) so a typed file
                            path is a distinct "file" state. picker-state.ts (pure + test) decides
                            everything the dialog shows: `listingState` (`loading-first`,
                            `loading-next`, `empty`, `list`, `not_found`, `unreadable`, `file`,
                            `error`), `stateMessage`/`stateDetail` (the copy, e.g. "This folder
                            doesn't exist." / "That's a file, not a folder."), `canOpen`/
                            `canCreateFolder` (true only for `list` and `empty`), `parentPath`
                            (Windows-aware; `/` stays `/`) and `joinPath`. The path field shows the
                            resolved path after each completed navigation, keeps typed text on
                            error, and the start path is seeded once per closed → open transition —
                            a workspace change while open never resets the browsed path. The New
                            folder editor is the first row inside the scroller)
    settings/               SettingsDialog (+ module.css) — the settings shell (sprint-065): a
                            900px `Dialog` with an icon+label category sidebar and a scrollable
                            content pane, opened by ConnectionBar's gear. `SETTINGS_CATEGORIES` (incl. the always-available Models category, sprint-178) +
                            `buildSettingsCategoryCapabilities` live in settings-categories.ts, a
                            separate module from `SettingsDialog.tsx` itself (sprint-073/task-006)
                            so `ConnectionBar` can import the registry EAGERLY — to gate the gear
                            on "is any category available" — without pulling `SettingsDialog.tsx`'s
                            own eager imports (`Dialog`, `LoginDialog`, `provider-auth-store`) into
                            the main bundle ahead of the gear ever being clicked; the panel
                            components stay `lazy()`-loaded regardless of which module imports the
                            registry array. Ten categories today: Model Providers
                            (`available: (caps) => caps.providerAuth`, capability-gated; first, so the
                            chat's "Connect a model provider" nudge lands on it), Appearance
                            (`available: () => true`, client-only — AppearancePanel (+ module.css):
                            a card per theme, each a miniature window drawn in that theme's own
                            `THEME_VARIANTS` colours (inline styles, never the live tokens), set
                            through ui-library's `useAppearanceControls().setMode`; a "Match the
                            system" switch (`mode: "system"`); and the zoom row (− / % / + / Reset
                            over `zoom-store`) when the host has `zoom`, else a line pointing to the
                            browser's zoom keys), Skills
                            (`available: (caps) => caps.skills`, capability-gated — sprint-075/
                            task-006; `skills/` below), Extensions (`available: (caps) =>
                            caps.extensionPacks` = `server_info.features.extensionPacks`, right after
                            Skills — sprint-160/task-003; `extensions/` below), MCP Servers
                            (`id: "mcp-servers"`, label "MCP Servers", lucide `Plug`,
                            `available: (caps) => caps.mcpServers` =
                            `server_info.features.mcpServers`, immediately after Extensions —
                            sprint-204/task-002, `mcp/` below), Context (`available: (caps) =>
                            caps.contextSettings` = `server_info.features.contextSettings`, right after
                            MCP Servers — sprint-192/task-006: ContextSettingsPanel.tsx (+ module.css, lazy)
                            draws context-settings-view.ts's `contextSettingsView(settings, pending)`
                            (+ test) — omp's four Compaction controls: Auto-Compact switch and the Method
                            Order / Threshold (Default + 10–95 %) / Token Limit (Default + 25K–500K)
                            selects, each with the chosen option's description, the three selects
                            disabled while Auto-Compact is off, a daemon value outside the offered
                            choices kept as an extra option, and `triggerText` — "On a 200K window,
                            compaction starts at N tokens" following the daemon's precedence (token
                            limit, then percentage, then window less Pi's 16,384 reserve), naming an
                            overridden percentage and a limit at or above the window that never
                            triggers. context-settings-actions.ts (+ test): `saveContextSettings(client,
                            patch, {applyResult, begin, end})` saves on every change, the `pending`
                            patch shows it meanwhile, a failure resolves the toast text and ends the
                            patch (the revert); `withoutPatch` ends only that save's keys. The panel
                            loads with `getContextSettings()` and follows `onContextSettingsUpdate`
                            (a broadcast that beats the first answer wins), so another window's change
                            shows in an open dialog), Viewers (`available: () => true`,
                            capability-INDEPENDENT — ViewersPanel (+ module.css) degrades its
                            Molecule Viewer and PDF Viewer toggle rows (a constant `VIEWER_ROWS`
                            table, one `ViewerRow` each) to disabled-reading-on with a "Requires a
                            newer daemon" note against a `viewerSettings`-incapable daemon rather
                            than hiding the row; see § Invariants "Viewer-disable gate" and
                            "Settings gear reachability"), and Daemon (`available: (caps) =>
                            caps.daemonUpdate` = `server_info.features.daemonUpdate`, sprint-137/
                            task-003): Privacy (sprint-157, `available: (caps) => caps.usageData`,
                            host-gated): PrivacyPanel.tsx (+ module.css, lazy) draws
                            privacy-view.ts's `privacyView(UsageDataView)` (switch state, the "this
                            run sends nothing: <reason>" line for the four `blocked` reasons, the
                            "Your anonymous ID" line) and its fixed `USAGE_DATA_SENT` list, the
                            destination, and a link to `USAGE_DATA_DOCS_URL`; a failed `setEnabled`
                            shows the error and the switch stays as it was; the ID is ellipsized and
                            selectable. DaemonSettingsPanel.tsx (+ module.css, lazy) draws
                            daemon-settings-view.ts's `daemonSettingsView({status, pendingAutoCheck,
                            now})` (+ test — version, install kind, "Last checked" wording
                            (`lastCheckedText`: Never / Just now / N minutes|hours|days ago), the
                            last check's `checkError` in words (`checkErrorText`), the update row:
                            up to date / checking / "Daemon X is available." + Update… / "Updating
                            to X…" + Show progress / the failure + Details / cannot_update with a
                            version → reason + How to update; with no version it reads "Up to date" —
                            the reason is only shown when there is something to install;
                            `checkDisabled` while checking or running) from `daemon-update-store`'s
                            status (the pill's own — no second fetch; `null` shows a spinner).
                            Milestone 6: install kind `binary` → "Single binary"; `view.skipped`
                            (`skippedText`) = "X was rolled back and is not offered; Check now to try it
                            again." under "Last checked" when `status.skippedVersion` is set; reason
                            `unmanaged_binary` has its own wording, and the dialog's cannot_update view
                            carries `link` (`isWebAddress(command)`) so the release page is also an anchor;
                            `autoCheckHelpText(kind)` is the line under "Check automatically" ("Ask npm…",
                            "Look for a newer release…" for a binary).
                            daemon-settings-actions.ts (+ test): `checkDaemonNow(client,
                            applyStatus)` — a failed check is the answer's `checkError`, so only a
                            failed request resolves a message; `changeAutoCheck(client, enabled,
                            {applyStatus, setPending})` — the switch is optimistic through the
                            panel's `pendingAutoCheck` state, ended in `finally` (after the
                            daemon's answer is applied, or on an error, which is the revert; the
                            message is shown inline). Every update action opens the shared update
                            dialog (`ui-store.openDaemonUpdateDialog`).
                            `SettingsDialog.tsx` also owns the stacked-dialog dismissal guard —
                            see AGENTS.md § Invariants "Stacked dialogs" (the login dialog and
                            the daemon update dialog, via `daemonUpdateDialogOpen`)
    provider-auth/          ModelProvidersPanel (+ module.css — the Model Providers category, two
                            sections: **Custom** on top (custom OpenAI-compatible providers,
                            `customEndpoint`, with URL, model count and Edit/Remove; while there are
                            none, one dashed "Add a custom provider" tile, afterwards an `Add`
                            button in the section header) and **Built-in** (one row per provider with
                            an auth-state badge, subscription tag, and login/re-login/logout
                            actions). `CustomProviderForm` opens inside the Custom section — an
                            inline form, not a dialog, so it never stacks on Settings; the Built-in
                            list stays below it; saving makes the daemon fetch the endpoint's model
                            list, there are no model ids to type; `custom-provider-form.ts` is its
                            pure validation + error text),
                            LoginDialog (+ module.css — drives one
                            login flow: every prompt kind, the status region, the OAuth
                            presentation (`auth_url` link + copy + QR, `device_code` with a
                            view-local countdown) rendered *concurrently* with a live
                            `manual_code` prompt, terminal success/error with `Try again`),
                            QrCode (+ module.css — wraps `qrcode`'s browser `toDataURL`; the only
                            browser-side QR in the app, and deliberately unthemed so it stays
                            scannable), login-flow.ts (+ test — the pure
                            reducer owning all step/ordering logic),
                            provider-auth-presentation.ts (+ test —
                            `providerAuthBadge`/`providerAuthLoginChoices`),
                            provider-auth-store.ts (the one-flow-at-a-time hand-off between the
                            panel's action and the dialog: pending login + `AbortController` +
                            `attempt`, which `LoginDialog` keys on so a retry remounts clean)
    extensions/             Settings → Extensions (sprint-160, `swe/features/extension-packs-settings.md`
                            § Public contract 4). extensions-presentation.ts (+ test — pure: `statusView`
                            status → label/tone, `reportLines`, `packState`, `autoSyncNote`,
                            `lastSyncLine`; shared with the onboarding summary), use-extension-packs.ts
                            (+ test — `useExtensionPacksQuery` over `listExtensionPacks()` under
                            `rpcKeys.extensionPacks()`, invalidated by `onExtensionPacksChanged` while
                            the connection is open and re-listed after a reconnect;
                            `useExtensionPackOperations`: ONE request at a time (`setPack` →
                            `setExtensionPacks(selection)`, `syncNow` → `syncExtensionPacks()`,
                            `updateAll` → `updateExtensions()`), the SDK's 15-minute limit so a long
                            install or update neither times out nor re-enables the controls early,
                            the answer replaces the cached list (a transport error keeps it and
                            re-lists: the daemon finishes anyway); one that worked shows a success
                            toast (`packSuccessText`), a failure stays as `failure` until the next
                            request or a dismiss; the pure `nextSelection`,
                            `removePackConfirmText`, `UPDATE_ALL_CONFIRM_TEXT`, `asListResponse`,
                            `controlsDisabled`/`syncRunningElsewhere`, `operationLabel`
                            ("Adding…"/"Removing…"), `describeOutcome`, `packSuccessText`),
                            extensions-layout.ts (+ test — pure: `extensionsLayout` puts each
                            installed package once, under the added pack that lists it (Core is
                            always added) or in Your packages, and counts what "Install missing"
                            installs; `packSummary`, `entryBadge`), ExtensionsPanel.tsx (+
                            module.css, lazy): a subtitle and Update all (confirms first: every
                            unpinned Pi package, `pi update --extensions`) in the header, the
                            automatic-installs note, a status bar while an install or update runs
                            (this panel's or another's; controls disabled), then two cards.
                            RECOMMENDED PACKS: the last sync and "Install missing (N)" beside the
                            label; per pack a header that opens and closes it (opens by itself
                            when something is missing), its summary ("2 of 3 installed"), and
                            "Always included" (core), Add pack, or a `⋯` menu with Remove pack…
                            (confirms first); its failure inline; its rows. YOUR PACKAGES
                            (YourPackages.tsx): the install field (a source or a pasted `pi install
                            …`, live hint from `parsePiPackageSource`, a "Use npm:…" button for a
                            bare name, Install confirms first), a failed install under it, then
                            the rows. Rows (PackageRows.tsx, shared): `PackageRow` for an installed
                            package (short name, the source as tooltip, a detail line, a Switch, a
                            `⋯` menu with Copy source and Uninstall…), `EntryRow` for a pack entry
                            Pi lacks (its reason as a label; a failed one opens its `lastError`),
                            `MoreMenu`, `FailureNote` (the sentence, pi's output behind "Show
                            details"). pi-packages-presentation.ts (+ test — pure:
                            `installFieldState` (the parsed `source`, hint, suggestion),
                            `packageName` (short name, scope, location, pinned version),
                            `packageDetail`, `resourceSummary`, `installConfirmText`,
                            `uninstallConfirmText`, `packageSuccessText`, `failureRowSource` (a
                            failure shows under its row while the package is listed, else under
                            the install field), `packageErrorText`), prerequisite-line.ts (+ test —
                            pure: `prerequisiteLine` turns a pack prerequisite's state (`host |
                            installing | ready | failed | off`; an unknown state passes through)
                            into "Python for plots: …" with `label`/`status`/`tone`/`busy`, a failed
                            one's last message line, `command`, "Next automatic try" and `retry`;
                            `refetchesPiPackages(reason)` is false for `prerequisite`),
                            PrerequisiteRows.tsx (the line under a pack's package rows in `PackGroup`:
                            spinner while installing; failed = the command in a code field with a
                            copy button and Try again = `syncNow`, disabled like the other controls;
                            a failed prerequisite opens its pack), use-pi-packages.ts
                            (`usePiPackagesQuery` under `rpcKeys.piPackages()`, invalidated by
                            `onSkillsChanged` and by `onExtensionPacksChanged` except reason
                            `prerequisite` (Python's state moves no Pi package: no refetch; the
                            pack list itself re-lists on every reason);
                            `usePiPackageOperations`: one change at a time for pack rows and your
                            rows alike, the answer's `packages` replace the cache, success is a
                            toast, a failure keeps `stderr`). No component tests (project policy);
                            the category registration is covered in `settings-categories.test.ts`.
    mcp/                    Settings → MCP Servers (sprint 204, `swe/features/mcp-servers.md` § Panel,
                            P7/P8). `McpServersPanel.tsx` (+ module.css): header Add… and Paste JSON…;
                            the `autoEnableCodemode` switch (absent = Pi's on default), configPath/
                            logPath, the `builtinDisabled` banner and the `config_unreadable`
                            read-only state (message + path, every write control disabled); rows
                            with name, transport summary (command basename + args / URL host),
                            status chip (`Checking…`, `Connected · N tools`, `Needs sign-in`,
                            `Failed`, `Disabled`, `Disconnected`, `Unavailable (<reason>)` when the
                            whole run failed, bare `Unavailable` for a row a finished snapshot left
                            out, or an unknown open state verbatim), Enabled switch (`patch` with
                            `expectedHash`), and a menu (Edit…, Test = status `refresh:true`, Sign
                            out per P8, Remove…; invalid rows get Replace via Paste JSON… and
                            Remove only); expanding shows tools with exposure, resources, the
                            last error and the `/mcp login <name>` hint for `needs-auth`.
                            RemoveDialog (`Dialog`) with Also sign out ticked by default when P8
                            offers it. `McpServerFormDialog.tsx` (+ module.css): add/edit with
                            name and transport fixed on edit (D22); stdio command/args/cwd/env,
                            HTTP URL/headers; description, exposure, collapsed Advanced
                            (timeout, protocol, `toolExposure` rows, `auth.provider` from
                            `useProviderAuthList`, HTTP only); kept stored secrets render an empty
                            field whose placeholder says one is set, untouched they ride
                            `keepSecrets`; an entry with `oauth` shows the edit-via-Paste-JSON
                            note; every validation reason is visible (inline or in the summary
                            next to the form for hidden/collapsed fields), and the body scrolls
                            inside the Dialog with header/footer fixed. `McpImportDialog.tsx`
                            (+ module.css): live parse of a whole `mcpServers` config or a bare
                            map, per-row New / Replaces existing (opt-in checkbox bound to the
                            `entryHash` the user saw) / Invalid + reason, one `import` request;
                            ticks survive edits while the row remains `replaces`, are pruned for
                            removed names / a changed hash, and while the text is temporarily
                            invalid nothing is pruned; `__proto__` is refused with a visible
                            reason. `use-mcp-servers.ts` (+ test): list/status queries keyed in
                            `rpc-keys.ts`, both push subscriptions (`mcp_servers_changed`
                            invalidates the list and marks the old status `running`;
                            `mcp_servers_status_update` replaces the snapshot), reconnect
                            re-list/re-status, one operation at a time, stale → warning toast +
                            re-list, every other refusal inline at the control from
                            `mcpRefusalText`, success toasts. Pure modules (node-tested):
                            `mcp-servers-view.ts` (rows, chips, transport summary, sign-out
                            eligibility P8, `/mcp login` hint, refusal text), `mcp-server-form.ts`
                            (form ⇄ entry, validation of the active transport, `keepSecrets`,
                            hidden-error summary, duplicate/rename/collision errors),
                            `mcp-import.ts` (parse, preview, opt-in hash binding, `import` payload,
                            invalid-row prefill).
    skills/                 SkillsPanel (+ module.css — sprint-075/task-006 list+toggle, sprint-076/
                            task-007 remove+update-all, sprint-077/task-007 toolbar Install
                            skill…: search box, a toolbar Update all (Agent Skills only) with
                            confirm/busy/dismissible error and collapsible per-engine result rows
                            (`UpdateAllResults`, today the one `agent-skills` row,
                            stderr collapsed by default), collapsible origin/package groups each
                            with its own dismissible inline error, an expanded package
                            group opening with `PACKAGE_UPDATE_NOTE` (updated, switched off and
                            uninstalled from Settings → Extensions), rows with a
                            Switch + a per-row Remove `IconButton` (shown only when
                            `skill.removable`, spinner while pending, dismissible inline error),
                            and a toolbar Install skill… button opening `InstallSkillDialog` —
                            mounted unconditionally (its own `open` prop toggles, see
                            InstallSkillDialog.tsx below) — none of these remove/update/install
                            RPCs patch the cache optimistically, see use-skills.ts below; `useSkillCategoryToggle` + `applyOptimisticCategoryToggle` switch a category through `setSkillCategories`),
                            InstallSkillDialog.tsx (+ module.css — sprint-077/task-007: source →
                            (preview & pick for `skills_repo`/`local_path`) → running → results,
                            step derived purely by `skills-presentation.ts#installDialogStep` from
                            `useSkillPreview`/`useSkillInstall`'s in-flight/settled state, never
                            stored on its own; a package source (`pi_npm`/`pi_git`) cannot advance
                            and shows `PACKAGE_SOURCE_NOTICE` (install it from Settings →
                            Extensions); pick rows default
                            checked iff `valid`, disabled with no reason text beyond an "Invalid"
                            badge when invalid, an `exists` row needs its own "Already installed —
                            replace" checkbox before `resolvePickedSkillNames` includes it; results
                            render per `ItemResult` with collapsible `stderr`, "Done" dismisses and
                            closes), skills-presentation.ts (+ test — pure: category rows and groups (`CategoryRow`) and their search;
                            `buildSkillGroups(skills, packages, query)` search-then-group in one pass
                            (`SkillGroup.categoriesLocked` when the package is switched off: the panel
                            disables its category switches and says so, K21),
                            `packageHeaderBadges`, `skillErrorMessage` —
                            error-string → message, unknown strings verbatim —, `skillRemoveConfirmText`
                            (origin-specific Remove confirm text), `UPDATE_ALL_CONFIRM_TEXT` (Agent
                            Skills only; points to Settings → Extensions for Pi packages),
                            `PACKAGE_UPDATE_NOTE`, `updateAllTargetLabel` (`"agent-skills"` →
                            "Agent Skills", unknown verbatim),
                            `detectedSourceLabel`/`isPackageSourceKind`/`canAdvanceFromSource`
                            (the source step's live label + Next-enabled rule, wrapping the SDK's
                            `detectSkillSource`; false for package kinds), `PACKAGE_SOURCE_NOTICE`,
                            `installDialogStep` (the one step machine: source/previewing/pick/
                            running/results, derived from preview/install in-flight+settled
                            booleans), `buildPickRows`/`resolvePickedSkillNames`/
                            `pickedSkillsNeedReplace`/`hasNoPickedSkills` (pick-row default-checked
                            + Replace-gating rules — `skills_install_request`'s `replace` flag is
                            request-wide, so it's computed true iff ANY sent name is an `exists`
                            row with its own Replace checkbox checked)), use-skills.ts (+ test —
                            `useSkillsQuery` (`rpcKeys.skillsList()`, invalidated by
                            `onSkillsChanged`), `useSkillToggle` (optimistic `setSkillEnabled`,
                            exact-prior-value rollback + per-row `rowErrors` on a domain failure or
                            thrown error — never a toast, see § Invariants "Skills panel toggle"), `useSkillRemove` (`skills_remove_request` for one
                            top-level skill, keyed by `path`; NEVER optimistic — on success the response's
                            `{skills, packages}` wholesale-replaces the cache, a domain failure or
                            thrown error surfaces as `errors[path]`), `useSkillUpdateAll`
                            (`skills_update_all_request`, no per-row target; on success
                            wholesale-replaces the cache AND keeps the full response — including
                            its `results[]` — until the next attempt or an explicit dismiss, so the
                            panel can render its result rows), `useSkillPreview`
                            (`skills_preview_request`, no cache interaction — a preview mutates
                            nothing), `useSkillInstall` (`skills_install_request`; on success
                            wholesale-replaces the cache AND keeps the full response — including
                            its `results[]` — until the next attempt or an explicit reset, so
                            `InstallSkillDialog` can render its results step);
                            `applyOptimisticSkillToggle` exported standalone, same no-jsdom
                            convention as `login-flow.ts`.
    onboarding/             onboarding-flow.ts (+ test — the desktop onboarding's decisions, no React,
                            `swe/features/desktop-onboarding.md`: `onboardingReducer` over the steps
                            `welcome-1..5 | persona | daemon | provider | interests | summary` (events continue,
                            back, skipIntro, choosePersona, chooseKind, submitted, stateChanged,
                            providersChecked, interestsEligibility, interestsEnded, retry, chooseAnother,
                            finish; the existing stage waits for its own daemon instead of choosing one,
                            and `exit: "handover"` is D26; the provider step is left for `interests` only when
                            `state.interests.eligible` — R2, set by the page with `interestsEligibility` —
                            else for the summary; in `interests` only `interestsEnded{outcome:
                            InterestsOutcome}` (`saved{labels, alwaysLabels, setup?} | save_failed{setup?} |
                            unavailable | skipped`, R8) leaves, every other event is ignored; `null` outcome
                            reads as `skipped`),
                            `daemonOutcome` (`waiting{text}` | `failed{reason, retry}` | `connected` from
                            the local/remote states, a coded transport failure and the run's clock:
                            15 s `DIAL_LIMIT_MS` from the first dial for an address and
                            from `running` without `open` for local and SSH, otherwise the host's own
                            states), `daemonAutoAction` (SSH install/update/start, a look at an `unknown`
                            SSH state, and connect, P4; Stop and Restart are the Daemons screen's, never run
                            here: `remoteOutcome` narrows a failed state's first action to `DaemonAction`'s
                            `start | refresh | install | update`, and `stopping` waits with "Stopping…"),
                            `canChooseAnother` (a failed new-stage attempt only, D27),
                            `shouldShowProviderStep` (P5), `personaPlan` (`viewersOn`, `packsAdded`, `packLabel`: the summary's
                            pack row label, "MolAgent science tools" for `scientist`), `packSelectionWith`),
                            welcome-screens.ts (+ welcome-assets.test.ts — the five welcome topics'
                            placeholder texts, alt text and imported `assets/welcome-<n>.webp` stills
                            (1440 × 810 screenshots of the app on a demo project, the project's own, see
                            `desktop/ATTRIBUTION.md`), `welcomeImageSources` (the optional `animated`
                            file unless `prefers-reduced-motion: reduce`, then the still; a broken one
                            falls to the next), `welcomeKeyAction` (←/→, Alt+Left, Enter, none in a text
                            field); the test enforces O16: each file ≤ 400 KiB, all ≤ 2 MiB, 1440 × 810),
                            WelcomeScreens.tsx (controlled: `step`, `onStep` for dots/←/→/Back/Continue,
                            `onFinish` for "Get started", optional `onSkip`; owns the welcome screens'
                            keys and focuses the headline; a broken image keeps its 16:9 box; the content
                            scrolls at 480 × 320), WelcomeTour.tsx (the modal replay in a ui-library
                            `Dialog`; closes on Esc, Close, "Get started"; step in local state, so each
                            opening starts at screen 1) and WelcomeTourMount.tsx (mounted in
                            `WorkspaceShell`: subscribes to `getHost().onboarding?.onTourRequest`, loads
                            `WelcomeTour` lazily on the first request; nothing without the member),
                            Onboarding.tsx (+ `.module.css`; lazy-loaded by `Workbench`, so the browser
                            bundle never loads the onboarding: fills the window, `begin`s the store, renders
                            `WelcomeScreens` for welcome-1..5 — `onStep` becomes `continue`/`back` events
                            via `welcome-moves.ts` (+ test), `onFinish` → `continue`, `onSkip` → `skipIntro`;
                            Enter/Alt+Left are not bound again there — and the step component of
                            `STEP_COMPONENTS` for the rest; mounts `useDaemonFollower` for the whole run
                            (the existing stage connects while the screens are read); calls `onEnd` once the store's hand-over is
                            done), onboarding-store.ts (+ test; zustand: `flow` = the reducer's state, so the
                            chosen persona is `flow.persona` and the way out `flow.exit` (kept after the
                            hand-over), `begin(stage)` (idempotent; the existing stage calls `connectCurrent`
                            at once, the new stage connects to nothing), `dispatch(event)`, `finishHost()`
                            = `getHost().onboarding.finish()` once per run; on an exit it awaits `finishHost`,
                            then `setAppName(appNameOf(persona))` (app-name.ts: Scientist → `molagent`, Coding →
                            `pi-studio`; a failure is logged, the title stays) and `ui-store.setAppTitle`
                            (the host call is made once per run: `recordAppName(persona)`, called with
                            `finishHost` when the chosen daemon connects so a quit after "done" keeps the
                            name; the exit calls it again only after a failure), then clears `useDaemonsStore.open`, or sets it on `"handover"` (D26), then
                            `ended`; `begin` also resets the persona run and an exit calls `endPersonaRun`),
                            onboarding-steps.tsx (`STEP_COMPONENTS`: persona, daemon, provider, interests, summary),
                            step-props.ts (`StepProps` `{flow, dispatch}`), StepFrame.tsx (+ `.module.css`:
                            the frame of a non-welcome step: `data-onboarding-step` root, title focused on
                            entry, scrolling content, footer with `actions`, Back and the primary button —
                            no footer when a step passes none, and `primary` is optional —;
                            Enter and Alt+Left via step-keys.ts (+ test: `stepKeyAction`, `stepKeyTarget` —
                            a radio card is not a text field)), PersonaStep.tsx (+ `.module.css`: "Choose your
                            workspace" — two cards, "Coding" and "Computational Chemistry - MolAgent", each
                            with a decorative lucide icon (`Code`, `Atom`) above its title, as a native
                            radio group, "Coding" preselected; card texts live in the component, R11), DaemonStep.tsx (+ `.module.css`:
                            the daemon step — three cards as a radio group, each input carrying
                            `data-onboarding-choice="local|ssh|direct"` and, when disabled (no
                            `localDownloadBytes`, P8), `aria-disabled="true"`; below them the chosen kind's
                            `DaemonForm` (kind fixed, `formId` set, submitted by the footer's Connect) or
                            nothing for "This machine" (Continue); then the progress, or the failure with
                            Retry and "Choose another" (D21, D27); the existing stage shows the progress
                            only), daemon-step.ts (+ test; pure: `daemonCards`, `daemonPrimaryLabel`,
                            `transportFailureOf` — the connection store's `error` while the status is not
                            `idle` becomes a coded failure: a direct message
                            matched like `shortConnectionReason` (auth, certificate, host name), else the
                            message as written —, `dialClockRunning` (the 15 s clock: first dial for an
                            address/link, `running` for local/SSH), `followedOutcome` (+ what
                            `connectCurrent` rejected with), `daemonStateKey`, `autoActionKey`) and
                            use-daemon-step.ts (+ test; `useDaemonFollower`, mounted by `Onboarding` for the
                            whole run: dispatches `stateChanged` from the registry snapshot, the connection
                            store and the clock, runs `daemonAutoAction` once per run and state, ignores a
                            failure the state still shows from before the run began (until the state has
                            left it: `staleFailureKey`), and on `open` with
                            `server_info` calls `setAttempt(null)`, `finishHost()` (O6, D16) and `recordAppName`, and applies
                            the persona through `persona-apply.ts` once the persona step is past;
                            `submitLocal` (`select("local")`, `submitted`, then `daemons.local.start()` —
                            always, since the launch probe is skipped on the new stage), `submitAttempt`
                            (`setAttempt(id)`, `select(id)`, `submitted`, then `connectCurrent` for an
                            address/link; SSH is driven by the follower), `retryDaemon`,
                            `chooseAnotherDaemon` (closes the connection, removes the entry, clears the
                            attempt — kept recorded when the removal failed), `runDaemonAction`). After a
                            hand-over from the new
                            stage `useConnectionBoot` finds the connection open and does not dial again.
                            persona-apply.ts (+ test; no React: `personaDue(flow)` — the chosen daemon is
                            connected and the persona step is behind, which on the existing stage is later
                            than the connection —, `applyPersonaWhenConnected(persona, daemonId)` once per
                            run: waits for an open connection to that registry entry, hydrates
                            `viewer-settings-store` (the boot hook is not mounted), turns `molviewer` on
                            unless the daemon has no capability or it is already on, then starts the pack
                            request; "Coding" sends nothing; `endPersonaRun` marks the pack store ended and,
                            on the D26 hand-over, keeps the "Scientist" choice waiting for the daemon that
                            could not be reached; `resetPersonaRun`), pack-install-store.ts (module-level
                            zustand, reset per run, outlives the onboarding: `start(client, ["science"])`
                            lists the selection first and sends `setExtensionPacks([...selected, "science"])`
                            — nothing when it is already selected, but it then polls the list every
                            `SYNC_POLL_MS` while a sync is running —, `retry` = `syncExtensionPacks`; an
                            answer from an earlier run is dropped; a request settling after `markEnded`
                            gives a toast with "Open Settings" → `useUiStore.openSettingsAt("extensions")`),
                            pack-install.ts (+ test; the summary's line per `PackState` and the toast),
                            provider-step.ts (+ test; `providerStepShows` = P5's skip rule + pending/error,
                            `providerConfigured`, `providerLine`), ProviderStep.tsx (+ `.module.css`: checks
                            the list, then `ModelProvidersPanel` + its own `LoginDialog` — Settings is not
                            mounted —, Continue once a provider is configured, Skip; a login in flight is
                            cancelled on leaving), summary-step.ts (+ test; `summaryView`: rows "Daemon",
                            "Connection", "Version", "Model providers", the persona's `packLabel` row with its
                            line for "Scientist" followed by the prerequisites and R9's "Skill categories"
                            (`saved` → ticked labels or "None (<always labels> only)"; `skipped`/`null` → "All.
                            Change them in Settings → Skills"; `save_failed` → warning; `unavailable` → no row)
                            and "Machine setup" (the catalog's `setup`, only for `saved`/`save_failed`) rows
                            from `input.interests` (`InterestsOutcome | null`), and C1's outdated-daemon warning
                            from `outdatedDaemonNotice(app.minDaemonVersion, version)`; `packWait` maps the
                            pack request to `installing | ready | failed` for the interests step, R3/R4; an
                            answered request whose entries are still pending is `failed`, the store having
                            waited out a running sync; `summaryButtonLabel(persona)` = "Start using <app
                            title>" from `app-name.ts`) and
                            SummaryStep.tsx (+ `.module.css`: `summaryButtonLabel(persona)` = `finish`, Retry on a
                            failed pack or a failed prerequisite (`syncExtensionPacks`), `interests:
                            flow.interests.outcome` and the live pack list's `prerequisites`
                            (`useExtensionPacksQuery`) into `summaryView`, which adds a "Python for
                            plots" row under the pack's), interests-step.ts
                            (+ test; pure: `interestsEligible` — R2: the persona's plan adds packs, the
                            daemon connected and not after an exit, `server_info.features.skillCategories` —,
                            `interestsEligibilityToSend` — the answer to dispatch, only on the daemon and
                            provider steps, so a dropped connection in the step does not end it (R10) —,
                            `interestsPlan(pack)` → `installing | unavailable | ready` from `packWait`,
                            `packIdentities(pack)` — the identities the pack request's answer names —,
                            `categoriesFor(identities, skillsList)` → one `InterestsGroup{source, setup,
                            categories}` per package whose categories include one that is not `always` (R5),
                            a switched-off package yields no group; the checkbox model over `InterestsTicks`
                            (`initialTicks` — defaults, or the current states for a package where a
                            non-`always` category is already off (K22) —, `toggleCategory`,
                            `selectAllState` `checked | unchecked | mixed`, `toggleAll`, `selectedText`;
                            `always` categories are listed but have no switch and are not counted),
                            `requestsFor` — one `{source, enabled}` per package naming every non-`always`
                            id (R7) — and `interestsOutcome(groups, ticks, answers)` (R8)), and InterestsStep.tsx
                            (+ `.module.css`: `data-onboarding-step="interests"`; the wait ("Installing science
                            tools…", no footer) drives `interestsPlan` — `unavailable` dispatches `interestsEnded`;
                            when `ready` it calls `listSkills()` once and `categoriesFor(packIdentities(pack), list)`,
                            empty or failed → `skipped`; then question, subtitle, Select all (native checkbox,
                            `indeterminate` for mixed) with "<n> selected", a divider and one native checkbox per
                            non-`always` category; Continue only, "Saving…" while `setSkillCategories` runs per
                            `requestsFor` (a rejection counts as not ok), then `interestsEnded`), and
                            use-interests-eligibility.ts (`useInterestsEligibility`, mounted by `Onboarding`: a
                            layout effect dispatching `interestsEligibility` from `interestsEligibilityToSend`
                            and the `skillCategories` feature flag).
    chat/                   ChatPanel, Timeline (+ timeline-empty.ts — pure `emptyTimelineView`:
                            "Loading conversation…" vs "No messages yet" from `hasHistory` +
                            `timeline.loaded`; older-pages.ts — pure `shouldRequestOlderPage` and
                            `loadOlderPage(client, sessionId)`; use-older-pages.ts — the scroll
                            hook that drives it, see Invariants "Older pages load on scroll";
                            onboarding-nudge.ts — sprint-065/task-006's
                            pure `shouldShowProviderOnboardingNudge`: the empty-timeline slot
                            doubles as the "connect a model provider" CTA when the daemon has the
                            capability and every provider is a confirmed `configured: false`;
                            `"unknown"` — a bounded-out `checkAuth()` — suppresses the nudge exactly
                            like a confirmed `true` does, kept out of the `.tsx` for the same
                            jsdom-less reason as `slash-commands.ts` below), StatusLine +
                            status-line.ts (the one busy line above the composer card; pure
                            `deriveStatusLine`/`escStop`, unit-tested — see AGENTS.md § Invariants
                            "Agent status line"), prompt-history.ts (pure ↑/↓ recall helpers),
                            switch-model.ts (the one model-switch action shared by the menu and
                            Alt+] / Alt+[, plus pure `cycleTarget`), Composer
                            (bordered card: textarea + bottom action toolbar), ModelMenu (that
                            toolbar's model-selector searchable popup, grouped by provider,
                            sprint-043 — see AGENTS.md § Invariants "Model selector" and
                            "Grouped pickers"), ThinkingMenu (that toolbar's thinking-level
                            picker, sprint-070 — mounted immediately after ModelMenu, see
                            AGENTS.md § Invariants "Thinking-level selector") +
                            thinking-level-source.ts (pure draft-time level-list decision,
                            unit-tested), CommandMenu (composer's `/`
                            slash-command popup — see AGENTS.md § Invariants "Slash-command
                            picker") + slash-commands.ts (pure token/filter/apply logic,
                            client built-ins + `parseBuiltinInvocation`, unit-tested),
                            composer-gate.ts (+ test — pure `canSubmitDraft`/`canCompact`,
                            sprint-074/task-008), composer-busy.ts (+ test — `isComposerBusy`),
                            composer-send.ts (+ test — `sendPrompt`: materialize, send, then
                            `running` when accepted or a failed row + reason toast when refused;
                            `sendFailureToast`; sprint-152), composer-path-drop.ts (+ test — pure `refRoot`/
                            `relativeRefPath`/`formatRefToken`/`planInsertion`/`decideComposerDrop`
                            for dropping a Files-tree row onto the composer, sprint-081;
                            `splitPathRefs` splits a multi-row drag's newline-joined `PATH_REF_MIME`
                            — every path is inserted, and the whole drop is refused when any path is
                            outside the workspace, sprint-189), use-bottom-anchor (the timeline's bottom-anchor
                            controller: scroll/resize listeners over timeline/bottom-anchor.ts's pure
                            state machine; `pinToBottom`, `leaveTail`), scroll-input.ts (the reader's
                            input on the scroller, tracked once for use-bottom-anchor and
                            deferred-scroll: `createScrollInput`), deferred-scroll.ts (+ test — the
                            virtualizer's `observeElementOffset`/`scrollToFn` that hold scroll corrections
                            while the reader scrolls; `scrollTop(el)` the logical offset, `jump` a write
                            that is never held), use-row-folds.ts (the timeline's fold state:
                            `useRowFolds` in `Timeline`, `RowFoldsProvider`, `useRowFold(row.id)` in the
                            rows), prompt-navigator.ts (the registry
                            between use-shortcuts and each mounted `Timeline`: `registerPromptNavigator`,
                            `stepToPrompt`), Attachments, ExtensionWidgets.tsx
                            (string `setWidget` blocks: `aboveEditor` between `TodoPanel` and `Composer`,
                            `belowEditor` under it),
                            rows/ (Assistant/User/System/Error/Compaction rows, ReasoningRow (a muted `Thinking · N lines · HH:MM`
                            disclosure line over a `surface2`-tinted markdown body, folded by the
                            row-folding rule; folded it keeps a three-line plain-text preview of the thought,
                            an open one nobody opened by hand shows its last 12 lines;
                            reasoning-header.ts / reasoning-preview.ts (+ tests) the pure header text and
                            preview text; Collapse.tsx (+ `.module.css`) the animated height of a fold),
                            CustomMessageRow (an extension's `custom_message` as one quiet line: humanised
                            label, content, time; markup text as a folded line or card, code view,
                            Details / Raw text footer, images; `markupViewOf`, `bare`; its fold from `useRowFold`),
                            CustomStack (a run of same-type custom rows: one closed line with the shared
                            text and a count, an open log, last 50 shown), NoticeRow (an extension `notify`: level rail, line breaks
                            kept, cut at 12 lines with "Show all"; notice-text.ts (+ test)),
                            AttachedImages (thumbnails + full-size dialog shared by UserRow and
                            CustomMessageRow), ToolCard (labelled sections; an
                            extension `tool` shows ToolArguments.tsx's field list with "Copy as JSON" through
                            `getHost().clipboard`, and clickable image thumbnails) — UserRow's
                            `onFork` prop renders the hover-revealed `FORK_ROW_TOOLTIP` IconButton
                            on `RowShell`'s meta line, sprint-072/task-002), fork-gate.ts (+ test —
                            `canOfferFork`, the pure session-level visibility predicate: capability
                            + not-running + a live process), fork-correlation.ts (+ test —
                            `isConfirmedUserRow`/`collectConfirmedUserRows`/
                            `buildConfirmedOrdinalByRowId`/`correlateForkTarget`: positional
                            ordinal correlation between a clicked row and a fresh `forkMessages()`
                            result, verified by whitespace-normalized text equality, falling back
                            to the picker on any ordinal/text disagreement — see AGENTS.md §
                            Invariants "Conversation fork"), use-fork-action.ts (combines the
                            gate + ordinal map + `forkMessages()` click handler into one
                            `ForkRowWiring` `Timeline` threads through `renderRow`/
                            `renderComposedItem` to each `UserRow`; runs `fork-run.ts`,
                            never renders a dialog itself), fork-run.ts (+ test — `forkFromRow`/
                            `openForkPicker`/`forkFromPicker`: the fork flows over the stores and
                            a structural client; one `fork-store` slot per source agent),
                            fork-result.ts (+ test — `applyForkSuccess` hydrates the new session,
                            opens its tab beside the source's and fills ITS draft;
                            `applyForkError`/`forkFailureToast` map `rpc_error` codes to toasts),
                            features/sessions/agent-session-entry.ts (+ test — `sessionEntryOfAgent`
                            and `restoredAgentOfEntry`, the `list_agents` entry → session mapping
                            shared by session restore and fork),
                            cancel-restore.ts (+ test — sprint-187, "Stop puts the prompt back":
                            the pure restore model. `recordOwnSend(sessionId, clientMessageId,
                            {text, images, steer?})` keeps this window's last 20 sends per session in
                            memory (text as typed, not the stand-in "Describe this image");
                            `currentTurnPrompt(rows)` is the last non-steer user row after the last
                            cancel/error row (`turn_canceled` leaves a system row "(canceled)",
                            `turn_failed` an error row, `turn_completed` none; the reducer drops
                            `turnId`, so this is the turn boundary); the intent machine `arm`
                            (only for an own send), `onTurnCanceled` (single-shot, 60 s expiry →
                            the send or null), `onTurnEnded` (completed/failed clear), `disarm`,
                            `forgetSession`), cancel-restore-apply.ts (the effect half:
                            `registerComposer(sessionId, focus)`, `applyTurnEnd(sessionId, kind)`
                            merges a restored prompt into the draft with the steer-Edit rule —
                            restored text, a blank line, the draft; images appended — and focuses
                            the composer with the caret after the restored text;
                            `showStopFailed` toasts "Couldn't stop the agent"; a removed session
                            is forgotten), queue-actions.ts (+ test — the `steeringControls` queue controls, pure +
                            store-driven: `mergeIntoDraft`, `countQueuedRows`/`showQueueBar`,
                            `canShowRowActions`, and `editQueuedMessage`/`forceQueuedMessage` mapping every
                            answer `reason` to a toast or a merge into the composer),
                            use-queue-actions.ts (feature flag + `QueueRowWiring` for `Timeline`'s
                            `UserRow`s + the bar's state), QueueBar.tsx (the "N queued" bar with
                            Send all now above the composer card, two or more queued rows)
    agent-ui/               Extension-UI dialog rendering (sprint-068 — see AGENTS.md § Invariants
                            "Extension UI dialogs"): agent-ui-store.ts (the app-scoped controller
                            wiring over `@av-pi-studio/client`'s `AgentUiController`/
                            `agent-ui-state.ts`) + AskCard.tsx (the card itself, every method kind,
                            every lifecycle state) + its module.css, keyboard.ts (pure: per-kind key
                            claim, hint content, the two-step Esc state machine), ask-list.ts (pure:
                            pending/resolved merge order, past-four collapse, recovered-marker
                            detection), ask-placement.ts (pure: where timed items — dialog cards and notice
                            rows — sit among timeline rows: `placeTimedItems` is chronological
                            insertion, never a sort, rows never reorder; `mergeTimedLists`
                            interleaves the ask and notice lists),
                            surface-model.ts (pure: status chips — one line, 24 characters, at most 4 then `+N` —
                            and the widget 10-line cut; `useAgentUiStatus`/`useAgentUiWidgets` in
                            agent-ui-store.ts feed them from the SDK's `statusSurfaces`/`widgetSurfaces`,
                            cached by content for stable references),
                            outcome-line.ts/option-layout.ts/prompt-text.ts/deadline.ts
                            (pure presentation decisions the card renders, no DOM/React; prompt-text.ts's
                            `cardLabel` = the one-line label of resolved/collapsed-pending cards: the title's
                            first non-blank line, else the method, full title in the `title` attribute),
                            notify-effect.ts (pure `notify` effect → toast copy/variant/duration +
                            `shouldToastNotify` (toast only when the chat is not visible) +
                            § 11 announcement copy, sprint-069/task-006/008), announce.ts (pure §
                            08 pending-question-transition → announcement decision, task-008 — see
                            AGENTS.md § Invariants "Announcements")
    questionnaire/          The `ask_user_question` questionnaire form (sprint 172,
                            `swe/features/questionnaire-form.md`). Pure half: rpiv-walker.ts =
                            THE MIRROR of rpiv-ask-user-question 2.16.0's `rpc-fallback.ts`/`tool/types.ts`/
                            `normalize-params.ts`/`response-envelope.ts` — re-check on a bump; drift fails
                            closed: `parseQuestionnaire(tool)` (null unless the arguments are exactly the
                            walker's; only preview strings may be cut), `expectedDialog`/`matchDialog`
                            (method, title prefix, option lines + one sentinel line of any text),
                            `responseFor` (option line verbatim; own text always via the sentinel then the
                            follow-up input), `encodeMulti` (`"1,3; text"`, `"; text"` when none checked),
                            `answersFromDetails(details, questions, detailsCut?)` (Q1; null → generic card).
                            binding.ts = `bindQuestionnaires(rows, pending, resolved, released?)` →
                            `{byCallId, owned}` (views `open`/`answered`/`declined`/`unrecognised`/`generic`;
                            two running calls, out-of-order owned pending dialogs, timed dialogs and rows
                            without a timestamp fail closed; `unrecognised`/`generic` and calls in
                            `released` hand their dialogs back to the ask list; a dialog may be stamped up to
                            `START_SKEW_MS` before its call's row, which the daemon stamps after an async hop).
                            draft.ts = per-question draft (option | checked + own text), `isComplete`,
                            `draftAnswer`. submit.ts = the Submit sequence: pure `nextSubmitAction`/
                            `nextCursor` + `runSubmit(env, …)` over an injected env (10 s `DIALOG_WAIT_MS`);
                            stops `stopped_asking`/`respond_failed`/`answered_elsewhere`. answer-view.ts =
                            labels vs typed text of an answer. form-state.ts = `formStatus` (ready/waiting/
                            reconnecting/busy/locked and its line; "another window" = the extension moved
                            past what this window first saw while it was idle), preview-pane choice.
                            form-keys.ts = Enter (Next / Submit, never on a button) and the Esc hint.
                            announce-context.ts = `questionnaireAnnounceContext(prev, next, env)` for
                            `computeAnnouncements`. ask-fixtures.ts = literal copies of rpiv's dialogs for
                            the owner's three questions (tests only). Stateful half: draft-store.ts =
                            zustand, page lifetime, per agent and `callId`: draft, active tab, `seenSent`
                            and submit state (`idle`/`submitting`/`declining`/`sent`/`stopped`), dropped with
                            the agent's session; `stopped` calls are the binding's `released` set.
                            submit-runner.ts = `submitQuestionnaire` (drives `runSubmit` with `respondToUi`
                            and the live dialogs; speaks "Answers sent" or the stop reason) and
                            `declineQuestionnaire` (cancels the current dialog: rpiv declines the whole
                            call). QuestionnaireCard.tsx (+ .module.css) = the form: tabs + Review, radio/
                            checkbox rows, own-answer field, preview pane (under the options below 500px of
                            card width), footer; renders only for an `open` view. AnsweredGroup.tsx
                            (+ .module.css) = a finished recognised call (`answered`/`declined` view): "✓ N
                            answered" / "Declined", one row per question (`AnswerLine`: labels bold, typed text
                            italic quoted + "typed", "nothing selected", a daemon-cut text ends with "…"),
                            "preview ▸" opening the chosen option's preview inline (`answer-view.ts`'s
                            `chosenPreview`: the call's arguments first, else `details`' own `preview`), and
                            "Arguments & raw output" = `ToolBodySections` (extracted from `ToolCard`)
    figures/                Timeline figures (sprint 180, `swe/features/timeline-figures.md`). Pure half:
                            figure-details.ts = `parseFigure(row)` (the `Figure` of a `tool`-kind, `completed`
                            `show_figure` row without `detailsCut` whose `details` parse with the protocol's
                            `figureDetailsSchema` and `version === 1`; anything else `null` → the ordinary
                            `ToolCard`, P6) and `figureLinks(figure)` → `{saved, current}` (D10: `saved` is the
                            script copy under the script's own name, since the copy is stored under a content
                            hash; `current` is Script, Data, Source; each entry only when its path is present,
                            an empty group is left out); `CURRENT_FILES_TOOLTIP` is the `Current files` tooltip.
                            figure-view.ts = the row's pure view state (`figureImageView` loading/ready/failed
                            from the inline image state, `figureFrame` reserved aspect ratio and max width within
                            `FIGURE_MAX_HEIGHT_PX`, `figureAlt`, `figureLinkGroups` with the `<name> (saved)` tab
                            label); figure-folding.ts = `toolFoldInput` (a figure row yields no fold input);
                            FigureCard.tsx (+ `.module.css`) = the row on `RowShell`.
    files/                  FilePanel, FileExplorer (tree view: lazy per-directory expansion
                            tracked in explorer-store + fetched via use-explorer-tree, rows
                            flattened by file-tree.ts and rendered through
                            @tanstack/react-virtual, keyed by file-tree.ts's `rowKey` — see
                            AGENTS.md § Invariants "Files tree root row"; the workspace cwd is
                            the tree's own first row, collapsible, with children at depth 1,
                            pinned above the scroller (only the rows after it are virtualized;
                            a click on it focuses the list, which owns the keyboard)
                            and carrying the New file / New folder / Upload icon buttons;
                            upload targets the workspace root;
                            `ActivityLines` (sprint-119) draws the transfer-activity-store's
                            activities under the header, one line each with a `Cancel: <label>`
                            button, at most four and then `and N more`; the explorer's one
                            transient status also shows the store's `lastResult` (then clears
                            it); the row menu, `SaveFileButton` and `PdfViewer` stay silent for
                            an `AbortError`;
                            dragging files in from the OS uploads into the hovered row's
                            directory (or the root when dropped on empty space) — restored after
                            an earlier removal (it briefly made the whole panel an ambiguous drop
                            zone) by discriminating the drag kind up front via `dataTransfer.types`
                            (`"Files"` vs the internal move MIME below) before touching any
                            per-row state, so an OS drop can no longer be misrouted by a stale
                            internal-drag ref; per-row "⋮" context-menu trigger; header +
                            context-menu "New File"/"New Folder" target the focused row's folder
                            (`explorer-store.focus`: the directory itself, or a file's parent)
                            instead of always the workspace root — file-
                            explorer quick-wins-1; insert an inline TreeDraftRow under the target
                            directory, named in place and created on Enter; internal row
                            drag-and-drop move — sprint-046: rows are HTML5 drag sources tagged
                            with a custom `application/x-pi-studio-path` MIME (discriminates from
                            an OS-file drag, whose `dataTransfer` exposes the type *list* but not
                            the *value* during `dragover`); hover resolves the legal drop target via
                            batch-plan.ts's `dropTarget(sources, row, rootPath)` (internal move) or
                            move-target.ts's `resolveUploadTarget` (OS upload), auto-expanding a
                            hovered directory after 700ms either way, and on drop runs a batch
                            (`transfer` in explorer-actions.ts) or uploads via `useFileTransfer`'s
                            `upload`. Drag-move and
                            the row context-menu's explicit "Rename" (sprint-047 — reuses the same
                            `file_move_request` with an unchanged parent directory, so no daemon
                            addition was needed) both commit through one shared reconciliation
                            (batch-ops.ts's `reconcileMove`, also used by the batch runner):
                            invalidates both affected `rpcKeys.explorer(...)` listings, repaths
                            `explorer-store` state via `repathAfterMove`, and reopens the moved
                            item's `file`/`molecule` tab at its new path. A `diff` tab on the
                            moved/renamed path always closes and does NOT reopen — right after a
                            rename a per-path `git diff` against the new name renders the whole
                            file as additions, so reopening would replace the real "what did I
                            change" view — but the closed count is folded into the status line via
                            move-status.ts's `withClosedDiffs` ("Renamed to foo.ts — closed 1 diff
                            tab") instead of closing silently; tints
                            every row by git status and ghosts dotfile/gitignored rows from the
                            live `git-store` — see git-status-index.ts below), TreeNode
                            (presentational row: chevron/icon/name + actions button, delegates
                            draft rows to TreeDraftRow; `title` tooltip shows the full path; `active`
                            (open in the current tab), `selected` (in the selection), `focused` (the
                            focus row's outline), `cut` (dimmed while on a cut clipboard), and `dropTarget`
                            (hover target for an internal move OR an OS-file drag — sprint-046)
                            rows each get a CSS highlight; `gitStatus` tints the icon + label
                            green/amber/red (`.gitAdded`/`.gitModified`/`.gitDeleted`, same colour
                            convention as the Changes tab's A/M/D badges); `hidden` ghosts the row
                            to 45% opacity (`.hiddenEntry` — dotfiles and gitignored entries, which
                            a plain listing wouldn't show at all), using opacity rather than a
                            colour so it composes with the git tint instead of overriding it, and
                            snapping back to full opacity on hover/active/selected where dimming
                            would just read as broken; row is `draggable` and fires
                            `onDragStartRow`/`onDragEndRow`
                            — file-explorer quick-wins-1), TreeDraftRow (owns the draft
                            input's local text state), TreeRenameRow (owns the rename editor's
                            local text state, same division of labour as TreeDraftRow — pre-fills
                            the current name, selects the basename without its extension on mount
                            (whole name for a directory or a dotfile), Enter/Escape/blur — reused
                            by `TreeNode`'s `row.kind === "rename"` branch, sprint-047),
                            FileContextMenu (row menu: Open / Open in MolViewer (files only,
                            hidden when the molviewer plugin is disabled — sprint-073/task-005) /
                            Open as Text (molecule files only, same gate) / New
                            File/New Folder (directories) / Copy Absolute Path / Copy Relative Path
                            / Download (files) / Rename / Delete — Rename sits directly above
                            Delete and triggers ONLY from this menu, never a keyboard shortcut (no
                            F2, no `tabIndex`/`onKeyDown` on `TreeNode` — sprint-047 decision);
                            empty-space variant
                            (`ui-store.fileMenu.background`, right-click below the last row): New
                            File/New Folder/Copy Current Directory Path/Copy Current Directory
                            Relative Path — file-explorer quick-wins-1), open-file-tab.ts (shared
                            "open a path as a tab" dispatch used by FileExplorer's row click,
                            FileContextMenu's Open action, and a Files-tree→pane drop, so all three
                            agree on the molecule-vs-file kind — file-explorer quick-wins-1; the
                            dispatch itself gates on `isViewerEnabled("molviewer")` (sprint-073/
                            task-005, see § Invariants "Viewer-disable gate") — a disabled viewer
                            makes `openFileTab` always open the file-branch tab, same as
                            `!isMoleculeFile(path)`; also
                            exports the two forced variants that skip that dispatch:
                            `openMoleculeTab` (FileContextMenu's "Open in MolViewer", files only —
                            hands any file to molviewer regardless of `isMoleculeFile`, and is
                            itself hidden from the menu when the viewer is disabled) and
                            `openTextTab` (FileContextMenu's "Open as Text", molecule files only —
                            opens a `kind: "file"` tab so `detectViewerKind` routes the molecule
                            path to `TextViewer`). All three take an optional
                            `targetPaneId`), create-entry.ts (shared
                            `file_create_request` caller + error-code messages, used by
                            FileExplorer's tree draft and OpenWorkspaceDialog's "new folder"
                            affordance), move-entry.ts (shared `file_move_request` caller +
                            error-code messages, same shape as create-entry.ts — sprint-046),
                            move-target.ts (pure `resolveUploadTarget` — the directory an OS-file
                            drop uploads into; no React/DOM dependency so it's unit-testable
                            without jsdom. Its `resolveMoveTarget` was replaced by batch-plan.ts's
                            `dropTarget` in sprint-189),
                            Multi-select, copy and paste (sprint-189,
                            `swe/features/file-explorer-multi-select.md`): rows select like VS Code
                            — click selects one, Ctrl/Cmd+click toggles and moves the anchor,
                            Shift+click selects the visible range from the anchor; the root row, and
                            loading/error/draft/rename rows, are never selectable. The pure rules
                            are explorer-selection.ts (`click`, `selectAll`, `prune`, `forget`,
                            `selectedInOrder`, `focusFolder`, `topmost`, state
                            `{selection, anchor, focus}`) kept in `explorer-store`
                            (`selection`/`anchor`/`focus`/`clipboard`; a listing change prunes after
                            a running batch ends). The panel's scroll container takes the keys
                            (explorer-keys.ts's `explorerKeyAction`: Ctrl/Cmd+C/X/V/A, Delete,
                            Cmd+Backspace on macOS, Escape clears the selection, else a cut clipboard; not with
                            Alt/Shift, and Ctrl on macOS stays untouched; rows are not focusable).
                            batch-plan.ts (pure + test): `planMove(sources, targetDir,
                            listingNames)` marks each item `ok | noop | illegal | conflict` (two
                            sources with the same basename conflict with each other, an existing
                            name conflicts), `planCopy(sources, targetDir)` (only a folder into
                            itself or a descendant is illegal — the daemon names the copy) and
                            `dropTarget`. batch-ops.ts's `runBatch(kind, plan, deps)` runs a
                            move/copy/delete one item at a time with a "Moving 3 of 12…" status,
                            keeps going past failures, invalidates each touched parent once at the
                            end, and a module-level guard (`isBatchRunning`) refuses a second batch;
                            `reconcileMove`/`reconcileDelete` close and repath tabs and tree state
                            (`commonParent` is the focus after a delete). Store/cache access goes
                            through the injected `BatchPort` that batch-port.ts's `createBatchPort`
                            builds. copy-entry.ts is the `file_copy_request` caller (error-code
                            map, like move-entry.ts; `moveEntry` takes `{overwrite}`).
                            explorer-actions.ts's `transfer`/`paste`/`deletePaths` plan, ask about
                            conflicts once through conflict-store.ts (`ConflictDialog.tsx`: "N items
                            already exist in <dir>" — Replace / Skip / Cancel; closing it is Cancel;
                            copies are never asked, they get a new name), run, summarise
                            (batch-summary.ts's `summarizeBatch`/`formatFailures`/
                            `deleteConfirmText`) and select what landed. Replacing a conflicting
                            folder replaces it wholesale, and a move whose overwrite target is an
                            ancestor of the source is refused as `into_descendant`. Dragging a
                            selected row drags the whole selection (`topmost` paths): drag-payload.ts's
                            `encodeMovePayload`/`decodeMovePayload` carry the `MOVE_MIME` JSON array,
                            `encodePathRefs` the newline-joined `PATH_REF_MIME` (folders with a
                            trailing `/`); Alt/Option at drop copies instead of moving, and Copy
                            (menu, Ctrl/Cmd+C, Alt-drag) needs the `fileCopy` server feature.
                            file-menu-items.ts (pure + test) composes the context menu from the
                            selection (Open / New File / New Folder / Cut / Copy / Paste / Copy
                            Paths / Download / Rename / Delete N items — Rename and Download only
                            for one row); right-clicking an unselected row selects it first.
                            move-status.ts (pure `withClosedDiffs` — appends a singular/plural
                            "closed N diff tab(s)" suffix to a move/rename status line, shared by
                            drag-move and the rename commit above — sprint-047),
                            git-status-index.ts (pure `buildGitStatusLookup(rootPath, changes)` —
                            derives the tree's per-row git tint from `git-store.changes`, which
                            `StatusBar`'s subscription already keeps live, so this costs no extra
                            RPC. Bridges two mismatches: change paths are workspace-relative while
                            tree rows are absolute, and porcelain v2's default `-unormal` collapses
                            a wholly untracked directory into one `dir/` entry, so its descendants
                            need a prefix match. Rolls every change up its ancestor directories —
                            a folder is green only while everything changed beneath it is new,
                            amber if anything under it is edited or deleted — so a collapsed folder
                            still shows that something inside it changed. Also exports
                            `buildIgnoredMatcher(rootPath, ignored)`, the same join +
                            collapsed-directory prefix logic for `git-store.ignored`, which is what
                            ghosts `node_modules/`, `dist/` and friends. NOTE: ignored entries only
                            arrive from a daemon new enough to send `--ignored=traditional` `!`
                            lines — against an older daemon the list is simply empty and only
                            dotfiles ghost, which looks exactly like "ignored folders aren't
                            dimming"), RightSidebar, DiffView,
                            CodeView, MarkdownFileViewer, ImageViewer, VideoViewer,
                            PdfViewer (sprint-078 — pdf.js page stack; see AGENTS.md § Invariants
                            "PDF viewer"), pdf-layout.ts (pure zoom ladder / fit-width / canvas
                            pixel-ratio / page-position maths) (+ test), pdfjs-runtime.ts (the
                            workbench's ONLY `pdfjs-dist` import site: shared worker from
                            `host.pdf.createWorker()`, the four data-asset URLs from
                            `host.pdf.assetBaseUrl`, `PdfUnavailableError` without `host.pdf`),
                            BinaryFallbackViewer, TextViewer, HtmlViewer (sprint-063 — sandboxed
                            iframe preview for `.html`/`.htm`/`.xhtml`; see AGENTS.md § Invariants
                            "HTML preview sandbox"), html-sandbox.ts (`assembleHtmlPreview` +
                            `HTML_SANDBOX_TOKENS`/`HTML_PREVIEW_BLOCKING_CSP` — pure, no React,
                            see the same invariant) (+ test), preview-mounts.ts (sprint-105 — pure
                            `host.preview` mount/release bookkeeping) (+ test), html-assets.ts (sprint-064 — pure
                            local-asset-inlining core: `extractLocalAssetRefs`/`confineAssetRef`/
                            `confinementRoot`/`rewriteHtmlAssetRefs`/`extractCssUrlRefs`/
                            `rewriteCssUrls`/`dataUri`/`mimeForAssetPath`/`ASSET_LIMITS`/
                            `withinAssetCaps`; the tag/attribute scanner extraction and rewriting
                            share, so they can never disagree on which refs count; see the same
                            invariant) (+ test), html-asset-loader.ts (sprint-064 —
                            `loadHtmlAssetBundle`: the framework-free fetch orchestration over
                            `html-assets.ts`'s pure core — bounded parallelism, caps enforced as
                            bytes arrive, one nested pass into an inlined stylesheet's own
                            `url()` refs; see the same invariant) (+ test), viewer-registry (single
                            `VIEWER_REGISTRY: readonly ViewerDescriptor[]` table — `kind`, lazy
                            `component`, `extensions`, optional `mimePrefixes`, optional `toggle`
                            (sprint-078 — a Settings → Viewers row id + fallback kind, read by
                            `resolveViewerKind`), required
                            `liveRefresh` — sprint-063; `VIEWER_BY_KIND`, the extension/MIME
                            lookup tables, and the live-refresh set are all DERIVED from it at
                            module load, not separately maintained; see AGENTS.md § Invariants
                            "Adding a file viewer"),
                            MoleculeViewer (molstar WebGL canvas for structure files, wires
                            `@molviewer/core`'s `onSave` to `write-file.ts` and its
                            `onPolymerBuild` to create-entry + upload), MoleculeViewerPanel
                            (PanelProps adapter, styled via the shared `Panel` primitive plus a
                            local `.wrap`/`.badges` override for its absolute-positioned status
                            badges), molecule-source.ts,
                            write-file.ts (shared `file_write_request` caller + error-code messages,
                            mirrors move-entry.ts — used by MoleculeViewer's Save button),
                            delete-entry.ts (shared `file_delete_request` caller — FileContextMenu's
                            delete action and MoleculeViewer's polymer-build rollback),
                            polymer-file.ts (pure polymer file-name derivation),
                            molecule-reload.ts (pure reload-gate logic), molecule-theme.ts (pi-studio
                            chrome color override), text-viewer-state.ts (pure state selection), + tests
    git/                    ChangesPanel (pure `git-store` consumer — see AGENTS.md § Invariants
                            "Status bar" for why it no longer owns its own checkout-status
                            subscription)
    terminal/               TerminalPanel (one xterm instance per open terminal tab; opening a
                            tab whose `data.slot` is already known — e.g. from
                            `use-terminal-restore.ts` — subscribes to the existing PTY instead of
                            spawning a new one), terminal-size.ts (pure PTY size predicates:
                            `isMeasurable`/`sameGrid`/`shouldClaimSize` — validity + dedupe only;
                            the *permission* gate `isSizeAuthority` lives in TerminalPanel and is
                            deliberately kept separate — see § Invariants "PTY sizing" — plus
                            `believedSizeFromBroadcast`, sprint-053/task-007's pure helper for
                            picking a `terminals_update` entry's grid to re-seed belief from). The
                            emulator's colours/font size/font family follow `useAppearance()`'s
                            resolved theme (sprint-053/task-002), not a hardcoded palette or the
                            app's unscaled `baseFontSize.sm` — only a font-size/family change
                            (real cell-metric change) triggers a refit+claim, a colour-only change
                            never does. A tab whose PTY has exited (`data.exited`, sprint-053/
                            task-003) shows a "Terminal exited" banner over — never replacing —
                            the last rendered screen, disables input, and stays open/closable. Every
                            `subscribe_terminal_request` unconditionally requests the reflowable
                            restore tier (`restoreMode: "reflowable"`, sprint-053/task-005) — safe
                            even against a daemon/session that can't serve it, since the response
                            always echoes back whichever tier was actually served (never the
                            requested one blindly) — and `onSnapshot`/`onRestore` share one
                            reset-then-write `replay` helper so both tiers get identical frame
                            handling. No dedicated "Terminals" management view — orphaned terminals
                            reopen automatically as tabs on connect.
  routes/                  WorkspacePage (the 3-column shell: sidebar-left / center / sidebar-right,
                           plus the full-width `StatusBar` pinned to the bottom of `.shell`)
  components/              (reserved for non-design-system reusable components; currently empty)
  test/                    (reserved for shared test utilities; currently empty)
```

## Application invariants

- **MCP tool cards and nested calls (sprint 204, `swe/features/mcp-servers.md` § Timeline,
  D17/P6).** `Timeline.tsx` calls `groupToolRows(rows)`; a tool row whose `parentCallId` names an
  existing tool row (and whose parent chain is acyclic) is moved into that parent's children, in
  original order, and a row with a missing parent or a cycle stays a flat top-level row.
  `ToolCard` renders its children inside the expanded card body as a collapsible section headed
  `N call(s)` (`childrenOpen` defaults true) and recurses through `childrenByParent` for
  grandchildren; a nested `ask_user_question` renders its `QuestionnaireCard`/`AnsweredGroup` and a
  nested `show_figure` its `FigureCard` in place, like top-level rows; any other nested row is a
  `ToolCard`. Card fold state comes from `Timeline`'s `useRowFolds` (`foldInputs` walks nested
  children too). MCP tool titles are `<server> › <tool>` (`toolLabel`), the badge is `MCP`
  (`toolBadge`), and the resource tools (`list_mcp_resources`,
  `list_mcp_resource_templates`, `read_mcp_resource`) carry the badge with their own name.
- **Figures (sprint 180).** `Timeline.renderRow` renders a tool row for which `parseFigure` returns a
  figure as `FigureCard`, any other tool row as `ToolCard`. A figure row has no folded state and joins no
  group: `foldInputs` takes tool rows through `features/figures/figure-folding.ts#toolFoldInput`, which
  returns `null` for a figure, so the fold map has no entry for it and the rows around it fold as if it were
  not there. The image is `useInlineImage(snapshot, {immutable: true})` shown as an `<img>` (never inline
  SVG markup) in a box whose `aspect-ratio` and `max-width` come from `figureFrame` (at most 480 px high),
  so a row keeps its height when the image arrives, on `--pi-color-surfacePaper` (a fixed white in every
  theme). The failed state shows the snapshot path and **Retry** (`useInlineImage`'s `retry`); the caption and
  links stay. Script links open through `openTextTab(path, cwd, pane, label)` whatever the extension, the
  saved copy labelled `<name> (saved)`; Data and Source open through `openFileTab`. **Save** goes through
  `saveToDisk(snapshot, figureSaveName(figure))`: the host offers `<title>.<ext>` (title made safe: no
  separators or reserved characters, no leading dot, at most 100 characters; the snapshot's own name when
  nothing is left) through `TransferOptions.fileName`, which the browser host (anchor `download`, `saveTarget`
  suggested name) and the desktop engine host (`save_begin`'s `suggestedName`) honour.

- **Agent deep link (`#agent=<urlencoded agentId>`, sprint-082).** `hooks/use-agent-deep-link-boot.ts`
  (mounted in `Boot` after `useConnectionBoot`) parses the fragment on mount and on `hashchange`
  into `stores/deep-link-store.ts` (memory only). It NEVER connects: the launch intent or manual
  Connect decide that (no auto-connect from a bare link). The apply runs once, after `runSessionRestore` settles
  (`useSessionRestore`), via `features/sessions/apply-agent-deep-link.ts`: activate + setCwd +
  `openChatTab` exactly as a sidebar click, or one warning toast `Agent not found: <id>` (archived
  and unknown are indistinguishable; English literal, no i18n). A consumed target is never
  re-applied; the `agent` key is then removed via `history.replaceState` (sibling fragment keys
  and the query string stay). A `hashchange` applies immediately only when the
  connection is open and restore has finished. Grammar: first `agent` value, empty or >256 chars
  decoded ⇒ ignored; `+` in a raw id must be sent as `%2B`. No server/protocol change.
- **No raw WebSockets.** All daemon traffic goes through `@av-pi-studio/client`.
- **No Node-only APIs** in renderer code (must run in a browser and in the desktop app's webview).
- **Never call `crypto.randomUUID()` directly.** It requires a secure context, which a page
  served over plain http on a LAN address does not
  satisfy — `crypto.randomUUID` is `undefined` there, throwing `TypeError: crypto.randomUUID is
not a function` (real regression: pane-id minting, chat's optimistic-echo `clientMessageId`,
  and Mermaid block DOM ids all hit this). Use `lib/random-id.ts`'s `randomId()` instead, which
  prefers `crypto.getRandomValues` (no secure-context requirement) and falls back further only
  if `crypto` itself is absent. Mirrors `host/browser-clipboard.ts`'s `navigator.clipboard` fallback and
  `@av-pi-studio/client`'s own `randomId()` (a separate copy — this package intentionally does
  not import client's, to keep this pure-`lib/` module free of a cross-package runtime/build
  dependency for a one-line vitest-collected pure helper).
- **`statusSuccess`, never `success`, for green signals.** The ui-library's `theme/colors.ts`'s `buildDarkColors`
  aliases `success` to the accent color on dark variants, so a `success`-tinted element is
  indistinguishable from an accent-tinted one there.
- **`accentForeground`, never a hardcoded white, for content on an accent fill.** The `zinc`
  variant's accent is near-white, so white text/icons on it are invisible.
- **Protocol append-only** — ignore unknown session-message `type`s gracefully.
- **The connection target is a daemon address** — a host with a registry (the desktop app) dials the
  registry entry through its own transport; without one, `ui-store.ts`'s host field (empty by
  default, set by the launch intent; there is no password field or store value) is normalized by
  `lib/connection/normalize-url.ts` (`ws://`/`wss://`, `http://`/`https://` mapped to `ws`/`wss`, or
  a bare `host:port`). The browser host refuses every address with `DIRECT_REFUSAL`, except the
  dev-only same-origin `/daemon-ws`.
- **Connection resume triggers (sprint-050; host-routed since sprint-093).** The resume signal comes
  from the host's `connection.onResume` (browser host: `visibilitychange` `hidden → visible` only,
  and `online`; `host/browser-connection.ts`), subscribed once by `WorkbenchBoot`'s effect with
  `lib/connection/resume-handler.ts`'s `createResumeHandler()` (its own probe-in-flight latch; the
  effect's cleanup unsubscribes, so StrictMode's double-invoke leaves one listener). It reads
  `useConnectionStore.getState()` fresh at signal time (never captured — the store replaces
  `daemon`/`reconnection` on every `connect()`), and feeds `lib/connection/resume-action.ts`'s
  pure `resolveResumeAction({ status, managerActive, managerStarted, probeInFlight })`: `closed` + a
  started `ReconnectionManager` → `reconnection.reconnectNow()` (bypasses the pending backoff delay);
  `closed` + a manager that never started (`reconnection.isActive` false: the first connect of that
  client never opened — a refused SSH host key, a stopped daemon; the page shows the error and Retry)
  → `createResumeHandler(connectAgain)`'s callback, which `WorkbenchBoot` makes
  `useDaemonsStore.getState().connectCurrent()`, the connection bar's Retry (the desktop app sends
  one resume after the user trusts a host key and after a remote Start, so the page connects by
  itself; a host with no `daemons` member, the browser host, has no current entry, so there
  `connectCurrent()` returns at once and `online`/`visibilitychange` after a failed first connect
  still do nothing, as before);
  `open` + active + no probe already in flight → a liveness probe, `daemon.ping(PROBE_TIMEOUT_MS)`
  (`PROBE_TIMEOUT_MS = 5_000`, tighter than `ping()`'s 10 s default — the daemon answers from its
  socket read loop, so 5 s of silence on a working link is already pathological); on rejection,
  after an identity check (`store.daemon === <the probed instance>`, guarding a disconnect/
  reconnect racing the probe), `daemon.close(4000, "stale-connection-probe")` — the resulting
  `closed` transition hands off to the active `ReconnectionManager`'s own rung-1 retry; the probe
  branch **never** calls `reconnectNow()` itself (`close()` sets `closing` synchronously, so a
  same-tick call would always no-op on `reconnectNow()`'s `state === "closed"` guard — that would
  be dead code implying an immediacy that doesn't exist). `managerActive: false` (the user clicked
  Disconnect, or never connected) short-circuits every row to `none` — **no resume signal ever
  resurrects an explicit disconnect.** The host's `connection.timers` (browser host: the
  workbench's `host/browser-worker-timers.ts` `createWorkerTimers()`, passed at
  `connection-store.ts`'s single `new ReconnectionManager(daemon, …)` call site) keep the backoff
  ladder's scheduled retries accurate in a hidden/throttled tab; the resume handler is the
  complementary path for the moment the user actually returns. The socket itself comes from the
  host's `connection.createTransport(target, options)` (browser host: refused, bar the dev-only
  `/daemon-ws`). Close code `4000` is in the WebSocket private-use range —
  it appears only in logs, no wire meaning.
- **One request timeout, the SDK's.** `connection-store.ts` builds its `DaemonClient` with no
  `rpcTimeoutMs`, so every request waits `DEFAULT_RPC_TIMEOUT_MS` (30 s) and then fails alone
  (`RpcTimeoutError`, the socket stays `open`). It used to set 30 minutes for the whole connection,
  only because create and send blocked for a turn; they answer at acceptance now, so a daemon that
  stops answering is reported after 30 s. A request that really takes longer is named in the SDK
  (`packages/client/AGENTS.md` § Per-request timeouts) and its facade method passes the timeout:
  never raise the connection default again, and never call `client.connection.request` for a slow
  request without one of those constants. Test: `connection-store.test.ts` (a silent daemon).
- **A reconnect keeps the client object; whatever the daemon holds per connection must be asked
  for again.** `ReconnectionManager` reconnects in place: `connection-store`'s `client` and `daemon`
  stay the same objects and only `status` leaves `open` and comes back. The daemon's session is new,
  so it has no terminal stream, no `checkout_status_subscribe`, no `file_watch_subscribe` and no
  `agent_stream_subscribe_request` from before, and it never replays the `agent_stream` events sent while the socket was down. Two
  rules follow. (1) An effect that subscribes on the daemon is keyed on
  `connection-store.ts`'s `useOpenClient()` (the client while `status === "open"`, else `null`),
  not on `client`: `TerminalPanel`'s stream subscription, `use-checkout-status`, `use-file-watch`
  and `use-explorer-watch` do this, so each is torn down on a drop and made again on the re-open
  (the terminal replays the daemon's snapshot into the same emulator, and keys typed while
  detached wait in its pending queue). (2) `use-session-resync.ts` runs on every open after the
  first and brings the sessions already shown up to date (statuses only: the SDK subscribes again
  with `known` for every open chat tab, so an unchanged timeline costs no rows;
  `use-session-restore` runs once per page and skips an agent it already has). It does not add
  agents created elsewhere meanwhile, and file views are not re-read. Found on 2026-11-22 from a
  desktop sleep test: after the wake reconnect the bar said `connected` while the terminal showed
  nothing and the chat missed the turn that ran meanwhile; the browser client had the same defect.
- **Zero agents on connect ⇒ no workspace, not a phantom one.** `use-session-restore.ts` only ever
  restores from `list_agents_request`'s results — if the daemon reports zero agents, the hook
  returns without touching `tab-store`/`ui-store` at all: no session or chat tab is created, and
  `activeWorkspaceCwd` stays `null` unless the persisted pane layout reopened a client-side tab
  (`reopen-client-tabs.ts` — a workspace the user had files open in does come back into view, which
  is the point of persisting it). (It previously called `openNewChat` in this case, materializing a
  client-only session rooted at a guessed home dir and paying an unwanted `resolve_default_model`
  RPC on every fresh connect — removed.) `TabPanelHost.tsx` renders a dedicated "No workspace open"
  empty state (with an "Open Workspace" button wired to `ui-store.openCwdPicker()`) specifically
  for `activeWorkspaceCwd === null`, distinct from its "workspace in view, no tabs yet" state;
  `SessionList.tsx`'s sidebar shows a matching "No workspaces — open a folder to start" (or
  "Not connected") hint instead of a blank rectangle. A workspace exists only because the user
  opened one via `OpenWorkspaceDialog`, or because a restored agent carried a `cwd`. `?cwd=` (see
  above) is no longer write-only in this state: `OpenWorkspaceDialog` seeds its picker from
  `activeWorkspaceCwd || ui-store.cwd || "~"`, so the deep-link param (or the last workspace
  opened) still does something useful even with no workspace in view.
- **Panel continuity across pane rearrangement.** `TabPanelHost` mounts each open tab's panel
  **exactly once** and positions it absolutely at its pane's fractional rect — the pane tree is
  rendered as a flat list of rects, never as nested React containers per split. Splitting, dragging a
  tab between panes, resizing, and collapsing a pane therefore only change a panel's `style`, so a
  terminal keeps its PTY and a chat keeps its stream subscription. NEVER render panels inside a
  recursive pane component: React would unmount and remount them on every rearrangement, killing the
  terminal and re-subscribing the chat.
- **PTY sizing: permission and knowledge are separate, and neither is focus.** `TerminalPanel` sends
  a `Resize` frame from exactly one seam (`claimSize`) behind two independent gates.
  `isSizeAuthority(tabId)` is **permission** — is this panel visibly rendering (active workspace, its
  pane's active tab)? `shouldClaimSize(next, believed)` (`terminal-size.ts`) is **knowledge** —
  validity plus dedupe against `believedSizeRef`, what we think the PTY currently is, seeded from
  `create_terminal_request`/`subscribe_terminal_request`'s echo.
  - NEVER gate a resize on pane focus or DOM focus. Focus is who receives keystrokes; it says nothing
    about whether a rendered grid is real. Splitting with a non-terminal tab, switching workspaces,
    and session restore each move focus away from a terminal that is still visibly on screen — gating
    on focus stranded those at the wrong width (garbled text, background color stopping short of the
    rendered columns).
  - NEVER treat "this client has never sent a size" (`believedSizeRef === null`) as "not allowed to
    send one". That is the normal state of every **restored** terminal, whose PTY predates the client;
    conflating the two made restored terminals ignore divider drags and window resizes for their
    entire life. An unknown belief counts as _differing_, because that PTY is usually still at its
    80×24 spawn default.
  - A `fit()` that lands on an unchanged grid emits no `onResize`, so `performRefit` reconciles
    explicitly after fitting — a panel that measured 0×0 while hidden would otherwise become visible
    and stay silent.
  - Attach-time sizing goes in the `subscribe_terminal_request` **payload**, not a frame sent after
    it resolves: the daemon emits the `Snapshot` synchronously, so a later frame cannot stop a
    full-screen app's paint from being replayed at the wrong width.
  - Every reconcile point (post-fit, on focus, post-attach) goes through the one `measureAndClaim()`
    helper. Don't re-inline `proposeDimensions()` + `isMeasurable` + claim at a new call site; that
    trio drifted across three copies once already.
  - Guard the daemon's echo with `isMeasurable` before seeding `believedSizeRef`. An older daemon may
    omit `cols`/`rows`, and a `{cols: undefined}` belief matches no real measurement, so every later
    fit would re-send a resize the PTY already has. `null` ("unknown") is handled everywhere; a
    half-populated grid is not.
  - **Belief is re-seeded, not just seeded, from `terminals_update` (sprint-053/task-007).** The
    daemon broadcasts that push on every size-changing resize (any client's, not just this one), not
    only on create/rename/kill/exit. `TerminalPanel` has its own `useEffect` (separate from
    `use-terminal-exit-watch.ts`'s global listener — `believedSizeRef` is a component-local ref, out
    of reach from that store-based hook) that finds the matching slot via the pure
    `believedSizeFromBroadcast` helper (`terminal-size.ts`) and assigns the result straight to the
    ref. This must NEVER route through `claimSize`/send a `Resize` frame: re-seeding corrects a
    belief left stale by ANOTHER client's resize, and doing it via a claim would turn every resize
    into an echo storm and let a background/non-authority tab send frames it has no permission to.
  - The pre-slot input queue is bounded in **bytes** (`MAX_PENDING_INPUT_BYTES`), not chunks: one
    `onData` chunk is a whole paste, so a chunk-count cap bounds nothing useful.
- **`tab-store.activeTabId` is derived, and per-pane visibility is a different question.**
  `layout-store` owns all pane state, including the focused pane and each pane's active tab;
  `activeTabId` is a cached projection written **only** by `syncActiveFromLayout()`. It is driven from
  two places: this store's own lifecycle methods, and a **module-scope `layout-store` subscription** at
  the bottom of `tab-store.ts` that re-projects whenever the focused pane's active tab changes. That
  subscription is not optional bookkeeping — clicking into another pane calls `layout-store.focusPane`
  directly (`TabStrip`/`TabPanelHost` `onPointerDown`), so without it `activeTabId` and
  `session-store.activeSessionId` kept naming the _previously_ focused pane's chat and the status bar
  showed the wrong conversation's model, context, tokens and cost. Any new focus path (drag commit,
  keyboard pane navigation, close fallback) is covered by the same subscription; it bails unless the
  projected id actually changed, so a divider drag's per-frame mutations stay free.
  With splits, "is this tab visible?" is no longer `tab.id === activeTabId` — every pane's
  active tab is visible. Panels MUST use `useIsTabVisible(tabId)` (over `layout-store`'s
  `isPaneActiveTab`) for mount/visibility decisions, and reserve `activeTabId` for genuinely
  workspace-scoped things (the shortcut target, the status bar's subject — which now follows the
  focused pane, the same way an editor's status bar follows the active editor).
- **A restored tab finds its pane by identity, not by tab id, and only claims survive a reload.**
  Panes persist; tabs do not. `usePaneLayoutBoot` installs the record as _pending claims_ keyed by
  `tabIdentity`, each restore source (`runSessionRestore`, `runTerminalRestore`) reports in a
  `finally`, and at that settle point unconsumed claims are dropped and unclaimed panes pruned — so
  restore is order-independent and a daemon that no longer has an agent/terminal cannot leave a
  permanently empty pane behind. This is why a chat's identity is its **daemon-side agent id**
  (`agent:<agentId>`), never its client-local session id, which is re-minted on every load; a draft
  whose `createAgent` has not landed has no identity and is deliberately unrestorable.
- **An unclaimed restore-time arrival must never steal an already-occupied pane.** The two restore
  hooks race in undefined order, so a terminal or chat with no claim for it can arrive _after_ a claim
  has already placed something else in the very pane it would otherwise land in (default routing: the
  focused pane). `layout-store.ts`'s `claimPaneFor` tracks this with an explicit `restoring` flag —
  `true` from `installPersistedLayouts` until `markHydrationSource` settles — and while it holds, an
  unclaimed arrival only takes over a pane whose `activeByPane` slot is still empty; it is still
  placed (an orphaned terminal must not leak silently), just not activated or focused over a claim.
  After the settle point this restriction lifts entirely — a live "+"/Ctrl+T open into the focused
  pane taking it over immediately is the correct, ordinary behaviour. The two hook-level fallbacks
  that used to force a tab open regardless of any claim — `use-session-restore.ts`'s "open the most
  recent chat" default and `use-terminal-restore.ts`'s "reopen every running terminal" default — are
  now scoped to the arrival's **own** workspace having no persisted layout entry at all; a persisted
  record for some _other_ workspace must never suppress or clobber one that genuinely has none.
- **Restore seeds per-workspace facts from the workspace that was IN VIEW, never from the newest agent.**
  `use-session-restore` used to derive the sidebar's expanded group, the file-explorer root and the
  active conversation from `order[0]` — the globally most-recently-active agent — because that predated
  the layout record knowing which workspace the user was actually looking at. With two workspaces open
  that reads as "my layout was lost": the panes come back correctly in workspace A while the sidebar
  sits expanded on B. `pendingActiveWorkspace` (captured by `installPersistedLayouts` at boot, cleared
  at the settle point) is that fact, and it must be **captured, not re-read**: `writePaneLayout`
  persists `activeWorkspaceCwd` from whatever is in view _at write time_, and writes fire throughout
  the restore window, so a later read can get an already-clobbered target. Two things stay keyed on
  the newest agent on purpose: the task-011 fallback-tab rule (which asks whether _that agent's own_
  workspace has a record — rekeying it on the view target would stop opening it whenever some other
  workspace had been split), and the seed's own fallback when nothing was persisted.
  The active conversation cannot be fixed by seeding alone — every `open()` brings its own workspace
  into view and re-activates its own chat, so any pre-tab seed is overwritten. `switchWorkspace` at the
  settle point syncs it from the focused pane, but `syncActiveSession` deliberately no-ops for a
  terminal/file tab (a terminal has no conversation; blanking the status bar would be worse), which
  would leave a _foreign_ workspace's chat active. `restore-active-workspace.ts` therefore adopts a
  chat from the restored workspace as its last step — including when the view was already correct,
  since that says nothing about which conversation is active.
- **Who reopens a tab depends on who owns it.** Daemon-owned kinds come back from the daemon's
  connect-time inventory: chats from `list_agents_request`, terminals from the terminal listing, and
  one deleted since the last load correctly stays gone. `file`/`diff`/`molecule` tabs have no
  daemon-side existence — they are views of a path — so `features/workspace/reopen-client-tabs.ts`
  replays them from the record, gated on the connection reporting `open` (nothing restores UI behind
  the connect form, even though the replay itself needs no RPC), because the persisted **identity is
  already the descriptor** (`file:<path>`, `diff:<staged|worktree>:<path>`, `molecule:<path>`) and
  needs no extra state. `tabFromIdentity` MUST stay the exact inverse of `tabIdentity`: it deliberately
  does not call `openFileTab`, which _dispatches_ on extension and would turn a persisted
  `file:/a/x.cif` into a `molecule` tab, orphan the claim, and prune the pane. Unknown prefixes are
  ignored, never guessed — a record written by a newer client may name kinds this one has never heard of.
- **Viewer-disable gate (sprint-073/task-005).**
  `viewer-plugins/viewer-settings-store.ts`'s `isViewerEnabled(id)` is the single predicate every
  molviewer dispatch point reads before offering the viewer; a `false` row hides the affordance or
  reroutes the open to the plain-file path, NEVER refuses the file outright — disabling a viewer
  degrades toward the file-branch tab, not toward an error. **Defaults live in the client
  (sprint-160, `swe/features/molecule-viewer-default.md`):** `VIEWER_DEFAULTS = { molviewer: false }`,
  `isViewerEnabled(id) = viewers[id]?.enabled ?? VIEWER_DEFAULTS[id] ?? true`, so with no row (fresh
  daemon, pre-hydration, capability-absent daemon, failed fetch) the molecule viewer is OFF and
  `pdfviewer`/unknown ids are on; `setConfig` always sends `enabled` (row value, else the default)
  so a config write cannot flip a default-off viewer on; the molecule row in Settings → Viewers
  says "Off by default." Five call sites, each already covered
  by an existing invariant/tree entry above:
  `open-file-tab.ts`'s `openFileTab` (row click/Open action/pane-drop dispatch), its
  `openMoleculeTab` forced-open (menu entry hidden, not merely disabled, when the viewer is off),
  `FileContextMenu.tsx`'s "Open in MolViewer"/"Open as Text" items, `TabStrip.tsx`'s "+" menu's
  "New molecule" item, and `reopen-client-tabs.ts`'s `tabFromIdentity` (a persisted
  `molecule:<path>` reopens as the file-branch tab shape while disabled, never dropped). The
  **replay ordering is the load-bearing half**: `use-pane-layout.ts`'s `usePaneLayoutBoot` gates
  its one-shot replay effect on `viewer-settings-store`'s `loaded` flag (via the exported pure
  `shouldReplayPaneLayout`, unit-tested for "no fire while unhydrated", "fires exactly once on the
  loaded flip", "never fires again after") in addition to `status === "open"` — without this gate a
  persisted `molecule:<path>` identity could replay and reopen as a molecule tab BEFORE the
  settings fetch resolves, defeating the very toggle the user just set. All five call sites read
  `isViewerEnabled` directly off the store (module-level `getState()`, or an injected predicate
  parameter for the pure ones — `tabFromIdentity`) rather than through the `useViewerSettingsBoot`
  hook, so none of this requires the hook to be mounted in a particular order relative to them;
  only the replay effect's OWN gate needs the store's `loaded` flag as a dependency. Disabling a
  viewer never touches an ALREADY-OPEN tab of that kind — nothing in this gate closes tabs, it only
  changes what a FUTURE open resolves to. **File-kind viewers use the same predicate through the
  registry, not a tab kind** (sprint-078, PDF): a descriptor's `toggle: { id, fallback }` names its
  viewer-settings row, and `FilePanel` resolves `resolveViewerKind(path, isViewerEnabled)` ONCE per
  mount (a lazy `useState` initializer, never per render) — a render-time read would swap an
  already-open PDF tab to the download card the moment the user flips the switch, which is exactly
  what this gate promises never to do.
- **Two drag systems coexist on purpose, split by where the gesture STARTS.** A drag beginning on a tab
  already in a strip is dnd-kit (`use-pane-drag.ts`, one `DndContext` owned by `TabPanelHost`); a drag
  beginning on a sidebar row — a session in the list, a file in the Files tree — is native HTML5 DnD
  (`use-external-pane-drop.ts`). This is forced, not stylistic: dnd-kit cannot receive an OS file drop,
  because `dataTransfer.files` exists only in native DnD, so the Files tree must stay a native drag
  source and target for uploads and row-to-row moves regardless. Arming dnd-kit on those same rows
  would start two gestures at once. The two cannot collide — a native `dragstart` suppresses the
  pointer events dnd-kit's `PointerSensor` activates on — so `TabPanelHost` renders ONE preview from
  whichever is live. Both resolve their region through `pane-dnd.effectiveDropRegion`, so "the preview
  is always the outcome" holds across both. A native drag reads a pane's body box by **measuring** the
  `data-pane-drop` zones rather than recomputing it: the box is a percentage rect minus
  `var(--pane-strip-height)`, and the DOM is the only place those are already combined. Its listeners
  sit on the host, not the zones, because the zones are `pointer-events: none` (they must not swallow
  clicks into the panel beneath). Mid-drag a browser exposes `dataTransfer.types` but not the values,
  so the _MIME name_ carries the kind and the payload is read at `drop` — which is also why a row
  outside the workspace in view withholds its MIME entirely instead of being refused at drop time: a
  pane could not tell it apart in time to suppress the preview.
- **An iframe must never hit-test during a drag.** An `<iframe>` is a separate document that
  hit-tests independently: while the pointer is over one, the parent document receives neither
  `pointermove` (dnd-kit's `PointerSensor` listens on the owner document and its bundle calls
  `setPointerCapture` nowhere) nor `dragover`/`drop` (native DnD dispatches into the frame's own
  document). Both drag systems above therefore went silent the moment a tab or file crossed into
  `HtmlViewer`'s preview, stranding the drag over the very pane it was aimed at. `lib/drag-guard.ts`
  removes every iframe from hit-testing for the duration of a drag, via a `<body>` attribute plus one
  `global.css` rule — deliberately NOT React state: it costs no re-render mid-gesture and never
  re-sets the iframe's `srcDoc`, which would reload the previewed document and re-run its scripts
  (see § "HTML preview sandbox"). Arm it from any new drag system, and never make a viewer's own
  component responsible for it — the guard is viewer-agnostic on purpose, so a future embedded frame
  needs no new wiring. Note this is a DIFFERENT mechanism from the divider/sidebar-handle fix below,
  because neither dnd-kit nor native DnD exposes pointer capture to us.
- **A pointer-driven resize drag must capture its pointer.** `PaneDividers.tsx` and
  the ui-library's `ResizeHandle` primitive own their gesture directly, so they take the sharper fix: an explicit
  `setPointerCapture(ev.pointerId)` on the handle at `pointerdown`. Without it the same iframe
  swallowed the `pointermove`s _and_ the terminating `pointerup`, so a divider dragged across an HTML
  preview stuck mid-resize and never released — leaving the move/up listeners, `col-resize` cursor and
  `user-select: none` installed. Chrome grants _implicit_ capture for touch only, never for mouse,
  which is why this only ever reproduced with a mouse. Capture retargets dispatch to the handle, from
  which events still bubble to the existing `window` listeners, so no listener restructuring is needed;
  both also clean up on `pointercancel` and release via a `hasPointerCapture` guard.
- **A pane-layout write must never drop a claim that has not been consumed yet.**
  `writePaneLayout` is otherwise a projection of _live_ tabs, and writes fire throughout the restore
  window — the client-side replay causes one immediately. Seeding `placement`/`activeByPane` from
  `pendingPlacement`/`pendingActive` and layering live tabs on top is what keeps a still-in-flight
  chat's pane in the record; without it the next load has geometry with no claims and the settle point
  prunes those panes, so the split collapses one reload later with nothing to point at. Post-settle the
  pending sets are empty and this reduces to the plain live projection — see the two regression tests
  in `pane-layout-persistence.test.ts` ("keeps unconsumed claims…", "drops a claim once hydration
  settles…").
- **Which workspace is in view is persisted state, restored at the settle point.** Pane geometry is
  per workspace, so restoring geometry alone leaves the view to whoever opens the last tab — in
  practice `use-session-restore`'s `order[0]`, i.e. the most recently active _agent_, which with two
  workspaces open is a coin flip. `restore-active-workspace.ts` switches back to the persisted
  `activeWorkspaceCwd` when hydration settles: earlier is pointless (every `open()` brings its own
  workspace into view and would overwrite it), it is **one-shot** so a user who switches during
  restore is never yanked back, and it is skipped when that workspace has no restored tab (landing on
  an empty workspace is worse than staying put). Symptom when this is missing: "my layout was lost" —
  the panes are all there, one workspace over.
- **Connecting costs one agent list; a chat tab loads its newest page when it mounts
  (`swe/features/daemon-performance.md` § C4, C5, C7).** `use-session-restore.ts` sends
  `list_agents_request` and nothing else: each agent becomes a session with `EMPTY_WINDOW`
  (`loaded: false`) and `hasHistory` from the list; the title is
  `title || (hasHistory ? cwd's last segment : "New chat") || "Restored"`. `useAgentStream`
  (`attachSessionStream`) subscribes with `limit: 100` for a MOUNTED chat tab only (`TabPanelHost`
  keeps every open tab mounted, hidden or not, so every open chat is subscribed; a session with no
  open tab is not), passing what the window holds as `known` (`timelineId` + `seqEnd`): the daemon
  answers a page (`applySnapshot` replaces the window; a pending optimistic user row survives
  unless the page holds that message) or `unchanged` (nothing happens, the rows stay the same
  objects). Live events go through `applyLive`. `Timeline` shows "Loading conversation…" — not
  "No messages yet" — for a session with `hasHistory` and no loaded window
  (`timeline-empty.ts`). **What a session with no mounted tab does with events:** nothing is
  subscribed, so its events are not sent (before sprint 166 they were sent and dropped here) and its
  window goes stale; the next mount's `known` no longer matches and the page replaces it.
  Reconnect needs no client code: the SDK subscribes again by itself after a reconnect
  (with `known`), and the answer reaches the same
  `onSnapshot`. The whole-timeline refetches of `use-session-resync.ts` and the former
  `use-timeline-reset-watch.ts` (and `lib/protocol/timeline-paging.ts`) are gone; never fetch a
  whole timeline again, never page to completion.
- **Timeline window (`timeline/window.ts`, `swe/features/daemon-performance.md` § C5, C6).** A
  session's timeline is the newest part of the conversation, not all of it: `SessionEntry.timeline`
  is a `TimelineWindow` (`TimelineState` + `timelineId`, `seqStart`, `seqEnd`, `hasOlder`, `loaded`,
  and two facts `firstClose`/`turnEnded` that stand for the window's events when a page is added
  above). `fromSnapshot(snapshot, pending)` replaces it by the newest page a subscription answered,
  keeping an optimistic user row only when the snapshot does not hold that message (by
  `clientMessageId` = the `user_message`'s `messageId`); `prependPage(window, page, before)` grows
  it upwards and returns `stale` (window unchanged) when the page's `timelineId` differs or the
  window's `seqStart` is no longer the cursor `before` the page was requested with;
  `applyLive(window, event, {seq, timestamp})` drops an event whose `seq` is not above `seqEnd`,
  advances `seqEnd` otherwise, and applies an event without `seq` (partial tool output, queue
  state) without touching it. The invariant, tested as a property over generated conversations cut at
  every position: `prependPage(fromSnapshot(tail), older)` has the rows (and the reducer's indexes)
  of a replay of the whole range. A tool call or compaction split across the boundary is ONE row at
  the start's place; a call still running above the window is closed by the window's first
  failed/canceled turn and a compaction still started by its first turn end, as the reducer would
  have when replaying across; a streaming row open at the end of the page is finalized. The window
  keeps rows only (no source events): a prepend replays just the new page, and the rows the window
  already held keep their `id` and object identity, which a list anchored on them relies on.
  **`SessionEntry.hasHistory` — not `timeline.rows` — says whether an agent has a conversation**
  (title fallback, the sidebar's "empty" state, `discardIfEmpty`, the composer's live-session
  test, `use-thinking-levels`): it comes from the agent list, is set locally when a prompt is
  accepted (`composer-send.ts`) and when a `user_message` arrives live. A `loaded: false` window is
  not an empty conversation. The sidebar's failure reason (`session-presentation.ts`) is read from the
  window, so it is empty until the chat tab has loaded the newest page.
- **Older pages load on scroll, and the list's own anchoring keeps the view still
  (`swe/features/daemon-performance.md` § C6).** `useOlderPages(sessionId, scrollRef)` (mounted by
  `Timeline`) listens to the scroller's passive `scroll` and asks `shouldRequestOlderPage`: yes only
  when the window `hasOlder`, no request is in flight or failed (`status === "idle"`), the scroller
  is laid out (`clientHeight > 0`; a hidden tab never loads) and `scrollTop <= 600px`
  (`OLDER_PAGE_TRIGGER_PX`). One request at a time per session: `loadOlderPage` fetches
  `{direction: "before", cursor: String(seqStart), limit: 100}` and hands the page to
  `prependPage(…, before)`; a `stale` answer (the window was replaced meanwhile — reconnect
  snapshot, another page) drops the page, and when its `timelineId` is another timeline the window
  is refreshed with a temporary `timeline.subscribe` (`onSnapshot` → `applySnapshot`) instead of
  being re-requested. A failed fetch shows "Couldn't load earlier messages." with a Retry button
  and does NOT retry by itself; it goes back to idle only when the window's `timelineId`/`seqStart`
  changes or Retry is pressed (so a scroll listener cannot loop on a dead connection). The status
  row (`.olderStatus`) is an overlay at the top of `.root`, not an item in the scroll flow, so it
  never becomes the virtualizer's anchor. **There is no scroll-offset code for a prepend:** the
  virtualizer (`getItemKey` = row id, `anchorTo: "end"`) re-anchors on the first visible item when
  keys appear above it, and the window keeps held rows' ids (§ Timeline window). Live-verified in a
  browser against a 1,200-item conversation (mock `#stream long`): 11 successive prepends left the
  row under the pointer the same DOM element at the same position (±0 px), and a user pinned to the
  bottom stayed there when a page arrived. Known edge: a tool card whose start is above the window
  and whose end is the first visible row is merged into the older row at the start's position
  when its page arrives, so its key changes and the view can shift once.
- **Markdown renders live while a row streams, block by block — never by re-parsing the whole
  message per token delta.** The daemon emits one `assistant_message`/`reasoning` event per Pi
  `text_delta` (no coalescing anywhere in between), so the streaming row re-renders once per token.
  A full parse through react-markdown + remark-gfm + remark-math + rehype-katex measures ~1.3ms at
  213B, ~9ms at 3.5KB and ~27ms at 10KB — several frame budgets per token — which is why the row
  used to stream as plain text and only swap to `<Markdown>` at block close. `StreamingMarkdown`
  (`timeline/markdown.tsx`) instead splits the text with `timeline/streaming-split.ts`: every block
  the model has finished is its own memoized `MarkdownBody` (parsed exactly once for the turn) and
  only the block still being written re-parses per delta (~0.24ms). The tail additionally renders
  `lean` — no Shiki, no mermaid, no KaTeX — since those would re-tokenize a half-open fence, re-lay
  out a half-written diagram, and flash red parse errors on a half-typed `$…$` on every token; each
  fires exactly once, when its block closes and moves into the immutable half. Never widen the
  split's boundary rules for convenience: a wrong cut is a visible mid-stream artifact (its header
  documents why a blank line inside a fence or before an indented list continuation is not a
  boundary), and `blocks` must stay append-only because `StreamingMarkdown` keys on the index.
- **A row's `streaming` flag must never outlive the block it describes.** It selects
  `StreamingMarkdown` (split render + caret) over `Markdown` (one canonical parse of the whole
  text) in `AssistantRow`/`ReasoningRow`, so a stranded flag leaves a finished message rendering
  through the streaming path — with a blinking caret, a lean tail, and no KaTeX on its last block —
  forever. `reducer.ts` therefore clears it the moment the row can no longer grow: on
  `assistant_message.final`/`reasoning.final` (the daemon's mapping of Pi's `text_end`/
  `thinking_end`), on the next `tool_call`, on an assistant↔reasoning switch, and on any turn
  boundary. `finalizeRow`/`finalizeStreamingRows` are the single implementation — use them rather
  than nulling `streamingAssistantIndex`/`streamingReasoningIndex` by hand. Clearing the _index_
  alone (what `onToolCall` used to do) strands the row: `turn_completed` only finalizes the index
  it still holds, so every message followed by a tool call rendered as raw markdown source
  forever, including after a reload — `use-session-restore.ts` replays through this same reducer.
  Note the deliberate exception: `user_message` does **not** finalize, because a steering message
  arrives mid-block and splitting there would tear one reply into two bubbles.
- **A compaction is ONE row, upserted by `compactionId` (sprint-074/task-005).** The daemon's
  `compaction` stream event (`started` → `completed`/`failed`/`canceled`) is handled by
  `reducer.ts`'s `onCompaction`: first sight of an id — any phase, since hydrated history carries
  only the terminal event — appends a `CompactionRow`; later events merge only the fields they
  carry (a bare `completed` never blanks the `started` event's `reason`) and the row keeps its
  start-time `timestamp`/`id`, so live updates, reload, late join and replay-twice all converge on
  one row. Any turn end (`turn_completed`/`turn_failed`/`turn_canceled`) flips a row still `started`
  to `canceled` (`cancelStartedCompactions`) so a divider can't spin forever after a crash. The row
  renders outside `RowShell` as a centered-label divider (`rows/CompactionRow.tsx`; spinner while
  `started`, danger tone on `failed`, collapsed-by-default summary disclosure on `completed`).
  `timeline/compaction.ts`'s `isCompactionPending` is the selector composer/meter gating reads;
  never derive "compacting" from anything else. The window holds the newest rows, which is where a
  pending compaction is. **A context shake is the same row** (sprint-191/task-006): the event's
  optional `method: "shake"` and `regions` ride onto `CompactionRow` (the reducer copies every
  carried field), and `compactionLabel` reads `Context shaken · 84k → ~31k · 12 regions`
  (`(auto)` when `reason: "threshold"`; `Shaking context…`, `Shake failed`, `Shake canceled`).
  Rows without `method`/`reason`/`summary` keep the compaction wording.
- **Live tool output tail (sprint-058, `swe/features/tool-output-streaming.md`).** The daemon streams
  ephemeral `tool_call` events with `partial: true` (accumulated output so far, no `seq`) while a
  tool runs. `reducer.ts`'s `onToolCall` upserts the row by `callId` exactly as before — while
  `running`, `mergeToolForStatus` replaces `output` with each non-empty snapshot — and `partial` is
  not copied onto the row, so an old reducer already renders streamed output in the expanded body.
  `ToolCard.tsx` shows streamed output two ways. A card is expanded by default by position, not by
  status alone: its fold comes from `useRowFold(row.id)` (`features/chat/use-row-folds.ts`), whose
  default is `timeline/row-folding.ts`'s (open while running, failed, canceled or the newest item;
  folded once anything is rendered below it, see § Invariants "Row folding"); a header click is kept
  there too and wins from then on. Expanded, the body (`styles.toolBody`, 420 px cap) holds the
  full output and follows the newest line unless the reader scrolled up. Collapsed (by the user)
  while `row.status === "running"` with non-empty `tool.output`, it renders the live tail instead
  (`styles.toolLiveTail`, height-capped) of `liveTail(output)` —
  `timeline/live-tail.ts`, the last `LIVE_TAIL_LINES = 12` lines, newest last.
  Three rules keep it honest: (1) **the terminal event's `output` is authoritative** — on
  `completed`/`error`, `mergeToolForStatus` takes `output` verbatim (absent/empty included) instead
  of keeping the last partial, so the live view equals a reload of the persisted start + end rows;
  never "optimize" this into an append/keep-non-empty merge; (2) **`closeRunningTools`** (called from
  `onTurnFailed`/`onTurnCanceled`, never `onTurnCompleted`) closes any tool row still `running` to
  `"error"`/`"canceled"`, since an aborted tool never gets its end event and the tail would stay
  pinned; (3) **`"canceled"`** is a client-local `ToolCallStatus` member (`row-model.ts`) — never on
  the wire. Partials do not trigger `invalidateAfterToolCompletion` (it fires only on
  `status === "completed"`).
- **Row folding (sprint-168, `swe/features/timeline-row-folding.md`).** Tool calls and thinking rows
  open or fold by position, decided in one pure module, `timeline/row-folding.ts`. `defaultOpen`: a
  tool is open when running, failed, canceled or the newest item; a thinking row when streaming or
  the newest item. "Newest" is the composed list's last item in `Timeline.tsx` — any row kind
  (custom rows included), a dialog card or a notice — so a turn that ends on a tool call leaves it
  open. The timeline (not the rows) owns the fold state: one `FoldState` value in
  `row-folding.ts` (`applied` from `applyFolds` over the composed items and
  `useBottomAnchor().pinned`, `held` by the dwell, the reader's `overrides`), held by
  `features/chat/use-row-folds.ts`'s `useRowFolds` in `Timeline.tsx` and read by `ToolCard`,
  `ReasoningRow`, `AnsweredGroup` and `CustomMessageRow` with `useRowFold(row.id)` (context; it
  throws outside the provider). So a virtualised row that unmounts and mounts again comes back as
  it was, a click included; the click wins over the default and over the dwell. Overrides of rows
  that left the list are dropped. **Nothing folds under the
  reader's eyes:** while the view is not pinned a row that stops being newest keeps its state (a row
  that newly opens still opens), and pinning again recomputes every value. Never move the rule into
  the rows or key it on anything but status and position: a reload must show the same result as the
  live view. `ReasoningRow` is the thinking treatment: a `role="button"` header (chevron, `Thinking`/
  `Thinking…`, line count by `toolOutputLineCount`, time) over a muted, non-italic body on `surface2`;
  empty text shows the header only.
  **Fold motion.** `rows/Collapse.tsx` (+ `.module.css`) animates a body's
  height with a `grid-template-rows` `0fr` ↔ `1fr` transition (180 ms, ease-out; not
  `interpolate-size`, which WebKit lacks), mounts the children on open and unmounts them when the
  transition ends; mounting already open never animates, and `prefers-reduced-motion` snaps.
  `ToolCard` wraps its live tail, diff preview and body in it, and `ReasoningRow` its preview and body.
  A fold whose transition is canceled (a toggle back mid-way) unmounts on `transitioncancel` only
  when it is closed and no animation is left. `use-row-folds.ts` runs the **dwell**: a tool call that
  appears at the tail of a loaded conversation (`appendedToolRows`; never the rows a snapshot loads
  with, keyed by `session.timeline.loaded`) is held to its header until no new call has appeared for
  `DWELL_MS` = 250 ms, so a burst
  of quick calls reads as a list of header lines and only the call the agent stops on opens. The
  dwell is view state like the click override: the fold rule is unchanged and a reload still shows
  the newest row open. The virtualizer runs with `directDomUpdates: true` (row `transform` and the
  inner height are written in the resize callback, before paint, so rows below an animating card
  follow it frame by frame); `.rowWrap` therefore sets no inline `transform`, and `.inner` takes
  `virtualizer.containerRef` instead of a `height` style. **Thinking row:** folded, it shows `reasoningPreview(text)` (markdown syntax stripped, line
  breaks folded, first 600 characters) under the header, clamped to three lines with an ellipsis and
  inside the same click target; whether the clamp cuts the thought is measured on the element
  (`ResizeObserver`, only while the preview is mounted), and a thought that fits is shown whole with
  no chevron unless it is open or longer than the 600 characters the preview reads
  (`previewOmitsText`). An
  open body nobody opened by hand (streaming, or the newest row) is capped
  to `LIVE_TAIL_LINES` = 12 lines (`--tailLines`, CSS `max-height`), follows its end while it streams
  and fades its first line; a click opens the whole thought. The cap is tied to who decided, not to
  `expanded`, so a body that is folding away keeps its height. A running tool card computes
  `liveTail(output)` only while its live tail is mounted. Try it with the mock `#tool burst` and
  `#stream think`.
- **Custom messages and notices are timeline items, not tool calls.** A `custom_message` event is a
  `custom` row (`reducer.ts`'s `onCustomMessage`; it closes the streaming prose before it, is never
  folded as prose). Sprint 174 (`swe/features/custom-message-rows.md`): `CustomRow` carries `details`/`detailsCut`;
  `timeline/custom-markup.ts` (`markupView`: prose, `fields` from a JSON object or flat XML, or `code`),
  `custom-summary.ts` (`classifyValue`, `statusTone`, `humanizeLabel`, `summarizeFields`: title, chips, path links,
  ids last, by value shape only; the only word lists are the status words and acronyms) and `custom-stacks.ts`
  (`stackCustomRows`, `sharedPrefix`, open state as a set of member ids, `STACK_PAGE` 50) are pure; markup rows fold by
  the tool-call rule through the `custom` kind of `row-folding.ts`; `Timeline.tsx` owns the stack open-state set beside
  the fold state. No code compares a `customType` or a `details` field name. A `notify` effect is a notice in `stores/notice-store.ts`, composed into the list by
  `Timeline.tsx` through `ask-placement.ts`'s `placeTimedItems` (asks and notices merged by
  `mergeTimedLists`); it is client memory only and is not replayed after a reload.
- **The ui-library's `theme/tokens.ts`'s `baseFontSize` is the ONE lever for the app's text size — no CSS module
  ever hardcodes a `font-size` literal, and there is no root-level percentage multiplier.** Every
  `font-size` in the app is `var(--pi-font-size-<rung>)` with no fallback value; `theme/
css-bridge.ts`'s `pxToRem()` emits each rung as `rem` against the untouched 16px root, so text
  also tracks the user's own browser/OS zoom. `ThemeBoundary` applies the vars synchronously
  during first render, before paint, which is why the fallbacks are gone: a `var(--x, 13px)`
  fallback is a second, silently-stale copy of the scale (`markdown.module.css` shipped mistyped
  var names for months, quietly rendering its hardcoded fallbacks instead). `ui/button.ts`'s
  `BUTTON_FONT_SIZE` holds `var(…)` references too; only `TerminalPanel.tsx`'s xterm config reads
  a raw number — `theme.fontSize.code` from `useAppearance()`'s resolved `Theme` (sprint-053/
  task-002; previously the unscaled `baseFontSize.sm` literal, which ignored the appearance
  font-size setting) — because xterm rasterises to canvas and cannot take a CSS var.
  `src/design-tokens.test.ts` (via the library's `findTokenProblems`) enforces both halves — every
  module reintroduces a px/rem literal (relative `em`/`%` is fine).
  The rungs are a dense, mostly 1px-step ladder (`4xs`→`4xl` plus `code`) matching what the UI
  actually renders; `base` is the document base, and `theme/theme.ts`'s `FONT_SIZE_BASE` is
  derived from it (`baseFontSize.base`, not a literal) because the Appearance `fontSize` setting
  scales the whole table by `clamp(10..24)/FONT_SIZE_BASE` and silently miscalibrates if the two
  drift apart — which they did the first time `base` was retuned. `applyAppearance` likewise
  derives its key list from `Object.keys(baseFontSize)`, so adding a rung needs no edit there.
  History worth not repeating: the original scale read too small; a fix converted px→rem _and_
  enlarged everything ~1.25x in one commit, which overshot; that enlargement was rolled back, and
  the scale then settled at ~1.06x over the original (`4xs`=10 … `base`=17) via ~1.125x, and was
  later taken 1px down from `2xs` up (`sm`=13 as macOS's own UI size, `base`=16) because 1.06x read
  too big at 100% on a MacBook. Each of
  those passes before the rewiring was a 77-line shotgun edit purely because the literals were
  unwired; retuning now means editing the one table. An even earlier attempt used
  `html { font-size: 125% }`; don't reintroduce a root-percentage override, since px paddings /
  icon sizes / row heights don't grow with it and it duplicates the scale with a second lever.
  For per-user sizing, point people at the Appearance setting rather than editing the table.
- **File upload/download/delete run against a daemon that wires `FileTransferService` +
  `FileExplorerService`'s `file_delete_request`.** Both bootstraps do since sprint-096
  (`dev-bootstrap.ts` now also wires `FileTransferService` and the terminal handlers, as `bootstrap.ts`
  does), so the Files sidebar's transfer actions and terminals (`Ctrl/Cmd+T`, the TabStrip "+" menu)
  can be smoke-tested against `npm run dev:daemon` too. Creating a file/folder (`file_create_request`)
  works under both.
- **No confirmation for upload overwrite/delete happens server-side.** `FileExplorer.tsx` confirms
  an upload that would clash with an existing name before calling `useFileTransfer().upload()`;
  `FileContextMenu.tsx` confirms before `file_delete_request`. The daemon executes both
  unconditionally (overwrites/`rm -rf`s whatever resolved path it's given) — never skip the
  client-side confirm when adding new callers. Creates (`create-entry.ts`) are the deliberate
  exception: `mkdir` is non-recursive and file creation opens `wx` (create-exclusive, never
  truncates), so a name collision fails loudly with an `"exists"` error instead of needing a
  confirm dialog — do not "improve" this by switching to `{ recursive: true }` or `"w"`.
- **Home directory comes from the daemon, never from the client.** `hooks/use-home-dir.ts` is a
  selector over `connection-store`'s `serverInfo?.homeDir` (the daemon's `os.homedir()`, sent in the
  `server_info` handshake frame); the imperative counterpart for the non-React restore paths is
  `connection-store`'s `daemonHomeDir()`. `null` means "not known yet / daemon predates the field",
  and every consumer treats that as "leave the tilde unexpanded" — `normalizeCwd(path, homeDir)`
  (`features/sessions/workspace-grouping.ts`) stays the ONE expansion site. It replaced a probe that
  listed `/home` and took the first directory entry: against a macOS daemon that produced a
  `/home/<name>` that does not exist (real home is `/Users/<name>`), so the workspace picker opened
  on a dead path, `~`-cwd sessions grouped under a phantom workspace, and the Files tree rooted
  nowhere. Do not reintroduce a client-side derivation — the browser's own platform says nothing
  about the daemon host's. `FileExplorer.tsx` deliberately declines to seed its root while the
  expanded target still starts with `~`, rather than rooting the tree on a literal `"~"` no other
  consumer keys on.
- **Files tree root row.** The workspace cwd is the tree's own first row (`file-tree.ts`'s
  `flattenTree` emits it; children start at depth 1), and it is collapsible — `explorer-store`'s
  `toggle` used to hard-refuse the root and `setRoot` used to force-add it to `expanded`; both
  guards are gone, so `setRoot` now seeds a _never-visited_ root expanded but restores a
  remembered set verbatim, letting a deliberately collapsed root survive a workspace switch. The
  row is deliberately special-cased at the `TreeNode` callsite in three ways, all of which would
  otherwise misfire on nearly every workspace: no git tint (the root inherits the status of
  anything changed beneath it, so it would be permanently lit), no dotfile/gitignored ghosting,
  and `draggable={false}` (every legal drop target lives _inside_ the root, so a root drag can
  only ever be refused). Its context menu is the **background** variant — New File / New Folder /
  Copy path, never Rename/Delete.
- **Tree row identity is `file-tree.ts`'s `rowKey`, NEVER `row.path`.** A `loading`/`error` row
  carries its _directory's_ path, so an expanded-but-unsettled directory emits two rows sharing
  one path. Before the root row existed that pair only appeared mid-tree and rarely collided
  visibly; now it is on screen during every workspace's first paint (root row + its own loading
  row). Feeding duplicate keys to `@tanstack/react-virtual`'s `getItemKey` makes React orphan one
  of the two nodes rather than replace it — the symptom is ghost text stacked on the root folder
  name that only clears on hover. `rowKey` prefixes the row kind; `file-tree.test.ts`'s `rowKey`
  suite pins uniqueness across every kind rendered at once. `row.path` remains the right key for
  _semantic_ comparisons (drop target, active file) — that is why `DraftRow.path` stays synthetic.
- **Steering (mid-turn injection).** While `session.status === "running"`, `Composer.tsx`'s primary
  action becomes **Steer** instead of **Send** (`send_agent_prompt` is only legal when idle) — Enter
  routes through `submit("steer")`, calling `client.agent(id).steer(prompt, {clientMessageId,
images})`. Steer reuses the exact optimistic-echo + reconciliation path Send uses
  (`addOptimisticUserMessage`/`onUserMessage` in `timeline/reducer.ts`), just with a `queued: true`
  flag on the inserted `UserRow`. A `queue_update` stream event drives the flag
  (`reducer.ts`'s `onQueueUpdate`, wired into `applyStreamEvent`'s `queue_update` case). With
  `steeringIds`/`followUpIds` (daemon feature `steeringControls`) a CONFIRMED row is queued exactly
  when its `clientMessageId` is listed, in every window; a pending row keeps its flag. Without ids
  (older daemon) it is the best-effort rule: `queued` clears once the row's exact text is no longer
  in `steering[]`. `user_message_retracted` removes the row with that `clientMessageId`.
  `UserRow.tsx` renders a small "queued" pill while it's set, and, with `steeringControls`, **Edit**
  and **Send now** `IconButton`s beside it on a confirmed queued row (`queue-actions.ts`: Edit
  merges the taken-back text first, a blank line, then the current draft, and appends its images
  to the draft store's `images`; Send now cancels the turn and sends it; `busy` merges the returned
  message; `not_queued`/`compacting`/`cancel_timeout` and request failures toast). A request in
  flight hides that row's buttons, a Send now / Send all now hides every row's and disables the
  bar's (`stores/queue-action-store.ts`). `QueueBar` above the composer card shows "N queued" +
  **Send all now** (`forceSteer()` without an id) only while two or more confirmed rows are queued. Follow-up (`.followUp(...)`,
  delivered only once the turn fully stops) is SDK/CLI-only — intentionally not surfaced in this UI.
  `Composer.tsx` tracks **two independent in-flight flags** (`sending` for Send, `steering` for
  Steer), each covering only its own request: the daemon answers `send_agent_prompt` and
  `create_agent_request` when it ACCEPTS the prompt (the agent is `running`), not when the turn
  ends, so `sending` is true for the materialize + send round trips and no longer. The button's
  `disabled` is keyed off whichever flag matches the currently-rendered action
  (`isComposerBusy`: `running ? steering : sending`). All three
  actions are icon-only circular buttons in the composer toolbar (see next bullet): Send is
  `ArrowUp`, Steer is `Navigation`, Stop is a `destructive` `Square` rendered _beside_ the primary
  action while running, never replacing it.
- **Send and busy (sprint-152).** The send path lives in `features/chat/composer-send.ts`'s
  `sendPrompt` (the steer path stays in `Composer.tsx`): materialize the draft if needed
  (`ensureMaterialized`), `client.agent(id).send(...)`, then record the outcome.
  - **Accepted** → the session is `running` until its turn ends (`lib/agent-status.ts`'s
    `accepted` signal, applied when the answer arrives; the daemon sends nothing of a turn before
    the answer to the prompt that started it, so this can never override that turn's own end). A
    running session offers Steer, so a second send cannot slip in between the answer and the turn's
    first event, or between the turn's last row and its end.
  - **Refused** (`busy: agent <id> …`, `unknown agent`, a connection lost before the answer, a
    draft that could not be materialized) → nothing was started: the optimistic row is marked
    failed (`markUserMessageFailed`, which leaves a row the daemon already confirmed alone), the
    status is left as it was, and a toast shows the reason (`sendFailureToast`: a busy refusal
    reads `Couldn't send: the agent is running.`, any other message is shown as it came).
  - **A turn that fails after acceptance** (no credential, provider 403/429, Pi cannot start) is
    not a refusal: the daemon records a `turn_failed` row carrying the reason, which the reducer
    turns into an `error` row (`ErrorRow`: "Error · <reason>", wrapping long reasons), then sends
    `agent_update error`.
- **One status rule: `lib/agent-status.ts`'s `nextAgentStatus`.** A session's `status` moves by
  three kinds of report, applied in arrival order through the store's `applyStatusSignal`
  (written only when the status changes):
  - the `status` of an `agent_update` — `running`, `idle` or `error` only; `initializing`,
    `closed` and an absent status say nothing about a turn (`use-session-restore.ts`'s
    `applyAgentUpdate`, the connection-lifetime listener and the only `agent_update` consumer).
    **This is the ONLY thing that ends a turn.** The daemon sends `agent_update running` once it
    accepts a prompt and exactly one `idle`/`error` after the turn's last row, on the same socket,
    so it always follows every row of the turn and carries every ending: completed or canceled
    (`idle`), failed (`error`), a failure before the turn started, and a prompt an extension
    handles inline (no `turn_*` rows at all);
  - the stream's `turn_started` → `running` (`hooks/agent-stream-events.ts`). `turn_completed`,
    `turn_canceled` and `turn_failed` deliberately do NOT change the status: the daemon refuses a
    send until its `agent_update` has gone out, so a session shown idle after `turn_completed`
    would offer a Send refused as busy. `turn_failed` still draws its reason as an error row (the
    reducer), and the session turns `error` on the `agent_update` right after it;
  - `accepted` (above), the daemon's answer to a send.

  Both wire sources arrive in order on the one socket, so last-writer-wins needs no sequence
  numbers. After a reconnect the status still comes from the daemon's agent list
  (`use-session-resync.ts`), applied with `setStatus`. Everything that reads `session.status`
  (Composer, Stop, `StatusLine`, the sidebar and tab dots, fork and compact gates, the stats
  re-poll) therefore changes at the `agent_update`, a moment after the last row.
- **Composer layout: one card, one bottom toolbar.** `Composer.tsx` renders a bordered `.card`
  (`Composer.module.css`) holding the autosizing textarea, the `Attachments` strip, and a
  `.toolbar` row along the bottom edge: attach (`+`) and slash-commands (`/`) on the left, model
  picker + Stop/Send-or-Steer on the right (`.toolbarRight`, `margin-left: auto`). Three things
  here are load-bearing and easy to break:
  - **The textarea keeps a 1px TRANSPARENT border, never `border: none`.** `.highlightLayer`
    (the slash-command chip mirror) is absolutely positioned over the same box and mirrors the
    textarea's `padding` + `1px` border exactly; dropping the border shifts every glyph by 1px
    and the chip drifts off the text. The card, not the textarea, paints the visible surface and
    border — hence `.card .textarea { background: transparent; border-color: transparent }`,
    parented on `.card` purely to outrank `TextInput.module.css`'s `.input`/`.input:focus`.
  - **The accent focus ring is `.card:has(.textarea:focus)`, NOT `:focus-within`.** The toolbar's
    buttons live inside the card, so `:focus-within` lights the whole input up accent-blue merely
    because the model menu or attach button took focus.
  - **The Send/Steer/Stop buttons are rectangular, `xs` size, icon + label (no visible shortcut
    hint; `title`/`aria-keyshortcuts` name the key): Send/Steer is the solid `default` variant, Stop
    a quiet `secondary` one recoloured via `.card .stopBtn`; both
    override `.btn`'s radius through `.card .actionBtn`, not `!important`** —
    CSS-module file order across chunks isn't guaranteed, so a bare `.actionBtn` rule ties with
    `Button.module.css`'s own single-class `.btn` rule and may lose.
- **Composer path drop (sprint-081, `swe/features/composer-path-drop.md`).** Dropping a Files-tree
  row, file or folder, anywhere on the composer's `.card` inserts its workspace-relative path at the
  textarea caret. Load-bearing rules:
  - **A third drag payload, not an `ExternalDragKind`.** Every draggable tree row also writes
    `PATH_REF_MIME` (`external-drag.ts`; a folder's value ends in `/`). It is kept OUT of
    `ExternalDragKind`/`KINDS`/`readExternalDrag`: a folder row carries only `MOVE_MIME` + the ref,
    and a pane host gating on `externalDragKind(...) !== null` would start previewing a split for a
    folder, which has no tab. `effectAllowed` is `copyMove` for folders too (the composer sets
    `dropEffect = "copy"`; a `dropEffect` outside `effectAllowed` is a rejected drop). No row ever
    carries `text/plain`.
  - **The pane host yields, decided by the host.** `useExternalPaneDrop` treats a path-ref drag whose
    target is inside the `composerDropProps()` marker (`data-composer-drop`, defined once in
    `external-drag.ts` beside `isInComposerDrop`) as over no pane: preview cleared, no
    `preventDefault`, nothing on drop. It holds even while the composer refuses (compacting), so a
    release can never fall through to an open or split. A drag WITHOUT a path-ref (chat row,
    timeline file link) stays a pane drop over the composer.
  - **Strict relative path.** `relativeRefPath` (segment-boundary containment against
    `refRoot(session.cwd, homeDir)`), NOT `lib/paths.ts` `relativeToRoot`, which returns an
    out-of-root path unchanged and would insert an absolute path. Outside the root or an
    unresolved `~` root: refused through the composer's inline `pickError` line ("Not inside this
    workspace"), cleared by the next edit; the draft is untouched.
  - **`execCommand("insertText")` with a `setRangeText` fallback** (`Composer.tsx#insertPathAt`).
    The controlled textarea loses native undo on any programmatic value write, so the primary path
    fires a real `input` event (one undo removes exactly the insertion). Success means it returned
    true AND the value changed; otherwise the fallback runs the shared `applyDraftChange` pipeline
    and loses the whole undo history. A textarea mounted with a non-empty draft reports a caret at 0
    until first focus, so until then the drop ignores the caret and appends
    (`everFocusedRef`; `swe/notes/composer-path-drop-spike.md`).
  - **Compacting is inert**: no outline, no insert, and the host still yields. A running turn is
    NOT special-cased (steer mode accepts the edit like typing). The drop focuses the owning pane
    (`focusPane`), since a drop fires no `pointerdown`. Never log path text.
- **`set_editor_text` composer feedback (sprint-069/task-007, § 11).** The draft is no longer
  `Composer.tsx`'s own `useState` — it reads/writes `stores/draft-store.ts`'s `drafts[sessionId]`
  (and the attached images, `images[sessionId]`, likewise not component state) directly, so a `set_editor_text` effect can replace a session's draft even while no composer for
  it is mounted (no chat tab ever opened for that session). `draft-store.ts` also queues a
  one-shot `pendingFeedback` entry per session (`{ copy: "replaced" | "filled", flash: boolean }`)
  that `Composer.tsx` consumes in a `useEffect` gated on `useIsTabVisible(tabIds.chat(sessionId))`
  — the copy decision (`Your draft was replaced` vs `Your message was filled in`) is read from
  whether the PRIOR draft was empty, never from the incoming text's own emptiness, so an empty
  incoming `text` clearing a non-empty draft still reads "replaced" through the same standard
  path, no special case. `flash` is decided once, at write time, by
  `agent-ui-store.ts`'s `composerTextEffect` calling `isTabVisible` (the same module's non-hook
  helper) on the EFFECT's own session — never on whichever composer currently has focus, and
  never replayed later: a background replacement gets note-only feedback, shown once the pane is
  next brought on screen, then it expires. The border flash (`.card.flash` in
  `Composer.module.css`) reuses `.card`'s existing `border-color` transition rather than adding a
  keyframe — the class is held for 400ms then removed by a JS timer, so the transition plays in,
  holds, and plays back out; `prefers-reduced-motion: reduce` disables the transition on that
  class specifically (an instant cut) and the JS timer switches to a 1s hold to compensate. Caret
  is moved to the end of the new text via `textareaRef.current.setSelectionRange(...)` — never
  `.focus()` — so this can never steal focus from a pending-question card (sprint-068/task-008) or
  a composer the user is actively typing in.
- **Extension UI dialogs (sprint-068).** `features/agent-ui/` renders every `agent_ui_request`
  dialog (`select`/`confirm`/`input`/`editor`, plus an unrecognised-method fallback) inline in the
  transcript, through pending, in-flight, resolved-collapsed, non-answerable, and multi-pending
  states, with full keyboard/focus ownership. It is composed into `Timeline.tsx`'s virtualized list
  at render time from `agent-ui-store.ts`'s live SDK state — never a persisted `TimelineRow`, never
  written to `session.timeline.rows`.
  - **State ownership stops at lifetime management.** `agent-ui-store.ts` creates/disposes exactly
    one app-scoped `AgentUiController` (`@av-pi-studio/client`, sprint-067) per connected client —
    lazily, only once the connection is `"open"` and `client.extensionUiAvailable()` is true at
    that moment (never eagerly at client-assignment, which would race the handshake). If capability
    is never present for a client, no controller is ever created — not merely inert, genuinely
    absent. A controller is never torn down for an in-connection blip (its own disconnected/resync
    handling covers that); disposal happens only when `client` itself changes.
  - **Both transient effects are now wired (sprint-069/tasks 006-007); retained surfaces are
    not.** `dispatchEffects` (`agent-ui-store.ts`) routes every commit's effects from the
    controller's own `subscribe` callback — the one seam, called exactly once per action,
    documented in that file's header. `"notify"` → a notice row (`stores/notice-store.ts`, placed
    in the agent's transcript by `createdAt`) plus, only when no pane shows that agent's chat
    (`isTabVisible`), a toast (`notify-effect.ts`'s pure level/copy/duration decisions, task-006;
    sprint-171/task-003). `"replace_composer_text"` → the target SESSION's draft in
    `stores/draft-store.ts` (never whichever composer has focus — resolved from the effect's own
    `agentId`, task-007); `Composer.tsx` no longer owns its draft as local `useState` for exactly
    this reason — a `set_editor_text` effect must be able to write a session's draft even with no
    composer for it currently mounted. `setStatus` and string `setWidget` (retained surfaces) are consumed through
    `useAgentUiStatus`/`useAgentUiWidgets` (sprint-171/task-004: status chips in the status bar, widget blocks
    around the composer); `setTitle` still has no consumer. Do not add a second, divergent
    consumer of the SDK's surface state beside those hooks
    design.
  - **No optimistic update, anywhere.** Submitting a response fires `respondToUi` and nothing
    else — a card stays pending until the daemon's `agent_ui_resolved` arrives. `submitting`/
    `submittedAnswer`/`answerable` are read straight off `AgentUiPendingEntry`; `AskCard.tsx`
    decides nothing new about resolution state.
  - **Keyboard/focus ownership is CSS-first, not listener-first.** A card's amber border/ring and
    its hint line's visibility are pure `.card:focus-within` CSS — no focus/blur JS drives them.
    This is the opposite choice from `Composer.tsx`'s own `.card:has(.textarea:focus)` (`:focus-
    within` there would wrongly light up when the toolbar's model-picker/attach buttons take
    focus) — deliberately different, because a card's dismissing/primary CONTROLS being focused is
    exactly what "this card owns keys" should mean, unlike the composer's toolbar. The one real
    state is `armed` (`keyboard.ts`'s `pressEscape`) — the two-step Esc's hint text has to change,
    which CSS cannot do. Enter never needs a global handler either: `Composer.tsx`'s Enter-submit is
    scoped to its own `<textarea onKeyDown>`, a disjoint DOM subtree from any card, so neither can
    ever see the other's Enter keypress. Esc is the one key with an ambient listener
    (`use-shortcuts.ts`'s `document`-level handler) — every Esc a card handles calls
    `stopPropagation()`. A card's second-Esc resolution calls `.click()` on its own dismissing
    control (Cancel/No/Block) rather than resolving with an invented payload, so a keyboard
    dismissal is byte-for-byte the same outcome as a mouse click on that same control — see
    `AskCard.tsx`'s `PendingAskCard` for why this matters (`confirm`'s outcome line only reads
    "declined" from `answer.confirmed === false`, not from a bare cancellation flag).
  - **Three things make that focus contract reachable with a mouse — all three are load-bearing,
    and all three were live-test regressions found after sprint-069 shipped (fixed 2026-08-21).**
    (a) The card carries `tabIndex={-1}` and focuses itself on a body `mousedown` (skipping clicks
    that land on a real control, which focus themselves). A `div` is not focusable, so before this,
    clicking a card's prompt or padding did *nothing* — no amber border, no hint, and Esc still
    belonged to whatever was topmost, even though the card looked like the thing you just clicked.
    (b) `.hint` toggles **`visibility`, never `display`** — it always reserves its own height. With
    `display: none -> flex`, revealing the hint on focus moved every control below it down by ~21px
    *between a real click's `mousedown` and its `mouseup`*, so the pointer was no longer over the
    button it pressed and the browser emitted **no `click` event at all**: every first click on a
    card button was silently eaten and users had to click twice. Any future "hide it completely
    when unfocused" change must keep the box in flow. (c) Initial autofocus yields only to a text
    field holding **unsent text**, not merely to whichever field happens to be focused — the
    composer is always focused-and-empty immediately after sending the `#ui …` message that
    triggered the card, so the old `active.tagName === "TEXTAREA"` guard skipped self-focus on
    *every* card in the normal flow. The guard's real purpose is not losing a draft mid-sentence.
  - **Ordering never re-derives, it re-sorts by the SDK's own key.** `ask-list.ts`'s
    `mergeAskEntries` unions pending + resolved and sorts by `pendingForAgent`/`resolvedForAgent`'s
    own `compareByTimeThenId` — the same comparator both source lists already use — so a card's
    slot never moves when it resolves. Never invent a second, local ordering here.
  - **Cards are placed chronologically among the rows, not appended after them.**
    `ask-placement.ts` merges the ask layout into `Timeline.tsx`'s row list by comparing a card's
    `createdAt` against row timestamps, so a card sits next to the tool call that raised it rather
    than trailing the whole transcript. Tasks 005–007 appended unconditionally, which is
    indistinguishable from correct under the mock provider (every `#ui` recipe ends the turn on the
    dialog) but renders an answered question *below* the reply that consumed it on any real
    extension turn that continues past resolution. Two rules are load-bearing and must not be
    "simplified" into a sort: **rows never move relative to each other** (their array order is
    daemon append order, and `timestamp` is optional on every row kind — one `undefined` makes a
    comparator inconsistent and scrambles the transcript), and a card with no usable time, or with
    no row provably newer than it, **degrades to trailing** — the old behaviour, never index 0.
    `ToolRow`/`ErrorRow`/`SystemRow` carry `timestamp` for exactly this; the tool row is stamped at
    the call's **start** and never on a status upsert, or it would overtake the dialogs it spawned.
  - **Not built this sprint (sprint-068 itself; see below for what has since landed):** the
    sidebar/tab/workspace attention signals (§ 08 of the visual spec — StatusDot/SessionRow/
    TabStrip pulse, row tint, collapsed-header dot), `setWidget`/`setStatus`/`setTitle` rendering
    (§ 09/§ 10; a later sprint), `notify` toasts (§ 11), and `set_editor_text` (§ 11). None of the
    wiring for those existed at sprint-068's close — sprint-069/tasks 001–004 have since built the
    § 08 attention signals (sidebar row, collapsed workspace header, tab strip dot + pulse + a new
    minimal per-tab context menu — see the "Workspace tab strip" bullet below); tasks 005–007
    (toast host, `notify` routing, `set_editor_text` — see the bullet above) and task-008
    (announcements — see the bullet below) have since landed too; the
    `setStatus`/`setWidget` rendering landed in sprint-171/task-004; only `setTitle` stays unrendered.
  - **§ 08's `role="group"` accessible name on the pending card is the SESSION's title, threaded
    down as a prop, not read from any store inside `AskCard.tsx` itself** (sprint-069/task-008).
    `Timeline.tsx` is the one place that already holds `session.title`; it flows through
    `renderComposedItem` into `AskCard`'s `sessionTitle` prop and only `PendingAskCard` renders it
    (`aria-label={\`Question in ${sessionTitle}\`}`) — a resolved/collapsed card is a static row,
    not an interactive group, so neither gets the attribute. The ASK badge span is `aria-hidden`
    on the pending card for the same reason: the group's own name already conveys it, so
    exposing both would announce "ASK" twice.
- **Toast host (sprint-069/task-005).** `toast-store.ts` + the `ToastViewport` primitive (both in
  `@av-pi-studio/ui-library`) — the first consumer of `ui/toast.ts`'s previously-unimported pure logic, and
  the app's one toast queue: a top-anchored, `Portal`-rendered viewport (`Dialog.tsx`'s existing
  portal precedent), at most `MAX_VISIBLE_TOASTS` (3) ever visible at once out of a FIFO queue the
  store never trims — `ToastViewport.tsx` itself slices `toasts.slice(0, MAX_VISIBLE_TOASTS)`.
  Four variants (`ui/toast.ts`'s `ToastVariant`: `default`/`success`/`error`/`warning` — `warning`
  is new this sprint, mapping to the existing `statusWarning` theme token, the same token
  `status-badge.ts`'s own `warning` variant already uses). Durations are per call
  (`ToastOptions.durationMs`; `null` = sticky, never auto-dismisses — `notify-effect.ts`'s `error`
  level uses this). **Dismiss timers are real `setTimeout`s kept in a module-level `Map`, never in
  reactive state** (`toast-store.ts`'s own header — a timer handle is not display data; mirrors
  `agent-ui-store.ts`'s module-level cache convention for the identical reason). **A queued (not
  yet visible) toast's dismiss countdown starts at promotion, not at `show()`** — sliding into one
  of the `MAX_VISIBLE_TOASTS` slots resets its `shownAt`, so a toast that waited behind others
  still gets its full nominal duration once actually shown. Hover pauses the countdown on web
  desktop only. `"Top"` — what Esc's `dismissTop()` removes, and the visually topmost slot — is
  `toasts[0]`, the longest-visible entry; new toasts append below it, growing the stack downward
  from the anchor edge. `notify-effect.ts` (task-006, bullet above) is the toast host's one caller
  today; nothing else in the app has been retrofitted onto it. **Exit lifecycle:** a toast leaving
  the store lingers in `ToastViewport`'s local `exitingIds` for `EXIT_MS` (180 ms) so its fade can
  play. The exit effect keys on the store's own `toasts` array, never the per-render slice, and each
  exit batch owns a timer cleared only on unmount — keying on the slice re-ran the effect every
  render, its cleanup cancelled the removal timer, and the invisible (`opacity: 0`) toast stayed
  mounted forever over the top-centre toolbar, swallowing clicks. `.toast.exiting` is also
  `pointer-events: none`, so a fading toast never intercepts input.
- **Questionnaire form (sprint 172, `swe/features/questionnaire-form.md`).** `Timeline.tsx` runs
  `bindQuestionnaires` over the rows and the agent's pending and resolved dialogs. A running, recognised
  `ask_user_question` row renders `QuestionnaireCard` instead of `ToolCard`; the dialogs it owns are
  filtered out of the ask layout before `mergeAskEntries`, so they are never ask cards and never count
  toward the "past four" limit. The form takes initial focus when its first owned pending dialog is
  `autoFocusRequestId`. **Nothing reaches the extension before Submit**: the draft, active tab and
  submit state live in `features/questionnaire/draft-store.ts` (the virtualiser unmounts rows), a
  reload loses them, and two windows hold two drafts. Submit answers rpiv's dialogs in order through
  `respondToUi`; a stop (`stopped_asking`/`respond_failed`/`answered_elsewhere`) puts the call in
  the store's `stopped` set, which `Timeline` passes as `released`, so the form shows the reason and the
  dialogs left over render as ordinary ask cards. Another window's answers show as "Being answered in
  another window" (the form locks; dialogs resolved before this window first saw the form show a "Sent"
  chip instead). A finished call is `AnsweredGroup` (views `answered`/`declined`; `generic`, `unrecognised`
  and unbound rows stay `ToolCard`): always open, the fold rule (`useRowFold`) folds only
  its "Arguments & raw output" part, and it keeps owning the call's dialogs so no ASK rows remain under it.
  Enter goes Next (Submit on Review) except on a button or link; Esc arms Decline and a
  second Esc declines (`pressEscape`), both asserted at the card with `stopPropagation`. Checked live against a
  real Pi (`packages/server/docs/questionnaire-form-live-results.md`). Orphans: a call whose Pi process died
  mid-questionnaire (daemon restart) hydrates as a `running` row that never finishes. `bindQuestionnaires`
  takes it for an orphan when no dialog belongs to it and either the agent is idle (`running` false in
  `Timeline.tsx`) or a row that is not a running tool call follows it: it is `generic` (an ordinary tool card
  that keeps its spinner) and does not count as a running questionnaire, so the next call still gets its form.
  Not seen live after the fix (unit tests only).
- **Announcements (sprint-069/task-008, § 08/§ 11).** One shared off-screen live region for the
  whole app (the ui-library's `Announcer` primitive, mounted once in `shell/WorkspaceShell.tsx` next to
  `ToastViewport`) — never one per row/tab/header. Two always-mounted spans, `role="status"`
  (`aria-live="polite"`) and `role="alert"` (implicit `aria-live="assertive"`); `stores/
  the library's `announcer-store.ts`'s `politeness` field picks which one ever receives text, since toggling a
  single element's `aria-live` value at runtime is not reliably picked up by assistive tech.
  - **`features/agent-ui/announce.ts` is the pure decision module** — `computeAnnouncements(prev,
    next, ctx)` diffs one `AgentUiState` commit against the one before it for all seven § 08
    events (arrival in the active session with its prompt, arrival elsewhere with the session-name
    locator, second-and-later same-session arrivals in count form, and the four resolution rows).
    It reuses `outcome-line.ts`'s own tone/text classification for resolutions rather than
    re-deriving one — including that module's wire-limitation posture (a populated `select`/
    `input`'s second-Esc dismissal is indistinguishable on the wire from a resolution by another
    client, so both read "No longer pending", never a promised "Dismissed"). **Never echoes a
    typed or extension-chosen value** — every `tone: "success"` outcome collapses to the generic
    word "Answered" regardless of method or answer, unlike the card's own outcome line, which MAY
    print a `select` answer. **Never announces absence** — this module has nothing to say about
    "nothing pending anywhere"; there is no string for it.
  - **An arriving pending entry only announces when observed live**
    (`entry.receivedAt !== undefined` — absent for a snapshot/resync-recovered entry, per
    `agent-ui-state.ts`'s own field doc), so a reconnect's resync never re-announces every
    already-pending question. A resolved entry always announces on first appearance in
    `next.resolved` — `agent-ui-state.ts`: "Resolved entries are never 'recovered'", so anything
    newly there happened live while this page was open.
  - **Questionnaire forms change two announcements** (sprint 172). `AnnouncementContext` carries
    `skipRequestIds` (the owned dialogs of a call this window is submitting: arrival and resolution
    say nothing) and `questionnaireCounts` (request id → question count: the first owned dialog of a
    recognised form says "N questions waiting in <session>" instead of its title). Both come from
    `features/questionnaire/announce-context.ts`, which binds only the agents whose dialogs changed in
    the commit. `submit-runner.ts` speaks "Answers sent" or the stop reason itself.
  - **`agent-ui-store.ts`'s `announceTransitions` is the impure caller**, a second consumer of the
    same `controller.subscribe` commit as `dispatchEffects` (that file's own header) — captures
    `uiState` before the commit, calls `computeAnnouncements` after, and `speak()`s each result
    through `announcer-store.ts`. It also owns the one decision `announce.ts` deliberately leaves
    out: when the global pending count reaches zero, it calls `clearWhenIdle()` rather than
    emptying the region inline — doing that in the SAME `setState` as the resolution's own
    `speak()` would let React coalesce both writes into one commit, so the resolution's text would
    never actually reach the DOM for a screen reader to read. `ANNOUNCE_CLEAR_DELAY_MS` (4s) is the
    gap that makes the resolution announcement observable before the region goes quiet; a fresh
    `speak()` inside that window (e.g. a new question arriving right after the last one resolved)
    cancels the scheduled clear rather than losing the race to it.
  - **§ 11 lives here too, not in tasks 006/007.** `notifyEffect` additionally calls
    `notify-effect.ts`'s new `notifyAnnouncement` (bare message in the active session, `"<session>:
    <message>"` elsewhere — a colon locator, deliberately distinct from the toast's own em-dash
    prefix; `error` is `"assertive"`, `info`/`warning` `"polite"`). `composerTextEffect` speaks
    `"Draft replaced in <session>"` **only for the background case** — the visible case's on-screen
    note (the bullet above) already is the feedback; § 11 specifies no announcement for it.

- **Molecule viewer tabs and live file watching.** The new `TabKind` "molecule" holds
  `MoleculeTabData { path: string | null }` — a `null` path is an empty ("+"-menu) tab showing
  molviewer's own drag-drop UI (`FirstRunCard`). The dispatch from file-to-molecule happens at
  **tab-open time** in `open-file-tab.ts`'s `openFileTab` via `isMoleculeFile(path)`
  (`viewer-registry.ts`) — NOT inside `FilePanel` or as a new `ViewerKind` entry. Either side is
  overridable per open from the row context menu ("Open in MolViewer" / "Open as Text"), and both
  tabs may be open on one path at once — `tabIds.file` (`file-<path>`) and `tabIds.molecule`
  (`mol-<path>`) are separate id namespaces, which is also why `tabFromIdentity` must not
  re-dispatch (see § Invariants "Who reopens a tab"). Supported
  formats: `MOLECULE_EXTENSIONS` (pdb, mol, mol2, cif, mmcif, xyz, extxyz, gro, lammpstrj, xsf —
  10 formats) + `MOLECULE_FILENAMES` (poscar, contcar — extension-less, matched by basename);
  LAMMPS `data` files are deliberately excluded (no fixed extension, would require async
  content-sniffing). `openNewMolecule(workspaceCwd)` (tab-store.ts) mints a new empty tab,
  numbered off a module-level `moleculeCount` counter. `MoleculeViewerPanel.tsx` is the thin
  `PanelProps` adapter; the actual viewer is `MoleculeViewer.tsx` (`@molviewer/core`'s
  `<MolViewer>` component, imported at module scope to enable CSS import), with live reload
  (`useFileWatch` on `path`, triggering `download.refetch()` when file changes, gated by unsaved
  in-viewer edits via `shouldApplyRefresh` in `molecule-reload.ts`). The `vite.config.ts`
  `manualChunks` rule isolates `@molviewer/core` + `molstar` into a `vendor-molviewer` chunk
  (~3.25 MB JS + CSS) absent from the initial page load — fetched only when a molecule tab first
  renders (lazy import via `panel-registry.ts`). `theme={MOLVIEWER_THEME}` (`molecule-theme.ts`)
  remaps molviewer's base panel background (`--canvas`/`--well`/`--recess`/`--chrome`), its
  button/control surfaces (`--control`/`--control-hover`/`--control-strong-hover`,
  `--border-control`/`--border-input`), its dropdown/menu surfaces
  (`--popover`/`--popover-item-hover`/`--row-hover`/`--border-popover`), and primary text
  (`--text-primary`/`--text-on-control`) CSS vars to `var(--pi-color-*)` references so its chrome
  blends into pi-studio's shell and tracks live theme/appearance changes via ordinary CSS
  cascade — deliberately narrow scope, mapping only onto pi-studio tokens that already have a
  direct equivalent and leaving molviewer's own accent/selection/danger/success/warning colors
  and muted-text scale untouched. This is chrome-only: `initialView.backgroundColor` (the WebGL
  scene's clear color) and `colorScheme` (per-atom coloring) are separate props, neither touched
  here. `@molviewer/core` is declared in this package's own `package.json` (not root).
- **`MolViewer`'s `source` prop is a load TRIGGER keyed on object IDENTITY — never hand it a fresh
  literal.** `@molviewer/core`'s `MolViewer.tsx` loads via `useEffect(…, [source])`, documented
  there as "loaded whenever this value's identity changes", and an `update`-mode load re-parses the
  file and dispatches `UPDATE_SYSTEM`, replacing the structure and silently discarding every
  in-viewer edit (camera/selection/status survive, which is why it reads as a revert rather than a
  reload). `MoleculeViewer.tsx` MUST therefore memoize it —
  `useMemo(() => moleculeSource(path, objectUrl), [path, objectUrl])` — so identity changes only
  when the bytes do, i.e. when `download.refetch()` mints a new object URL, which is exactly what
  live reload needs. Calling `moleculeSource(...)` inline during render instead made the **first**
  atom delete or move after every load and every save undo itself: the edit flips `modified`,
  `onModifiedChange` → `setModified` re-renders, the new `source` identity reloads the file, and the
  atom reappears a frame later. Later edits stuck (already dirty ⇒ no `modified` transition ⇒ no
  re-render), which is what made it read as random rather than as a bug with a period. Any
  unrelated re-render did it too, and since `TabPanelHost` re-renders every panel on every layout
  mutation, a divider drag reloaded the structure once per `pointermove` frame — presenting as the
  viewer's own mouse/keyboard input "not registering".
- **Molecule viewer save (`onSave`, `@molviewer/core` 0.4.3+).** `MoleculeViewer.tsx` passes
  `onSave` to `<MolViewer>` only when the tab is file-backed (`path` non-null — the empty
  "+"-menu tab has nowhere to write and gets no Save button at all, since passing the prop is
  what draws it). The handler writes `e.text()` (the viewer's own current-frame serialization)
  straight back to the absolute `path` already in scope via `write-file.ts`'s `file_write_request`
  caller — NOT `e.fileName`, which is only molviewer's load-time basename (`moleculeSource`'s
  `name`, no directory) and unusable as a write target. `e.saved()` is called only after the
  daemon confirms the write; that is what greys the button out and flips `onModifiedChange` back
  to clean. A failed write (`saveError` state, rendered as an `error`-variant `StatusBadge`
  alongside the existing "File changed on disk" one, both inside a shared `.badges` absolute
  corner stack) deliberately does NOT call `e.saved()`, so the structure stays marked dirty and
  the button stays live for a retry — matches `write-file.ts`'s daemon error codes (`not_found`,
  `too_large`, `not_a_file`, …), all overwrite-only: the daemon 404s a missing target rather than
  creating one. `packages/server/src/files/file-explorer.ts`'s `file_write_request` handler is
  unvalidated (no protocol-package schema entry), matching every other file RPC in this surface —
  see root AGENTS.md's per-path-subscription passthrough convention.
- **Molecule viewer polymer build (`onPolymerBuild`, `@molviewer/core` 0.4.4+).** File-backed tabs
  only, same `path`-non-null gate as `onSave` — but the consequence is the opposite: omitting
  `onSave` hides the Save button, while omitting `onPolymerBuild` leaves Build live and molviewer
  downloads the `.mol2` itself, which is the right answer for a `+`-menu tab with no directory to
  write beside. Building is the one molviewer operation that deliberately does NOT change what is
  on screen (no action is dispatched, nothing is snapshotted, there is nothing to undo), so the
  monomer tab is untouched and the polymer becomes a NEW file plus a NEW tab.
  - **Naming is the host's job** and lives in `polymer-file.ts`:
    `<monomer-stem>_polymer_<e.monomers>.mol2`, later attempts suffixed `_2`, `_3`, … The stem
    comes from the tab's absolute `path`, NOT `e.sourceFileName` — same reasoning as `onSave`
    ignoring `e.fileName` — which also makes the event's `sourceFileName: null` case unreachable.
    `e.monomers` is the chain length in monomer units; `e.report` separately carries a physical
    length in Å.
  - **The collision check is the filesystem, never a listing.** `writePolymer` claims each
    candidate with `create-entry.ts` (`file_create_request` opens `wx`, create-exclusive) and
    advances on `exists`, capped at `MAX_POLYMER_NAME_ATTEMPTS`. This is why `createEntry` throws
    `CreateEntryError` carrying the raw server `code`: branching on rendered prose would break
    when the wording changes. Contrast `FileExplorer.uploadFiles`, which probes the cached listing
    and therefore has to fall back to a `window.confirm` overwrite prompt.
  - **Content goes through the binary upload stream, not `file_write_request`.** The latter caps
    at `MAX_INLINE_FILE_READ_BYTES` (5 MiB), reachable for a long chain of a large monomer; the
    upload (`useFileTransfer().upload`, which also invalidates the explorer listing) has no cap and
    opens the target `"w"`, filling the empty file the claim just created. A failed upload rolls
    the claim back via `delete-entry.ts` — best-effort, so a failing delete never masks the upload
    error the user actually needs.
  - **The new tab joins THIS viewer's pane**, resolved via `useLayoutStore.paneOfTab(workspaceCwd,
tabId)` — hence `MoleculeViewer`'s `workspaceCwd`/`tabId` props, both threaded from
    `MoleculeViewerPanel`'s `tab`. Without it a build started in a background pane would fling its
    result into the focused one. A null pane needs no special case: `openMoleculeTab` treats an
    unknown pane id as "not supplied".
  - `e.report.clashes > 0` surfaces a `warning`-variant `StatusBadge` (the variant added to
    `ui/status-badge.ts` for this, mapping to the existing `statusWarning` theme token). Rigid
    placement is never minimised, so overlapping atoms are a real result — reported after the
    write, not instead of it.
- **Live file watching (`use-file-watch`/`use-explorer-watch`/`use-file-live-refresh`).** All three
  subscribe to the daemon's `file_watch_subscribe`/`_unsubscribe` + `file_changed` push family
  (`packages/server/AGENTS.md` § File watching). `watchFile` (the framework-free core behind
  `useFileWatch`) ref-counts subscriptions per `(client, path)` in a module-level `WeakMap`
  registry (mirrors `file-transfer-instance.ts`'s shared-instance convention): a file tab and a
  diff tab open on the same path share ONE daemon watch and one `onSessionMessage` handler,
  instead of the second `file_watch_unsubscribe` killing it for both — the daemon's
  `SessionSubscriptions.add` disposes any existing entry for the same resolved-path key. It also
  remembers the RESOLVED path echoed back by `file_watch_subscribe_response.path` (the daemon
  expands a leading `~` server-side before pushing `file_changed`) and matches a push against
  either spelling. `useFileWatch(path)` (used by `MoleculeViewer` above, and by
  `useFileLiveRefresh` below) returns `{ changedAt: number | null }`, bumped on each matching
  push. `useExplorerWatch(expanded: Set<string>)` backs the live file tree: it diffs the
  `expanded` directory set across renders (subscribes newly-expanded paths, unsubscribes
  collapsed ones, never tears down and re-subscribes the whole set on an unchanged `Set`
  identity) through one shared `onSessionMessage` handler for the hook's whole lifetime, and
  invalidates exactly the changed directory's `rpcKeys.explorer(path)` query — never the whole
  `["explorer"]` family. A `too_many_watches` reply (the server's 128-per-session cap) is a soft
  failure: logs once via `console.warn`, leaves that directory (or, for `watchFile`, that path)
  unwatched, and falls back to the pre-existing `invalidateAfterToolCompletion` 500 ms post-tool
  debounce (`files-changed.ts`). `useFileLiveRefresh(path, cwd, viewerKind)` (`FilePanel.tsx`,
  sprint-044) is the third consumer: it watches a `kind:"file"`/`kind:"diff"` tab's own file —
  resolving a diff tab's git-relative `path` against its workspace `cwd` via the pure
  `resolveWorkspacePath` helper (`lib/paths.ts` — lifted out of this hook, task-002 sprint-045,
  now shared with `timeline/image-src.ts`'s `classifyImageSrc`) — gated on the registry-derived
  `LIVE_REFRESH_KINDS` set (`viewer-registry.ts`, sprint-063 — see AGENTS.md § Invariants "Adding
  a file viewer"; currently `text`/`markdown`/`image`/`html`/`pdf`; `video` is excluded because a
  refetch would restart playback from zero,
  `binary` fetches nothing eagerly so there is nothing to refresh), and unconditionally
  invalidates that path's `fileRead`/`fileDownload`/`fileDiffByPath` queries on each push — a
  watched tab's File/Diff toggle can show any of them, and invalidating a key with no live query
  is a no-op. Molecule tabs are NOT covered by this hook — `MoleculeViewer`'s own
  `shouldApplyRefresh` unsaved-edits gate stays the only reload path for molecule tabs. All three
  hooks' subscribe/diff/route/dispose core is framework-free (`watchFile`, `createExplorerWatcher`,
  `resolveWorkspacePath`) for the same jsdom-less reason below.
- **Shared file-source size ladder (`use-file-source`) + streaming fallback.** Every text-shaped
  viewer (`TextViewer`, `MarkdownFileViewer`, `HtmlViewer` — sprint-063 task-002) reads its content
  through one hook instead of each re-implementing tier 1 alone. Files are categorized by size:
  (1) `size ≤ MAX_INLINE_FILE_READ_BYTES` (5 MiB server-side, `packages/server/src/files/
limits.ts`) — the plain `useFileRead` path, unchanged; (2)
  `5 MiB < size ≤ MAX_DISPLAY_BYTES` (30 MiB, exported from `use-file-source.ts` — not a
  per-component local constant) — transparently refetch via the uncapped chunked binary
  `useFileText` (wraps `useFileDownload` + decodes blob to text; the decode query is keyed on
  `(path, objectUrl)` so a `fileDownload` invalidation's new object URL is picked up
  automatically) and render with a muted **"N.N MB file streamed"** note; (3)
  `size > MAX_DISPLAY_BYTES` — terminal state: no render attempt, just size/why and a
  `SaveFileButton` (host `files.saveToDisk`; sprint-093 replaced the old two-step in-memory
  download + `<a download>` link). The pure state-selection logic `selectTextViewerState`
  still lives in `text-viewer-state.ts` (framework-free, unit-tested directly, unmoved) — the hook
  is a thin composition of `useFileRead`/`useFileText` around it. When `useFileRead`
  throws `FileTooLargeError` (thrown by `parseFileReadResponse` when the server returns
  `error: "file_too_large"`), it carries `size` and optional `maxBytes` (additive RPC field),
  replacing string-code matching for a caller to decide whether to stream or show the terminal
  state.
- **Adding a file viewer.** `viewer-registry.ts`'s `VIEWER_REGISTRY: readonly ViewerDescriptor[]`
  (sprint-063) is the single registration point — `{ kind, component (lazy), extensions,
mimePrefixes?, liveRefresh }`. `liveRefresh` is a **required** field: a new `ViewerKind` cannot
  compile without an explicit choice, closing the gap where the pre-sprint-063 registry silently
  defaulted a forgotten kind to no live refresh. `VIEWER_BY_KIND`, the extension/MIME lookup
  tables, and `LIVE_REFRESH_KINDS` are all DERIVED from this one table at module load — never
  maintain a second list anywhere else. A file type that needs its own **tab kind** (not just a
  viewer inside the existing `file` tab kind) — the shape `MoleculeViewer` uses, with its own
  `tabIds.molecule`/`mol-<path>` identity and dispatch through `isMoleculeFile` at open-time,
  bypassing `detectViewerKind`/`VIEWER_BY_KIND` entirely — needs an explicit justification: it is
  a second dispatch path with real cost (persisted-tab-identity surface, a second place drag/drop
  and context menus must know about) and the registry is the default, cheaper path for anything
  that can render inside an ordinary `file` tab.
- **PDF viewer (sprint-078, `swe/features/pdf-file-preview.md`).** `.pdf` is the `pdf`
  `ViewerKind` inside an ordinary `file` tab (no tab kind of its own, so tab identity stays
  `file:<path>`), on by default through the `pdfviewer` viewer-settings row (`VIEWER_DEFAULTS` has no entry, so an
  an absent row = enabled — no daemon change); disabled falls back to `binary`'s download card. Rules a change must not break:
  1. **`pdfjs-runtime.ts` is the only `pdfjs-dist` import site; the worker and the data base URL
     come from the host (sprint-093).** The shell builds the worker (`?worker`
     import → emitted as a `.js` asset, so no static server needs a `.mjs` MIME mapping) and passes
     `assetBaseUrl: <base>pdfjs/`; without `host.pdf` the viewer shows "PDF preview is not available
     in this application." plus Download. The workbench's `vite/index.ts` (published as `./vite`)
     `pdfjsAssetsPlugin` (used by the desktop app's `vite.config.ts`) serves/emits the `cmaps`,
     `standard_fonts`, `wasm` (minus `quickjs-eval.*`, the PDF-JavaScript engine) and `iccs`
     directories under `<base>/pdfjs/`. Missing data files do not error — pdf.js misrenders — and
     behind the SPA fallback a 404 would come back as `index.html` with a 200, so keep the plugin
     and the URLs in lockstep. `pdfjs-dist` is a devDependency here (for the worker) and a
     dependency of the workbench (API + data): `host/pdf.test.ts` fails if the two ranges differ.
     It gets its own `vendor-pdfjs` chunk; never let it reach the eager `vendor` chunk.
  2. **No annotation/form/XFA/scripting layers, ever** — a PDF is untrusted input and nothing in it
     may run code or open a URL (`enableXfa: false`; pdf.js v6 has no `isEvalSupported` option).
  3. **Load from bytes, not the object URL.** `useFileDownload` revokes a URL the moment a refresh
     supersedes it; pdf.js streaming from a revoked blob would fail mid-document. `PdfViewer`
     fetches the bytes once and hands them over as `data`.
  4. **A reload swaps documents in one commit**: the new document loads and is measured beside the
     old one (never committed → destroyed on cleanup; committed → destroyed only when displaced), so
     the scroll container never remounts and `scrollTop` survives live refresh. A page renders its
     canvas + text layer off-screen and swaps them in whole, so zoom/reload never flashes blank.
  5. **Memory is bounded by the window.** Only pages within one viewport of the scroller hold a
     canvas (IntersectionObserver); far pages are released and the pre-sized block keeps the scroll
     height. Canvas backing store is `devicePixelRatio`-scaled but capped at `MAX_CANVAS_PIXELS`.
  6. Hidden tabs stay mounted (hidden by CSS, to preserve scroll/terminal state), so any DOM probe
     of a PDF viewer must scope to the visible tab.
- **HTML preview sandbox (sprint-063/064).** `.html`/`.htm`/`.xhtml` files render through
  `HtmlViewer` inside a sandboxed `<iframe sandbox="allow-scripts" srcDoc={…}
referrerPolicy="no-referrer" allow="">` — never `src`, never a `blob:`/object URL as the document
  (measured, headless Chromium 2026-08-19: a sandboxed opaque-origin document cannot `fetch()` a
  parent-created `blob:` URL — `data:` is the only inlining vehicle, which is why sprint-064
  inlines local assets as `data:` URIs rather than rewriting them to blobs). Four invariants a
  future change must not quietly break:
  1. **Never `allow-same-origin`.** Paired with `allow-scripts` it re-grants the previewed document
     the app's own origin — its DOM, its `localStorage` (which holds
     connection state, ui-library's `localStorageKvStore`), and its live authenticated WebSocket. Measured:
     with `allow-scripts` alone, the child's `location.origin` is `"null"` and both
     `parent.document` and `localStorage` throw `SecurityError`. `HTML_SANDBOX_TOKENS`
     (`html-sandbox.ts`) is a single frozen constant with a guard test
     (`html-sandbox.test.ts`) asserting `allow-same-origin`, every `allow-top-navigation*` form,
     and `allow-popups` never appear in it.
  2. **The injected CSP is a network policy, never the isolation boundary.** The `sandbox`
     attribute alone is what keeps the previewed document out of the app (invariant 1). The
     optional `<meta http-equiv="Content-Security-Policy">` `assembleHtmlPreview` injects when the
     per-tab "Block remote resources" toggle is on only decides whether the document may reach the
     _network_ — remote loading is **allowed by default** (a recorded product decision: the common
     case is an agent-produced report pulling a charting library from a CDN, and the residual risk
     the sandbox already bounds to "the document can talk to the network", never to app state).
     `HTML_PREVIEW_BLOCKING_CSP` carries `data:` in every directive an inlined asset can hit
     (`img-src`/`style-src`/`script-src`/`font-src`/`media-src`) — measured: `'unsafe-inline'`
     alone does **not** cover a `data:`-sourced element (a `<link href="data:text/css,…">`
     stylesheet needs `style-src`'s explicit `data:` token; a `data:`-sourced `<script src>` needs
     `script-src`'s), only a literal inline body.
  3. **`srcdoc`'s base URL is the app's own URL, not `about:srcdoc`** (measured) — so an
     un-rewritten relative ref would otherwise resolve against the app origin, where the SPA's
     history-fallback routing answers with `index.html` (a silently wrong 200, not a clean
     failure). `assembleHtmlPreview` injects `<base href="https://pi-studio-preview.invalid/">`
     whenever the source declares none of its own — paired with a small inline click-interceptor
     script (`FRAGMENT_ANCHOR_SCRIPT`) that keeps in-page `<a href="#…">` links scrolling instead
     of attempting a frame navigation to that `.invalid` host, which is what the injected base
     alone measurably caused (a `chrome-error://` page replacing the whole preview) before the
     interceptor was added.
  4. **Local-asset confinement is a hard security gate, not a convenience filter (sprint-064).**
     With remote loading on by default, a document naming `../../../.ssh/id_rsa` and fetched on
     its behalf could read the bytes back out of its own inlined `data:` URI and post them
     anywhere — `data:` is used for _every_ asset kind (images, stylesheets, scripts, fonts,
     media), never an object URL, for the same fetch-a-`blob:`-from-a-sandbox reason as the
     document itself. `confineAssetRef` (`html-assets.ts`) percent-decodes a candidate **exactly
     once, non-throwing** — _before_ any resolution or normalization — then resolves it, lexically
     collapses `.`/`..` segments (`lib/paths.ts`'s `collapseDotSegments`), and requires the result
     sit under the confinement root via a segment-aware check (`path === root ||
path.startsWith(root + "/")`, never a bare string prefix, which would wrongly accept a
     `/ws-evil` sibling of `/ws`). The decode-before-normalize order is load-bearing: the reverse
     order lets `foo%2F..%2F..%2F..%2Fetc%2Fpasswd` pass the root check as one opaque segment (no
     literal `/` yet) and only decode back into a real traversal afterward. The confinement root
     is the tab's workspace root — narrowed to the document's own directory
     (`confinementRoot`) when that root **is** the home directory itself (a workspace-less tab
     falls back to `cwd = "~"`, `FilePanel.tsx`; with all of `$HOME` as the root, `~/.ssh/id_rsa`
     would sit _inside_ it and the gate would be vacuous exactly where it matters most). Caps
     (`ASSET_LIMITS`: 64 assets, 2 MiB per asset, 16 MiB inlined total — `withinAssetCaps` is the
     one pure predicate that enforces them, driven by `html-asset-loader.ts` as bytes arrive) keep
     a skip visible rather than a silent multi-hundred-MB `srcDoc` allocation. Known limitations,
     recorded rather than papered over: only the top-level `<link rel=stylesheet>`/`<script src>`/
     `<img>`/`<source>`/`<video>`/`<audio>` attribute contexts and one nested level into an inlined
     stylesheet's own `url(...)` are resolved — `@import` chains beyond that one level, refs inside
     the document's own inline `<style>` blocks, and `<iframe src>` are never rewritten; only the
     document itself is watched for live refresh, so an edited _asset_ (not the document) updates
     on the toolbar's Reload, not automatically (`htmlAssetBundleByPath` invalidation, distinct
     from the document's own content-hash-keyed refetch); an HTML-entity-bearing ref
     (`a&amp;b.png`) is matched **as authored** — no entity decoding happens anywhere in the
     confinement path — so it simply fails to inline rather than resolving to the real file.

  The assembled `srcDoc` is memoized on exactly its real inputs (source content, the resolved
  local-asset map, `blockRemote`) and
  the `<iframe>` stays permanently mounted once content is available — the Preview/Source toggle
  hides it via `display: none` rather than unmounting it. Both matter for the same reason: React
  re-setting `srcDoc`, or React unmounting/remounting the iframe element, reloads the document and
  re-runs its scripts — real double side effects (a duplicate analytics beacon, a chart re-init) on
  every unrelated re-render or Preview↔Source round trip otherwise.

  Because it is a real cross-document child, the preview iframe also swallows the pointer and native
  drag events the pane machinery above it depends on — see § Invariants "An iframe must never
  hit-test during a drag" and "A pointer-driven resize drag must capture its pointer" for the two
  mechanisms that fix that. Neither belongs in `HtmlViewer` itself: both are viewer-agnostic.

- **Framework-free testing convention: no jsdom.** This package has no jsdom/React-Testing-Library
  DOM render tests despite `@testing-library/react` being a devDependency (the root Vitest config
  only discovers `.test.ts`, not `.test.tsx`, under a node environment). Hooks and components with
  real branching logic extract their logic into plain functions/factories (`watchFile`,
  `resolveWorkspacePath`, `createExplorerWatcher`, `loadInlineImage`,
  `mergeFileTextState`, `shouldApplyRefresh`, `moleculeSource`, `selectTextViewerState`,
  `assembleHtmlPreview`, `extractLocalAssetRefs`/`confineAssetRef`/`confinementRoot`/
  `rewriteHtmlAssetRefs`/`extractCssUrlRefs`/`rewriteCssUrls` (`html-assets.ts`), and
  `loadHtmlAssetBundle` (`html-asset-loader.ts`, driven with an injected fake `fetchBytes` —
  bounded-parallelism assertions use `Promise.withResolvers()` + deterministic microtask-tick
  draining rather than real timers)) that
  are unit-tested directly rather than via `renderHook` or mounting. This is now an established
  convention for this package (extended from `ModelMenu`'s own `sortCurrentFirst` pattern —
  existing precedent since sprint-043).
- **Inline image rendering (sprint-045, tasks 1-6 — fully wired).**
  `timeline/image-src.ts`'s `classifyImageSrc(src, base, homeDir)` is the pure gate for a markdown
  `![alt](src)`: `http:`/`https:`/`data:`/`blob:` → `remote`; any other `scheme:` (incl. `file:`)
  → `unresolvable`; `/…` → `local` as-is; `~`/`~/…` → expanded via `normalizeCwd` (unresolvable if
  `homeDir` unknown); `./…`/`../…`/bare relative → joined via `lib/paths.ts`'s
  `resolveWorkspacePath` against `base` (unresolvable with no base); final gate —
  `detectViewerKind(candidate) !== "image"` → unresolvable (so `.pdf`/`.txt` etc. never trigger a
  download; `.webp`/`.svg` both admit per `viewer-registry.ts`'s `VIEWER_REGISTRY` descriptor
  table (`EXT_TO_VIEWER` is a derived, module-internal lookup — not itself exported).
  `lib/inline-image-cache.ts` + `hooks/use-inline-image.ts`'s `useInlineImage`/`loadInlineImage`
  open view URLs through the host's `files.openForView(path, {signal})` (the same call `use-file-download.ts` uses),
  but with a DIFFERENT retention policy: a module-scoped, ref-counted, ~32-entry LRU cache that
  revokes an object URL only on eviction or `clearInlineImageCache()` (wired into
  `connection-store.ts#disconnect()`) — never on row unmount, since the chat timeline virtualizes
  rows and `use-file-download.ts`'s revoke-on-unmount policy would re-download on every scroll
  past. **Deliberately not TanStack Query**, despite this package using it everywhere else for
  server data (`lib/connection/query-client.ts`): Query's retention model is "cache while
  observed, garbage-collect on `gcTime` after the last observer unmounts" — it has no notion of
  "keep this alive because a _different_, currently-unmounted row still refers to it," which is
  exactly the virtualization case above. Query also has no eviction hook to revoke an object URL
  at the moment an entry actually leaves cache; without that, unmounting the last observer would
  either revoke too early (URL dies while a sibling row still needs it) or never (`gcTime:
Infinity`, permanent leak). Do not migrate this cache onto Query — re-implementing ref-counted,
  LRU-bounded, revoke-on-evict retention on top of Query's own cache is strictly more code than
  the hand-rolled module it would replace, for a policy Query cannot express natively.
  `useInlineImage(path, {immutable?})` returns `{state, retry}`: `retry()` clears the path's
  remembered failure and re-acquires (the rows' **Retry**). `state` turns `ready` again with the
  new URL when a refresh replaces the file's image (`loadInlineImage` listens through
  `onInlineImageRefreshed` and passes the host's `files.stat` to the cache), so a plot a tool call
  rewrites updates in place; immutable images (figures) are never asked about.
  **Render layer (task-004):** `timeline/InlineImage.tsx` is `markdown.tsx`'s `img` node
  override, threaded an `assetBase: string | null` prop from `Markdown` → `AssistantRow` →
  `Timeline`'s `renderRow` (computed once per render as `normalizeCwd(session.cwd, homeDir)`) —
  the ONLY row kind that gets one; `ReasoningRow`/`MarkdownFileViewer`'s `<Markdown>` calls omit
  it, so every relative image path there classifies `unresolvable` and is never fetched. The
  actual remote/loading/ready/error render decision is extracted into a pure
  `timeline/inline-image-view.ts#selectInlineImageView` (this package's no-jsdom convention below)
  rather than tested by rendering `InlineImage.tsx` itself. A `ready` image is a click-to-open AND
  drag-to-split source: click dispatches through the shared `openFileTab` primitive (converged onto
  it in sprint-051, replacing an earlier hand-rolled `useTabStore.getState().open(...)` call), and
  drag writes the `EXTERNAL_DRAG_MIME.path` payload via `pathDragStartHandler` — both via the
  `timeline/file-open-target.ts#resolveFileOpenTarget`/`workspace/external-drag.ts` helpers § File
  link rendering below documents in full (this section's own render/click/drag mechanics are that
  section's, applied to images instead of links). **Capability gate:** `connection-store.ts`
  advertises `CLIENT_CAPS.inline_image_markdown` in every `hello` frame unconditionally (not
  feature-detected) — the daemon composes an image-rendering instruction into a NEW agent's system
  prompt only when it sees this flag on the creating connection, alongside the file-link
  instruction when `file_link_markdown` is also advertised (`packages/server/AGENTS.md` § Agent
  subsystem); the client side of this feature is just "always tell the daemon we can render
  `![](path)`," nothing here reads the flag back.
- **File link rendering (sprint-051, tasks 1-6 — fully wired).** Sibling to inline image rendering:
  `[label](path)` in a finalized assistant markdown block becomes an actionable open-file element
  instead of a plain navigating anchor. `timeline/href-resolution.ts#resolveHrefCandidate` is the
  step both this feature's `timeline/file-link-src.ts#classifyFileLinkSrc` and
  `timeline/image-src.ts#classifyImageSrc` now share for scheme detection, `~`/relative resolution
  (via `normalizeCwd`/`lib/paths.ts#resolveWorkspacePath` — never reimplemented), normalization
  (`lib/paths.ts#collapseDotSegments`, a lexical `.`/`..` collapser with no filesystem access), and
  percent-decoding (`decodeURIComponent`, malformed sequences kept raw rather than throwing).
  `classifyFileLinkSrc(href, base, homeDir)` is a two-way split — simpler than the image
  classifier's three-way one: no extension gate (a directory-shaped path still classifies `local`),
  and anything that isn't a resolved local candidate is `external` outright (never a degraded
  fallback, since a non-file `href` may be a genuinely working link) — a fragment-only href
  (`#section`) is `external` too, so in-page anchors are never intercepted.
  **Render layer:** `timeline/FileLink.tsx` is `markdown.tsx`'s `a` node override, threaded the
  same `assetBase`/`owningPaneId`/`workspaceCwd` props as the `img` override. `external` is split
  by `timeline/external-href.ts#classifyExternalHref` (sprint-104): an empty href (the markdown
  renderer blanks `javascript:`, `file:` and other unsafe URLs to `""`) renders the label as plain
  text, because `<a href="">` would reload the app; an in-page href (`#…`) renders a plain,
  unmodified `<a>`; anything else renders through `ExternalAnchor` (host `links.openExternal` when
  present, else `target="_blank" rel="noreferrer"`), so a web link never replaces the app.
  `local(path)` renders an actionable, draggable one.
  **Converged click-to-open + pane targeting:** both `FileLink` and `InlineImage` dispatch through
  `openFileTab` (`features/files/open-file-tab.ts`, the same primitive the Files tree and its
  context menu use) with arguments from one shared pure function,
  `timeline/file-open-target.ts#resolveFileOpenTarget(assetBase, owningPaneId, workspaceCwd)` —
  `workspaceCwd` prefers the owning chat tab's real cwd over the `assetBase || "~"` approximation
  (which now only applies on markdown surfaces rendered outside any tab), and a `null` owningPaneId
  becomes `undefined`, matching `openFileTab`'s `targetPaneId` contract and falling back to
  whichever pane is globally focused. **Pane-owner propagation:** `owningPaneId`/`workspaceCwd` are
  threaded top-down as plain props — `TabPanelHost` resolves a tab's pane id via
  `features/workspace/pane-layout-view.ts#resolveOwningPaneId(tabId, layout)` (this file's home for
  `TabPanelHost`'s testable render decisions) and passes it into `PanelProps`; `ChatPanel` forwards
  it plus `tab.workspaceCwd` into `Timeline`; `Timeline#renderRow` forwards both into
  `AssistantRow`/`ReasoningRow`, which forward them into `Markdown`, which passes them to both the
  `img` and `a` overrides. Every layer from `TabPanelHost` through `Timeline` requires a real,
  non-optional value (the panel host always has one to give); `AssistantRow`/`ReasoningRow`/
  `MarkdownProps`/`InlineImageProps` stay optional, `null`-defaulted, since `react-markdown` may
  omit props at that boundary. **Drag-to-split:** a `local` `FileLink` and a `ready` `InlineImage`
  are both native-HTML5 drag sources via `features/workspace/external-drag.ts#pathDragStartHandler`
  — one shared closure writing the identical `EXTERNAL_DRAG_MIME.path` payload a Files-tree row
  drag writes (`FileExplorer.tsx#handleDragStartRow`), so `use-external-pane-drop.ts`'s existing
  generic `path`-kind drop handling needs no changes. An `external` link or a remote image is never
  a drag source for this payload — the browser's own default drag behavior applies unmodified.
  **Capability gate:** `connection-store.ts` advertises `CLIENT_CAPS.file_link_markdown`
  unconditionally, alongside `inline_image_markdown`, same pattern — see
  `packages/server/AGENTS.md` § Agent subsystem for the daemon-side `composeSystemPrompt`
  composition both flags now share.

- **Mermaid diagram rendering.** Sibling to inline image/file-link rendering, much simpler:
  `timeline/markdown.tsx`'s `pre` node-override (`BlockPre`) branches on the fenced block's
  `language-xxx` tag — a `language-mermaid` block dispatches to `MermaidBlock` instead of the
  existing Shiki `CodeBlock` path. `MermaidBlock` dynamically imports `mermaid` (same lazy-chunk
  rationale as `@molviewer/core`'s vendor chunk — its parser/renderer is a few hundred KB nobody
  should pay for until a message actually contains a diagram) and renders via
  `mermaid.render(id, code)` into `dangerouslySetInnerHTML` — mermaid's own sanitized SVG output
  (`securityLevel: "strict"`), not raw user HTML; invalid diagram syntax falls back to the raw
  fenced code plus mermaid's own error message rather than losing the rest of the message.
  **Theming is NOT a `var()` passthrough** like `<MolViewer>`'s (`molecule-theme.ts`) — mermaid's
  `khroma` color engine computes derived shades in JS before any CSS reaches the DOM, so it cannot
  resolve a `var(--pi-color-*)` reference. `timeline/mermaid-theme.ts#readMermaidThemeVariables`
  reads pi-studio's live theme off `document.documentElement`'s COMPUTED custom properties instead,
  handing mermaid concrete hex strings. Mermaid bakes those colors into the SVG, so `MermaidBlock`
  reads `useResolvedTheme()` and re-renders when the resolved theme changes (the old SVG stays up until
  the new one is ready; each render uses a fresh element id): without that, a diagram drawn under Dark
  kept its light text on a Light page and its labels drawn straight on the page (sequence messages,
  pie title and legend) became invisible. Checked live across all six themes, both directions
  (`packages/server/docs/svg-diagrams-live-results.md`).
  **Capability gate:** `connection-store.ts` advertises `CLIENT_CAPS.mermaid_diagram_markdown`
  unconditionally, alongside `inline_image_markdown`/`file_link_markdown` — see
  `packages/server/AGENTS.md` § Agent subsystem for the daemon-side `composeSystemPrompt`
  composition all three flags now share. Unlike the sibling features, client-side render dispatch
  is unconditional on this flag — a `language-mermaid` block always renders as a diagram
  regardless of what any connection advertised; the flag only gates the agent instruction.

- **SVG diagram rendering.** Sibling to mermaid in `BlockPre`: a `language-svg` fenced block
  dispatches to `timeline/SvgBlock.tsx`. The agent's SVG never enters the DOM as markup: it renders as
  `<img src="data:image/svg+xml,…">`, where the browser's image mode blocks script and
  external loads. An image cannot inherit page CSS, so `timeline/svg-image.ts#prepareSvgImage`
  substitutes the documented palette (`var(--fg)`, `--muted`, `--accent`, `--c1`…`--c6`, any
  `--pi-color-*`, and `currentColor`) with the page's resolved colours
  (`readSvgThemeColors()` off `document.documentElement`) before encoding. Unlike mermaid,
  `SvgBlock` memoises on `[code, useResolvedTheme()]`, so a theme switch re-substitutes and
  recolours without a remount (`ThemeBoundary` writes the CSS variables synchronously before the
  re-render). Every `Markdown` surface renders under `WorkbenchProvider`'s `ThemeBoundary`, so the
  hook cannot throw. A **Source** toggle (`aria-pressed`) swaps the image for the ordinary Shiki
  `CodeBlock` with language `xml`; `too_large` / `not_svg` / the `<img>`'s `onError` show that code
  block under a muted line. `CodeBlock` is passed in as `renderSource` (it is private to
  `markdown.tsx`; this avoids an import cycle). **Capability gate:** `connection-store.ts`
  advertises `CLIENT_CAPS.svg_diagram_markdown` unconditionally; render dispatch does not depend
  on it — the flag gates only the daemon's agent instruction.
  **Live while written** (`swe/features/svg-diagram-rendering.md` § Live rendering): `PlainPre`
  (the lean renderer of a streaming row's tail) is plain code for every language except `svg`, which goes
  to `StreamingSvgBlock`. `timeline/svg-partial.ts#completePartialSvg(source, fadeFrom?)` is the pure
  half: it cuts the source where its last whole construct ends (a half-written tag, quoted `>`, entity,
  comment, CDATA section is left out), closes every open element and, given the previous frame's `end`,
  marks the elements that are new with `data-pi-new` and injects one `<style>` that fades them in
  (the image is replaced whole each frame, so page CSS cannot animate what is new inside it; CSS
  animation runs in an SVG `<img>`, script still does not). `StreamingSvgBlock` takes a frame at most
  every 300 ms (`SVG_FRAME_INTERVAL_MS`, longer than the 200 ms fade) and only when `end` moved, drops the
  fade under `prefers-reduced-motion: reduce`, loads each frame in an off-screen `Image` and shows it only
  once it decoded (a frame the browser refuses keeps the last good one), and shows plain code until the
  root start tag has arrived. The finished `SvgBlock` also draws `completePartialSvg(code).svg ?? code`,
  so a block cut short by a stopped or failed turn keeps its drawing. Two rules in `markdown.module.css`
  switch off, for a `pre` that holds an SVG figure, the streaming block fade and the caret: the finished
  block replaces the live one in place when the fence closes, and fading it in again would blink. Don't
  render the live block's code beside the image: it makes the row tall and then collapses it. Check it with
  the mock's `#stream svg` prompt.

- **Grouped pickers are a two-layer mechanic, not a per-menu feature.** `ui/option-groups.ts`'s
  pure `groupOptions(options, { priorityGroup?, ungroupedLabel? })` sections any
  `ComboboxOption[]` by each option's own `group` field; `packages/ui-library/src/primitives/Menu.tsx`'s
  `MenuGroup` renders one section (a Radix `DropdownMenu.Group` plus an optional
  `DropdownMenu.Label` header, `.groupLabel`: the sidebar's uppercase-muted section-heading
  recipe, `position: sticky` against the enclosing scroll container). Neither layer knows what
  the grouping means, so any picker on these primitives can group by whatever it owns —
  `ModelMenu` uses the model's LLM provider; `CommandMenu` could use a command's source kind.
  Three rules worth not rediscovering:
  - **Group order is first appearance, never alphabetical.** Every producer here already emits a
    meaningful order (the daemon's model ordering, `slash-commands.ts`'s ranking) and re-sorting
    headers would throw it away. `priorityGroup` is the single exception, and options carrying no
    `group` always collect in a trailing bucket — an unlabelled band above a labelled one reads
    as if it belonged to the header below it.
  - **Headers are `DropdownMenu.Label`, which Radix deliberately makes non-focusable**, so roving
    focus and typeahead skip them with no keyboard work at the call site. The cost is
    `scroll-margin-top` on the rows (`ModelMenu.module.css`'s `.item`): without it the browser
    scrolls a keyboard-focused first-in-section row to `top: 0`, i.e. underneath the sticky
    header.
  - **Grouping reorders, so a caller that owns a highlighted index over a flat list** (a menu
    whose Arrow keys live outside it, like `CommandMenu`) must derive that index from
    `groups.flatMap((g) => g.options)`, never from the pre-grouping list, or the highlight lands
    on a different row than the user sees.

- **Model selector (sprint-043; lives in the composer's bottom toolbar) + eager draft
  materialization.**
  `ModelMenu.tsx` (`features/chat/`) is the shared popup: a Radix `DropdownMenu` with a fuzzy
  search input (`ui/combobox.ts`'s `filterOptions`, case-insensitive on label + id) **that takes
  focus the moment the menu opens** — via `onOpenAutoFocus` (prevent Radix's default of focusing
  the menu container, then focus the input; spread as a separately-typed object, the same
  `CommandMenu.tsx` `preventOpenAutoFocus` workaround for a prop Radix forwards but leaves off its
  public type), never from an effect, which Radix's own mount focus overrides. The input stops key
  propagation so typing filters instead of triggering Radix typeahead, so ArrowDown explicitly
  hands focus to the first visible row, after which Radix's item navigation takes over. The current
  model sorts first with a checkmark (`model-menu-sort.ts`'s pure `sortCurrentFirst`,
  unit-tested — kept out of the `.tsx` file since the root Vitest config only discovers
  `.test.ts`, not `.test.tsx`, under a node environment; there is no jsdom/React-Testing-Library
  render test anywhere in this package despite `@testing-library/react` being a devDependency —
  see `StatusBar`'s precedent below), and rows show `label (id)` with the id in
  `--pi-color-foregroundMuted`, **sectioned under one sticky header per underlying LLM provider**
  (`groupOptions` with `option.group = model.provider`, `priorityGroup = session.modelProvider`
  so the provider you are on leads; headers appear only when there are at least two of them,
  since one identical header above every row clarifies nothing). Each model row carries its own
  underlying LLM `provider` (e.g. `"anthropic"`) alongside its `id`
  (`AgentModelDefinition.provider`/`ProviderModel.provider`, threaded through from Pi's own
  `Model` object — see `packages/server/AGENTS.md` § ProviderRegistry) — so a model's identity in
  this picker is the `provider/id` PAIR, not the id: `dedupeByModelKey` keys on the pair (Pi does
  emit the same id twice), React keys on the pair, and the same model offered by two providers is
  two real rows under two headers, since they differ in credentials, billing, and the `provider`
  argument `setModel` takes. `sortCurrentFirst` takes `session.modelProvider` (the
  `currentModelProvider` prop) to disambiguate the pair, falling back to id-only matching when a
  stream update left the session's provider unknown; since it hoists that entry to index 0, the
  checkmark and the trigger's name both resolve from `options[0]` by object IDENTITY — the one
  comparison that cannot mark two rows at once when two providers offer the same id.
  `ModelMenu` itself owns no trigger element: it takes a
  `renderTrigger(currentModel, currentModelName)` prop and wraps whatever the caller renders in
  `DropdownMenu.Trigger asChild` — today `Composer.tsx`'s toolbar button (`styles.modelBtn`),
  a lucide `Cpu` icon (matching `ThinkingMenu`'s `Brain`, so the two adjacent toolbar pickers
  read as a pair) followed by the same `Name (id)` hierarchy as the list rows (`.modelLabel` in
  `--pi-color-foreground`, `.modelId` muted and one size rung down, shrinking first so a narrow
  pane truncates the id rather than the name), or a `"Model"` placeholder. The name exists only in
  the fetched model list — `session.model` is the bare id — which is why the
  `useProviderModels(provider, agentId, …)` query is enabled on `open || currentModel !== undefined`
  rather than `open` alone: gating on `open` left a freshly reloaded composer showing a bare id
  until the user happened to open the picker. The query is keyed `[provider, agentId]` and passes
  the session's `agentId` to `list_provider_models`, so a conversation with a live agent lists only
  what that agent's own Pi process can switch to (Pi reads `models.json` once per process — see
  `packages/server/AGENTS.md` § ProviderRegistry); panes on the same agent share one fetch, and the
  composer's thinking-level catalogue reads the same key. **Every open also refreshes the list in
  the background** (`refreshProviderModels` in an `open` effect: a `fetchQuery` into the same key with
  `refresh: true`, so the daemon first syncs custom providers' endpoints, throttled daemon-side,
  `swe/features/model-list-refresh.md`; a fetch already in flight is joined, without `refresh`): the cached rows stay on screen with a small spinner inside
  the search field's right edge, and a failed refresh keeps the last good list (the error state
  replaces the list only when there is no `data` at all). That catches what the query's own
  refetches don't — it is fresh for 5 minutes (`PROVIDER_MODELS_STALE_MS`), never refetches on focus
  and never retries a failure, because every chat mounts it and the daemon pays a Pi process for a
  list it has not cached — a model added on a custom endpoint, a `models.json` edit, or a provider login. A successful login
  (`LoginDialog`), logout, or a custom-provider save/remove (`ModelProvidersPanel`) additionally invalidates
  `rpcKeys.providerModelsAll()` alongside `providerAuthList()`, since credentials change which
  models every provider offers. When a provider reports no display name
  (`label === id`) the id span is dropped instead of rendering `id (id)`. It also passes
  `align="end"`, overriding `MenuContent`'s `align="start"` default, because that trigger sits at
  the right edge of the composer; a start-aligned popup would hang off the panel. The status bar
  no longer renders `ModelMenu` or holds any model-picking code.

  **A brand-new "New chat" tab materializes the instant its tab is created, not on first
  keystroke/pick/send.** `tab-store.ts`'s `openNewChat` fires `stores/materialize.ts`'s
  `ensureMaterialized(client, id)` right after `createSession`+`open` — the tab/sidebar row
  appear synchronously, and the real, persisted `AgentRecord` (see below) is created in the
  background, best-effort (a failure or an offline open is retried by `Composer.tsx`'s `submit()`,
  which still calls `ensureMaterialized` unconditionally before every send — the one remaining
  place other than `openNewChat` and `Composer.tsx`'s `handleSelectModel` that calls it).
  `ensureMaterialized` itself resolves the default model (`resolveDefaultModel`, a daemon-cached
  `resolve_default_model` lookup — `packages/server/AGENTS.md` § `ProviderRegistry`) when the
  entry has none yet, seeding `session.model`/`modelProvider` from it — re-checking the CURRENT
  entry (not a stale snapshot) right before applying that default, so an explicit pick that lands
  while the lookup is still in flight always wins over the resolved default, never the reverse.
  `ensureMaterialized` is a no-`initialPrompt` `client.createAgent(...)` that the daemon persists
  WITHOUT spawning a provider process (`packages/server/AGENTS.md` § "Deferred draft creation"),
  carrying whatever model is on the (possibly just-seeded) entry as `config.model`/
  `config.modelProvider`. The daemon replays that pinned model on the process's first real spawn
  (`spawnOrResumeSession`), unconditionally — this is why `setModel` always carries
  `modelProvider` alongside `modelId`, not just for the already-bound case. `ensureMaterialized`
  is idempotent (a no-op once bound) and serializes concurrent callers (eager-open racing a model
  pick racing Send) onto one `createAgent` call via its `materializing` in-flight map — this is
  also why `Composer.tsx` needs no "watch the raw broadcast for the first turn" dance: by the time
  a turn can start, `agentId` is already bound and `useAgentStream` is already subscribed.

  **Once the session has a bound `agentId`,** `Composer.tsx`'s `handleSelectModel` still awaits
  `ensureMaterialized` unconditionally (a no-op once bound, the common case now) before firing
  `client.agent(agentId).setModel(modelProvider, modelId)` (`agent_set_model_request`) — one path
  regardless of materialization state, unlike the old branch that returned early (silently
  dropping the pick) whenever a materialize was already in flight, which eager materialization
  made the COMMON case rather than a rare race. Rejections are swallowed with no dedicated UI
  surface (same swallow-and-let-the-broadcast-be-authoritative convention as its own
  `submit()`). **A bound `agentId` does NOT imply a live process** — a deferred draft's `agentId`
  is set the instant it materializes, well before the first send that actually spawns one — so
  this call can legitimately hit an agent with no live session at all. That distinction is
  handled entirely server-side (`agent_set_model_request`'s handler persists directly to
  `record.config` when there's no live session — see `packages/server/AGENTS.md` §
  `list_agents_request`); the client never needs to know which case it's in. **Never pass the
  pi-studio `AgentClient` id (`"pi"`) as this `provider` argument** — that was a real shipped bug
  (`agent_set_model_request` always failed server-side with `"Model not found: pi/<modelId>"`,
  silently reverting to the default model on the next turn since the change never actually
  applied): Pi's `set_model` RPC's `provider` field is the model's own LLM provider, a completely
  different namespace from the pi-studio provider id used only to pick which `AgentClient`
  answers `list_provider_models`. Model discovery goes through the daemon's
  `list_provider_models` RPC (`AgentClient.listModels`, agent-scoped as above — see
  `packages/server/AGENTS.md` § ProviderRegistry and `packages/client/AGENTS.md` §
  `PiStudioProviderActions`). **A rejected pick is reverted and explained**, not swallowed:
  `handleSelectModel` restores the previous model/provider (only if the store still holds the
  failed pick — a newer pick or `agent_update` wins) and shows `Couldn't switch model: <daemon
  message>` beneath the composer (`styles.inlineError`, shared with `/compact` failures) until the
  next edit or pick. Before this, the optimistic pick stayed on screen until the next stats poll
  wrote the agent's real model back, which read as the picker "switching back" on its own.

  **A never-used chat is discarded on close, not left as clutter — but persists across a refresh
  until then.** Because every "New chat" tab now persists an `AgentRecord` immediately, closing it
  without ever sending anything (or even just picking a model) would otherwise leave an empty,
  permanently idle record behind. Every UI close path (`TabStrip.tsx`'s × and middle-click,
  `use-shortcuts.ts`'s Ctrl/Cmd+W) MUST go through `tab-store.ts`'s exported `closeTab(tabId)`
  wrapper, never `useTabStore.getState().close` directly: it closes the tab as before, then —
  only for a `"chat"` tab — fires `materialize.ts`'s `discardIfEmpty(client, sessionId)`, which
  hard-deletes the agent (`delete_agent`) and removes the local `SessionEntry` when its timeline
  has zero rows and it is not `hasHistory` with a window that is not loaded (awaiting any
  still-in-flight `ensureMaterialized` first, so the record it's about to create doesn't leak). A
  session with ANY timeline row — including a queued/optimistic one — is kept, and so is one whose
  conversation exists but has not been fetched (`hasHistory` and `!timeline.loaded`); `SessionContextMenu.tsx`'s
  explicit Archive/Delete actions are untouched (an explicit delete must never depend on
  emptiness). **`use-session-restore.ts` hydrates every known agent unconditionally, including an
  idle, still-empty draft** — a materialized-but-untouched "New chat" is a real persisted session
  the instant `openNewChat` creates it, not a phantom the UI should hide on reconnect; it stays
  visible (and its tab reopens) across a refresh/reconnect for as long as nobody explicitly closes
  it or deletes it. Only `closeTab`'s `discardIfEmpty` (above) or an explicit delete ever removes
  one.

- **Agent status line (sprint-175, `swe/features/agent-status-line.md`).** `StatusLine.tsx` sits
  directly above the composer card (first child of `.composer`), replacing the line that used to sit
  under the card during a compaction; `TurnProgressBar.tsx` remains mounted at the top of
  `ChatPanel.tsx` as the indeterminate sweep bar while `session.status === "running"`. `status-line.ts`
  is pure and Node-tested:
  `deriveStatusLine` picks `hidden | working | compacting | waiting` (waiting > compacting >
  working; hidden when the agent is not running, nothing compacts and no dialog is pending), the
  phrase comes from the newest running row after the last user row (shell → `Running <first line>`,
  edit/write/read → the basename, search kind or a tool named grep/find/glob/ls → `Searching`,
  other tool → `Using <name>`, reasoning or nothing → `Thinking`, text → `Writing`), and
  `escStop` is the 3 s double-Esc step. There is no model name, no provider-retry state and no
  end-of-turn line (owner decisions). The timer starts at the first `running` (or compaction)
  this client saw: `turn_started` leaves no timeline row, so a chat opened mid-turn counts from
  0:00. `aria-live="polite"` sits on the phrase only, never on the timer. The trigger stays
  `session.status`, so a mid-turn reload shows it at once. **Esc** (`Composer.tsx#handleEscapeStop`,
  only with focus in the composer): the first Esc arms for 3 s (`stopArmedUntil`, shown as `Press Esc
  again to stop`), the second stops the turn or cancels the compaction (`handleStop`); Esc with the `/` menu open only closes
  the menu, an Esc browsing prompt history restores the working text first, and Esc during IME
  composition is ignored. The waiting variant's **Show** finds the pending question by
  `role="group"` and an `aria-label` starting `Question in` inside the panel's `data-chat-session`
  attribute (`AskCard` has no DOM hook of its own). Every new CSS animation still MUST carry its own
  `@media (prefers-reduced-motion: reduce)` override, local to the module (the phrase shimmer does).

- **Prompt history, drafts, failed-send restore (sprint-176, `swe/features/composer-prompt-history.md`).**
  ArrowUp/ArrowDown in the composer recall prompts from the user rows already loaded in the
  agent's timeline (`prompt-history.ts#historyEntries`: newest first, consecutive duplicates
  collapsed, no separate stored list, images ignored). ArrowUp enters only at caret 0 or on an
  empty draft, ArrowDown only at the end; once recalling, the arrows continue from the first or
  last line. The working text is stashed and restored by ArrowDown past the newest or by Esc; any
  edit keeps the recalled text as the draft. The slash menu, compaction and IME composition take
  precedence. **Drafts persist**: `stores/draft-persistence.ts` (pure `parseDrafts`/`pruneDrafts`/
  `serializeDrafts`, injected debounced writer) behind `draft-store.ts`, in `host.storage` key
  `pi-studio-composer-drafts` (`{version:1, drafts:{[key]:{text, updatedAt}}}`), written 500 ms
  after a change and flushed on `pagehide`, seeded when the host is installed, dropped when a
  session leaves the store and pruned (empty, over 30 days, cap 200, not a live session) after a
  successful `list_agents`. The key is `s-<first 12 chars of agentId>` once a session has an agent
  (the id `use-session-restore.ts` gives a chat after a reload; the formula is duplicated in
  `sessionDraftKey` and must move with it). A bad stored shape reads as empty with one warning.
  Text only: images are never stored or restored. **Failed send or steer** (`composer-send.ts`
  `draftAfterFailure`/`failUserMessage`): when the row was still pending and the session's draft
  is empty or blank, the typed text goes back into the composer; otherwise the draft is untouched
  and the failed row's Copy recovers the text. A row the daemon already confirmed is not restored.
  **Stop puts the prompt back** (sprint-187, `swe/features/cancel-prompt-restore.md`): `submit`
  records every send of this window (steers with `steer: true`) in `cancel-restore.ts` before the
  draft is cleared; `handleStop` (Stop button and Esc Esc, not compaction) arms the intent with
  `currentTurnPrompt(rows)` when it is an own send, then calls `interrupt()`; a refused or failed
  interrupt disarms and toasts "Couldn't stop the agent". `hooks/agent-stream-events.ts` calls
  `cancel-restore-apply.ts`'s `applyTurnEnd` for each stream event: on `turn_canceled` an armed
  intent merges the prompt (text and images) back into the draft (restored text, blank line, whatever was typed
  meanwhile) and focuses the composer; `turn_completed`/`turn_failed` disarm. Only the window that
  sent the prompt and pressed Stop restores, so another window's stop, an extension-started turn
  and a turn that finished before the abort restore nothing. The timeline keeps the user row and
  "(canceled)"; queued steers are untouched. Own sends and the intent live in memory only.

- **Copy actions (sprint-177, `swe/features/timeline-copy-actions.md`).** Every copy control is an
  icon-only `IconButton` (the same chromeless 20 px button as the row's Fork action; no label, the
  name is its tooltip and `aria-label`). `timeline/CopyButton.tsx` holds `useCopyState` (writes
  through `getHost().clipboard.writeText`; holds `copied`/`failed` for 1.5 s, shown as a check in
  the success colour or a cross in the danger colour, never a toast), `CopyButton` (text or
  `getText`, `ariaLabel`, optional `hoverBase`) and `CodeFrame` (the header bar: language, `text`
  when none, then the copy icon; outside the scrolling `pre` so it stays put). `markdown.tsx`
  overrides react-markdown's `pre` (not `code`), so fenced, mermaid, SVG and still-streaming
  blocks share the frame and copy what has arrived. Tables: `TableBlock.tsx` is the `table`
  component with one dimmed icon above its right edge (full on hover, focus or an open menu) that
  opens a small menu, `Copy as Markdown` / `Copy as CSV`, built by `timeline/table-copy.ts` from the
  hast `node` react-markdown passes (alignment row kept, `|` escaped; RFC 4180 CSV; formatting
  stripped). Rows: assistant rows copy their own Markdown, user rows copy the prompt beside Fork,
  shown on hover and focus-within and always on a failed user row. CSV cells are not neutralised
  against spreadsheet formulas.

- **Model favourites (sprint-178, `swe/features/model-favourites.md`).** Per device, never sent to
  the daemon: `stores/model-favourites-store.ts` keeps an ordered `{provider, modelId}` list in
  `host.storage` key `pi-studio-model-favourites` (`{version:1, favourites}`; bad shape → empty,
  one warning) with the pure helpers `toggleFavourite`, `moveFavourite`, `orderMenuOptions`,
  `nextFavourite`, `availableFavourites`. `ModelMenu` shows a star on every row and a `Favourites`
  section first (stored order, search applies, models the daemon does not offer are not listed;
  provider headers show whenever Favourites does). The star is mouse-only because Radix swallows
  Tab inside the menu: `F` on a focused row toggles it. **Settings → Models**
  (`features/settings/ModelsPanel.tsx`, `models-panel-view.ts`) reorders with native drag
  (following `SessionList`), Up/Down and Alt+↑/↓, removes with ×, and adds from the same catalogue
  (`useProviderModels("pi")`); an unavailable favourite stays stored, dimmed with `Not available
  on this daemon`; with no catalogue the rows are not dimmed and Add is disabled. **Alt+] /
  Alt+[** (`hooks/use-shortcuts.ts`) match `event.code` `BracketRight`/`BracketLeft` with Alt only,
  ignore repeats, terminal focus (`.xterm`), non-chat tabs and compaction, call
  `switch-model.ts#cycleFavouriteModel` (the same path as picking in the menu; reads the cached
  catalogue) and show `Model: <label>` under the card via `model-switch-notice-store.ts`. The
  catalogue's `provider` is part of the identity: a row without one cannot be cycled to (the mock
  provider omits it; a real Pi always sets it). The shortcut is not suppressed while an overlay such
  as Settings is open over a chat tab.

- **Workspace tab strip (sprint-061).** `TabStrip.tsx`/`.module.css` (`features/workspace/`), the
  0.1.0 UI redesign's § 07. Six traps worth knowing before touching this file:
  - The strip band's height is declared **once**, as `--pane-strip-height` on
    `TabPanelHost.module.css`'s `.area`. `pane-layout-view.ts`'s `calc()`s, the strip's own
    `min-height`, and `TabPanelHost.module.css`'s empty-state offsets all read that one variable —
    `pane-layout-view.test.ts` asserts the `calc()` strings symbolically, so changing the number
    means editing one CSS declaration, never those tests. It is a `--pane-*` name on purpose:
    `--pi-*` is theme-emitted and `src/design-tokens.test.ts` fails any `var(--pi-…)` the theme
    does not define. It matches the ui-library's `breakpoints.ts`'s `WORKSPACE_SECONDARY_HEADER_HEIGHT`.
  - **Tabs shrink, trailing chrome does not.** `.tab` is `flex: 0 1 auto; min-width:
var(--pi-spacing-128); max-width: 200px`, and only `.tabLabel` ellipsises. `.tabs` is
    `flex: 0 1 auto` — never `1 1`, which would eat the free space and shove "+" against the split
    buttons — and scrolls only once pills hit their floor; "+" and `.stripActions` stay `flex: none`
    outside that scroll container so they stay reachable in a narrow pane (sprint-049's fix,
    preserved).
  - The close (×) box is reserved and toggled with `opacity`, never `display`/`visibility`, so
    hovering an inactive tab never re-truncates its label. Visible on the active tab, on
    hover/keyboard-focus of an inactive one, and unconditionally under `@media (max-width: 575px),
(hover: none)` — the CSS mirror of the ui-library's `primitives/helpers.ts`'s `hoverVisible`, because
    nothing in this package feeds a live pane width into that JS helper.
  - "+" stays a sibling of `SortableContext`, never wrapped into it or into `.stripActions` (GitHub
    issue #8: a sortable "+" poisons `closestCenter` collision detection).
  - Every glyph in this file routes through the `Icon` primitive at a token size
    (`icon-size-xs`/`sm`) — never a raw lucide element with a literal `size={n}`.
  - A tab's attention `StatusDot` is a projection of its session's status **plus** sprint-068's
    agent-ui store via `tab-attention.ts`, never new per-tab state — there is no unread/dirty flag
    on `Tab`, and the pane's active chat tab deliberately shows no dot (for any of the three
    reasons) because `StatusLine`/`ErrorRow`/the active session's own extension cards already
    state that case under/in the strip. `tab-attention.ts` returns a `StatusDotInput`, not a bare
    status: needs-input (`hasPendingQuestion`, sourced by the caller from `useAgentUiPending`) is
    checked *before* the `sessionStatus === undefined` gap — it's independent of `sessionStatus`
    entirely, so an offline-restore session-store gap must not suppress it (sprint-069/task-004).
    Below the tab's 128px `min-width` floor a CSS container query on `.tab` itself hides the close
    control in favor of the dot for a needs-input tab (`TabStrip.module.css`'s `@container`
    concession) — closing then goes through the new per-tab right-click menu
    (`TabContextMenu.tsx`, `ui-store.ts`'s `tabMenu` slot), the same Radix cursor-anchored pattern
    `SessionContextMenu.tsx` established.

- **Thinking-level selector (sprint-070/task-005; `composer-ui.md`'s "Thinking" toolbar row).**
  `ThinkingMenu.tsx` (`features/chat/`) is the brain-icon picker mounted in `.toolbarRight`
  **immediately after `ModelMenu` in DOM order** (user-pinned placement), before the Stop/Send
  cluster. Leaner than `ModelMenu` on purpose: one flat ordered list (≤7 rows), no search, no
  grouping; open state is CONTROLLED (`open`/`onOpenChange` props, like `CommandMenu`) because
  the caller gates its live query on it. It reuses `ModelMenu.module.css`'s chrome
  (`.picker`/`.list`/`.item`/`.checkSlot`/`.label`/`.state`) — the same cross-component reuse
  `CommandMenu` established — and the `.modelBtn` trigger recipe with a lucide `Brain` icon and
  the current level (placeholder `"Thinking"` when unknown). Two level sources, one pure
  decision (`thinking-level-source.ts`, unit-tested): a LIVE session answers
  `useThinkingLevels` (`agent_thinking_levels_request`, keyed `[agentId, model]` so a model
  change refetches; enabled only while the menu is open), a draft answers from the
  already-cached `useProviderModels("pi", agentId)` catalogue via `levelsForModel` (per-model
  `thinkingLevels`, full-ladder fallback when absent — no extra RPC). `Composer.tsx`'s
  `handleSelectThinking` mirrors `handleSelectModel`: optimistic `setThinkingLevel` →
  `ensureMaterialized` → `setThinking`, then writes the response's EFFECTIVE level back (a
  clamped pick visibly corrects); a rejection reverts the pick and shows `Couldn't set thinking
  level: …` in the same inline-error slot, and `agent_update({thinkingLevel})` stays the
  source of truth. `SessionEntry.thinkingLevel` is seeded from `list_agents` on restore and
  kept live by `use-session-restore.ts`'s `hasStringThinkingLevel` guard beside
  `hasStringModel`; `materialize.ts` seeds the `resolve_default_model`'s fresh default level for
  DISPLAY ONLY — the store shows it, but `config.thinkingOptionId` stays unset, so
  `spawnOrResumeSession` skips the thinking replay and Pi's own (possibly since-changed) default
  stays authoritative; only an explicit pick, persisted through `agent_set_thinking_request`'s
  draft branch, ever pins the record. The whole control is hidden when `server_info.features`
  lacks `thinkingLevels`.
- **Auto-generated session titles.** Upstream Pi has no auto-titling; the daemon generates one
  itself on an agent's first substantive prompt and broadcasts it (`packages/server/AGENTS.md`'s
  "Agent title generation" subsystem section). `use-session-restore.ts`'s `hasStringTitle` guard
  (beside `hasStringModel`/`hasStringThinkingLevel`) applies a `title`-carrying `agent_update` to
  `SessionEntry.title` via `setTitleByAgentId`, AND updates the open chat tab's label
  (`useTabStore.updateLabel(tabIds.chat(sessionId), title)`) — the same two moves
  `SessionContextMenu.tsx`'s manual `/name`-equivalent rename already does locally, now applied to
  EVERY connected client, not just the one that triggered the change. This also fixes a
  pre-existing gap: a rename from one window previously only updated that window; every other
  connected window stayed stale until reload. Supersedes the former client-side heuristic
  (`session-store.ts`'s `applyStreamEvent`, on `turn_completed` when the title was still the
  literal string `"New chat"`, stamped a 40-char slice of the last assistant reply) — that guess
  was per-client, never persisted, and could race the daemon's own title, producing two different
  labels across tabs; removed outright rather than kept as a fallback. Live-verified: two browser
  tabs on the same agent, one sends the first prompt, both the sidebar row and the tab label update
  in BOTH tabs with no reload.
- **Slash-command picker (`/` in the composer).** Discovers Pi's
  `agent_list_commands_request` (`packages/server/AGENTS.md` § "Command discovery") through
  `use-agent-commands.ts`, keyed by `["agents","commands",sessionId]` (session id,
  not agent id, so a draft that materializes mid-open doesn't orphan its cache entry), with no
  `staleTime`/`gcTime`/`retry` override. This is
  deliberate, not an oversight: reopening the menu (including the auto-open on every `/` keystroke)
  renders the cached rows immediately with no spinner while a background refetch keeps the list
  current (a live session answers it, so a refetch spawns nothing; the model picker's query, which
  can cost a Pi process, has a 5-minute `staleTime` and no retry instead).
  - **`CommandMenu.tsx` reuses `ModelMenu.module.css`'s chrome, not `ModelMenu.tsx`'s code.**
    `ModelMenu` owns its `open`/`query` state privately and renders its own search `<input>`;
    neither fits a menu whose open state and filter query are driven entirely by the composer's
    textarea. `CommandMenu` takes `open`/`onOpenChange`/`options`/`highlightedIndex` as props and
    renders rows as `<div role="option">`, not `DropdownMenu.Item` — `Item` brings Radix roving
    focus/typeahead, which would fight the textarea for keyboard focus.
  - **Both `onOpenAutoFocus` AND `onCloseAutoFocus` on `DropdownMenu.Content` must be prevented.**
    Preventing only the open side (so typing `/` doesn't yank focus into the menu) is not enough:
    Radix's default is to return focus to the trigger element whenever `open` flips to `false`,
    which fires AFTER `applySelectedCommand`'s own `el.focus()` on the textarea and silently undoes
    it — a real, live-caught bug (every close, not just Escape, routes through this: apply,
    Escape, and click-away all flip `open` to `false` the same way). The `/` trigger button must
    never end up focused after any close.
  - **`Composer.tsx`'s `submit()` must close the menu itself**, not just `applyCommand`'s
    trailing-space path (`shouldOpenMenu(" …")` → false). A bare Enter or a Send/Steer button click
    can fire while the menu is still open over a draft with zero filter matches (`filtered.length
=== 0`, so `handleKeyDown`'s accept branch never ran) — without an explicit `setMenuOpen(false)`
    in `submit()`, sending clears the draft to `""` but leaves the menu open, which then renders
    the full unfiltered list (empty `text` → `parseSlashToken` → `null` → unfiltered `options`)
    right after the send. Another real, live-caught bug.
  - **The highlight is `applyCommand`'s contract, not decoration.** `knownCommandSpan(text, names)`
    (`slash-commands.ts`) only marks the leading token when it exactly, case-sensitively matches a
    name from the same `get_commands` payload — the identical test Pi's own `agent-session.js`
    applies before executing a command — so a highlighted token is a live "Pi will recognize this"
    guarantee, not styling. Rendered via a transparent-text mirror `<div>` behind the `<textarea>`
    (`.highlightLayer`/`.commandMark` in `Composer.module.css`), NOT a rich editor — swapping the
    textarea for CodeMirror/contenteditable would rewrite paste, attachment, and autosize behavior
    the composer already handles.
  - **The mark's chip padding comes from `box-shadow` spread, never `padding`/`margin` on the
    horizontal axis.** `.highlightLayer` is a transparent-text mirror that must stay
    pixel-identical to the real `<textarea>` underneath it, character for character — any
    horizontal padding on `.commandMark` would add real width to that inline span, shifting every
    character after it in the mirror layer out of alignment with the real text. `box-shadow`
    paints outside the layout box entirely, so a zero-blur, positive-spread shadow extends the
    same wash color a few px past the glyphs without changing the box's width at all — real chip
    breathing room, zero risk to the alignment invariant.
  - **Mouse hover and keyboard selection are two independent, differently-styled states, not one
    shared `highlightedIndex`.** Native CSS `:hover` (`.commandItem:hover` in
    `ModelMenu.module.css`) drives mouse feedback — the browser's own hit-testing, always
    accurate, never missing a fast pointer move. `.commandItem.itemActive` (accent-tinted fill +
    left bar, overriding the shared `.item.itemActive` rule's plain surface-color fill, which was
    too close in luminance to `.commandContent`'s own background to read as "selected") is driven
    only by `highlightedIndex`, which only `ArrowUp`/`ArrowDown` ever write — mouse hover no
    longer syncs into it via `onMouseEnter`. An earlier version routed hover through that same
    state so both states could share one look; that added a React render round-trip to something
    the browser already tracks for free, and could miss fast pointer movement (the old highlight
    staying stuck on a row the mouse had already left). Because the two states now render
    differently, they can safely coexist when arrow-key nav scrolls the list under a mouse
    pointer that never moved: the stale hover on whatever's now underneath reads as a subtle,
    clearly-secondary cue next to the real accent-marked selection, never a confusing duplicate.
  - **`onOpenAutoFocus` on `DropdownMenu.Content` is real but not in Radix's public prop type.**
    `MenuContentImpl` (`@radix-ui/react-menu`) destructures and forwards it at runtime, but the
    public `DropdownMenuContentProps` type deliberately omits it (`MenuContentImplPrivateProps`,
    internal-API-only) — passing it as a plain JSX attribute fails typecheck with "did you mean
    onCloseAutoFocus". `CommandMenu.tsx`'s `preventOpenAutoFocus` constant is typed separately and
    spread in (`{...preventOpenAutoFocus}`), which is honest about the gap without widening
    `DropdownMenu.Content`'s props as a whole.
  - **Extension-sourced commands are hidden, not disabled, while a turn is running**
    (`commandOptions(commands, { running })` in `slash-commands.ts`): Pi rejects extension commands
    on `steer`/`follow_up` (`_throwIfExtensionCommand`), the only send path while a turn is in
    flight, and that rejection is a silently-dropped `notify` response at the transport layer — so
    offering them here would fail invisibly. Prompt templates and skills are unaffected; they still
    expand into a normal turn either way.
  - **`/compact` is a client built-in, intercepted before send/steer** (sprint-074/task-008). It is a
    Pi **TUI** built-in: absent from `get_commands`, and the `prompt` RPC does not run built-ins, so
    typed into the composer it would reach the model as literal text. `slash-commands.ts`'s
    `CLIENT_BUILTIN_COMMANDS` is listed first in the picker (badge `builtin`) and shadows a Pi
    command of the same name, matching the TUI's built-in-first precedence; `parseBuiltinInvocation`
    uses Pi's exact, case-sensitive token grammar (`/Compact`, `/compactx` are ordinary drafts).
    `Composer.submit` runs a match through `compaction-store`'s `compactSession` — no `send`/`steer`,
    no optimistic user row — and **clears the draft at submit**, like an ordinary send (the RPC
    resolves only when the compaction ends, which can take minutes). `composer-gate.ts`'s
    `shouldRestoreCompactDraft` puts the submitted text back only when nothing was compacted (a
    refusal or `failed`; never after a user cancel) and only into a still-empty draft, so a draft
    written meanwhile (e.g. `set_editor_text`) is never clobbered. A failure also shows the store's
    error beneath the composer until the next edit.
  - **Compacting gate (`composer-gate.ts`).** While compacting (`useIsCompacting`), Send/Enter are
    disabled for every draft (Pi rejects prompts during compaction) and the Stop button is shown;
    Stop calls `cancelCompaction`. While running, an ordinary draft still steers but a `/compact`
    draft cannot be submitted — never routed to steer. No `agentId` also blocks `/compact`. The
    picker's `compact` row is rendered dimmed (`disabled`, not selectable by click/Enter/Tab) in those
    states; `canSubmitDraft` stays authoritative because Enter reaches `submit` without going through
    the button's `disabled`.
  - **The composer shows the compacting state itself** — for any compaction, including automatic
    ones mid-turn, since the timeline divider can be scrolled out of view. The textarea is
    `readOnly` (not `disabled`, so focus stays put and typing resumes the instant it ends) with a
    `Compacting context…  esc cancel` placeholder; the card drops to `surface1` without the focus
    ring; attach, paste and the slash-command trigger/menu are inert. A status line under the card
    (inside an always-mounted `role="status"` region so the change is announced) shows a spinner,
    the pending row's `compactionLabel` (fallback `Compacting context…` against a daemon without
    `compactionEvents`), and a Cancel button. Escape in the textarea calls `cancelCompaction` — the
    keyboard twin of Stop — and `handleKeyDown` returns early so no other branch edits the draft.
  - **Live-verified against a real spawned `pi` process, not just the mock provider**: Pi only
    scans a project's `.pi/prompts/`/`.pi/extensions/` when the CWD is a trusted project (Pi's own
    `~/.pi/agent/trust.json`, `defaultProjectTrust`) — an untrusted directory silently returns zero
    project-scoped commands from `get_commands`, not an error. This is a Pi-side gate this feature
    does not (and should not) work around.
- **Status bar (sprint-042).** `StatusBar.tsx`, mounted once in `WorkspacePage` (always on
  screen, unlike any feature panel), renders five read-only segments for the **active session**
  in order: cwd, git branch (+ ahead/behind/dirty/conflict), context usage, token total, cost.
  Each renders only when its underlying value exists (`gitAvailable`, `session`, …), and the
  leading chevron is a plain `i > 0` check over the one `segments` array. **Nothing here is
  interactive.** The model picker sprint-043 put in this bar has moved to the composer's bottom
  toolbar (see "Model selector" above), which is why this file imports no `ModelMenu`,
  `useConnectionStore`, or `ensureMaterialized`. Reads
  `session-store`/`git-store`/`stats-store` (all reactive selectors); polls via
  `useSessionStats(activeSessionId)`. Two subtleties that matter if you touch this area:
  - **`StatusBar` is the SOLE owner of the checkout-status subscription** (`useCheckoutStatus`),
    keyed off `tab-store.activeWorkspaceCwd` — NOT `session.cwd` (a per-session field), and NOT a
    per-panel subscription. `ChangesPanel.tsx` used to own this subscription itself, opening it
    only while the Changes tab was visible; it is now a pure `git-store` reader, as is
    `FileExplorer.tsx` (whose row tinting/ghosting goes through `git-status-index.ts`). The daemon's
    `checkout_status_subscribe`/`_unsubscribe` handlers key on a flat, non-reference-counted
    `session:cwd` map (`packages/server/src/projects/git-checkout-rpc.ts`) — a SECOND independent
    subscriber to the same cwd is not additive, it's a race: whichever one unmounts first silently
    kills the live feed for the other too. Never add a second `useCheckoutStatus(cwd)` call
    anywhere in this app for the same cwd `StatusBar` is already watching — read `git-store`
    instead, which is what makes the Files tree's tinting free.
  - **The context/token/cost/model fields are pull-only** — no `AgentStreamEvent` kind carries
    them (see `agentStreamEventSchema` in `@av-pi-studio/protocol`). `use-session-stats.ts` polls
    `client.agent(id).sessionStats()` on mount/session-switch, on a ~12s interval, and immediately
    when the session's `status` transitions away from `"running"`. Its `applySessionStats` also
    writes a poll-returned `model` back into `session-store` (not just `stats-store`) — the
    composer's model button reads `SessionEntry.model`, so skipping this write-through leaves it
    showing the `"Model"` placeholder forever even though the poll succeeded (a real bug
    sprint-042's live smoke test caught before it shipped). This poll runs off `StatusBar`'s
    mount, so the model label depends on this bar being on screen even though the label isn't.
  - **`contextPercent` is Pi's 0–100 scale, never a 0–1 fraction** (sprint-074/task-006).
    `formatPercent` always reads 0–100 and renders `<1%` for `0 < p < 1`; the old "0–1 or 0–100,
    guess by magnitude" heuristic showed a session at 0.7% as `70%`. `context-meter.ts` divides by
    100 to get a fraction. Do not reintroduce magnitude guessing.
  - **The context segment is `ContextMeter`, a loading-bar meter** (160 × 6 px track). With an
    Auto-Compact trigger (`meterTrigger(settings, window)` over `lib/compaction-trigger.ts`; `null`
    when Auto-Compact is off, the settings or window are unknown, or the token limit is above the
    window) a hairline tick marks it, the track past it is hatched (the compaction zone), and the
    tone is relative to it: accent below 80 % of the trigger (the daemon's recovery band),
    `statusWarning` from there, `statusDanger` at the trigger. Without a trigger the fixed
    0.70 / 0.90 scale applies. The tooltip's second line and the popover say when it starts
    (`meterTriggerNote`); the trigger uses Pi's default 16,384-token reserve, so a changed Pi reserve
    moves the real point a little off the tick. `context-meter.ts`'s `meterState`
    picks compacting > tokens/window > percent/100 > unknown; `useIsCompacting` (over
    `isCompactionPending`) supplies "compacting". Under `prefers-reduced-motion` the sweep is a
    static striped fill. `role="meter"` omits `aria-valuenow` while unknown/compacting.
  - **Post-compaction estimate.** Pi reports `tokens: null` after a compaction until the next LLM
    reply, and `applySessionStats` skips nulls, so without help the pre-compaction value would sit
    on screen. `agent-stream-events.ts` therefore seeds `contextTokens`/`contextPercent`
    (`tokens * 100 / window`, cleared when the window is unknown) and `contextEstimated: true` from
    a **live** `compaction` `completed` event's `estimatedTokensAfter`; the meter shows `~N%`.
    `applySessionStats` writes `contextEstimated: false` whenever it writes non-null tokens; a
    null poll keeps the estimate. Replayed history never reaches `applyAgentStreamEvent`, so a
    reload shows unknown (`—`) until the next poll. The write is `stats-store`'s
    `applyCompactionEstimate`, shared with the compact RPC response below.
  - **One compact action: `stores/compaction-store.ts`'s `compactSession(sessionId)`**
    (sprint-074/task-007) — the meter popover and the composer's `/compact` both go through it,
    never `client.agent(id).compact()` directly. It sends nothing and returns a typed refusal
    (`disconnected` / `no-agent` / `running` / `compacting`) unless the client is open, the
    session has an `agentId`, its status is not `running`, and nothing is compacting (local
    pending flag OR a `started` timeline row); RPC failures return `{reason: "failed", message}`
    with the daemon's message verbatim (also kept in `lastErrorBySession`). **Capability fork:**
    the response's `estimatedTokensAfter` is applied to stats only when the daemon does NOT
    advertise `compactionEvents` (with it, the live `completed` event already did — no
    double-apply). `useIsCompacting` ORs the local pending flag with the timeline row, which is
    what drives the meter and composer against older daemons that emit no rows. Cancel is the
    ordinary `interrupt()` (Pi's `abort` aborts a compaction).
  - **`ContextMeterPopover` is the context segment's interactive form**: the meter is the trigger
    (reset `<button>`, `aria-label` names the action); content is usage detail with the trigger line, the inline error, and ONE button
    whose state is `compact-action.ts`'s priority table — compacting → Cancel; else disabled with a
    note (not connected / no `agentId` / agent running); else Compact now. It stays open while
    compacting so Cancel is reachable.
  - **Shake (sprint-191/task-006), gated on `server_info.features.contextShake`.** The popover
    gets an outlined **Shake** button beside Compact now plus the line "Remove heavy old tool
    output, no model call" (`shakeAction` in `compact-action.ts`: hidden without the flag,
    disabled whenever Compact now is not offered, so never while running/compacting). A shake in
    progress (`compactAction`'s `shaking` input: the store's `shakingBySession` flag or a started
    row with `method: "shake"`) disables Compact now with "Shaking…" instead of offering Cancel —
    a shake is not interruptible. `compaction-store`'s `shakeSession(sessionId)` shares
    `compactSession`'s preconditions and `pendingBySession` (so the two never overlap, and
    `useIsCompacting` locks the composer), returns `{ok: true, outcome}` or a typed refusal; the
    meter's `~estimatedTokensAfter` comes from the live `compaction` event, exactly as for a
    compaction. `nothing_to_shake` shows an inline popover note, and for `/shake` a toast
    (`chat/shake-result.ts`). `/shake` is a client built-in (`clientBuiltins(shake)`,
    `parseBuiltinInvocation(text, shake)`, `commandOptions({shakeEnabled})`,
    `canSubmitDraft({shake})`): recognised only with the flag, gated like `/compact`, args ignored.
- **Timeline bottom anchor: only a gesture detaches, only proximity re-attaches.** Following the
  live agent output is split in two along the line of what an effect can actually do.
  - **Staying pinned while existing content grows is the virtualizer's job** — `Timeline.tsx`
    passes `anchorTo: "end"` (plus `scrollEndThreshold: AT_BOTTOM_THRESHOLD_PX`), which
    compensates every size change inside `resizeItem`, before paint. This covers the cases an
    effect structurally cannot: streamed text appended into the assistant row that already exists,
    a tool card's growing output tail, a late image/mermaid/highlight resolve, and an estimated
    row height being replaced by its real measured one. Do NOT reintroduce an app-level
    "scroll again after it grew" effect — it runs after the fact and always loses a frame.
  - **Those corrections wait for the user's scroll to end** (`features/chat/deferred-scroll.ts`,
    the virtualizer's `observeElementOffset` + `scrollToFn`). Safari on macOS paints a `scrollTop`
    write a frame apart from the moved rows, so a correction per frame flashed the whole timeline
    while scrolling up through unmeasured history. While the reader is scrolling (a wheel, touch or
    key input within 150 ms, or a pointer held on the scroller, as in a scrollbar drag) a correction
    translates the inner element instead and the sum is written once the scroll settles; the
    virtualizer sees `scrollTop + pending`. **What the reader did decides, never the `scroll` event
    itself**: the browser also scrolls when content shrinks under the view or when our own write
    lands, and counting those as the reader's held the corrections that keep the tail followed (a
    translated, half-empty tail while a tool burst streamed). Within two screens of either end the
    held sum is written at once (empty space). Code that reads a distance from the start reads
    `deferredScroll.scrollTop(el)` (`use-older-pages.ts` does); distance from the end measured on
    the element already equals the logical one. Input is tracked once, by
    `features/chat/scroll-input.ts`, for this and the bottom anchor. Relying on virtual-core's
    internal adjustment contract is why `@tanstack/react-virtual` is pinned to an exact version in
    `package.json`: re-check `deferred-scroll.ts` (its header lists the contract) on every bump.
    `Timeline.tsx` keeps `getItemKey` and `estimateSize` stable while the composed list is: a new
    `getItemKey` makes the virtualizer rebuild every measurement and estimate each unmeasured row
    again. **A write made
    while nobody scrolls is reported to the virtualizer at once, with its target** (`scrollToFn`
    calls the offset callback itself): the virtualizer only learns the offset from the scroll event
    a frame later, and a row measured in between (a row appended at the tail, measured against its
    estimate) was corrected against the old offset, which wrote the view backwards for one frame.
    The target, not `scrollTop`, is reported because the browser clamps a write that lands beyond a
    scroll height that does not include the appended row yet.
  - **Alt+↑ / Alt+↓ step between prompts** (`hooks/use-shortcuts.ts` → `features/chat/
    prompt-navigator.ts` → the `Timeline` registered for the active chat; pure target choice in
    `timeline/prompt-step.ts`). Previous goes to the nearest user message above the top of the view,
    next to the nearest below it and, past the last, to the end (`pinToBottom`). A step leaves the
    tail (`leaveTail`) and is written at once (`deferredScroll.jump`), never held like a correction.
    The navigator registers once per chat and reads the rows when a key comes. The key is left alone
    (not `preventDefault`ed) when another handler already took it, a dialog is open (Settings'
    Alt+↑/↓ reorder), focus is in a terminal or in a text field holding text (the caret moves there;
    an empty composer still steps), or the active tab has no timeline.
  - **Unmeasured rows are guessed by kind and text length** (`timeline/row-estimate.ts`, pure,
    fitted to measured rows), so scrolling up through unseen history corrects by a line or two per
    row instead of by the gap to a flat 160 px. Dialog cards, notices and stacks keep the flat
    `ESTIMATED_ROW_HEIGHT_PX`.
  - **Deciding whether to follow at all is `timeline/bottom-anchor.ts`** (pure, unit-tested) driven
    by `features/chat/use-bottom-anchor.ts` (listeners + `ResizeObserver`). One boolean, two
    rules: a **user gesture** (`wheel`/`touchmove`/`pointerdown`/`keydown` on the scroller, from
    `scroll-input.ts`, matched to the scroll it causes by a 500ms window) that lands further than
    `AT_BOTTOM_THRESHOLD_PX` from the bottom detaches, and so does `leaveTail()` (a prompt step);
    any scroll back within that distance re-attaches. A scroll no gesture produced must
    NEVER detach: the previous controller derived the flag from raw scroll position on every
    event, so a virtualizer correction, a StrictMode re-attach, or the `scrollTop` a
    `display:none` tab restores when it is shown again silently killed following for the rest of
    the turn, with no user input at all.
  - **A hidden tab can neither be measured nor scrolled.** Live-verified: under `display:none` the
    scroller reports `clientHeight`/`scrollHeight`/`scrollTop` as `0` and **ignores `scrollTop`
    writes**. So `isLaidOut()` gates every metric-derived decision, pinned state is simply held
    across the hidden period, and the anchor re-asserts the bottom on the `ResizeObserver`'s
    0→real-height transition. That observer — not a `visible` prop threaded through `PanelProps` —
    is deliberate: pane splits, divider drags, workspace switches, window resizes and the mobile
    keyboard all change the same box, and this keeps the fix local to the one scroller that cares.
  - **`estimateSize` is a real median (160px), not a placeholder minimum.** Every unmeasured row
    is estimated with it, so the further it sits from reality the further a restored
    conversation's first jump-to-bottom lands from the true bottom (measured rows in a live
    session ranged 51–571px; the old `48` under-estimated by ~3.4× and was the visible half of
    "resuming a conversation doesn't scroll all the way down").
  - **One scroller element for both the empty and populated states.** Rendering a different
    `div` per branch would detach/re-attach the virtualizer and its listeners on a chat's first
    message. `.root` exists because the jump-to-latest button cannot live inside the scroller (an
    absolutely-positioned child of a scroll container scrolls away with the content).
  - Consequence worth knowing: while pinned, expanding the **last** tool card scrolls to the end
    of its newly revealed body rather than its header — the anchor cannot distinguish growth the
    user clicked for from growth the agent streamed, and special-casing one of them is what made
    the previous design unmaintainable.
- **Sidebar row/dot presentation has one source (sprint-062).**
  `features/sessions/session-presentation.ts`'s `sidebarSessionView`/`workspaceAttentionDot` are
  the only place a `SessionEntry`/workspace becomes a sidebar row state, meta string, failure
  reason, or `StatusDot` input; `status-map.ts`'s `toDotStatus` remains the single
  protocol-status→dot-vocabulary translation point underneath it — neither `SessionItem.tsx` nor
  `WorkspaceGroupHeader.tsx` derives status independently.
- **No cwd, agent id, message count, timestamp, or cost in the sidebar meta line.** § 03's row
  redesign reduced the meta line to status only (plus a short failure reason for a failed turn);
  do not reintroduce any of those fields into `SessionItem`'s meta row.
- **The sidebar is one quiet tree: background marks only hover and selection.** Workspace headers
  are transparent 34px rows (radius `md`, `surface1` on hover whether open or collapsed, plain
  chevron with no tile, count pill on `surface2`); session rows are transparent with a
  `surface1` hover and no group frame. `surfaceWorkspace` has no consumer in
  `SessionList.module.css` — it stays emitted in `ThemeColors` (the token guard only checks
  reference → emitted) but must not be reintroduced for headers.
- **Session-row selection is a 14% `accent` fill + 1px solid `accent` border; the title stays
  `foreground` (never `accentForeground`, which is dark in zinc) and there is no left bar.** State
  lives in the `StatusDot` (7px flat dot / 10px running spinner), the meta label colour
  (`metaNeedsInput`, `metaFailed`), and a slow, subtle accent-tint background pulse on running rows
  (`.itemRunning`, suppressed under `prefers-reduced-motion`); there is no failed wash and no
  `.activeBar`. Selected rows keep their 1px `accent` border so "selected" and "running" stay
  clearly distinguishable.
- **`SessionItem`'s `StatusDot` renders in the meta row, immediately before the status text — not
  in the title row.** The row is a `.body` column (title, then
  meta) beside the `⋮` button, vertically centred on the row. `.meta`/`.metaDot`/`.metaLabel`
  in `SessionList.module.css` lay the dot directly before `view.meta` and size it via the
  `--status-dot-size`/`--status-dot-spinner-size`/`--status-dot-border-width` custom properties
  `StatusDot.tsx`/`.module.css` read with their normal 8px/12px/2px fallbacks (never set
  `--status-dot-border-width: 0px`, as the running `.spinner` is drawn solely with its border) —
  every other `StatusDot` call site
  (`TabStrip`'s tab dot, `WorkspaceGroupHeader`'s attention dot) is unaffected since it never sets
  those properties.
- **`needs input` is sourced from sprint-068's `agent-ui-store.ts`, never from `AgentStatus`.**
  The stored session-status enum (`initializing|idle|running|error|closed`) still has no
  `waiting`/needs-input member and never gains one for this purpose — a pending extension question
  is orthogonal to a session's own status (a session can be `idle` with a question pending), so
  every needs-input signal (`sidebarSessionView`'s `needsInput` state, `workspaceAttentionDot`'s
  `"question"` reason, `tabAttentionStatus`'s dot) reads `useAgentUiPending`/
  `useAgentUiPendingAgentIds` directly, keeping `status-dot.ts`'s `AttentionReason: "question"`
  strictly separate from `"permission"` even though both currently resolve to the same
  `statusWarning` color (sprint-069/tasks 001/003/004). Do not invent a sixth attention-dot signal
  source without the same discipline — `notify` toasts (task-006) and § 08's announcements
  (task-008) are now built, but neither is a *dot* signal, so this discipline is unaffected by
  either landing; `setWidget`/`setStatus`/`setTitle` rendering (§ 09/§ 10) remains the one open
  surface, deferred to a later sprint (070 became the thinking-level selector).
- **The sidebar's `⋮` buttons (workspace header and session row) are always visible** in
  `foregroundMuted`, so there is nothing to reserve or reveal on hover and no
  `@media (hover: none)` override; the label's truncation point never moves. A new hover-reveal
  affordance elsewhere should still follow `TabStrip.module.css`'s `.tabClose` box-reservation
  contract.
- **Exactly one open-workspace affordance lives in the sidebar: the pinned footer row.**
  `SessionList.tsx`'s footer (`+ Add workspace` in `.footerWrap`, outside the scrolling `.list` container) is the
  sidebar's sole `openCwdPicker()` entry point since sprint-062 removed the header's icon button;
  `TabPanelHost.tsx`'s "No workspace open" empty-state button is a separate surface (a different
  empty state, not the sidebar) and is unaffected by this rule.
- **The connection bar's state shape lives in `connection-presentation.ts`, not in the component.**
  `ConnectionBar.tsx` binds stores to DOM only; which of the five states is active, the pill text,
  and the primary action's label/variant/disabled
  flag all come from `connectionBarView()` (design spec § 08). `closing` is a real `ConnectionState`
  the spec doesn't draw — it renders as the connected shape with a disabled action rather than a
  sixth visual.
- **The bar's 26px control height and `2xs` action font are deliberate `Button` overrides.**
  `ui/button.ts` floors `xs` at 28px and inlines both `minHeight` and `fontSize`, so class rules
  cannot win; § 08's geometry is applied through `style` at the call site (`Button` spreads `style`
  last). Removing those overrides silently regrows the action out of alignment with the pill/fields.
- **A failed WebSocket never yields a reason, so the pill must not print the raw error.** A browser
  WS failure rejects with an `Event`, which `connection-store`'s `String(error)` fallback turns into
  `"[object Event]"`; `shortConnectionReason()` filters that (and any `[object …]`) to
  "connection failed", and the pill's `title` falls back to the same text instead of the internals.
- **`shortConnectionReason()` tests the specific causes before the loose `refus`.** The desktop
  host's messages (Rust, `crates/net`) say "refused the password (401)" and "The certificate of … was
  …", so the order is: the socket's own `ECONNREFUSED`/"connection refused", a certificate
  ("certificate rejected"), a host name the daemon does not accept ("host not allowed"), a timeout,
  401/403/password ("auth failed"), then the loose `refus`. Reordering brings back a wrong password
  that reads "connection refused" (found live, desktop sprint-116/task-005).
- **The bar never wraps to a second row.** Title, status pill, action and panel toggles are all
  `flex: none`, and the bar scrolls horizontally.
- **Stacked dialogs: the lower one MUST suppress dismissal that belongs to the upper one
  (sprint-065).** Every `Dialog` portals its content to `body`, so two open dialogs are DOM
  siblings, not nested — a pointerdown inside the upper dialog is an _outside_ interaction on the
  lower one, and Radix dismisses it. Clicking the login dialog's Cancel therefore closed the
  Settings dialog with it. `Dialog` forwards `onInteractOutside`/`onEscapeKeyDown` to
  `Dialog.Content` for exactly this; `SettingsDialog` uses two rules, and both are needed:
  `preventDefault()` while a login is pending or the daemon update dialog is open (the Daemon
  category opens it over Settings), **and** `preventDefault()` when the interaction's
  original target is no longer `isConnected`. The second rule is not belt-and-braces — Radix
  defers a non-mouse `pointerdown` to the following `click`, so by dispatch time the upper dialog's
  own handler has already closed it and cleared the pending state, making the first rule test
  false. Any future second-level dialog needs the same treatment.
- **`SettingsDialog` mounts on `settingsOpen`, not on the gear's own click handler
  (sprint-065/task-006).** `ConnectionBar` lazy-imports the settings chunk only once it has ever
  been opened, latched by a local `settingsEverOpened` boolean. That boolean is an `useEffect` on
  `ui-store`'s shared `settingsOpen` field, not a side effect of the gear button's `onClick` —
  `openSettings()` called from anywhere else (`Timeline`'s onboarding nudge is the first other
  caller) must also trigger the first-mount import and render the dialog `open`.
  `openSettingsAt(category)` opens it on a `SETTINGS_CATEGORIES` id (the pack toast's
  `"extensions"`): `ui-store`'s `settingsCategory`, read by `SettingsDialog` at mount and on change,
  ignored when the daemon does not offer the category; `closeSettings` clears it. A latch owned
  only by the click handler would leave the nudge's `openSettings()` silently no-op the first time
  a session never touches the gear.
- **Settings gear reachability: "any category available," not "provider auth available"
  (sprint-073/task-006).** Before this task `ConnectionBar.tsx` gated the gear on
  `providerAuthCapable` alone — correct while Model Providers was the only category, wrong the
  moment a capability-independent category (Viewers) exists: against a daemon with zero
  capabilities the gear stayed hidden and the new category was unreachable, a settings page that
  exists and cannot be opened. The gate is now `SETTINGS_CATEGORIES.some((c) =>
  c.available(caps))`, sharing `settings-categories.ts`'s `buildSettingsCategoryCapabilities` with
  `SettingsDialog`'s own sidebar filter so the two can never drift onto different capability
  objects. Live-verified against a real dev daemon (`npm run dev:daemon`, mock provider — which
  does NOT register `provider_auth` handlers, `dev-bootstrap.ts`'s own header comment on why): the
  gear rendered and was clickable with `providerAuthCapable` provably `false` for the whole
  session, where the pre-task-006 gate would have hidden it entirely.
- **Provider auth goes through SDK methods only, never `client.connection.request` directly, and
  no secret ever enters a store or `localStorage` (sprint-065, live-verified task-007).** Every
  `ModelProvidersPanel`/`LoginDialog` call goes through `listProviderAuth`/`loginProvider`/
  `logoutProvider` on the `PiStudioClient` facade (`packages/client/AGENTS.md`'s Provider auth
  section). A live sweep entering a real key through the browser confirmed: on a **direct**
  connection the typed value appears in exactly one outbound WS frame
  (`provider_auth_respond_request`, the wire's only legitimate carrier) and nowhere else;
  `localStorage` and the DOM contain zero copies after submit, and the
  daemon's own debug-level logs never print it. `qrcode` (`QrCode.tsx`) is a `devDependencies`
  entry, not a runtime dependency — bundled only into the lazy `features/settings`/
  `features/provider-auth` chunk (`ConnectionBar.tsx`'s comment on why the settings import is
  deferred until the gear is first used).
- **A flow started in an effect must gate its terminal dispatch on a ref, never a closure flag
  (sprint-065).** `<StrictMode>` is on (`main.tsx`), so effects run mount → cleanup → remount on
  the same fiber. `LoginDialog` needs a `startedRef` so the phantom remount does not start a second
  login (`loginProvider()` throws when one is active), but that guard means the _only_ live flow is
  the one the phantom cleanup already tore down. Gating its `done` dispatch on a per-closure `live`
  flag silently swallowed the terminal event: prompts still rendered and answered, the credential
  reached `auth.json`, and the dialog sat on the last prompt forever. Use a `mountedRef` the
  remount restores instead. (Related dev-only trap: editing such a component mid-flow makes Fast
  Refresh re-run the effect, rejecting the prompt resolver while reducer state survives — hard-reload
  before verifying a flow.)
- **A prompt's own `signal` is the only notice that it was retired (sprint-065).** Pi races a
  `manual_code` prompt against its OAuth callback server, so the callback winning cancels the
  question while the flow carries on. The SDK consumes `prompt_cancelled` itself — it rejects its
  internal race and _discards_ the promise the view returned — so `onEvent` never sees it and the
  view has no other signal. `ProviderAuthPromptUi.signal` (added in `packages/client`) aborts for
  exactly that prompt; `LoginDialog` listens and drops the input, leaving the auth url, QR and
  status region up. Without it the paste field stayed on screen after the callback had already won.
- **Never gate a prompt's Submit on a non-empty input (sprint-065).** Blank is a meaningful answer:
  GitHub Copilot's OAuth flow opens with "GitHub Enterprise URL/domain (blank for github.com)", and
  disabling Submit on `length === 0` made that flow impossible to advance at all. The provider
  decides what it accepts — `pi-studio auth login` puts no non-empty validation on its own input
  either.
- **An answered prompt must be retired by the view, not the reducer (sprint-065).** `login-flow.ts`
  keeps `state.prompt` until the next prompt or `done` arrives, which is correct for a pure log of
  what the daemon said — but flows can sit in a progress step for seconds afterwards, leaving an
  already-answered question and an empty box next to the device code the user is reading.
  `LoginDialog` tracks `answeredPromptId` locally and renders only the prompt still awaiting an
  answer.
- **`host/browser-clipboard.ts`'s fallback must append its scratch textarea inside the active focus scope
  (sprint-065).** Every caller sits inside a Radix overlay, and those trap focus: appended to
  `document.body`, the trap synchronously pulls focus back out on `focus()`, collapsing the
  selection — and `execCommand("copy")` then returns **`true`** having copied nothing, so the caller
  reports success with an empty clipboard. It now hosts the textarea in the nearest
  `[role="dialog"]`/`[role="menu"]`, asserts the selection really covers the text before trusting
  the return value, and restores focus afterwards. This affected the pre-existing file-explorer
  "Copy Path" actions too, on any non-secure context (plain-http LAN) where the fallback is the
  only path.
- **Conversation fork: a new session (sprint 188, `swe/features/conversation-fork.md`).** "Fork from
  here" on a confirmed user row and the session "⋮" menu's "Fork from…" create a NEW session; the
  source's transcript, tab, process and composer are never written. There is no confirm step and no
  in-place rebind or timeline reset (the former `use-timeline-reset-watch.ts` flow and the SDK's
  `agent_timeline_reset` handling are gone).
  - **Gate.** `canOfferFork` (`fork-gate.ts`) is `server_info.features.forkNewSession` (a daemon
    without it forks in place) AND not `running` AND a session `agentId`; `useCanFork`
    (`use-fork-action.ts`) supplies the flag. Without it no fork button renders and "Fork from…" is
    absent.
  - **Flow (`fork-run.ts`, plain functions over the stores and a structural client, unit-tested with
    a fake client; `use-fork-action.ts` binds them to hooks).** A row click takes the source agent's
    single `fork-store` slot (`begin`), calls `forkMessages()` fresh and runs `correlateForkTarget`
    (ordinal + whitespace-normalized text, `fork-correlation.ts`, unchanged): a match calls
    `fork(entryId)` at once; no match opens the picker (`ForkDialog.tsx`, picker step only,
    `fork-picker-nav.ts` keyboard model), and picking a message forks it at once. "Fork from…" always
    opens the picker. `speak("Forking…")` fires into the shared `aria-live` region and
    `clearWhenIdle()` runs on success.
  - **`fork-store.ts`**: `dialog` is `closed` or `picker` (agent, messages, trigger element for focus
    return); `pending` holds at most one fork per SOURCE agent (`begin(agentId, ordinal)` returns
    false when one is in flight, `end`). The clicked row's button shows a spinner (`ordinal`) and the
    session's other fork controls are disabled.
  - **Success (`fork-result.ts` `applyForkSuccess`).** `restoredAgentOfEntry(payload.agent)` →
    `sessionEntryOfAgent` (`features/sessions/agent-session-entry.ts`, the mapping session restore
    also uses) → `sessionStore.hydrate(entry, "first")`; `openChatTab` in the pane of the source's
    tab, activated; the NEW session's draft gets `payload.text` (when non-empty) and
    `payload.images` through `pendingImageOf`; its composer is focused. An answer whose `agent` has
    no id toasts the generic failure.
  - **Failure.** A failing `forkMessages()` or `fork()` toasts through `forkFailureToast`:
    `not_forkable` → "This session has nothing to fork yet", `busy`, `invalid_entry`, else the
    daemon's message or "Couldn't fork. Try again."; the slot is freed so a retry works.
  - **Other windows** do not show the new session until they reconnect (`applyAgentUpdate` ignores
    unknown agents): existing behaviour for any new agent.
- **Skills panel toggle (sprint-075/task-006).** `use-skills.ts#useSkillToggle`
  is optimistic: it patches `rpcKeys.skillsList()`'s cached `{skills, packages}` document before
  `setSkillEnabled` resolves, and rolls back to the exact prior cached value — never a derived
  "flip it back" — on a domain `{ok:false}` or a thrown transport error, surfacing the failure as
  that row's `rowErrors[path]` (an inline, dismissible row error) rather than a toast; this
  deliberately diverges from `viewer-settings-store.ts`'s toast-based rollback, since this panel's
  spec calls for an inline error (swe/features/skills-manager.md § Error handling: "Toggle fails |
  Row rolls back; inline error"). There is no confirmation for a skill of a recommended (curated) package:
  the daemon keeps such a package "Installed" when only its `skills` filter differs
  (`swe/features/skill-categories.md` K8), so a switch stops nothing. Category switches use
  `useSkillCategoryToggle` (same rollback, row error keyed by category id).
- **Skills panel Remove / Update all (sprint-076/task-007).**
  `use-skills.ts#useSkillRemove`/`useSkillUpdateAll` are deliberately NOT optimistic, unlike
  `useSkillToggle` above — swe/features/skills-manager.md § Data flow: "install/remove/update
  replace query data with the response (never optimistic)" — so a row/result set
  never disappears or changes speculatively; the row stays exactly as-is, busied and then either
  gone (because the next `skills_list`/mutation response omits it) or showing an inline error,
  until the real response lands. `SkillsPanel.tsx`'s row Remove `IconButton` renders only when
  `skill.removable`; its confirm text is `skills-presentation.ts#skillRemoveConfirmText`'s
  origin-specific wording (symlink wins over origin since any origin can be a symlink on disk;
  `agents_dir` only gets the "every agent on this machine" wording when the row also carries
  `provenance` — a lock-tracked skill — otherwise it falls through to the generic "Deletes
  \<path\>." wording, since the spec's "Agent Skills with provenance" case is explicitly about
  provenance, not origin alone). Packages have no Remove here: they are uninstalled from Settings
  → Extensions → Your packages. Toolbar Update all updates the
  Agent Skills skills only; its confirm text is `UPDATE_ALL_CONFIRM_TEXT` (§ Update all), which
  says Pi packages are updated from Settings → Extensions, and every expanded package group says
  where it is updated, switched off and uninstalled (`PACKAGE_UPDATE_NOTE`). Its result rows (`SkillsPanel.tsx#UpdateAllResults`) map each
  `ItemResult.target` through `updateAllTargetLabel` and collapse `stderr` by default behind a
  "Show details" toggle, persisting until the next Update all attempt or an explicit "Dismiss"
  click.
  - **"Queued…" simplification, documented choice.** The spec names a "Queued…" state only for
    two installs racing across windows (§ Error handling: "Two installs from two windows | Second
    shows 'Queued…'"); `InstallSkillDialog` (below) doesn't implement it either — the daemon's own
    FIFO queueing (§ Acceptance: "Two clients installing at once both complete (FIFO)") means a
    same-window second click is impossible anyway (the control is disabled while its own request
    is in flight), and a cross-window second install simply waits longer for its response rather
    than showing an intermediate state; the spec leaves remove/update-all's own queued-state
    trigger unspecified too. Each control here only busies/disables itself ("Working…"/spinner)
    while its own request is in flight, and a same-window click of an *unrelated* control (e.g.
    Update all while a row Remove is pending) is allowed to fire concurrently rather than being
    blocked, since nothing in the spec requires client-side cross-mutation serialization and the
    daemon already serializes server-side.
- **Install dialog step machine + closing-doesn't-cancel (sprint-077/task-007).**
  `InstallSkillDialog.tsx` has no step of its own React state — `skills-presentation.ts#installDialogStep`
  derives `source`/`previewing`/`pick`/`running`/`results` purely from `useSkillPreview`/
  `useSkillInstall`'s `pending`/`result` flags, so the rendered step can never drift from what
  actually happened to the two RPCs. `SkillsPanel.tsx` mounts `InstallSkillDialog` unconditionally
  (only its `open` prop toggles the inner `<Dialog>`), so the two hooks never unmount when the
  dialog is closed — an in-flight `install()` keeps running and its `results` step is still there
  if the dialog is reopened before a fresh open-transition resets it, matching swe/features/
  skills-manager.md § Install dialog: "closing does not cancel (queue continues; result arrives
  via skills_changed)". A fresh `open` transition (closed→open) resets `source`/the pick rows and
  calls `preview.reset()` UNLESS an install from a prior open is still pending or already settled
  — reopening then shows that live/settled state instead of silently discarding it. A package
  source (`pi_npm`/`pi_git`, `isPackageSourceKind`) cannot advance: Next stays disabled and the
  source step shows `PACKAGE_SOURCE_NOTICE` (Pi packages are installed from Settings →
  Extensions; the daemon refuses one too, `pi_package_source`). The pick step's
  Install button sends `resolvePickedSkillNames(pickRows)` as `skills` and
  `pickedSkillsNeedReplace(pickRows)` as the request's single `replace` flag — never per-row,
  since the wire's `skills_install_request.replace` is request-wide (see skills-presentation.ts's
  own comment on `pickedSkillsNeedReplace`); an `exists` row whose own Replace checkbox isn't
  checked is filtered out client-side rather than round-tripped through the daemon's
  `name_exists` rejection.
- **Agent todo panel (sprint-080, `swe/features/agent-todos-ui.md`).** `features/chat/todos/`:
  `TodoPanel.tsx` (+ CSS module) is mounted in `ChatPanel.tsx` between `Timeline` and `Composer`
  with `session.agentId`; it renders nothing for a draft (`null` id), no snapshot or an empty list.
  All branching is pure and Node-tested (no jsdom): `todo-panel-model.ts` (counts, in-progress
  pick, `rowText` = `activeForm` while in progress, blocked label, >5 completed collapse into one
  group, id-then-index keys), `todo-collapse-codec.ts` (localStorage `pi-studio-agent-todos-ui`,
  `{version:1, collapsed:[agentId…]}`, only collapsed ids, 500 cap oldest-out, corrupt → empty —
  a sibling of the pane layout, NOT part of it, because the layout is keyed by tab identity while
  this is per `agentId`), `agent-todos-store.ts` (`createAgentTodosStore({getClient, kv})` + the
  app singleton: refcounted `track(agentId)` lists once per agent; `refetchTracked()` resets the SDK
  reducer's seq first because the daemon restarts `seq` at 1; a failed list silently keeps the last
  snapshot; collapse writes are debounced 250 ms). Rules: text is React text nodes only (a subject
  of `<b>x</b>` stays literal); the active row is scrolled by setting the body's `scrollTop`, never
  `scrollIntoView` (that would also scroll the timeline); a row's text is line-clamped to 3 lines and
  the blocked label ellipsized so a 500-character subject or 50 blocked ids cannot own the panel;
  the panel is `flex: 0 0 auto` + `max-height: 40%` (shrinking let a collapsed header be crushed);
  expanded-row state is local and not persisted. Strings are English literals: the workbench has no
  i18n library, so the spec's `todos.*` i18next keys were dropped. Tokens only (`var(--pi-*)`).


## Releases

A merge to `main` releases (`.github/workflows/release.yml`, `desktop-release.yml`). A skip-CI marker anywhere in the
pushed commit's message stops both, and a squash merge copies every commit message of the pull request into its own:
remove the marker from the message before merging.
