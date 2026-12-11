import { type Transport } from "@av-pi-studio/client";
import { type KeyValueStore } from "@av-pi-studio/ui-library";

/** Shown in the connection bar. Static for the lifetime of the page. */
export interface AppIdentity {
  title: string;
  version: string;
  /**
   * Sent as `hello.platform` so the daemon can tell what kind of client this is (`"desktop"` for the
   * Tauri app). Omit in a plain browser. Informational: nothing branches on it.
   */
  platform?: string;
  /**
   * The oldest daemon version this app expects. A connected daemon below it (or reporting none)
   * gets a one-time notice. Set by the desktop host; a browser host omits it.
   */
  minDaemonVersion?: string;
}

/** A registry entry without its secrets (`password`, `pairingLink`, `sshPassword`, `passphrase`). */
export interface DaemonEntryView {
  id: string;
  kind: "local" | "direct" | "relay" | "ssh";
  name: string;
  /** `direct` entries only, as typed. */
  address?: string;
  /** `ssh` entries only. */
  ssh?: SshEntryView;
  hasPassword: boolean;
}

/** What an `ssh` entry stores, without its secrets. */
export interface SshEntryView {
  host: string;
  user?: string;
  port?: number;
  identityFile?: string;
  jump?: string;
  daemonPort: number;
  hasSshPassword: boolean;
  hasPassphrase: boolean;
}

/** A `Host` of `~/.ssh/config` without a wildcard, with what the config says about it. */
export interface SshHostSuggestion {
  alias: string;
  hostName?: string;
  user?: string;
  port?: number;
  identityFile?: string;
  jump?: string;
}

/** The local daemon's state, as the host last probed or drove it. */
export type LocalDaemonState =
  /** Until the first probe after launch has finished. */
  | { state: "checking" }
  /** Windows: no local daemon. */
  | { state: "unsupported" }
  /** The running daemon is older than the minimum the desktop app drives. */
  | { state: "outdated"; version: string }
  /** The daemon's archive is being fetched: bytes received so far, and the archive's size. */
  | { state: "downloading"; received: number; total: number }
  /** The fetched archive is being checked, unpacked and put in place. */
  | { state: "installing" }
  | { state: "stopped" }
  | { state: "starting" }
  | { state: "stopping" }
  | { state: "running"; host: string; port: number }
  | { state: "updating" }
  | {
      state: "failed";
      reason:
        | "not_healthy"
        | "timeout"
        | "bad_output"
        | "spawn_failed"
        | "download_failed"
        | "checksum_mismatch"
        | "install_failed"
        | "unprotected_bind"
        | "config_unreadable";
      /**
       * With `install_failed`: the last lines of what the install printed. With `config_unreadable`: the path of the
       * damaged `config.json`. Shown, never parsed.
       */
      output?: string;
    };

/** Where an install on an SSH host is. */
export type RemoteInstallStage = "downloading" | "sending" | "unpacking" | "starting";

/**
 * The daemon behind the current `ssh` entry, as the host last probed or drove it. In memory; reset
 * when another entry is opened.
 */
export type RemoteDaemonState =
  | {
      state:
        | "unknown"
        | "checking"
        | "running"
        | "stopped"
        | "not_installed"
        | "starting"
        | "stopping";
    }
  /** The host's daemon (running) is older than the minimum the desktop app drives. */
  | { state: "outdated"; version: string }
  /** The host cannot run the daemon: `system` is how the host names itself, e.g. "Linux x86_64 (musl)". */
  | { state: "unsupported"; system: string }
  /** The daemon is being put on the host; `done` and `total` are bytes while one is being moved. */
  | { state: "installing"; stage: RemoteInstallStage; done?: number; total?: number }
  | {
      state: "failed";
      reason:
        | "not_healthy"
        | "timeout"
        | "bad_output"
        | "exec_failed"
        | "no_shell"
        | "download_failed"
        | "checksum_mismatch"
        | "send_failed"
        | "install_failed"
        | "unprotected_bind"
        | "config_unreadable"
        /** A daemon the app did not install (the host has no app binary): the app does not stop or restart it. */
        | "foreign_daemon"
        /** A stop that did not stop: the entry's port still answers after it. */
        | "stop_failed";
      /**
       * With `send_failed` or `install_failed`: the last lines the host printed. With `config_unreadable`: the
       * path of the damaged `config.json` on the host. Shown, never parsed.
       */
      output?: string;
    };

export type NewDaemon =
  | { kind: "direct"; name: string; address: string; password?: string }
  | { kind: "relay"; name: string; pairingLink: string }
  | {
      kind: "ssh";
      name: string;
      host: string;
      user?: string;
      port?: number;
      identityFile?: string;
      jump?: string;
      daemonPort?: number;
      /** The daemon's own password. */
      password?: string;
      sshPassword?: string;
      passphrase?: string;
    };

/**
 * Fields to change; an absent field is unchanged. `null` clears an optional field or a secret.
 * `wrong_kind` for a field the entry's kind does not have.
 */
export interface DaemonPatch {
  name?: string;
  address?: string;
  password?: string | null;
  pairingLink?: string;
  host?: string;
  user?: string | null;
  port?: number | null;
  identityFile?: string | null;
  jump?: string | null;
  daemonPort?: number;
  sshPassword?: string | null;
  passphrase?: string | null;
}

export type DaemonErrorCode =
  | "invalid_name"
  | "name_taken"
  | "invalid_address"
  | "invalid_link"
  | "too_many"
  | "not_found"
  | "wrong_kind"
  | "local_not_removable"
  | "unsupported"
  | "outdated"
  | "install_not_offered"
  | "busy"
  | "no_current"
  | "local_stopped"
  | "not_healthy"
  | "timeout"
  | "bad_output"
  | "spawn_failed"
  | "download_failed"
  | "checksum_mismatch"
  | "install_failed"
  | "unprotected_bind"
  | "config_unreadable"
  | "secret_missing"
  | "secret_unavailable"
  | "secret_store_failed"
  | "invalid_host"
  | "invalid_user"
  | "invalid_port"
  | "invalid_path"
  | "invalid_jump"
  | "not_installed"
  | "ssh_config"
  | "stop_not_offered"
  | "restart_not_offered";

/**
 * What a `HostDaemons` call rejects with: an `Error` whose `code` says why and whose message is the
 * code. An interface, so the package exports no runtime value for it; narrow with `"code" in e`.
 */
export interface DaemonError extends Error {
  readonly code: DaemonErrorCode;
}

export interface DaemonSettings {
  /** Opening the local entry starts its daemon when it is stopped. */
  autoStartLocalDaemon: boolean;
}

/**
 * Whether the `pi-studio` command-line tool is on this machine and a new terminal finds it
 * (`swe/features/single-binary-daemon.md` § The command-line tool).
 */
export type CliToolState =
  /** Nothing is at `~/.local/bin/pi-studio`. */
  | { state: "absent" }
  /** The app's link is there and `pi-studio` in the login shell is it. */
  | { state: "installed" }
  /** The app's link is there, but `~/.local/bin` is not on the login shell's `PATH`. */
  | { state: "not_on_path" }
  /** The app's link is there, but another `pi-studio` comes first on `PATH`: its path. */
  | { state: "shadowed"; path: string }
  /** A file that is not the app's link is at `~/.local/bin/pi-studio`. */
  | { state: "occupied" }
  /** No daemon binary is installed yet, or this is Windows: nothing is offered. */
  | { state: "unavailable" };

/**
 * Optional. The daemon registry of a host that owns one (the desktop app). Absent: the workbench
 * keeps its address and password fields.
 */
export interface HostDaemons {
  /** Synchronous: the host keeps it in memory. Never contains a password or a pairing link. */
  snapshot(): {
    currentId: string | null;
    entries: DaemonEntryView[];
    local: LocalDaemonState;
    /** The state of the current entry's daemon when that entry is `ssh`; otherwise `null`. */
    remote: RemoteDaemonState | null;
    settings: DaemonSettings;
    /**
     * Optional. Where the host keeps passwords and pairing links: `file` is a file only this user
     * can read (no keychain is available), and the Daemons screen says so. `keychain` or absent:
     * nothing is said.
     */
    secretStore?: "keychain" | "file";
  };
  /** Fires after any change to the registry, the settings or the local daemon's state. */
  subscribe(listener: () => void): () => void;
  /**
   * What to dial for the current entry; starts the local daemon when it is stopped and
   * `autoStartLocalDaemon` is on. Rejects with a `DaemonError`.
   */
  resolveCurrent(): Promise<ConnectIntent>;
  add(input: NewDaemon): Promise<DaemonEntryView>;
  update(id: string, patch: DaemonPatch): Promise<DaemonEntryView>;
  /** Rejects `local_not_removable` for the local entry. */
  remove(id: string): Promise<void>;
  /** Opens another entry. The page is reloaded; the promise does not resolve on success. */
  switchTo(id: string): Promise<void>;
  setSettings(patch: Partial<DaemonSettings>): Promise<void>;
  /** Each resolves once the action is accepted; the outcome arrives as a state change. */
  local: {
    start(): Promise<void>;
    stop(): Promise<void>;
    restart(): Promise<void>;
    refresh(): Promise<void>;
    /** Installs the version the app was built with, then starts the daemon. Offered for `outdated` or `stopped`. */
    update(): Promise<void>;
  };
  /**
   * The current SSH entry's daemon. Rejects `wrong_kind` for any other entry, `busy`, and (start)
   * `not_installed` or `outdated`.
   */
  remote: {
    start(): Promise<void>;
    refresh(): Promise<void>;
    /**
     * Puts the daemon the app was built with on the host, then starts it. Offered for `not_installed`, `stopped`
     * and a failed install.
     */
    install(): Promise<void>;
    /** Installs the app's daemon on the host and restarts the daemon on it. Offered for `outdated` or `stopped`. */
    update(): Promise<void>;
    /**
     * Stops the daemon on the host. Offered for `running` and `outdated`. Resolves once accepted; rejects `busy`,
     * `wrong_kind` and `stop_not_offered`. The window leaves when the state becomes `stopping`.
     */
    stop(): Promise<void>;
    /**
     * Restarts the daemon on the host. Offered for `running`. Resolves once accepted; rejects `busy`,
     * `wrong_kind` and `restart_not_offered`.
     */
    restart(): Promise<void>;
  };
  /**
   * The `pi-studio` command-line tool on this machine: a link `~/.local/bin/pi-studio` to the daemon's installed
   * binary, so a new terminal runs it. Never edits a shell file.
   */
  cliTool: {
    /** Looks now (the file system and the login shell's `PATH`); not part of `snapshot()`. */
    state(): Promise<CliToolState>;
    /**
     * Makes the link, reads the login shell's `PATH` again, and answers the state after it. Over the app's own
     * link it makes nothing and only reads again (how the screen checks again after the person edited a start-up
     * file). Rejects with an `Error` whose message says, in words for the person, why nothing was done (a file the
     * app did not make is at the link's place, and is never replaced).
     */
    install(): Promise<CliToolState>;
  };
  /** The hosts of `~/.ssh/config`. Rejects `ssh_config` when the file does not parse. */
  sshHosts(): Promise<SshHostSuggestion[]>;
  /** Fires when the native menu asks for the Daemons screen. Returns the unsubscribe. */
  onManageRequest(listener: () => void): () => void;
}

/** Blocking questions to the user. Each resolves when the user answers. */
export interface HostDialogs {
  /** Resolves `false` on dismissal. */
  confirm(message: string): Promise<boolean>;
  alert(message: string): Promise<void>;
}

export interface HostClipboard {
  /** Rejects on failure; callers report the failure to the user. */
  writeText(text: string): Promise<void>;
}

export interface HostLinks {
  /**
   * Optional. When present, activating an external link calls it and the default navigation is
   * suppressed. When absent, the anchor behaves natively (`target="_blank"`).
   */
  openExternal?(url: string): void;
}

/**
 * What the shell was launched to connect to. `url` is a daemon address or a pairing link; every
 * field is a pre-fill for the connection bar. `connect: true` connects immediately (a pairing link
 * always does).
 */
export interface ConnectIntent {
  url?: string;
  password?: string;
  cwd?: string;
  connect: boolean;
}

/** A source of "open this agent" requests (`#agent=<id>` in a browser, an OS deep link natively). */
export interface AgentDeepLinkSource {
  /** The pending agent id at boot, or `null`. */
  current(): string | null;
  /** Fires for each later request while the app is open. Returns the unsubscribe. */
  subscribe(listener: (agentId: string) => void): () => void;
  /** Called after a target was applied or rejected, so it is not applied again. */
  consume(): void;
}

export interface HostLaunch {
  /** Read once at boot. `null` means no intent: show the connection fields, do not connect. */
  initialConnect(): ConnectIntent | null;
  agentDeepLink: AgentDeepLinkSource;
}

/**
 * Where `connect()` dials, decided from what the user typed or pasted: a direct daemon address, or
 * a relay-routed pairing link with the daemon's public key.
 */
export type ConnectTarget =
  | { mode: "direct"; url: string }
  | { mode: "relay"; url: string; daemonPublicKey: Uint8Array };

/** `setTimeout`/`clearTimeout` equivalents for the SDK's `ReconnectionManager`. */
export interface HostTimers {
  setTimer(cb: () => void, ms: number): unknown;
  clearTimer(handle: unknown): void;
}

export interface HostConnection {
  /**
   * The transport `DaemonClient` uses for one `connect()`, or `undefined` for the SDK's default
   * WebSocket. A foreign transport (e.g. a Rust-owned socket) MUST deliver frames in wire order and
   * binary frames as `ArrayBuffer`. Throwing fails that `connect()` with the error.
   */
  createTransport(target: ConnectTarget, options: { password?: string }): Transport | undefined;
  /** Passed to `ReconnectionManager`. Must keep firing while the window is hidden. */
  timers: HostTimers;
  /**
   * Fires when a stale connection may need checking (window visible again, network back, machine
   * woke). The workbench decides what to do. Returns the unsubscribe.
   */
  onResume(listener: () => void): () => void;
}

/**
 * Something to upload. Opaque to the workbench, which reads only `name` (the target file name) and
 * `size`. The browser's `File` satisfies it. Sources the workbench creates itself (a generated
 * structure file) are always `File`s, so every host must accept a `Blob`; a native host may also
 * accept its own kind (e.g. a local path from its file picker).
 */
export interface UploadSource {
  readonly name: string;
  readonly size?: number;
}

/** A daemon file's size and modification time: while both are the same, the file is. */
export interface FileStamp {
  /** Bytes. */
  size: number;
  /** Milliseconds since the epoch, as the daemon reports it (an integer). */
  mtimeMs: number;
}

/** A daemon file a viewer can display by URL. `size` and `mtimeMs` are the file's when the download began. */
export interface ViewableFile extends FileStamp {
  /** Loadable by `<img>`, `<video>`, `fetch()` and pdf.js. */
  url: string;
  mimeType?: string;
  fileName?: string;
  /** Frees whatever backs `url`. Idempotent; the workbench calls it once the URL is unused. */
  release(): void;
}

/** Where a transfer is, as the host reports it. A host that never reports one is `"running"`. */
export type TransferState = "queued" | "running" | "waiting";

/**
 * What the workbench passes to `files.upload` and `files.saveToDisk`. A host may ignore every
 * member, but then its transfers show no progress and cannot be cancelled.
 */
export interface TransferOptions {
  /**
   * Bytes done so far, and the total when known. Called as the transfer runs (monotonic, possibly
   * many times per second); the explorer turns it into a percentage. After a `"waiting"` state it
   * restarts from 0. A save calls it only once the user has chosen a destination.
   */
  onProgress?(done: number, total?: number): void;
  /** Where the transfer is. A host that never calls it is `"running"`. */
  onStateChange?(state: TransferState): void;
  /** Aborting stops the transfer and rejects it with an error named `AbortError`. */
  signal?: AbortSignal;
  /**
   * A save only: the name to offer the user instead of the daemon file's own. Already safe as a
   * file name (no separators, no leading dot); a host that cannot name a save ignores it.
   */
  fileName?: string;
}

/**
 * Where a saved daemon file goes when the shell supplies the destination. The workbench calls
 * `write` for each chunk in file order and awaits it, then `finish` once; on any failure it calls
 * `discard` once instead (never `finish`) and rejects with the original error.
 */
export interface SaveTarget {
  write(chunk: Uint8Array): Promise<void>;
  finish(): Promise<void>;
  discard(): Promise<void>;
}

export interface HostFiles {
  /**
   * Upload `source` to `<dir>/<source.name>` on the daemon. Resolves only once the daemon has
   * confirmed the file is written (with a daemon that advertises `fileTransferAck`; an older daemon
   * resolves when the bytes have left the machine). Rejects with the daemon's reason on failure.
   */
  upload(dir: string, source: UploadSource, options?: TransferOptions): Promise<void>;
  /**
   * Copy the daemon file at `path` to the user's machine (save dialog, downloads folder). Neither
   * callback of `options` runs before the user has chosen a destination; when the user cancels the
   * dialog this resolves and neither has run.
   */
  saveToDisk(path: string, options?: TransferOptions): Promise<void>;
  /**
   * Make the daemon file at `path` displayable by URL. Aborting `options.signal` stops the
   * download (the daemon is told to stop sending) and rejects with an error named `AbortError`.
   */
  openForView(path: string, options?: Pick<TransferOptions, "signal">): Promise<ViewableFile>;
  /**
   * The size and modification time of the daemon file at `path`, with none of its bytes
   * transferred. Rejects with the daemon's reason (gone, unreadable). Absent: the host cannot ask,
   * and the workbench never refreshes an image it has already shown.
   */
  stat?(path: string): Promise<FileStamp>;
  /** Optional native picker. Absent: the workbench uses an `<input type="file">`. */
  pickUploads?(): Promise<UploadSource[]>;
}

/** Why an install the app cannot update in place still shows the newer build. */
export type AppUpdateUnavailableReason =
  | "development_build"
  | "not_writable"
  | "read_only_location"
  | "no_pkexec";

/** Why a check, download or install failed. */
export type AppUpdateFailureCode =
  | "offline"
  | "manifest_invalid"
  | "no_target"
  | "signature"
  | "download"
  | "install"
  | "refused";

/**
 * The app's own update, as the desktop shell reports it
 * (`swe/features/desktop-self-update.md` § 4). `checkedAt` is the time of the check, in epoch
 * milliseconds; `received`/`total` count bytes of the download.
 */
export type AppUpdateState =
  | { state: "idle" }
  | { state: "checking" }
  | { state: "up_to_date"; checkedAt: number }
  | { state: "available"; version: string; releaseUrl: string }
  | { state: "downloading"; version: string; received: number; total?: number }
  | { state: "restart_needed"; version: string }
  | {
      state: "cannot_install";
      version: string;
      releaseUrl: string;
      reason: AppUpdateUnavailableReason;
    }
  | { state: "failed"; code: AppUpdateFailureCode; version?: string; releaseUrl?: string };

/**
 * Optional. The app's self-update, owned by a shell that can replace itself (the desktop app).
 * Absent: the connection bar shows no update indicator.
 */
export interface HostUpdates {
  /** Synchronous: the host keeps the latest state in memory. */
  current(): AppUpdateState;
  /** Fires after every change of the state. Returns the unsubscribe. */
  subscribe(listener: () => void): () => void;
  /** Looks for a newer build. */
  check(): Promise<void>;
  /** Downloads and installs the offered build (also the retry after a failure). */
  install(): Promise<void>;
  /** Restarts into the installed build, after the shell's own close question. */
  restart(): Promise<void>;
}

/**
 * pdf.js runtime pieces only an application bundle can provide: a worker built from the
 * application's own `pdfjs-dist` (same version as the workbench's), and the URL its data
 * directories are served from (`@av-pi-studio/workbench/vite`'s `pdfjsAssetsPlugin`).
 */
export interface HostPdf {
  createWorker(): Worker;
  /** Where `cmaps/`, `standard_fonts/`, `wasm/` and `iccs/` live. Relative URLs resolve against
   *  the document; a trailing slash is optional. */
  assetBaseUrl: string;
}

/**
 * Where the HTML viewer's document is loaded from. `origin`: the viewer hands the assembled
 * document to `mount` and loads the frame from the returned `url` (same sandbox tokens) instead
 * of `srcdoc`; it calls `release` once a newer document replaces it and when the viewer unmounts.
 * A `mount` that rejects shows the viewer's error state. `inert`: scripts cannot run on this
 * host; the viewer keeps `srcdoc` and says so.
 */
export type HostPreview =
  | { kind: "origin"; mount(html: string): Promise<{ url: string; release(): void }> }
  | { kind: "inert" };

/**
 * Optional. The window's page zoom, the native kind a browser's Ctrl/Cmd + and − apply (layout,
 * pointer coordinates and device pixels all follow it, unlike CSS `zoom`). The workbench owns the
 * level: it stores it, applies it at start and on every change, and binds Ctrl/Cmd + = / − / 0.
 */
export interface HostZoom {
  /** Sets the zoom factor (1 = 100%); the workbench passes only values of its own ladder. */
  set(factor: number): void;
}

/** Why a run never sends usage data; fixed for the life of the process. */
export type UsageBlockedReason = "build" | "do_not_track" | "ci" | "scripted";

/** The desktop app's usage-data state (`swe/features/desktop-usage-data.md` § 4). */
export interface UsageDataView {
  /** The user's switch. */
  enabled: boolean;
  /** `enabled` and nothing blocks this run. */
  sending: boolean;
  /** Why this run never sends; absent when it can. */
  blocked?: UsageBlockedReason;
  /** The anonymous ID, once one was made. */
  id?: string;
}

/**
 * Optional. The app's anonymous usage data switch. Absent (the browser): Settings has no Privacy
 * category.
 */
export interface HostUsageData {
  current(): UsageDataView;
  /** Rejects with the command's error; `current()` reflects the change once it resolves. */
  setEnabled(enabled: boolean): Promise<void>;
}

/** The onboarding's stage (`swe/features/desktop-onboarding.md` § Public contract 3). */
export type OnboardingStage = "new" | "existing" | "done";

export interface OnboardingView {
  stage: OnboardingStage;
  /** `--onboarding` forced this run. */
  forced: boolean;
  /** The pinned local daemon archive's size; absent where this system cannot run a local daemon. */
  localDownloadBytes?: number;
}

/** The name the app shows in its window title and toolbar (`swe/features/desktop-onboarding.md` N1, N4). */
export type AppName = "pi-studio" | "molagent";

/**
 * Optional. The first-run onboarding (desktop only). The workbench shows it in place of the shell
 * while `current().stage` is not `"done"`. Absent (the browser): no onboarding.
 */
export interface HostOnboarding {
  current(): OnboardingView;
  /** Record the entry the onboarding added and has not connected yet; `null` clears it. */
  setAttempt(id: string | null): Promise<void>;
  /** Make the entry current without a page reload; the host adopts the entry's stored keys. */
  select(id: string): Promise<void>;
  /** Mark the onboarding done; `current().stage` is `"done"` after it resolves. */
  finish(): Promise<void>;
  /**
   * Store the name the window title and the toolbar show, and title the window at once. The host
   * answers `boot`'s `app.title` with it from then on. Rejects with the command's error.
   */
  setAppName(name: AppName): Promise<void>;
  /** The Help menu asked for the welcome tour. Returns the unsubscribe function. */
  onTourRequest(listener: () => void): () => void;
}

/**
 * The one object an embedding shell supplies to the workbench for everything browser-bound
 * (`swe/architecture/workbench-host-adapter.md`). `web-client` passes `createBrowserHost(...)`; a
 * desktop shell passes its own implementation. Members are added as the call sites move behind it.
 */
export interface WorkbenchHost {
  app: AppIdentity;
  /**
   * **Synchronous** by contract: stores read it during initialisation. Never throws; a failed
   * write is dropped. A host with asynchronous storage loads into memory before the first render
   * and writes behind.
   */
  storage: KeyValueStore;
  clipboard: HostClipboard;
  dialogs: HostDialogs;
  links: HostLinks;
  launch: HostLaunch;
  connection: HostConnection;
  files: HostFiles;
  /**
   * Optional. The PDF viewer's runtime. Absent: opening a PDF shows the viewer's error state with
   * its Download action.
   */
  pdf?: HostPdf;
  /**
   * Optional. Where the HTML viewer loads its document from. Absent: the `srcdoc` frame, unchanged.
   */
  preview?: HostPreview;
  /**
   * Optional. The daemon registry. Absent: the connection bar's address and password fields,
   * unchanged. Consumed from sprint-110.
   */
  daemons?: HostDaemons;
  /**
   * Optional. The app's self-update. Absent: no update indicator is drawn (the browser).
   */
  updates?: HostUpdates;
  /**
   * Optional. Reloads the page itself. Only a browser has one: the daemon update dialog offers a
   * Reload button, after an update, when the page's version differs from the daemon's. Absent (the
   * desktop app): no button.
   */
  reloadPage?: () => void;
  /**
   * Optional. The window's zoom. Absent (the browser, whose own zoom does the same): Settings →
   * Appearance points to the browser's zoom and Ctrl/Cmd + = / − / 0 are left to the browser.
   */
  zoom?: HostZoom;
  /**
   * Optional. Anonymous usage data (desktop only). Absent (the browser): no Privacy category.
   */
  usageData?: HostUsageData;
  /**
   * Optional. The first-run onboarding (desktop only). Absent (the browser): none.
   */
  onboarding?: HostOnboarding;
}
