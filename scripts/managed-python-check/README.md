# Live check of the managed Python

Proves, with the real single binary in containers, what the unit tests can only fake: the Science pack's
managed Python installs where the host has none, leaves a complete host Python alone, is refused on glibc 2.17,
fails in bounded, non-repeating ways (no network, a wrong hash, no wheel, a probe that hangs), and stays inside its
load limits. Spec: `swe/features/managed-python.md` § Acceptance criteria, § Load safety, § TODO(verify).
Dated results: [`packages/server/docs/managed-python-live-results.md`](../../packages/server/docs/managed-python-live-results.md).
Siblings: [`../binary-update-check/`](../binary-update-check/README.md), [`../daemon-update-check/`](../daemon-update-check/README.md).

**Never touches your own `PI_STUDIO_HOME` or daemon.** Each case runs a daemon in its own container with a throwaway
home under `/tmp`, on a port from 6801 up (published on 127.0.0.1).

## How the network is faked

The daemon downloads uv from github.com and uv fetches CPython and wheels from github.com, pypi.org and
files.pythonhosted.org; the pinned URLs have no setting. The check gives containers `--add-host <name>:host-gateway` for
the three names and runs `mitm.mjs` (a node container on the host network, port 443) that forwards to the real hosts,
caches bodies on disk (`--cache`, default `/tmp/mpcheck-cache`, owned by root: remove with
`docker run --rm -v /tmp:/t alpine rm -rf /t/mpcheck-cache`), counts requests and bytes, and breaks things on request
(control API on 127.0.0.1:6890: a flipped byte or garbage for uv, 404, 503, an index page without wheels, throttled
downloads). The daemon and uv trust only its throwaway CA (`SSL_CERT_FILE`, `NODE_EXTRA_CA_CERTS`). No product code
knows about it.

## Run

```bash
npm run build                                    # packages/client/dist (the SDK drives the daemons)
node scripts/build-binary.mjs --target linux-x64 # dist-binary/pi-studio-<v>-linux-x64 (with python-set/)
docker build -t mpcheck-debian -f scripts/managed-python-check/Dockerfile.debian scripts/managed-python-check
docker build -t mpcheck-pydata -f scripts/managed-python-check/Dockerfile.pydata scripts/managed-python-check
node scripts/managed-python-check/run.mjs [--case a,b] [--list] [--out results.json] [--keep]
```

Needs Docker, `openssl`, `node:22-bookworm-slim`, `debian:bookworm-slim` and `centos:7`, ports 443 and 6890 free on the
host, and about 1 GiB free where Docker keeps its layers (the environment itself lands in `/tmp`).

| Flag | Default | Meaning |
|---|---|---|
| `--case a,b` | all | cases to run (see `--list`) |
| `--binary <dir>` | newest `dist-binary/pi-studio-*-linux-x64` | the daemon under test |
| `--old <version>` | `0.0.143` | the older binary `existing-science` starts first |
| `--base-port` | 6801 | first daemon port |
| `--cache <dir>` | `/tmp/mpcheck-cache` | the proxy's download cache |
| `--out <file>` | none | evidence of every case as JSON |
| `--keep` | off | leave containers and the scratch folder |

## Cases

| Case | Proves |
|---|---|
| `debian` | no Python: the three steps broadcast, ready, imports, sizes, uv's niceness and memory, restart starts nothing, `PI_STUDIO_PYTHON` in Pi processes, deselect removes `python/`, toggling |
| `host-python` | a complete host Python: `host`, no `python/`, no download |
| `centos7` | glibc 2.17: the binary runs, `unsupported_platform`, no download |
| `offline` | `--network none`: `offline`, `retryAt`, one attempt over ten restarts, the report's outcome with and without Python |
| `recover` | network cut and restored: ten restarts, no second download, **Try again** succeeds |
| `http-faults` | uv answers 404, 503, a garbage body |
| `bad-hash` | a flipped byte: `checksum_mismatch`, nothing unpacked, no retry |
| `missing-wheel` | no wheel: `install_failed` at once, nothing compiled |
| `probe-sleeps` | `python3` that sleeps: `probe_failed`, no download |
| `off-switch` | `PI_STUDIO_MANAGED_PYTHON=false` |
| `busy-start` | host load above the CPU count at a start: `host_busy` (spins up niced busy loops on the host) |
| `limited` | 1 CPU, 1 GiB |
| `list-burst` | 20 list requests during an install start no process |
| `sigkill` | SIGKILL in the packages step, with uv left alive and with uv killed |
| `existing-science` | the older binary installs the pack, this build's first start installs Python |
| `pinned-set-change` | a new lock builds beside the old environment; `current` switches after the check |

A failing expectation prints `FAIL: …` and the case goes on. Not covered: NFS homes (needs an NFS server and kernel
client), macOS, `plot-standards` with a real model.
