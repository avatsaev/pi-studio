import { join } from "node:path";

import {
  ConfigUnreadableError,
  persistExtensionPacks,
  type PersistedConfig,
} from "../config/daemon-config.js";
import type { Logger } from "../logging/logger.js";
import { systemClock } from "../python/managed-python-system.js";
import type { Clock, ManagedPython, PythonStatus } from "../python/managed-python.js";
import { createLimiter, type LimitFunction } from "../util/concurrency.js";
import { CURATED_PACKS, prerequisitesOf, selectEntries } from "./curated-packs.js";
import {
  effectivePiHomeKey,
  loadExtensionsState,
  readPiSettingsPackages,
  saveExtensionsState,
  type PiHomeState,
} from "./extensions-state.js";
import { InstallProcesses, shuttingDownError } from "./install-processes.js";
import {
  attachLastErrors,
  describeUnselected,
  planRemovals,
  planSync,
  type DescribedEntry,
} from "./sync-planner.js";
import {
  executePlan,
  updateInstalledExtensions,
  type InstallSpawn,
  type SyncReport,
} from "./sync-executor.js";
import type { DescribedPrerequisite } from "./wire.js";

/**
 * Orchestration only: reads `settings.json` + state, hands them to the pure planner, runs the plan
 * through the executor, persists the `lastSync` summary, and logs the loud-but-not-alarming
 * first-sync report (swe/features/preinstalled-extensions.md § Lifecycle, § Concurrency).
 * Every real decision lives in `sync-planner.ts`/`sync-executor.ts` — this class never decides
 * *what* to install, only *when* and *whether*.
 */

export type SyncReason = "bootstrap" | "manual" | "selection";

/** Why `extension_packs_changed` is pushed: a selection was persisted, a sync ended, an update of the
 *  installed Pi packages ended, or a prerequisite's state changed (the model catalogue is kept for that one). */
export type ExtensionPacksChangeReason = "selection" | "sync" | "update" | "prerequisite";

/** Daemon-side bound for the `pi update --extensions` an `extensions_update_request` runs: every
 *  installed package is fetched in one child, so it gets the Skills spawns' 600 s, not one
 *  install's 180 s. */
const UPDATE_TIMEOUT_MS = 600_000;

/** L11: a `bootstrap` pass that finds the host busy looks again this often, {@link HOST_BUSY_LOOKS} times at most. */
export const HOST_BUSY_LOOK_MS = 10 * 60_000;
/** L11: after this many looks the install waits for **Try again**. */
export const HOST_BUSY_LOOKS = 6;

/** What a sync pass needs of the managed Python (`ManagedPython`; a fake in tests). */
export type PythonPrerequisite = Pick<
  ManagedPython,
  "ensure" | "onChange" | "remove" | "status" | "stop"
>;

/** How an update of the installed Pi packages ended; `error` is the redacted reason. */
export interface ExtensionsUpdateResult {
  ok: boolean;
  error?: string;
}

export type { DescribedEntry };

export interface ExtensionsDescribe {
  autoSync: boolean;
  selected: string[];
  /** Every catalog pack's entries, catalog order: selected packs and `core` carry the planner's
   *  statuses, the rest `not_selected` / `left_installed`. */
  entries: DescribedEntry[];
  /** A sync or an update holds the mutex or waits for it. */
  syncInProgress: boolean;
  /** `outcome` is read back as a plain `string`, not the narrow `SyncReport["outcome"]` union —
   *  the persisted field is forward-compat (a future daemon's new outcome value must round-trip
   *  through an older one without a type mismatch). */
  lastSync?: { at: string; outcome: string };
  /** The state of each selected pack's prerequisites, by pack slug (from memory: see
   *  {@link ExtensionsService.describe}); a pack with none, or before this daemon process has run a pass, is absent. */
  prerequisites: Record<string, DescribedPrerequisite[]>;
}

export class ExtensionsService {
  private readonly home: string;
  private readonly config: PersistedConfig;
  private readonly logger: Logger;
  /** The seam installs run through: the injected one (tests), else this service's own
   *  {@link processes}. The update pipeline's `pi update --extensions` uses it too. */
  readonly installSpawn: InstallSpawn;
  /** The live install children of the default seam; {@link close} stops them. */
  private readonly processes: InstallProcesses;
  /** Where `setSelectedPacks` persists — defaults to `<home>/config.json`, mirroring bootstrap's
   *  own default, so tests that don't care about persistence never need to pass one. */
  private readonly configPath: string;
  // In-process mutex (concurrency-1 limiter): a sync requested while one runs waits for it, then
  // gets its own fresh run — never the same report, since config may have changed in between. An
  // update queues here too, so `syncInProgress` covers it.
  private readonly mutex = createLimiter(1);
  /** The daemon-wide lock every change to Pi's packages runs under, shared with `ResourceService`
   *  (taken inside {@link mutex}, never the other way round). */
  private readonly piPackagesLock: LimitFunction;
  /** Aborted by {@link close}: queued syncs reject and the running one stops after its package. */
  private readonly stopping = new AbortController();
  private readonly onChanged?: (reason: ExtensionPacksChangeReason) => void;
  private readonly python?: PythonPrerequisite;
  private readonly clock: Pick<Clock, "after">;
  /** Cancels the armed look at a busy host (L11); at most one is armed. */
  private cancelLook: (() => void) | undefined;

  constructor(deps: {
    home: string;
    config: PersistedConfig;
    logger: Logger;
    spawn?: InstallSpawn;
    configPath?: string;
    /** The daemon-wide Pi packages lock (`daemon/bootstrap.ts` passes the one it also gives
     *  `ResourceService`); omitted = a private one, for tests. */
    piPackagesLock?: LimitFunction;
    /** Called after a selection is persisted and after every sync or update ends (any trigger),
     *  outside the mutex so a re-list it prompts sees `syncInProgress` as it really is. The daemon
     *  wires it to the `extension_packs_changed` broadcast; a throw is logged, never propagated. */
    onChanged?: (reason: ExtensionPacksChangeReason) => void;
    /** The managed Python (features/managed-python.md): set up by each sync pass for a selected pack that lists
     *  the `python` prerequisite, removed by one where none does. Omitted = no prerequisites (the CLI, tests). */
    python?: PythonPrerequisite;
    /** The timer of the look at a busy host; default: an unref'd `setTimeout`. */
    clock?: Pick<Clock, "after">;
  }) {
    this.home = deps.home;
    this.config = deps.config;
    this.logger = deps.logger;
    this.onChanged = deps.onChanged;
    this.python = deps.python;
    this.clock = deps.clock ?? systemClock;
    this.processes = new InstallProcesses({ logger: deps.logger });
    this.installSpawn = deps.spawn ?? this.processes.spawn;
    this.configPath = deps.configPath ?? join(deps.home, "config.json");
    this.piPackagesLock = deps.piPackagesLock ?? createLimiter(1);
    // A change of the state or step, five at most per attempt (L12).
    this.python?.onChange(() => {
      if (!this.stopping.signal.aborted) this.notifyChanged("prerequisite");
    });
  }

  private notifyChanged(reason: ExtensionPacksChangeReason): void {
    try {
      this.onChanged?.(reason);
    } catch (err) {
      this.logger.warn(
        { err: (err as Error)?.message ?? String(err), reason },
        "extension_packs_changed broadcast failed",
      );
    }
  }

  /**
   * Runs one sync under the mutex: the packages step under the shared Pi packages lock, then the prerequisites step
   * outside it (so Skills and package changes are not held for an install). `dropped` is read only for
   * `selection` (from {@link setSelectedPacks}): those packs' entries that Pi Studio installed unchanged are
   * removed first, then the selected packs are installed. `bootstrap` and `manual` never remove.
   * Whatever the outcome (`noop` and `skipped` included), `onChanged("sync")` fires once the sync
   * has ended and released the mutex; a sync refused because the daemon is stopping does not.
   */
  async sync(reason: SyncReason, dropped: readonly string[] = []): Promise<SyncReport> {
    // A deselection stops an install in flight now: the pass that runs it holds the mutex for up to 20 minutes,
    // and this pass would wait behind it. That pass then removes whatever is left.
    if (
      reason === "selection" &&
      this.config.daemon.extensions.autoSync &&
      !this.wantsPython() &&
      !this.stopping.signal.aborted
    ) {
      void this.removePython();
    }
    try {
      return await this.mutex(async () => {
        const report = await this.piPackagesLock(() => this.runSync(reason, dropped));
        return this.runPrerequisites(reason, report);
      });
    } finally {
      if (!this.stopping.signal.aborted) this.notifyChanged("sync");
    }
  }

  /**
   * `extensions_update_request`: `pi update --extensions`, which updates every unpinned Pi package
   * on this daemon (the packs' and any other), queued behind a sync and behind every other change
   * to Pi's packages. A failure is an answer, never a throw; `onChanged("update")` fires once it
   * has ended, like a sync's.
   */
  async update(): Promise<ExtensionsUpdateResult> {
    try {
      return await this.mutex(() => this.piPackagesLock(() => this.runUpdate()));
    } finally {
      if (!this.stopping.signal.aborted) this.notifyChanged("update");
    }
  }

  private async runUpdate(): Promise<ExtensionsUpdateResult> {
    this.stopping.signal.throwIfAborted();
    const start = Date.now();
    try {
      await updateInstalledExtensions({
        config: this.config,
        spawn: this.installSpawn,
        timeoutMs: UPDATE_TIMEOUT_MS,
      });
      this.logger.info({ durationMs: Date.now() - start }, "updated installed Pi packages");
      return { ok: true };
    } catch (err) {
      const error = err instanceof Error ? err.message : String(err);
      this.logger.warn({ err: error }, "updating installed Pi packages failed");
      return { ok: false, error };
    }
  }

  /**
   * Stops for good (the daemon is shutting down): a sync still queued, or requested later, rejects;
   * the running one ends after the install in flight, whose child is killed (SIGTERM, then SIGKILL
   * after a grace) and which is not recorded as a failure. A running uv group of the managed Python is
   * stopped too: its attempt reads `interrupted` at the next start. Resolves once no sync is running.
   */
  async close(): Promise<void> {
    this.stopping.abort(shuttingDownError());
    this.cancelLook?.();
    this.cancelLook = undefined;
    await Promise.all([this.processes.stop(), this.python?.stop(), this.mutex(() => undefined)]);
  }

  /**
   * Updates the service's own selection view *and* persists it, in that order — an
   * in-memory-correct daemon must survive a disk write failure (logged, never thrown; the running
   * daemon keeps serving the new selection even if the write failed). `core` is never stored (it
   * is implicit); dedupes and preserves caller order otherwise.
   *
   * Resolves to the packs this call dropped (`previous − packs − core`): what the caller hands to
   * `sync("selection", dropped)`, the only trigger that removes anything. Unknown slugs a stale
   * config held are in it too; they have no entries, so nothing comes of them.
   *
   * The one exception is a `config.json` that cannot be read ({@link ConfigUnreadableError}): it is
   * not written over, the previous selection is restored and the error is thrown, so the caller can
   * tell the user the choice was not kept.
   */
  async setSelectedPacks(packs: readonly string[]): Promise<string[]> {
    const deduped = [...new Set(packs.filter((p) => p !== "core"))];
    const previous = this.config.daemon.extensions.packs;
    this.config.daemon.extensions.packs = deduped;
    try {
      await persistExtensionPacks(this.configPath, deduped);
    } catch (err) {
      if (err instanceof ConfigUnreadableError) {
        this.config.daemon.extensions.packs = previous;
        throw err;
      }
      this.logger.error(
        { err: (err as Error)?.message ?? String(err) },
        "failed to persist extension pack selection to config.json",
      );
    }
    this.notifyChanged("selection");
    return [...new Set(previous)].filter((slug) => slug !== "core" && !deduped.includes(slug));
  }

  /** Dry-run: the same planner, no writes. One code path for "what we'd do" and "what we
   *  report" — this must never drift from `sync()`'s own plan computation. */
  async describe(): Promise<ExtensionsDescribe> {
    const piHomeKey = effectivePiHomeKey(this.config);
    const [state, settings] = await Promise.all([
      loadExtensionsState(this.home),
      readPiSettingsPackages(piHomeKey),
    ]);
    const piHomeState: PiHomeState | "unreadable" =
      state === "unreadable" ? "unreadable" : (state.piHomes[piHomeKey] ?? emptyPiHomeState());
    const packs = this.config.daemon.extensions.packs;
    const { entries } = planSync({
      catalog: CURATED_PACKS,
      packs,
      state: piHomeState,
      settingsPackages: settings.packages,
    });
    const unselected = describeUnselected({
      catalog: CURATED_PACKS,
      packs,
      settingsPackages: settings.packages,
    });
    const order = Object.keys(CURATED_PACKS);
    const all = [...entries, ...unselected].toSorted(
      (a, b) => order.indexOf(a.pack) - order.indexOf(b.pack),
    );
    return {
      autoSync: this.config.daemon.extensions.autoSync,
      selected: [...packs],
      entries: attachLastErrors(all, piHomeState),
      syncInProgress: this.mutex.activeCount > 0 || this.mutex.pendingCount > 0,
      lastSync: state === "unreadable" ? undefined : state.piHomes[piHomeKey]?.lastSync,
      prerequisites: this.describePrerequisites(packs),
    };
  }

  /** What the selected packs' prerequisites are in, from memory (`status()`): a list request starts no process and
   *  reads no file (L2). Nothing before the first pass of this daemon process has run. */
  private describePrerequisites(packs: readonly string[]): Record<string, DescribedPrerequisite[]> {
    const described: Record<string, DescribedPrerequisite[]> = {};
    const status = this.python?.status() ?? null;
    if (status === null) return described;
    for (const slug of packs) {
      if (prerequisitesOf(CURATED_PACKS, slug).includes("python")) {
        described[slug] = [{ id: "python", status }];
      }
    }
    return described;
  }

  /** Whether a selected pack lists the `python` prerequisite. */
  private wantsPython(): boolean {
    return this.config.daemon.extensions.packs.some((slug) =>
      prerequisitesOf(CURATED_PACKS, slug).includes("python"),
    );
  }

  /**
   * The prerequisites step of a pass (P2): `ensure(reason)` when a selected pack lists `python`, `remove()` when
   * none does. `null` when nothing was asked of the Python: no managed Python (the CLI, tests), the daemon is
   * stopping, `autoSync` is off for an automatic pass, or the pack is not selected. A pass supersedes the pending
   * look at a busy host. Never throws: a removal that fails is logged, and P10 keeps it from failing the pack.
   * `looksDone` counts the looks at a busy host that came before this pass (L11).
   */
  private async syncPython(reason: SyncReason, looksDone = 0): Promise<PythonStatus | null> {
    const python = this.python;
    if (python === undefined || this.stopping.signal.aborted) return null;
    if (!this.config.daemon.extensions.autoSync && reason !== "manual") return null;
    this.cancelLook?.();
    this.cancelLook = undefined;
    if (!this.wantsPython()) {
      await this.removePython();
      return null;
    }
    const status = await python.ensure(reason);
    if (reason === "bootstrap" && status.state === "failed" && status.reason === "host_busy") {
      this.armLook(looksDone);
    }
    return status;
  }

  /** D7: `python/` is removed whole, a running install stopped first. A failure is logged and never fails the pass. */
  private async removePython(): Promise<void> {
    try {
      await this.python?.remove();
    } catch (err) {
      this.logger.warn(
        { err: (err as Error)?.message ?? String(err) },
        "removing the managed Python failed",
      );
    }
  }

  /** The step after the packages step: the report names the prerequisite's state and keeps its own `outcome`. */
  private async runPrerequisites(reason: SyncReason, report: SyncReport): Promise<SyncReport> {
    const status = await this.syncPython(reason);
    if (status === null) return report;
    return {
      ...report,
      prerequisites: [
        {
          id: "python",
          state: status.state,
          ...(status.state === "failed" ? { reason: status.reason } : {}),
        },
      ],
    };
  }

  /** L11: one timer, {@link HOST_BUSY_LOOK_MS} from now, for the next look at a host that was busy; none once
   *  `looksDone` reaches {@link HOST_BUSY_LOOKS} (manual only from then on). */
  private armLook(looksDone: number): void {
    if (looksDone >= HOST_BUSY_LOOKS) return;
    this.cancelLook = this.clock.after(HOST_BUSY_LOOK_MS, () => {
      this.cancelLook = undefined;
      void this.look(looksDone + 1);
    });
  }

  /** One look at a busy host: a `bootstrap` pass of the prerequisites step alone, queued like a sync (no packages
   *  are touched). Its own broadcast follows the mutex, so a re-list sees the true `syncInProgress`. */
  private async look(looks: number): Promise<void> {
    await this.mutex(() => this.syncPython("bootstrap", looks));
    if (!this.stopping.signal.aborted) this.notifyChanged("prerequisite");
  }

  /** Persists only the `{ at, outcome }` summary (never the full report) so a freshly-booted
   *  daemon that hasn't synced yet can still report the previous run via `describe()`. Re-reads
   *  state first so this never clobbers what `executePlan` just wrote per-action; silently no-ops
   *  if the state file is unreadable (never rewrite a corrupt file, even for this). */
  private async recordLastSync(
    piHomeKey: string,
    summary: { at: string; outcome: SyncReport["outcome"] },
  ): Promise<void> {
    const loaded = await loadExtensionsState(this.home);
    if (loaded === "unreadable") return;
    const slice = loaded.piHomes[piHomeKey] ?? emptyPiHomeState();
    slice.lastSync = summary;
    loaded.piHomes[piHomeKey] = slice;
    await saveExtensionsState(this.home, loaded);
  }

  private async runSync(reason: SyncReason, dropped: readonly string[]): Promise<SyncReport> {
    this.stopping.signal.throwIfAborted();
    // `autoSync: false` gates bootstrap/selection entirely — Pi-Studio never touches pi's settings.
    // `manual` is the deliberate escape hatch (`extensions sync` must work even with the switch
    // off); no plan is even computed here, so no lastSync write either — nothing was attempted.
    if (!this.config.daemon.extensions.autoSync && reason !== "manual") {
      this.logger.debug(
        { reason },
        "extensions sync skipped — daemon.extensions.autoSync is false",
      );
      return { at: new Date().toISOString(), outcome: "noop", installed: [], failures: [] };
    }

    const piHomeKey = effectivePiHomeKey(this.config);
    const settings = await readPiSettingsPackages(piHomeKey);
    if (!settings.ok) {
      this.logger.warn(
        { piHomeKey },
        "settings.json is malformed — extensions sync skipped for this pi-home",
      );
      const report: SyncReport = {
        at: new Date().toISOString(),
        outcome: "skipped",
        installed: [],
        failures: [],
      };
      await this.recordLastSync(piHomeKey, { at: report.at, outcome: report.outcome });
      return report;
    }

    const state = await loadExtensionsState(this.home);
    if (state === "unreadable") {
      this.logger.error(
        { piHomeKey },
        "extensions-state.json is unreadable — extensions sync skipped",
      );
      // Never rewrite the corrupt file — not even to record this attempt as lastSync.
      return { at: new Date().toISOString(), outcome: "skipped", installed: [], failures: [] };
    }

    const packs = this.config.daemon.extensions.packs;
    const { unknownSlugs } = selectEntries(CURATED_PACKS, packs);
    if (unknownSlugs.length > 0) {
      this.logger.warn({ unknownSlugs }, "ignoring unknown extension pack slug(s) in config");
    }

    const piHomeState = state.piHomes[piHomeKey] ?? emptyPiHomeState();
    const plan = planSync({
      catalog: CURATED_PACKS,
      packs,
      state: piHomeState,
      settingsPackages: settings.packages,
    });

    // Only an explicit selection removes anything, and only the packs it dropped that are not
    // selected again by a later request that queued behind this one.
    const removals =
      reason === "selection"
        ? planRemovals({
            catalog: CURATED_PACKS,
            dropped: dropped.filter((slug) => !packs.includes(slug)),
            state: piHomeState,
            settingsPackages: settings.packages,
          })
        : undefined;

    const report = await executePlan(plan, {
      home: this.home,
      piHomeKey,
      config: this.config,
      spawn: this.installSpawn,
      signal: this.stopping.signal,
      logger: this.logger,
      removals,
    });

    const installFailures = report.failures.filter((f) => f.action === "install");
    if (plan.actions.length > 0) {
      const failedSources = installFailures.map((f) => f.source).join(", ");
      const summary =
        `installed ${report.installed.length} of ${plan.actions.length} recommended extensions ` +
        `into ${piHomeKey}; ${installFailures.length} failed` +
        (installFailures.length > 0 ? `: ${failedSources} (will retry on next start)` : "") +
        " — disable via daemon.extensions.autoSync=false / PI_STUDIO_EXTENSIONS_AUTOSYNC=false";
      if (installFailures.length > 0) this.logger.warn(summary);
      else this.logger.info(summary);
    }
    if (removals && removals.removals.length > 0) {
      const removeFailures = report.failures.filter((f) => f.action === "remove");
      const summary =
        `removed ${report.removed?.length ?? 0} of ${removals.removals.length} extensions of ` +
        `deselected packs from ${piHomeKey}; ${removeFailures.length} failed` +
        (removeFailures.length > 0 ? `: ${removeFailures.map((f) => f.source).join(", ")}` : "");
      if (removeFailures.length > 0) this.logger.warn(summary);
      else this.logger.info(summary);
    }

    await this.recordLastSync(piHomeKey, { at: report.at, outcome: report.outcome });
    return report;
  }
}

function emptyPiHomeState(): PiHomeState {
  return { offered: {}, failures: {} };
}
