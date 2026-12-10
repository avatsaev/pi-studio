# Feature — A managed Python for the Science pack (numpy, pandas, Matplotlib)

> **Status: built 2026-12-10 in sprints 181–182; live check `packages/server/docs/managed-python-live-results.md`
> (Linux containers; macOS and an NFS home not run).**
> Part of: [../MAIN-SCOPE.md](../MAIN-SCOPE.md)
> Dependencies: [extension-packs-settings.md](extension-packs-settings.md) (the catalog, the selection, the sync
> pass, the list answer, `extension_packs_changed`, the Settings → Extensions panel),
> [preinstalled-extensions.md](preinstalled-extensions.md) (the sync at start, `autoSync`),
> [desktop-onboarding.md](desktop-onboarding.md) (the "Scientist" choice),
> [../architecture/persistence.md](../architecture/persistence.md),
> [timeline-figures.md](timeline-figures.md) (shows the plots; independent of this feature).

## Purpose

The Science pack's plotting skill (`plot-standards`) needs a Python with numpy, pandas and Matplotlib. pi-molagent
installs nothing: it uses `binaries.python` from its configuration, else `python3` on `PATH`, and its doctor
tells the user to run `conda install` or `pip install`. The daemon's pack sync only runs `pi install`. So on a
machine whose Python lacks Matplotlib the skill is blocked until the user works in a terminal, and on current
Debian, Ubuntu and Homebrew `pip install` into the system Python is refused (PEP 668).

With this feature, selecting the Science pack is enough: where the host's Python lacks the three packages, the
daemon installs its own Python environment under `$PI_STUDIO_HOME` with [uv](https://docs.astral.sh/uv/), in the
background, and tells the pack where it is. A host whose Python already has them is left alone.

The daemon often runs on a machine the user shares with others (an SSH host, a cluster's login node). Every path
of this feature, the failing ones first of all, is bounded so that it cannot load that machine: § Load safety.

**Out of scope:** RDKit (D8), conda-only software and compiled chemistry tools (Open Babel, LAMMPS, VMD,
Gaussian), a package list the user can edit, installing packages on request, Windows, Alpine and other musl
hosts, an offline bundle or a package mirror setting, the Python that user terminals see, a Python for the Coding
persona.

## Decisions

### Owner, 2026-12-10

| # | Decision |
|---|---|
| D1 | The Science pack brings its Python: the user never runs an install command |
| D2 | Probe first. A host Python that has numpy, pandas and Matplotlib is used as it is; nothing is downloaded |
| D3 | Otherwise the daemon installs an environment it owns, with `uv`, from pinned versions |
| D4 | The install is automatic and in the background; choosing the pack is the consent. Its progress shows on the Science row |
| D5 | Existing Science users get it on the first start of the updated daemon, through the same path as new ones |
| D6 | A Python the user set by hand (`binaries.python` in pi-molagent's configuration) always wins |
| D7 | Deselecting the pack removes the environment |
| D8 | RDKit is not in the set. One skill uses it (`forcefield-opls`), which also needs LigParGen, BOSS and VMD and finds RDKit in LigParGen's conda environment; its wheel is 23 to 28 MB, and 2026.9.3 has none for Python 3.13 on Intel Macs |
| D9 | A failure must never load the user's server. The model-list spawn storm on a shared login node (pull request 83, 2026-12-09: 39 Pi processes starting at once on 4 cores, the node out of memory, the daemon stalled for 24 minutes) is the case to rule out by design |

### Proposed here

| # | Topic | Decision | Reason |
|---|---|---|---|
| P1 | How a pack asks for it | A catalog pack lists prerequisites by id; `science` lists `python`. The daemon knows what `python` means | The catalog stays data; a second pack that plots can list it too |
| P2 | When it runs | In a sync pass (start, selection change, manual sync), after the packages step, outside the shared Pi packages lock; the sync's answer waits for it | pi-molagent probes its tools once per session start, so the onboarding's science step must start after Python is there. The lock stays free for Skills and package changes |
| P3 | The probe | `python3` on the daemon's `PATH`, one process that locates the three packages without importing them, 10 s limit, once per daemon process. "Could not tell" installs nothing | Importing Matplotlib and pandas reads thousands of files, slow on network storage; a slow answer must not be read as "missing" and start a 100 MB install |
| P4 | Layout | Versioned environments and a `current` link switched by rename, like `bin/` | A daemon release that changes the pinned set builds beside the old one; running scripts keep their interpreter until the switch |
| P5 | The hand-off | `PI_STUDIO_PYTHON`, a fixed path, set for every Pi process whether or not the environment exists | A Pi process started during the install sees it once the link appears. No `PATH` change, which would hide a user's conda Python |
| P6 | Pinned set | `uv`'s version and per-target SHA-256, the Python version, and a hash-locked requirements file for the four targets, all committed | Reproducible; a changed download is refused |
| P7 | Platform floor | Linux needs glibc 2.28 (the current numpy, pandas and Pillow wheels); below it the state is `failed` with `unsupported_platform` before anything is downloaded | Seen on PyPI on 2026-12-10 (§ Sizes and floors). The daemon itself runs on 2.17 |
| P8 | Docker | The same path at run time; the image is unchanged | Baking it in would add its size to every image, Science or not. The environment lands in the `PI_STUDIO_HOME` volume |
| P9 | Off switch | `daemon.python.managed` (default `true`), env `PI_STUDIO_MANAGED_PYTHON` | Clusters and shared machines where nothing may be downloaded |
| P10 | A failed install | Never fails the pack: the packages stay installed, the prerequisite shows `failed` with the reason and a command to run by hand. Whether it is tried again is § Retries: only a network failure is, three times at most | Molecular skills do not need plots; a failure that repeats must not repeat its load |
| P11 | Wire | Optional `prerequisites` on a pack in the list answer; `extension_packs_changed` with the new `reason` value `prerequisite`. No feature flag | Additive; `reason` is already a plain string |
| P12 | An environment, once ready, stays | It is not removed when the host's Python later gains the packages; only deselecting the pack or a new pinned set replaces it | A host Python that comes and goes (`module load`) would otherwise remove and download the environment again and again |
| P13 | Unattended installs yield | An install started by a daemon start waits while the host is busy (§ Limits); one the user asked for (selection, **Try again**) does not | At a daemon start nobody is waiting; on a shared host the other users come first |

## Public contract

### Catalog and state

```
CuratedPack (curated-packs.ts)   prerequisites?: readonly ("python")[]        // science: ["python"]

Prerequisite state (one of):
  { state: "host",       path }                         // the host's python3 passed the probe
  { state: "installing", step }                         // step: "tool" | "python" | "packages"
  { state: "ready",      path, pythonVersion, setId }   // the managed environment
  { state: "failed",     reason, message, command, retryAt? }   // command: what to run by hand
  { state: "off" }                                      // daemon.python.managed is false
```

`reason` (plain strings on the wire):

| Reason | Meaning |
|---|---|
| `offline` | A download could not start or finish |
| `interrupted` | An attempt began and left no result (the daemon or the host went down) |
| `install_failed` | uv exited non-zero; `message` is the redacted tail of its output |
| `no_space` | Under 1 GiB free, or uv reported a full disk or a quota |
| `checksum_mismatch` | A download did not match its pinned hash |
| `unsupported_platform` | Not one of the four targets, or glibc below 2.28 |
| `probe_failed` | The host's `python3` did not answer in 10 s, or crashed |
| `host_busy` | The host was busy at a daemon start (§ Limits) |

### Wire (additive)

| Member | Change |
|---|---|
| `extensionPackInfoSchema` | `prerequisites?: { id: string, title: string, state: string, … }[]` (`.passthrough()`), present only on a selected pack that has any |
| `extension_packs_changed` | `reason: "prerequisite"` on a change of a prerequisite's state or step: five at most per attempt |
| Sync report | `prerequisites?: { id, state, reason? }[]`; the report's `outcome` is unchanged by them (P10) |

### Daemon

| Site | Change |
|---|---|
| `python/managed-python.ts` (new) | `ensure(reason)` (single flight), `remove()`, `status()` (memory only); injected download, spawn, clock and host figures for tests |
| `python/python-set.ts` (new) + `python/requirements.lock` | The pinned set: uv version and hashes, Python version, the lock file's text, and `setId`, a hash of all of it |
| `extensions/extensions-service.ts` | After the packages step of a sync pass: `ensure(reason)` when a selected pack lists `python`, `remove()` when none does. `describe()` adds `status()` and still starts no process |
| `daemon/bootstrap.ts` | The `prerequisite` broadcast does not call `modelCatalogue.invalidate()` (every `extension_packs_changed` does today, `bootstrap.ts:343`): Python does not change the model list, and a dropped catalogue is one more Pi process at the next request |
| Pi process environment (production bootstrap) | `PI_STUDIO_PYTHON=$PI_STUDIO_HOME/python/current/bin/python`, always |
| `daemon-config.ts` | `daemon.python.managed`, env overlay `PI_STUDIO_MANAGED_PYTHON` (`"false"`/`"0"` turn it off; env wins) |
| Shutdown (`daemon/shutdown.ts`) | A running uv process group is stopped with the daemon |
| Dev daemon | Never installs and reports no prerequisites |

### Workbench (Settings → Extensions)

The Science row gains one line under its packages:

| State | Line |
|---|---|
| `host` | "Python for plots: using `<path>`" |
| `installing` | "Python for plots: installing (step 2 of 3)" with the row's spinner |
| `ready` | "Python for plots: ready (Python `<version>`)" |
| `failed` | "Python for plots: not set up. `<message>`", the command with a copy button, and **Try again**; with `retryAt`, "Next automatic try: `<time>`" |
| `off` | "Python for plots: turned off on this daemon" |

On `extension_packs_changed` with `reason: "prerequisite"` the workbench re-lists the packs and nothing else
(`use-pi-packages.ts` refetches on every reason today and skips this one). **Try again** is a manual sync and is
disabled while one runs. The desktop onboarding's summary shows the same line under the pack's state; its "Retry
on a failed pack" also retries this.

### pi-molagent (separate repository, its own release)

- Resolving `python` (`lib/resolve_binary.sh`, `extension/env-check.ts`): `binaries.python` when the user set it,
  else `$PI_STUDIO_PYTHON` when that file is executable, else `python3` on `PATH`.
- The doctor's advice for a missing Python package names Settings → Extensions first when `PI_STUDIO_PYTHON` is
  set.
- With an older pack the variable is ignored and the pack behaves as today.

## Behavior & algorithms

```
ensure(reason):                    // bootstrap | selection | manual; one run at a time in the daemon
    if not managed (P9):                                          -> off
    if python/current points at envs/<setId> and envs/<setId>/.complete exists:
                                                                  -> ready        // two file reads, no process
    if python/install.lock names a live process:                  -> installing   // left by an earlier daemon
    if an attempt may not start now (§ Retries):                  -> the recorded failure   // no process, no download
    if this daemon process has no probe result, or reason is manual:
        probe python3 (§ The probe)
    probe found all three:                                        -> host
    probe could not tell:                                         -> failed probe_failed
    if Linux and glibc < 2.28, or not one of the four targets:    -> failed unsupported_platform
    if free space under PI_STUDIO_HOME < 1 GiB:                   -> failed no_space
    if reason is bootstrap and the host is busy (§ Limits):       -> failed host_busy

    write python/state.json { setId, attempts + 1, startedAt }    // before any download: a crash counts as an attempt
    take python/install.lock (this daemon's pid, uv's pid once it runs)
    step "tool":      download uv for this target into python/tmp, check its SHA-256, unpack to python/uv/<version>/
    step "python":    uv creates python/envs/<setId>/ with the pinned Python (kept in python/interpreters/)
    step "packages":  uv installs the locked requirements into it, hashes required, wheels only
    check:            the new interpreter imports the three packages (one process, 60 s)
    write envs/<setId>/.complete; switch python/current by rename; remove other envs/* and python/tmp
    record the result; release the lock                           -> ready

    on any failure:   stop uv's process group; remove envs/<setId> and python/tmp once
                      (a removal that fails is logged and not repeated); record the failure;
                      release the lock; an older current stays     -> failed <reason>
```

- **A ready environment is not checked by running it.** The link and the `.complete` file decide. An environment
  damaged by hand is repaired by **Try again**, which runs the import check and rebuilds on failure.
- **Selection.** `science` deselected: in the same sync pass, `python/` is removed whole. `autoSync` off: nothing
  runs at start or on a selection change; the row shows the last known state and **Try again**.
- **Daemon self-update.** A release with a new `setId` builds the new environment at its first sync pass and
  switches; until then `current` keeps the old one.
- **Existing Science users.** The first start of the updated daemon is a `bootstrap` pass: the probe, then, only
  where the packages are missing, one install under every limit below.

### The probe

One `python3` process that asks `importlib.util.find_spec` for `numpy`, `pandas` and `matplotlib` and prints the
three answers. It imports none of them. No `python3` on `PATH` is "missing" without starting a process. An exit
within 10 s with three answers is "found" or "missing"; anything else is "could not tell", and nothing is
installed on a guess. The result is kept for the life of the daemon process; only a manual sync asks again.

### Sizes and floors (seen 2026-12-10)

- uv 0.13.13: 14.8 to 19.1 MB per target archive. The Linux `musl` builds are statically linked and need no libc
  of their own ([uv platform policy](https://docs.astral.sh/uv/reference/policies/platforms/)).
- Wheels for CPython 3.13 on linux-x64: numpy 2.5.5 15 MB (`manylinux_2_27`), pandas 3.1.2 11.4 MB
  (`manylinux_2_24`), matplotlib 3.11.2 9.4 MB (`manylinux_2_17`), pillow 13.0.0 6.8 MB (`manylinux_2_27`),
  fonttools 6.4 MB, kiwisolver 1.4 MB, contourpy 0.4 MB (`manylinux_2_27`): about 52 MB with the small pure
  packages. arm64 wheels carry `manylinux_2_28`; macOS wheels `macosx_10_13` (x86-64) and `11_0` (arm64).
- The standalone Python uv installs needs glibc 2.17
  ([python-build-standalone](https://docs.astral.sh/python-build-standalone/running/)); its size and the size of
  the environment on disk were not measured.

## Load safety

What pull request 83 showed: a request that starts a process, sent several times by one client and retried on
failure, on a host that is slow (4 cores, network storage), piles up until the host has no memory left; and the
daemon's own timers did not fire while it was stalled. The rules below hold on every path.

### Limits

| # | Rule | How |
|---|---|---|
| L1 | One install at a time, ever | Single flight inside the daemon; `python/install.lock` (pids) across daemon restarts: a live install is reported as `installing`, never joined by a second |
| L2 | No request starts work | `extension_packs_list_request` and `status()` read memory and two small files. Only a sync pass calls `ensure()`, and a pass that may not attempt (§ Retries) starts nothing |
| L3 | Nothing is compiled on the host | `UV_NO_BUILD=1`: a wheel that is missing is `install_failed` at once, never a build of numpy |
| L4 | Little parallelism | `UV_CONCURRENT_DOWNLOADS=2`, `UV_CONCURRENT_INSTALLS=1`, `UV_CONCURRENT_BUILDS=1` |
| L5 | Lowest CPU priority | The uv process is set to niceness 19 when it starts; its children inherit it |
| L6 | Bounded network waits | `UV_HTTP_TIMEOUT=30`, `UV_HTTP_RETRIES=2`. The daemon's own download of uv: one attempt, streamed to disk, 5 minutes |
| L7 | Bounded time | 10 minutes per step, 20 in all; then SIGTERM to uv's process group and SIGKILL 5 s later. uv's own timeouts (L6) end a stuck download even when the daemon's timers do not fire |
| L8 | Files stay in `python/` | `UV_CACHE_DIR`, `UV_PYTHON_INSTALL_DIR` and `TMPDIR` point inside it: not `/tmp` (memory on many hosts), not `~/.cache`. No bytecode is compiled |
| L9 | The user's uv settings do not apply | `UV_NO_CONFIG=1`, `UV_MANAGED_PYTHON=1`, `UV_REQUIRE_HASHES=1`, `UV_NO_PROGRESS=1`; proxy variables of the daemon's environment do apply |
| L10 | Bounded memory in the daemon | uv's output is kept to its last 64 KiB |
| L11 | A start does not add to a busy host (P13) | A `bootstrap` attempt does not begin while the 1-minute load average is above the number of CPUs or available memory is under 1 GiB: `host_busy`, looked at again by one timer every 10 minutes, six times, then manual only. It is not counted as an attempt |
| L12 | Few broadcasts | Five at most per attempt (three steps, the result, one spare); none of them drops the model catalogue |
| L13 | No flapping | P12: no path removes and reinstalls a ready environment by itself |

### Retries

An attempt is one run that reached the first download. `python/state.json` counts attempts per pinned set and is
written before the download begins.

| Last result | Automatic passes (`bootstrap`, `selection`) |
|---|---|
| `offline`, `interrupted` | Three attempts at most per pinned set: the second no sooner than 1 hour after the first, the third no sooner than 24 hours after the second. After that, manual only |
| `install_failed`, `no_space`, `checksum_mismatch` | No automatic attempt. Manual only |
| `unsupported_platform` | Never attempted |
| `probe_failed` | The probe runs again at the next daemon start |
| `host_busy` | L11 |

- No attempt of any kind starts within 10 minutes of the previous attempt's start, except a manual one, which
  may start 60 s after the previous attempt ended. This also bounds a client that toggles the pack in a loop.
- A daemon that restarts in a loop therefore downloads at most three times; so does one whose install is what
  brings it down.
- A new pinned set (a daemon update) starts its own count.

## Data & persistence touchpoints

```
$PI_STUDIO_HOME/python/
  uv/<version>/uv          the pinned uv
  interpreters/            the Python uv downloaded
  envs/<setId>/            one environment per pinned set (bin/python, the packages, .complete)
  current                  symbolic link to the environment in use (switched by rename)
  state.json               attempts and the last result per pinned set (§ Retries); unreadable: set aside, read as "no attempts"
  install.lock             the pids of a running install; removed when it ends, ignored when no such process lives
  tmp/                     downloads and uv's cache while an install runs; removed after it
```

- Nothing is written on a host whose Python passes the probe.
- `installing` is never persisted; after a restart the state comes from the files above.
- `config.json`: `daemon.python.managed`.
- Root `AGENTS.md` (§ Persistence layout, § Daemon configuration), `packages/server/AGENTS.md`, `README.md` and
  the Fern daemon-config page gain these entries when this ships.

## Error handling & edge cases

| Condition | Expected behavior |
|---|---|
| Host `python3` has the three packages | `host`; nothing downloaded, nothing written |
| No `python3` at all | The managed environment is installed (uv brings its own Python) |
| The host's `python3` takes over 10 s to answer (cold network storage) | `probe_failed`; nothing installed; asked again at the next start |
| The user set `binaries.python` to a Python the daemon's `PATH` does not have | The pack uses it (D6). The daemon cannot see it, so an unused environment may be installed; P9 turns that off |
| Host Python has RDKit but no Matplotlib | The managed environment wins in the pack's order and has no RDKit: the user sets `binaries.python`, or installs Matplotlib into the host Python and deselects and reselects the pack |
| No network (a cluster without outbound access) | `offline` after about two minutes; three attempts in all, then nothing until **Try again** |
| The download does not match its hash | `checksum_mismatch`; nothing is unpacked or run; manual only |
| A wheel is missing for this host | `install_failed` in seconds; nothing is compiled; manual only |
| glibc below 2.28, musl, Windows | `unsupported_platform`, before any download |
| Under 1 GiB free, or the home folder's quota is reached during the install | `no_space`; the partial environment is removed once; manual only |
| The daemon stops during an install | uv is stopped; the next pass finds an attempt without a result: `interrupted`, under § Retries |
| The daemon is killed during an install and uv lives on | The next daemon reports `installing` from the lock and starts nothing; when uv ends with no daemon to record it, a later pass reads `interrupted` |
| The daemon restarts every few seconds | One attempt, then the 1-hour and 24-hour waits; three downloads at most |
| Several clients open Settings → Extensions during an install | Each list request reads memory; no process |
| Several sync requests queue behind a failing install | The first attempts; the others answer with its recorded failure |
| A client toggles the Science pack in a loop | One attempt per 10 minutes at most; each deselection removes the folder |
| A daemon start on a busy shared host | `host_busy`; the install waits, up to an hour, then needs **Try again** |
| A Pi process started before the environment was ready | Its `PI_STUDIO_PYTHON` names the link, so scripts resolve it once it exists; pi-molagent's own readiness list is from session start and updates on the next session |
| Two daemons with one `PI_STUDIO_HOME` | Not supported (as for every other file there); the lock still keeps them from installing at once |
| SSH daemon on a cluster login node | The environment is in the home folder, which compute nodes usually share; a node without that folder falls back to `python3` |
| The Science pack is selected with `autoSync` off | Nothing is installed until a manual sync |
| A manual sync while an install runs | Waits for the running one; one result |
| The environment is damaged by hand | Not noticed by itself; **Try again** checks and rebuilds it |

## Dependencies on other specs

- [extension-packs-settings.md](extension-packs-settings.md): this adds a step to its sync pass, a member to its
  pack rows and a `reason` to its broadcast; removal on deselection follows its rule.
- [desktop-onboarding.md](desktop-onboarding.md) O12 and P6: the "Scientist" sync request now also covers
  Python; the SDK's 15-minute sync limit holds for it (L7: 20 minutes in the worst case, in which the client's
  request ends first and the row shows the result).
- [self-update.md](self-update.md) (the single binary's update): the download-and-check pattern (HTTPS plus a
  pinned SHA-256) is the same.
- `packages/server/AGENTS.md` § Model discovery (pull request 83): the catalogue that L12 must not drop, and the
  rules this spec follows (one process at a time, an answer per input, a wait after a failure).

## Acceptance criteria

- [ ] Given a host whose `python3` has the three packages, when Science is selected, then the state is `host`
      and `$PI_STUDIO_HOME/python/` does not exist.
- [ ] Given a host with no Python, when Science is selected, then within the sync request the state goes
      `installing` (three steps, each broadcast) to `ready`, and `$PI_STUDIO_PYTHON -c "import numpy, pandas,
      matplotlib"` exits 0.
- [ ] Given a `ready` environment, when the daemon restarts, then no process is started for Python and the state
      is `ready`.
- [ ] Given Science is deselected, then `python/` is gone after the pass.
- [ ] Given no network, then `offline`, the pack's packages are installed, the report's `outcome` is what it
      would be without Python; ten daemon restarts within the hour start no second download; **Try again** with
      a network succeeds.
- [ ] Given a failing install and five queued sync requests, then uv ran once.
- [ ] Given the daemon is killed with SIGKILL during the packages step, then the next start either reports
      `installing` (uv alive) or `interrupted`, and never runs two uv processes.
- [ ] Given a `python3` that sleeps for 30 s, then `probe_failed` after 10 s and no download.
- [ ] Given a uv archive whose hash differs, then nothing from it is executed and no automatic attempt follows.
- [ ] Given a requirements lock naming a package with no wheel, then `install_failed` and no compiler ran.
- [ ] Given glibc 2.17, then `unsupported_platform` with no download attempted.
- [ ] Given `PI_STUDIO_MANAGED_PYTHON=false`, then `off` and nothing is downloaded.
- [ ] Given a daemon start with a load average above the CPU count, then `host_busy` and no download until the
      load falls or **Try again**.
- [ ] Given an install in progress and 20 list requests, then no process other than uv was started, and no
      sessionless Pi process either (the model catalogue kept its answer).
- [ ] The uv process ran at niceness 19 with the variables of L3, L4, L6, L8 and L9 (asserted on the spawn).
- [ ] Given a daemon whose pinned set changed, then the new environment is built beside the old one and
      `current` switches only after its import check passes.
- [ ] Given an existing Science install updated to this daemon, then the first start runs the same path with no
      action by the user.
- [ ] Every Pi process started by the production daemon has `PI_STUDIO_PYTHON`.
- [ ] Settings → Extensions shows each of the five states; a second client sees the changes without reloading.
- [ ] Live check in containers (a Debian 12 image without Python, one with a complete Python, a CentOS 7 image,
      one without a network, one limited to 1 CPU and 1 GiB with its home folder on NFS), and on macOS; results
      in `packages/server/docs/managed-python-live-results.md` with the download and disk sizes, the install
      time, uv's peak memory and its process count.
- [ ] With pi-molagent's change: `plot-standards` builds a figure on a host with no Python of its own.

## Test plan

- Unit (`managed-python.test.ts`, injected download, spawn, clock and host figures): each branch of `ensure()`;
  the retry table row by row, with restarts between attempts; the attempt recorded before the download; the
  lock with a live and a dead pid; the 10-minute and 60-second floors; `host_busy` and its six looks; the hash
  check; the switch by rename; one cleanup after a failure; single flight; `remove()`.
- Unit: the probe's three answers (found, missing, could not tell); the spawn's environment and priority; the
  pinned set (every target has a uv hash; the lock file names the three packages and carries hashes); the config
  overlay; `describe()` starting nothing; the sync report's `outcome` rule; the `prerequisite` broadcast leaving
  the model catalogue alone.
- Workbench (pure): the row line per state; no package refetch on `reason: "prerequisite"`.
- Live: the container script above (`scripts/managed-python-check/`, a local file server for the offline and
  bad-hash cases); never run against the developer's own `PI_STUDIO_HOME`.

## TODO(verify)

- ~~The static uv build finds and runs a glibc Python and glibc wheels on a glibc host.~~ Seen 2026-12-10: the musl
  uv built a working environment on Debian 12 and on this Linux host.
- The uv variables of L3 to L9 are listed on uv's environment reference (seen 2026-12-10); that each does what
  its row says with the pinned uv, in particular `UV_NO_BUILD` with a hash-required install from a lock covering
  four targets, and `TMPDIR` for uv's downloads.
- ~~uv's peak memory and thread count on 1 CPU.~~ 53.4 MiB and 8 threads (1 CPU, 1 GiB container); two uv
  processes in sequence, never two at once.
- ~~Niceness reaches the processes uv starts later.~~ Yes: uv and its interpreter children ran at 19.
- ~~The number of files.~~ 9,594 (about 10,200 after the first import).
- ~~uv's macOS floor.~~ macOS 13, the same as Bun's; nothing extra for the daemon's macOS targets.
- ~~Whether the environment survives the removal of uv's cache.~~ Yes (copies); the cache under `tmp/` is removed.
- ~~The sizes and the install time.~~ 106 MiB downloaded, 310–346 MiB on disk, 2–6 s of install steps on a fast
  link (a floor; seen up to 5.6 s on 1 CPU).
- Whether the binary daemon's update path and the npm path both leave `python/` alone (expected: neither
  touches it).
- pi-molagent: `env-check.ts` probes packages "one python process per interpreter"; that the new order reaches
  both it and `resolve_binary.sh`.
- Matplotlib's first import builds a font cache in the user's home folder (seconds); whether to do it at install
  time.
