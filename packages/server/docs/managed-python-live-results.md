# Managed Python — live results

What the live checks proved: `scripts/managed-python-check/` (the single binary in containers; recipe and flags in its
README). Spec: `swe/features/managed-python.md` § Acceptance criteria, § Load safety and § TODO(verify).
Each run is dated; the newest is first.

## 2026-12-10 — sprint 182 task 003 (live check)

Binary `dist-binary/pi-studio-0.3.22-linux-x64` (built from `5915179d`, with `python-set/requirements.lock`), pinned set
`f002756d60a2746f` (uv 0.13.13, CPython 3.13.18, numpy 2.5.5, pandas 3.1.2, matplotlib 3.11.2). Every daemon ran in a
container with a throwaway `PI_STUDIO_HOME` under `/tmp` (tmpfs), a port in 6801–6899, as the host user; the owner's
daemon and `~/.pi-studio` were not touched. Images: `debian:bookworm-slim` plus `git` and `ca-certificates`,
the same plus `python3 python3-numpy python3-pandas python3-matplotlib`, and `centos:7`.

**The network.** github.com, pypi.org and files.pythonhosted.org were pointed (`--add-host`) at a proxy
(`scripts/managed-python-check/mitm.mjs`) that forwards to the real hosts, trusts nothing but its throwaway CA
(`SSL_CERT_FILE` for uv, `NODE_EXTRA_CA_CERTS` for the daemon) and counts every request and byte. The daemon and uv are
the unmodified ones; no production seam was added or needed. Because the link here is fast (the proxy cache was warm
after the first run), **install times are the floor, not a home connection's**.

### Per-case outcome

| Case | Outcome | Numbers |
|---|---|---|
| Debian 12, no Python | **seen, pass** | ready; `import numpy, pandas, matplotlib` exits 0 (2.5.5 / 3.1.2 / 3.11.2). Whole sync request 7.4 s, of which the three steps 3.0 s (first run; 1.9 s on the second). A second client saw `installing/tool → installing/python → installing/packages → ready`; 4 `prerequisite` broadcasts (limit 5); the report names the prerequisite |
| Host Python complete (numpy, pandas, Matplotlib) | **seen, pass** | `host` `/usr/bin/python3`; `python/` never created; 0 requests to the proxy; no uv; same after a restart |
| CentOS 7 (glibc 2.17) | **seen, pass** | the binary runs (`--version`, daemon, list); `failed:unsupported_platform` ("needs glibc 2.28 or newer; this machine has 2.17"), command `python3 -m pip install numpy pandas matplotlib`; 0 requests; no `python/`; same after a restart |
| No network (`--network none`) | **seen, pass** | `failed:offline` ("Could not download uv … getaddrinfo EAI_AGAIN github.com") in 6.0 s with `retryAt` 1 h later; `python/` holds only `state.json` (no envs, no tmp); the report's `outcome` is `failed` with and without Python (the pack's packages fail offline too); ten restarts → still 1 attempt, 0 uv processes |
| Off switch `PI_STUDIO_MANAGED_PYTHON=false` | **seen, pass** | `off`; 0 requests; no `python/` (also the `--network none` twin of the offline case) |
| Ten restarts in an hour → one download | **seen, pass** | no network: 10 restarts, `state.json` attempts = 1. Network cut with `docker network disconnect` (download timed out after 60 s → `offline`): 10 restarts, attempts = 1, 0 uv requests; reconnect, **Try again** after the 60 s floor → `ready`, exactly 1 uv request in all. uv answering 404 / every request 503: 1 uv request, none after 3 restarts |
| uv archive with a wrong hash | **seen, pass** | one byte flipped (`bad-hash`) and a non-archive body: `checksum_mismatch` with both hashes in the message; `python/uv`, `envs`, `tmp` empty; no uv process; no `retryAt`; 1 request, none after 3 restarts; **Try again** with the real archive → `ready` |
| Package with no wheel | **seen, pass** | numpy's index page served without wheels: `install_failed` after 3.7 s ("numpy==2.5.5 has no usable wheels … building from source is disabled (`--no-build`)"); no compiler, `setup.py` or `meson` process sampled; envs and tmp removed; no retry after 3 restarts |
| Probe that sleeps 30 s | **seen, pass** | fake `python3` first on `PATH`: `probe_failed` ("did not answer in 10 seconds"), the sync answered after 13.1 s including the packages step; no download, no `python/`; the probe ran again after a restart |
| 20 list requests during an install | **seen, pass** | wheels throttled to 3000 kB/s; 20 requests in parallel from two clients: 1–2 ms each; processes started during the burst: none; between the burst and the answer only the interpreter's import check; no `__pi`/rpc process; none in the 3 s after |
| 1 CPU (cpuset) / 1 GiB | **seen, pass (local disk)** | `nproc` 1, `--memory 1g --memory-swap 1g --pids-limit 512`: `ready` in 5.6 s; list latency during it: median 2 ms, max 19 ms; uv peak 53.4 MiB, 8 threads, 4 processes (2 at once); cgroup `memory.peak` 598.5 MiB (page cache included), `oom_kill 0`. **NFS home: not seen** — no kernel modules on the host (`/lib/modules` absent, no `nfs`/`nfsd` in `/proc/filesystems`), so neither an NFS server nor a client mount can run |
| Ready environment, restart | **seen, pass** | after a restart `ready`; no `uv`/`python` process; 0 requests; `state.json` unchanged |
| Deselect | **seen, pass** | `python/` removed in the same pass |
| Every Pi process has `PI_STUDIO_PYTHON` | **seen, pass** | a `__pi --mode rpc` process of an agent has `PI_STUDIO_PYTHON=/work/psh/python/current/bin/python` |
| uv niceness, variables | **seen, pass** | sampled uv and its children (`python3.13`, `python`): niceness 19 throughout; nothing written to the container's `/tmp` (4 kB before and after) while `python/tmp` peaked at 209 MB: `TMPDIR` works |
| SIGKILL during the packages step | **not seen** | cut for time; unit-tested (`managed-python.test.ts`). The harness case `sigkill` exists, never run to the end |
| Busy at start (`host_busy`) | **not seen** | cut for time (case `busy-start` exists, needs host load above the CPU count). Unit-tested |
| Existing Science install updated | **not seen** | cut for time (case `existing-science`: the 0.0.143 binary installs the pack, this build starts on the same home). Unit-tested |
| Changed pinned set | **not seen** | cut for time (case `pinned-set-change`) |
| Settings → Extensions rows, two clients | **not seen** | the workbench was not driven. On the wire the second client got every `prerequisite` broadcast |
| NFS home | **not seen** | see the 1 CPU row |
| macOS | **not seen** | no macOS machine |
| `plot-standards` end to end | **not seen** | no model credential in the containers; none copied |

### Measurements (Debian 12, linux-x64)

| What | Seen |
|---|---|
| Downloaded (as sent by the proxy; index pages gzipped like PyPI's) | **106.0 MiB**: uv 18.2, CPython 34.0 (python-build-standalone), 24 wheel/metadata requests 51.8, 12 index pages 2.0 |
| On disk, `python/` after the install | **309.8 MiB, 9594 files** (CPython 98.7 MiB). After the three packages were imported once: 325.8 MiB, 10211 files ([INFERENCE] `UV_COMPILE_BYTECODE=0`, so the first import writes `__pycache__`) |
| `python/` peak during the install | 361 MB, of which `python/tmp` (downloads and uv's cache) 209 MB; `tmp` is gone afterwards |
| Install time | 1.9–3.0 s for the three steps on a fast link; 5.6 s on 1 CPU; ~10 s with the wheels throttled to 3 MB/s |
| uv | 2 uv processes one after the other (`uv venv`, `uv pip install`), never 2 at once; uv's interpreter children `python3.13` and `python`; peak VmHWM 53–58 MiB, 8 threads; niceness 19 for all |
| First `import matplotlib.pyplot` | 0.43 s, the second 0.18 s; font cache 28 kB |

### § TODO(verify) answered

| Item | Answer |
|---|---|
| The static uv build finds and runs a glibc Python and glibc wheels on a glibc host | **Yes** (Debian 12): `uv venv --managed-python` installed CPython 3.13.18 `-gnu`; the numpy / pandas / pillow `manylinux` wheels were chosen and import |
| `UV_NO_BUILD` with a hash-required lock; `TMPDIR` | **Yes**: a package with no wheel fails at once ("has no usable wheels … `--no-build`"), nothing compiled. `TMPDIR` is honoured: `python/tmp` held 209 MB, container `/tmp` stayed at 4 kB. The other variables (L4, L6, L9) were not isolated one by one |
| uv's peak memory and threads at L4's settings on 1 CPU | 53.4 MiB, 8 threads (`VmHWM`); the container's `memory.peak` was 598.5 MiB including page cache of the downloads |
| Niceness set after start reaches uv's children | **Yes**: the interpreter processes uv started (`python3.13`, `python`) ran at niceness 19 |
| Files the environment holds | 9594 (10211 after one import of the three packages: `__pycache__` files); mind a file-count quota near 10 000 |
| uv's macOS floor against the daemon's targets | **Not seen** (no macOS) |
| Does the environment survive the removal of uv's cache | **Yes**: uv copied (link count 1 on numpy's extension module); `python/tmp` was removed and the imports work; the restart check passed too |
| Sizes and install time | see the table above (estimate was ~100 MB / ~300 MB / ~1 minute: 106 MiB / 310 MiB / seconds on a fast link) |
| Do the binary's update path and the npm path leave `python/` alone | **Not run.** [INFERENCE] the update path works under `bin/` (`bin/versions`, `bin/current`, `bin/tmp`) and was not read for this check; a daemon restarted on the same home left `python/` untouched in every case here |
| pi-molagent's `env-check.ts` / `resolve_binary.sh` take the new order | **Not seen** (needs the `existing-science` case and pi-molagent's release) |
| Matplotlib's font cache at install time | 28 kB; the first import was 0.25 s slower than the second; not worth a step |

### Findings

- No product bug was found in `packages/server/src/python/` or `extensions/`; nothing was changed there.
- **Select again right after deselecting**: the 10-minute floor applies, so the row shows `failed:interrupted` with the
  message "The environment from the last install is no longer there." and a `retryAt` 10 minutes after the last attempt
  began; **Try again** works after 60 s. Per spec (§ Retries, toggling) but the wording suits a deleted folder, not a
  deliberate deselect. Worth a better message.
- The pass's own order is not fixed: when a client selects Science while the start-up sync (core packs) is still
  running, the prerequisite step of that first pass already sees the selection and installs Python before the pack's
  packages arrive in the next pass. Harmless.
- The daemon's own uv download has no seam, so bad-hash and offline cases were driven through hosts-file redirection and a
  trusted throwaway CA, not a URL setting.
- `--cpuset-cpus` makes `availableParallelism()` 1; [INFERENCE] `host_busy` then compares the host's load average (a container sees the host's) with one CPU, so it fires on a loaded host; not run.
