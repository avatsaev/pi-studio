# @av-pi-studio/workbench

The Pi-Studio client application as a library: connection, sessions, chat and timeline, composer,
files and viewers, git, terminals and settings, for any React 19 shell that talks to a Pi-Studio
daemon. `@av-pi-studio/web-client` (the browser app) and the desktop app are both thin shells over
it.

**Private workspace package: it is not published to npm.** Both shells build it from source through
Vite aliases (`@av-pi-studio/workbench` → `packages/workbench/src/index.ts`); the snippets below show
the shape of a shell and its imports, not an `npm install`.

- ES modules only, React 19 peer, built for **Vite** consumers (lazy chunks, a pdf.js worker built
  by your bundler). No SSR, no React Native.
- **One instance per document.** Application state is module-level; a second `<Workbench>` shares
  it (development builds warn).
- The supported API is exactly the exports listed under [Public API](#public-api). Deep imports are
  rejected by the `exports` map.

## Quickstart (Vite + React)

```bash
# in a workspace package's package.json: "@av-pi-studio/workbench": "*", "@av-pi-studio/ui-library": "*"
npm install react react-dom pdfjs-dist
```

`vite.config.ts`:

```ts
import react from "@vitejs/plugin-react";
import { pdfjsAssetsPlugin } from "@av-pi-studio/workbench/vite";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react(), pdfjsAssetsPlugin()],
  worker: { format: "es" },
});
```

`src/main.tsx`:

```tsx
import "@av-pi-studio/workbench/fonts.css";
import "@av-pi-studio/ui-library/reset.css";
import "@av-pi-studio/ui-library/styles.css";
import "@av-pi-studio/workbench/styles.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { createBrowserHost, Workbench } from "@av-pi-studio/workbench";
import PdfWorker from "pdfjs-dist/build/pdf.worker.min.mjs?worker";

const host = createBrowserHost({
  app: { title: "My Pi-Studio", version: "1.0.0" },
  pdf: {
    createWorker: () => new PdfWorker({ name: "pdfjs" }),
    assetBaseUrl: `${import.meta.env.BASE_URL}pdfjs/`,
  },
});

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <Workbench host={host} />
  </StrictMode>,
);
```

Stylesheets, in this order: `fonts.css` (the bundled terminal font, Cascadia Mono NF, as real
files your bundler emits; omit it and terminals fall back to the system monospace stack), the
design system's `reset.css` (optional) and `styles.css`, then the workbench's `styles.css` (every
class is prefixed `piwb-`). Your own CSS after them. Without the workbench `styles.css` the app is
unstyled but works.

The katex stylesheet is imported by the workbench's markdown renderer as a plain
`katex/dist/katex.min.css` import; your bundler resolves it and emits its fonts. Nothing to do.

## A custom shell

On the desktop host (`host.onboarding` present, stage not `"done"`) `Workbench` shows the lazy-loaded
onboarding instead of the shell and the boot sequence until it ends; a host without the member (the
browser) is unaffected. A custom shell does not get the onboarding.

The onboarding (`features/onboarding/`) is the desktop's first launch: five welcome screens, the choice of
workspace (Coding or Computational Chemistry - MolAgent), where the daemon runs (this machine, SSH, address, pairing link, each started
only on the person's choice), an optional model-provider step, for "Computational Chemistry" a research-interests step (the installed pack's skill categories as checkboxes, saved with `setSkillCategories`), and a summary; the Help menu's "Show the
Welcome Tour" replays the welcome through `onboarding.onTourRequest`. The persona selects extension packs,
which Settings → Extensions (`features/extensions/`, shown when the daemon reports the extension-pack
feature) lists and changes later. It has two cards: Recommended packs (Add pack, Remove pack, the packs'
packages and "Install missing") and Your packages (install one from a source: `npm:…`, `git:…`, a URL or
a folder, or a pasted `pi install …`). Every installed package appears once, with a switch to load it or
not and a menu to uninstall it; Update all updates the installed Pi packages, and the panel follows
changes another client makes. Settings → Skills lists a package's skill categories as switchable rows (`skills-presentation.ts`, `useSkillCategoryToggle`) and manages skills only: its Update all updates the Agent
Skills skills, and it does not install or remove Pi packages.
Settings → Context (`features/settings/`, shown when the daemon reports the `contextSettings` feature) holds the
daemon-wide compaction settings: Auto-Compact, the method order, the threshold percentage and the token limit.
Each change saves at once and shows in other open windows.

`Workbench` is exactly `WorkbenchProvider` + `WorkbenchBoot` + `WorkspaceShell`. To lay the app out
yourself, compose the provider, the boot component (mount exactly one) and the regions you want:

```tsx
import { createBrowserHost, PaneArea, SessionList, useConnection, WorkbenchBoot, WorkbenchProvider } from "@av-pi-studio/workbench";
import { Announcer, ToastViewport } from "@av-pi-studio/ui-library";

function ConnectButton() {
  const { status, connect } = useConnection();
  return <button onClick={() => void connect({ url: "127.0.0.1:6767" })}>{status}</button>;
}

<WorkbenchProvider host={createBrowserHost({ app: { title: "Mine", version: "1" } })}>
  <WorkbenchBoot />
  <ConnectButton />
  <SessionList />
  <PaneArea />
  <ToastViewport />
  <Announcer />
</WorkbenchProvider>;
```

Every region and hook throws `"<Name> must be rendered inside <WorkbenchProvider>"` outside the
provider. Mount `ToastViewport` and `Announcer` yourself (the default shell does).

## Public API

| Export | What it is |
|---|---|
| `Workbench` | The whole application. Props: `host?` |
| `WorkbenchProvider` | Host installation, theme, query cache. Props: `host?`, `children` |
| `WorkbenchBoot` | The boot sequence (connect intent, deep links, session/terminal restore, shortcuts, resume). Renders nothing; mount one |
| `WorkspaceShell` | The default three-column layout |
| `ConnectionBar` | Top bar: brand, status, pairing link (browser) or daemon switcher (desktop), connect, panel toggles, settings |
| `SessionList` | Left sidebar: workspaces and conversations |
| `PaneArea` | Split panes and tabs (chat, files, terminals) |
| `RightSidebar` | Files and git changes |
| `StatusBar` | Bottom bar |
| `OpenWorkspaceDialog` | Workspace picker (opened from the sidebar) |
| `SettingsDialog` | Settings, lazily loaded. Props: `open`, `onOpenChange`; render inside `<Suspense>` |
| `useConnection()` | `{ status, serverInfo, error, connect(options), disconnect() }` |
| `useShellLayout()` | `{ left, right }`, each `{ collapsed, width, toggle(), resize(delta) }` |
| `useSettingsDialog()` | `{ open, openSettings(), closeSettings() }` |
| `createBrowserHost(options?)` | The browser host (`options.app`, `options.pdf`, `options.saveTarget`) |
| Types | `WorkbenchHost` and its member types (below), `WorkbenchProviderProps`, `SettingsDialogProps`, `WorkbenchConnection`, `SidebarLayout`, `ConnectOptions`, `BrowserHostOptions`, `SaveTarget` |

Entries: `.` (the above), `./styles.css`, `./fonts.css`, `./vite` (Node, for `vite.config.ts`).

## The host

Everything browser-bound goes through one object, `WorkbenchHost`, passed as `host`. `web-client`
passes `createBrowserHost(...)`; a desktop shell implements its own. It is installed on the first
render; the first host wins (a later different one is ignored, with a development warning).

| Member | Contract |
|---|---|
| `app` | `{ title, version, platform? }`: shown in the top bar; `platform` is sent as `hello.platform` (the desktop app passes `"desktop"`; a browser omits it) |
| `storage` | `{ get(key): string \| null, set(key, value) }`. **Synchronous**: stores read it while initialising. If your storage is asynchronous, load it into memory before the first render and write behind. Never throws |
| `clipboard.writeText(text)` | Promise; rejects on failure |
| `dialogs.confirm/alert` | Promises. Dismissal resolves `false` / nothing. Session rename is not a host dialog: the workbench draws its own |
| `links.openExternal?(url)` | Optional. When present, every external link (login dialog, messages, Markdown files) calls it and the default navigation is suppressed; when absent the link opens in a new tab (`target="_blank"`, `rel="noreferrer"`) |
| `launch.initialConnect()` | Read once at boot: `{ url?, password?, cwd?, connect } \| null`. `url` may be a pairing link. The browser host reads `?pair=` and an own-URL `#offer=` only; the desktop app ignores `password` on a registry connect |
| `launch.agentDeepLink` | `{ current(), subscribe(listener), consume() }`: "open this agent" requests |
| `connection.createTransport(target, { password })` | The `Transport` for one connect, or `undefined` for the SDK's WebSocket (the browser host only builds a relay transport, refuses a direct target, and allows the same-origin `/daemon-ws` under `createBrowserHost({ devDirect })`). `target` is `{ mode: "direct", url }` or `{ mode: "relay", url, daemonPublicKey }`. **A transport must deliver frames in wire order and binary frames as `ArrayBuffer`.** Throwing fails that connect with your message |
| `connection.timers` | `setTimer`/`clearTimer` for reconnect backoff; must keep firing while the window is hidden |
| `connection.onResume(listener)` | Fire on wake, focus or network change; the workbench decides whether to probe or reconnect |
| `files.upload(dir, source, options?)` | Upload `source` (`{ name, size? }`; you must also accept a browser `File`) to `<dir>/<name>`. Resolve only once the daemon has confirmed the write (the SDK does this when the daemon advertises `fileTransferAck`) and reject with the daemon's reason. `options` is a `TransferOptions` (below). The explorer shows a percentage from `onProgress`. The browser host passes the `File` itself to the SDK (no `arrayBuffer()`), so a large upload does not sit in memory |
| `files.saveToDisk(path, options?)` | Copy a daemon file to the user's machine. `options` is the same `TransferOptions`; call neither callback before the user has chosen a destination; `options.fileName` is the name to offer instead of the file's own |
| `TransferOptions` | `{ onProgress?(done, total?), onStateChange?(state), signal? }`. `onProgress` is the bytes done and the total when known (it restarts from 0 after `"waiting"`); `onStateChange` takes `"queued"`, `"running"` or `"waiting"` (a host that never calls it is `"running"`; the browser host never does); aborting `signal` stops the transfer and rejects it with an error named `AbortError`. A host may ignore all three |
| `files.openForView(path, { signal? })` | `{ url, size, mtimeMs, mimeType?, fileName?, release() }` for viewers; `size` and `mtimeMs` are the file's when the download began; `release` is called when the URL is unused; aborting `signal` cancels the download (`AbortError`) |
| `files.stat?(path)` | Optional: `{ size, mtimeMs }` of a daemon file with none of its bytes (the browser host sends a `file_download_request` with `length: 0`). The workbench compares it with the `size` and `mtimeMs` of what it shows and downloads an inline image again only when they differ. Absent: an image already shown is never refreshed |
| `files.pickUploads?()` | Optional native picker, replacing the file input |
| `pdf?` | Optional `{ createWorker(), assetBaseUrl }`. Without it PDFs show an error with Download |
| `preview?` | Optional `{ kind: "origin", mount(html) → Promise<{ url, release() }> }`: the HTML viewer loads its frame from `url` instead of `srcdoc` (same sandbox; `release` when replaced or unmounted), or `{ kind: "inert" }`: `srcdoc` with a "Scripts are disabled" line. Absent: `srcdoc`, unchanged |
| `daemons?` | Optional daemon registry (`HostDaemons`): `snapshot()` (entries without secrets, current id, local daemon state, the current SSH entry's daemon state `remote`, the two local-daemon settings, and optionally `secretStore: "keychain" \| "file"`: with `file` the Daemons screen says in one line that secrets are kept in a file only this user can read, because no keychain is available; `keychain` or absent: no line), `subscribe`, `add`/`update`/`remove`, `local.start/stop/restart/refresh/update`, `remote.start/refresh/install/update/stop/restart` (the current SSH entry's daemon; the screen asks before Stop and Restart), `setSettings`, `resolveCurrent()`, `switchTo(id)`, `onManageRequest`. Local `update` installs the app's pinned daemon, then starts it: the state is `updating`, then `running` or a failure. `remote.install` puts the pinned daemon on the SSH host and starts it (`not_installed`, `stopped` or a failed install); `remote.update` does the same for an `outdated` or stopped daemon and restarts it. The remote state is `installing` with a `stage` (`downloading`, `sending`, `unpacking`, `starting`) and optional `done`/`total` bytes, then `running` or `failed` with a reason (`send_failed` and `install_failed` carry the host's last lines in `output`); `unsupported` carries the host's `system` and the Daemons screen shows no button. The Daemons screen offers Install, Update and Retry accordingly, with no shell command. Rejections carry a `code` (`DaemonError`, a type only). Absent in a browser. Read by the switcher and the Daemons screen |
| `updates?` | Optional self-update (`HostUpdates`): `current()` gives an `AppUpdateState` (`idle`, `checking`, `up_to_date`, `available`, `downloading`, `restart_needed`, `cannot_install`, `failed`), `subscribe`, `check()`, `install()`, `restart()`. The connection bar shows a pill at its far right ("Update 0.3.1", "Updating 42%", "Restart to update", "0.3.1 available", "Update failed"); a click installs, restarts, retries or opens the release page through `links.openExternal`. Absent in a browser: nothing is drawn |
| `zoom?` | Optional window zoom (`HostZoom`): `set(factor)` applies native page zoom (1 = 100%, the workbench sends levels from 0.5 to 2). The workbench stores the level, applies it at start and on each change, shows it in Settings → Appearance and binds Ctrl/Cmd + = / − / 0. Absent in a browser: its own zoom is left alone |
| `usageData?` | Optional anonymous usage data (`HostUsageData`): `current()` gives `{enabled, sending, blocked?, id?}`, `setEnabled(enabled)` resolves once saved or rejects with the error. Its presence adds a Settings → Privacy category with the switch, the list of what is sent, why this run sends nothing (`blocked`: `build`, `do_not_track`, `ci`, `scripted`) and the anonymous ID. Absent in a browser: no category |
| `onboarding?` | Optional first-run onboarding (`HostOnboarding`): `current()` gives `{stage, forced, localDownloadBytes?}`, plus `setAttempt(id)`, `select(id)`, `finish()` and `onTourRequest(listener)`. Absent in a browser: no onboarding |
| `app.minDaemonVersion?` | Optional oldest daemon version the shell expects; an older daemon still connects and gets a notice (a toast whose "Open Daemons" button opens the Daemons screen when the host has `daemons`). Read by the connection bar |

`createBrowserHost({ saveTarget })` lets a shell own where a saved file goes while keeping the
browser host's download logic. `saveTarget(suggestedName)` returns a `SaveTarget`
(`write(chunk)`, `finish()`, `discard()`, all promises) or `null` when the user cancelled (nothing
happens). The file is then fetched in 8 MiB ranges: the first learns its size and modification time,
later ones send them as `ifUnchanged`; each range's chunks go through `write`, awaited in order,
before the next range is asked for, so memory stays bounded however slow the target is. `finish()`
runs after the last range; on any failure `discard()` runs once and the original error is rethrown.
Without `saveTarget`, "Download" builds a `Blob` and clicks an anchor.

## PDF viewing

pdf.js needs a worker and data files that only your application bundle can provide:

- the worker: `import PdfWorker from "pdfjs-dist/build/pdf.worker.min.mjs?worker"`, passed as
  `pdf.createWorker`. Install the **same `pdfjs-dist` range** as this package's dependency;
- the data (`cmaps/`, `standard_fonts/`, `wasm/`, `iccs/`): `pdfjsAssetsPlugin()` from
  `@av-pi-studio/workbench/vite` serves them in dev and emits them under `<base>/pdfjs/`; pass that
  URL as `pdf.assetBaseUrl`. Omit the plugin and only PDF viewing degrades.

See the quickstart for both.
