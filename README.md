<p align="center">
  <img src="packages/cli/assets/icon.svg" alt="Pi Studio icon" width="128">
</p>

# Pi Studio

**Run Pi coding agents in the background, on any machine, and attach from anywhere.**

**[Download](https://github.com/avatsaev/pi-studio/releases/latest)** ·
[Docs](https://pi-studio.docs.buildwithfern.com/) · [CLI](#the-cli) · [For scientists](#for-scientists-molagent)

Pi Studio drives [**Pi**](https://pi.dev) — the terminal coding agent by Earendil — **locally or
remotely**. It works like tmux: a headless daemon runs the agents, and the apps are clients that attach
to it and detach again. Quit the app and every agent keeps working; open it later, on your computer or
another one, and pick up where they got to.

<p align="center">
  <img src="packages/cli/assets/background-agents.svg" alt="Pi Studio Desktop opens, closes and opens again, while the pi-studio daemon keeps three agents working the whole time: one finishes and one stops to wait for answers, and the reopened app shows them where the daemon has them" width="850">
</p>

<table>
  <tr>
    <td width="50%" valign="top"><img src="packages/cli/assets/screenshots/chat-workspace.webp" alt="Pi Studio Desktop: a turn in progress, with tool-call cards, diff stats, the agent's todo list and the file tree"></td>
    <td width="50%" valign="top"><img src="packages/cli/assets/screenshots/split-panes.webp" alt="Pi Studio Desktop: the finished turn beside a live terminal running the tests"></td>
  </tr>
  <tr>
    <td valign="top"><b>Watch the agent work.</b> Every read, edit and command is a card with its diff stats, the agent keeps a live todo list, and you can steer it while it runs.</td>
    <td valign="top"><b>Check its work beside it.</b> Split panes put a chat next to a real terminal, a file or a diff, with every session of the workspace one click away.</td>
  </tr>
</table>

- **The daemon owns the work.** Agents, their conversations, terminals and git worktrees live in the
  `pi-studio` daemon, not in a window. Quitting the app or losing the network only detaches a client: a
  running turn finishes, and a question the agent asks waits until someone answers.
- **Attach from anywhere.** Pi Studio Desktop and the browser client attach to the same daemon, directly, over
  SSH or through an end-to-end encrypted relay. Several windows can follow the same session at once, and one
  that reconnects gets the whole history.
- **Run it where the work is.** The daemon runs on your laptop, or on a workstation, GPU box or server you
  own; the app installs and updates it there over SSH. On a machine that stays on, the agents keep working
  while your laptop sleeps.
- **Keep your code private with local models.** Point Pi Studio at a model you run yourself (llama.cpp,
  LM Studio, vLLM or any OpenAI-compatible server) and neither your code nor your prompts leave your
  machines. See [Local models](#local-models-for-privacy).

| System                          | Installer from the [latest release](https://github.com/avatsaev/pi-studio/releases/latest) |
| ------------------------------- | ----------------------------- |
| macOS (Apple Silicon and Intel) | `.dmg` (universal)            |
| Windows (x64)                   | `-setup.exe` or `.msi`        |
| Linux (x64)                     | `.deb`, `.rpm` or `.AppImage` |

---

## Pi Studio Desktop

The native app for macOS, Linux and Windows is the main way to use Pi Studio.

1. **Run the installer** for your system (table above). The builds are not signed with a real identity, so
   macOS and Windows warn before the first open
   ([how to open it anyway](https://pi-studio.docs.buildwithfern.com/quickstart)).
2. **Open it.** The first launch asks you to choose your workspace (Coding or [Computational Chemistry - MolAgent](#for-scientists-molagent))
   and where the daemon runs: your computer, an SSH host, an address or a pairing link. The "This machine"
   option downloads the app's own `pi-studio` daemon and starts it; there is no Node or npm to install.
   Windows has no local daemon: choose another machine or WSL2.
3. **Log in to a model provider** in Settings → Model Providers, or add a model you run yourself
   ([Local models](#local-models-for-privacy)). The credential is stored on the daemon's machine, where the agents read it.

The published app sends a few anonymous usage events; turn them off in Settings → Privacy or with
`DO_NOT_TRACK=1` ([details](https://pi-studio.docs.buildwithfern.com/usage-data)).

### Why the desktop app

- **It runs the daemon.** It installs, starts and updates the daemon on your computer and, from its Daemons
  screen, on an SSH host.
- **It keeps secrets out of the page.** Passwords, pairing links and SSH passphrases are in the system's
  keychain (macOS Keychain, Windows Credential Manager, the Secret Service on Linux), or in a file only you
  can read when there is none.

### Connect to any daemon

The Daemons screen keeps a list of daemons and the app opens on the one used last. There are four kinds:

| Kind         | What it reaches                                       | What it needs |
| ------------ | ----------------------------------------------------- | ------------- |
| This machine | The daemon the app runs locally (macOS and Linux)     | Nothing |
| SSH          | A daemon on a Linux or macOS host you can `ssh` into  | No open daemon port; uses your `~/.ssh/config` |
| Address      | A daemon at `host:port`                               | The daemon's password when it listens beyond loopback |
| Relay        | A daemon behind NAT or a firewall, through the [E2EE relay](#e2ee-relay) | A pairing link from `pi-studio daemon pair` |

### Local models, for privacy

Pi Studio already keeps your code on your own machines; with a local model, your prompts and the code
the agent reads stay there too. Run a model with llama.cpp's `llama-server`, LM Studio, vLLM or anything
else that speaks the OpenAI API, then open Settings → Model Providers and choose **Add a custom
provider**: a name, the base URL and, only if the server needs one, an API key.

<table>
  <tr>
    <td width="50%" valign="top"><img src="packages/cli/assets/screenshots/custom-provider-form.webp" alt="Settings, Model Providers: the custom provider form with a name and the URL of a llama.cpp server on this machine"></td>
    <td width="50%" valign="top"><img src="packages/cli/assets/screenshots/custom-provider-added.webp" alt="Settings, Model Providers: the llama.cpp server listed under Custom with its four models"></td>
  </tr>
  <tr>
    <td valign="top"><b>Point it at your server.</b> No model ids to type: saving fetches the list the server offers.</td>
    <td valign="top"><b>Pick its models in any chat.</b> The provider sits at the top of the list; Edit fetches the models again after you pull new ones.</td>
  </tr>
</table>

The URL is reached from the daemon's machine, so `localhost` means the machine the agents run on: a GPU
box running both the daemon and the model keeps everything on that one machine.

## For scientists: MolAgent

Choose **Computational Chemistry - MolAgent** at the first launch and the app becomes **MolAgent**, set up for computational chemistry
and materials work:

- **Simulation skills.** The Science pack installs [pi-molagent](https://github.com/avatsaev/pi-molagent):
  35 skills for building and analysing structures, OPLS-AA force fields (LigParGen, BOSS, DFT charges,
  dihedral fits), LAMMPS molecular dynamics and Gaussian quantum chemistry. The agent writes the inputs, runs
  the jobs and reads the results. The onboarding asks which research areas matter to you, and Settings → Skills has one switch per area, so only the skills you need load.
- **On your cluster.** Add the cluster's login node as an SSH daemon and the app installs the daemon there
  (Linux with glibc 2.17 or newer; CentOS 7 works). In a chat, `/molagent:init` reads the scheduler, your
  accounts and partitions and finds your programs; the agent keeps heavy work in SLURM jobs, off the login
  node. Close the laptop: the agents keep working on the cluster.
- **See the structures.** PDB, mmCIF, MOL and MOL2, XYZ and extended XYZ, GRO, LAMMPS trajectories, XSF and
  POSCAR/CONTCAR files open in a 3D viewer, which reloads when the agent rewrites the file. Computational Chemistry turns
  it on; otherwise it is in Settings → Viewers.
- **Plots in the chat.** Ask for a fit, a scan or an analysis and the agent writes the Matplotlib script, runs it
  and puts the figure right in the conversation, linked to the script and data that made it. It looks at its own
  plot too, so it can catch a covered label or a bad axis and fix it. Each figure stays as it was when shown,
  so you can compare versions as the agent refines them; Save gives you the image. The Science pack brings its own
  Python with numpy, pandas and Matplotlib when your computer or cluster has none (Settings → Extensions shows it as
  "Python for plots"; `PI_STUDIO_MANAGED_PYTHON=false` turns it off).

<p align="center">
  <img src="packages/cli/assets/screenshots/science-agent-job.webp" alt="MolAgent — the agent packs ten D18 tetramers with a pi-molagent skill, submits the LAMMPS job to SLURM and checks the queue, with the polymer box open in the 3D viewer" width="850">
</p>

<p align="center">
  <img src="packages/cli/assets/screenshots/science-figure.webp" alt="MolAgent — the agent fits OPLS torsion terms to a butane dihedral scan, builds the scan with its fitted curve and the residuals as two standard figures, and shows both in the chat, with the figure's script open beside it" width="850">
</p>

<details>
<summary>More screenshots</summary>

<p align="center">
  <img src="packages/cli/assets/screenshots/science-cluster-files.webp" alt="MolAgent — a MoS2 slab with a sulfur vacancy in the 3D viewer, beside its Quantum ESPRESSO relax input and the project's job.slurm" width="850">
</p>

<p align="center">
  <img src="packages/cli/assets/screenshots/science-molecule-viewer.webp" alt="MolAgent — the D18 parent unit in the 3D viewer, with its structure, polymer and periodic box tools" width="850">
</p>

</details>

## The workspace

One window holds a project's chats, files, changes and terminals, split into panes; the layout is kept per
workspace.

<p align="center">
  <img src="packages/cli/assets/screenshots/chat-workspace.webp" alt="Pi Studio — a turn in progress: tool-call cards with diff stats, the agent's todo list and the status line above the composer" width="850">
</p>

<p align="center">
  <img src="packages/cli/assets/screenshots/split-panes.webp" alt="Pi Studio — split panes with a chat and a live terminal side by side" width="850">
</p>

<p align="center">
  <img src="packages/cli/assets/screenshots/git-diff.webp" alt="Pi Studio — the Changes panel and the diff of an edited file" width="850">
</p>

### Answer the agent's questions in a form

When the agent has several questions (`ask_user_question`), they arrive as one form instead of a
series of dialogs: a step per question, single or multiple choice, a preview pane for options that
carry code, room for your own answer, and a review before you send.

<p align="center">
  <img src="packages/cli/assets/screenshots/questionnaire-form.webp" alt="Pi Studio — a three-question form from the agent, the second question showing a code preview beside its options" width="850">
</p>

### Diagrams in the reply

Mermaid diagrams and SVG figures are drawn in the chat in the colours of the current theme; an SVG figure
appears while the reply is still streaming.

<p align="center">
  <img src="packages/cli/assets/screenshots/diagrams.webp" alt="Pi Studio in the Light theme — a reply with an SVG timeline and a Mermaid flowchart" width="850">
</p>

### Extensions and skills

Settings → Extensions manages the Pi packages on the daemon's machine. The Baseline pack (the todo
list, the question form, web access) is installed for you; the [Science pack](#for-scientists-molagent) is one
click. Your own packages install from npm or git, each can be switched off or removed, and "Update all"
brings them up to date. Settings → Skills does the same for Agent Skills. A Pi package runs with full access
to that machine, so read a third-party package's source before you install it.

<p align="center">
  <img src="packages/cli/assets/screenshots/settings-extensions.webp" alt="Pi Studio — Settings → Extensions with the Baseline pack's packages and the install field" width="850">
</p>

## The CLI

`pi-studio` is the daemon's command line, for servers, scripts and staying in the terminal: it starts and
stops daemons and drives agents.

```bash
npm install -g @av-pi-studio/cli
```

**Single binary.** Every release also publishes `pi-studio` as one executable for macOS and Linux (arm64 and
x64) on the `daemon-v<version>` GitHub releases: the CLI, the daemon and Pi together, with no Node needed. It
is the binary the desktop app installs ([requirements](https://pi-studio.docs.buildwithfern.com/quickstart)).

```bash
# start a local daemon (if one isn't already running) and print a pairing QR code
pi-studio daemon start

# run an agent, list it, attach to stream live output
pi-studio agent run --provider pi "implement user authentication"
pi-studio agent ls
pi-studio agent attach <agentId>

# target a remote daemon instead of the local one
pi-studio --host workstation.local:6767 agent ls
```

Like `tmux attach`, `pi-studio agent attach <agentId>` follows an agent's live output from any terminal,
including an agent started in the app; quitting it leaves the agent running.

A machine has one daemon, shared by the CLI and the app: a daemon started from a terminal is the one the
app's "This machine" entry opens.

Run `pi-studio --help` (or `<command> --help`) for the full command tree, and see
[`packages/cli/README.md`](packages/cli/README.md) for the complete CLI reference — every command
group, global option, and the library API.

## In a browser: Pi Studio Lite

The browser client ("Pi Studio Lite") shows the same workspace in a tab, for a machine where you cannot
install the app. It connects only through the [E2EE relay](#e2ee-relay), with a pairing link from
`pi-studio daemon pair`. To host it yourself, see [Docker](#docker).

---

## Self-hosting

The desktop app sets up a daemon for you. This section is for running the daemon, the relay or the web client
yourself; the [docs](https://pi-studio.docs.buildwithfern.com/configuration/daemon) have every option.

### Daemon configuration

The daemon reads `$PI_STUDIO_HOME/config.json` and environment variables. The desktop app starts its daemon in
your login shell's environment, so a variable exported in your shell profile applies there too. Set a
password with `pi-studio daemon set-password <password>` (enforced on next start); revoke every pairing link
ever issued with `pi-studio daemon rotate-key`.

<details>
<summary>Common environment variables</summary>

| Variable                   | Default                 | Purpose                                                   |
| -------------------------- | ----------------------- | --------------------------------------------------------- |
| `PI_STUDIO_HOME`           | `~/.pi-studio`          | State + config + logs directory                           |
| `PI_STUDIO_LISTEN`         | `127.0.0.1:6767`        | Daemon listen address (`host:port`); also `config.json` `daemon.listen`. Use `0.0.0.0:6767` + `PI_STUDIO_PASSWORD` for LAN access (a non-loopback bind without a password is refused) |
| `PI_STUDIO_PASSWORD`       | _(unset)_               | Require this password for connections (bcrypt-checked)    |
| `PI_STUDIO_RELAY_ENABLED`  | `false`                 | Opt in to dialing out to a relay                          |
| `PI_STUDIO_RELAY_ENDPOINT` | _(unset)_               | Relay `host:port` to dial                                 |
| `PI_STUDIO_RELAY_USE_TLS`  | `false`                 | Use `wss://` to reach the relay                           |
| `PI_STUDIO_AGENT_IDLE_TIMEOUT_MINUTES` | `20`            | Minutes without activity after which an idle agent's Pi process is closed to free memory; the next prompt resumes it. `0` never closes |

Example — run on a different port with a password and an isolated home:

```bash
PI_STUDIO_HOME=/tmp/pi-studio-dev \
PI_STUDIO_LISTEN=127.0.0.1:6790 \
PI_STUDIO_PASSWORD=hunter2 \
pi-studio daemon start
```

</details>

### Updating the daemon

Any connected client offers an update when a newer daemon is available, for npm installs and the single
binary. The daemon restarts on the same address, puts the previous version back if the new one does not
start, and clients reconnect by themselves. A daemon in Docker, a source checkout or on Windows says which
command to run instead; from a terminal, `pi-studio update`. Details:
[Updating the daemon](https://pi-studio.docs.buildwithfern.com/configuration/daemon#updating-the-daemon).

### E2EE relay

For a daemon that cannot accept inbound connections (behind NAT, no port forward): the daemon dials
**outbound** to a relay, clients connect to the same relay, and all traffic is end-to-end encrypted between
client and daemon (Curve25519 + NaCl `box`). The relay is **zero-knowledge**: it forwards ciphertext and never
sees message contents. It is opt-in; up to 32 clients can share one daemon through it.

```bash
# 1) start a relay on a reachable host (defaults to 0.0.0.0:7000)
npx @av-pi-studio/relay --listen 0.0.0.0:7000

# 2) point the daemon at it, in config.json or the environment
#    { "daemon": { "relay": { "enabled": true, "endpoint": "relay-host:7000", "useTls": false } } }
PI_STUDIO_RELAY_ENABLED=true PI_STUDIO_RELAY_ENDPOINT=relay-host:7000 pi-studio daemon start

# 3) print a pairing link (and QR code) for a client
pi-studio daemon pair
```

Add the link in the desktop app as a "Relay (pairing link)" daemon, or open it in a browser.

> **Treat a pairing link like a password.** Its `offer=` key *is* the credential, so a leaked link keeps
> working until you run `pi-studio daemon rotate-key` (all clients then re-pair).

<details>
<summary>How the relay connects a client to the daemon</summary>

```mermaid
graph LR
  subgraph client_net["Client network"]
    C["Client<br/>(desktop app / browser)"]
  end
  subgraph public["Public / reachable host"]
    R["Relay server<br/>(pi-studio-relay :7000)<br/>zero-knowledge bridge"]
  end
  subgraph daemon_net["Daemon network (NAT / firewall)"]
    D["Daemon<br/>(server)"]
    A["Pi agent"]
  end

  D -- "① control socket<br/>relay_daemon_register{sessionId}" --> R
  C -- "② relay_client_connect{sessionId}" --> R
  R -. "③ relay_dial → daemon opens a data socket<br/>(relay_daemon_attach) → relay_paired,<br/>then forwards ciphertext verbatim" .- R
  C == "④ E2EE channel (Curve25519 + NaCl box),<br/>one per client, opaque to the relay" ==> D
  D --> A
```

The full protocol and the library API: [`packages/relay/README.md`](packages/relay/README.md).

</details>

### Docker

Dockerfiles and compose for the daemon, relay, and web UI live in [`docker/`](docker/).

```bash
cd docker
PI_STUDIO_PASSWORD=choose-a-password docker compose up --build   # relay :7000 + daemon :6767 + web UI :8080
```

Then add it in the desktop app as an "Address" daemon (`localhost:6767`, with the password). Mount your projects
at `/workspace` (`PI_STUDIO_PROJECTS=/abs/path`) and supply model credentials via `ANTHROPIC_API_KEY` or a
mounted `auth.json`; [`docker/README.md`](docker/README.md) has the full env, volume and security matrix.

### The `pi` provider

The `pi` CLI is **bundled** with the daemon, so no global `pi` install is needed; it only needs a model
credential. In the desktop app, use Settings → Model Providers; from a terminal:

```bash
pi-studio auth login                          # interactive: pick a provider, enter a key
pi-studio auth login openai --api-key sk-...  # headless, for scripts/CI
pi-studio auth status                         # what's configured, and from where
```

This writes Pi's own credential store (`~/.pi/agent/auth.json`, or `<dir>/agent/auth.json` under
`--pi-home <dir>`), the file the daemon's agents read; it is picked up on the next agent start. To run a
different `pi` than the bundled one, set `agents.providers.pi.command` in `$PI_STUDIO_HOME/config.json`
(for example `["/abs/path/to/pi", "--mode", "rpc"]`).

## More

- The desktop app's source, build and design: [`desktop/README.md`](desktop/README.md),
  [`desktop/docs/architecture.md`](desktop/docs/architecture.md)
- Full CLI command reference and library API: [`packages/cli/README.md`](packages/cli/README.md)
- User-facing docs site (Fern) source: [`fern/`](fern/) — preview with `cd fern && fern docs dev`
- Building from source, running tests, and the monorepo layout:
  [`CONTRIBUTING.md`](CONTRIBUTING.md)
- Architecture and feature specs: [`swe/`](swe/) — [`MAIN-SCOPE.md`](swe/MAIN-SCOPE.md) is the
  entry point. Each package also has its own `README.md` and `AGENTS.md`.

## Licence

[MIT](LICENSE). The desktop app's bundled third-party assets are listed in
[`desktop/ATTRIBUTION.md`](desktop/ATTRIBUTION.md).
