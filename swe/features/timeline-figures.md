# Feature — Figures in the timeline (`show_figure`)

> **Status: built 2026-12-10 in sprints 179–180; live check `packages/server/docs/timeline-figures-live-results.md`
> (Linux, browser; the desktop webview not run).**
> Part of: [../MAIN-SCOPE.md](../MAIN-SCOPE.md)
> Dependencies: [extension-tool-calls.md](extension-tool-calls.md) (the `tool` kind, its `details` and `images`),
> [questionnaire-form.md](questionnaire-form.md) (result `details` on the wire; the precedent for showing a known
> tool as its own row, failing closed), [inline-image-rendering.md](inline-image-rendering.md) (the image cache and
> download path), [file-explorer-transfer.md](file-explorer-transfer.md) (download by path),
> [timeline-rendering.md](timeline-rendering.md), [timeline-row-folding.md](timeline-row-folding.md),
> [managed-python.md](managed-python.md) (the Python that makes the plots; a separate feature),
> [../architecture/single-binary-daemon.md](../architecture/single-binary-daemon.md) (files beside the executable).

## Purpose

An agent that makes a plot (Matplotlib, gnuplot, a VMD render, R) writes an image file on the daemon host. Today
the user sees it only if the agent happens to write `![alt](path)` in its answer
([inline-image-rendering.md](inline-image-rendering.md)), and then:

1. **The image is a reference, not a record.** The inline cache is keyed by path; a plot rebuilt to the same path
   (pi-molagent's `plot-standards` always writes `figures_standard/<name>/<name>.png`) replaces every earlier
   showing of it, and a deleted file leaves a broken row.
2. **It is prose.** No caption, no link to the script or the data, no way to save it, and it is drawn only when
   the assistant block ends.
3. **Nothing asks the agent to do it** for plots.

This feature gives the agent one tool, `show_figure`, and the workbench one row for it: the image as it was at
that moment, with its title, caption and links to the script and data that made it. The tool ships inside the
daemon, so there is nothing to install. It is not tied to a pack; the Science pack only tells its agent to use it.

**Out of scope:** interactive figures (zoom, hover values), PDF figures, a gallery row for several figures,
capturing `plt.show()` or new image files without a tool call, a protocol-level figure event, comparing versions
of one figure, figures from the mock-free CLI (`pi-studio agent run` prints the tool's text).

## Decisions

### Owner, 2026-12-10

| # | Decision |
|---|---|
| D1 | The agent shows a figure by calling a tool, `show_figure`, when the image exists. No detection of new image files, no `plt.show()` capture in this feature |
| D2 | The tool is built into the daemon and loaded into every Pi session it starts (`-e`). Not a Pi package, not part of pi-molagent |
| D3 | A shown figure is a **snapshot**: a copy of the file at the moment of the call. Later changes to the file do not change an earlier row |
| D4 | The model **looks at its figure by default** (`look`, default on). When the model has no image input the look is skipped without an error or a message |
| D5 | Static images first: PNG and the other raster types, and SVG |
| D6 | Not gated on the Science pack. The pack supplies the habit (its plotting skill calls the tool) |
| D7 | No new protocol member for figures: the existing `tool` kind carries the result, and the client downloads the image by path |
| D8 | Inline `![](path)` images refresh when their file changes (§ Inline image refresh) |
| D9 | At most three looks per assistant message, counted by the tool. Further figures of that message are shown to the user without a copy for the model, and their result says so. The count starts again with the model's next reply |
| D10 | The script that made a figure is snapshotted with the image; the data is not. The row opens the script as it was when the figure was shown, and links the data and the source image as current files, labelled as such |

### Proposed here

| # | Topic | Decision | Reason |
|---|---|---|---|
| P1 | Where snapshots live | `$PI_STUDIO_HOME/figures/<agentId>/<sha256>.<ext>`, for the image and for the script copy alike, removed when the agent is deleted and no other agent record lists it in `figureSources` | Content-addressed: showing the same bytes twice stores one file, and one script that makes ten figures is stored once. Per agent: one folder to remove. A fork is a new agent whose rows still point into its source's folder, so the fork's record lists the source in `figureSources` and the folder stays (see the Agent deleted and Fork edge-case rows) |
| P2 | Figures per call | One. Several figures are several calls, which run one after another (`executionMode: "sequential"`) | One row, one image, one caption; a gallery is out of scope. Pi runs sibling calls at once by default, which would decode many images in one process |
| P3 | File types and size | PNG, JPEG, WebP, GIF at most 20 MiB; SVG at most 5 MiB. Anything else, PDF included, is an error that names the accepted types | What the image viewer shows today |
| P4 | The look image | Raster figures of at most 40 megapixels only, resized by Pi's own `resizeImage` to at most 1024 px on each side and 128 KiB encoded; a resize that fails skips the look | Bounds the tokens per look, the memory of the decode and the growth of the session file |
| P5 | The contract | `details.figure`, `version: 1`, with a schema in `@av-pi-studio/protocol` used by the workbench and by the server's tests of the tool | Tool and renderer live in one repository and are checked against one shape |
| P6 | Recognition | Fails closed: anything that is not a completed `show_figure` call whose `details.figure` parses is the ordinary tool card | As [questionnaire-form.md](questionnaire-form.md) Q4 |
| P7 | The image's background | A fixed light "paper" surface in every theme | A figure with a transparent or white background and dark ink must stay readable in a dark theme |
| P8 | Folding | A figure row has no folded state | It is the content, like prose |
| P9 | Outside the daemon | The extension registers nothing unless the daemon's two environment variables are set | The file is harmless if Pi loads it elsewhere |
| P10 | The look image on the wire | It stays between Pi and the model: the daemon leaves `images` off a `show_figure` call. The figure row shows the snapshot | A page of 100 rows with a look each would pass the 16 MiB at which the daemon cuts a session off, and the client would reconnect into the same page |
| P11 | Flags | No server feature flag and no client capability | Nothing new on the wire; an older client shows the tool card, an older daemon has no tool |
| P12 | Snapshot store per agent | At most 500 MiB; beyond it the oldest snapshots are removed, and their rows show the "no longer on the daemon" state | An agent that restyles in a loop must not fill a home folder or its quota. Removing the oldest keeps the feature working; refusing new figures would end it for that conversation |
| P13 | Client downloads | Two image downloads at a time per connection, none retried by itself, a snapshot fetched once (§ Load safety) | One tab must not be able to load the daemon's host, whatever the timeline holds |
| P14 | Inline refresh (D8) | Checks size and modification time without downloading; downloads only a changed file; where the check is not available, no refresh | A full download of every image on screen after every tool call is the storm to avoid |
| P15 | The script copy | A regular file of at most 1 MiB, kept under the script's own extension. A script over the limit, or one that cannot be read, is not copied and the call still succeeds | A plotting script is a few KiB; a notebook with stored output is not something to keep per figure. The figure matters more than its script |
| P16 | The data | Never copied and never opened by the tool; the row links the current file | Simulation data can be hundreds of megabytes per figure and would use up the store's 500 MiB (P12) within a few figures |

## Public contract

### The tool (`show_figure`)

Registered by the built-in extension with Pi's `registerTool`. Label "Show figure".

| Parameter | Type | Meaning |
|---|---|---|
| `path` | string, required | The image file: absolute, `~/…`, or relative to the session's working folder |
| `title` | string, optional | Short title; default the file name without its extension. Cut at 200 characters |
| `caption` | string, optional | One or two sentences, plain text. Cut at 2000 characters |
| `script` | string, optional | Path of the script that made the figure. A copy is kept with the figure (D10, P15) |
| `data` | string, optional | Path of the data the figure plots. Linked, never copied (P16) |
| `look` | boolean, optional, default `true` | Whether a preview is attached to the result for the model (D4, P4) |

Prompt text (Pi's `promptSnippet` and `promptGuidelines`, each naming the tool):

- Call `show_figure` after you create or change a plot or image the user should see; it appears in the
  conversation with its caption.
- Do not also embed the same file with Markdown image syntax.
- Pass `look: false` to `show_figure` when you show several figures in a row or do not need to check the figure
  yourself.
- `show_figure` gives you a copy of at most three figures per reply; the others are shown to the user only.

**Result.** `content`: one text block, `Figure shown to the user: "<title>" (<width>×<height>, <size>).`, then,
when the look is attached, one image block. A look left out by the limit of three (D9) adds ` Not looked at:
three looks per reply.` to the text, so the model does not claim to have checked that figure. A look left out
for any other reason (D4, P4) adds nothing. `details`:

```
{ figure: {
    version:  1,
    snapshot: string,        // absolute path of the copy (P1)
    sha256:   string,        // 64 hex, of the file's bytes
    mimeType: string,        // image/png | image/jpeg | image/webp | image/gif | image/svg+xml
    bytes:    number,
    width?:   number,        // pixels; absent when the header could not be read
    height?:  number,
    title:    string,
    caption?: string,
    source:   string,        // absolute path of the file the agent named
    script?:  string,        // absolute path of the current file; present only when it is a regular file at call time
    scriptSnapshot?: string, // absolute path of the copy (D10, P15); absent when no copy was made
    data?:    string         // absolute path of the current file, the same rule as script; never copied
} }
```

`figureDetailsSchema` (`packages/protocol`, `.passthrough()`, zero dependencies beyond zod) defines this shape.
Every string is far below the daemon's 8 KiB cut, so a figure's `details` never carries `detailsCut`.

**Errors** (the tool throws; Pi records an error result, which the workbench shows as an ordinary failed tool
call): the file does not exist or is not a regular file; it is over its size limit (P3); it is not one of the accepted types;
the snapshot could not be written. Each message says what to do (for a type: "save the figure as PNG or SVG").

### Daemon

| Site | Change |
|---|---|
| `agent/providers/pi/builtin-extensions/figures.ts` (new) | The extension: one file whose only imports are Node built-ins and the modules Pi supplies to extensions (`@earendil-works/pi-coding-agent`, `typebox`). Compiled with the server package |
| `agent/providers/pi/agent.ts` `buildPiArgs` | Takes the built-in extension paths and adds `-e <path>` for each, in `createSession` and `resumeSession` alike. Sessionless Pi processes (model list) do not get it |
| Built-in extension path | npm, Docker and source installs: the compiled file in the server package. Single binary: a file in the version folder beside the executable (`scripts/build-binary.mjs` copies it there, as it does Pi's own files). A missing file means no `-e` and one `error` log line; agents run without the tool |
| Pi process environment | For every Pi process: `PI_STUDIO_FIGURES_DIR=$PI_STUDIO_HOME/figures`. Per session: `PI_STUDIO_AGENT_ID=<agent id>`, through the existing `LaunchContext.env`, at both sites in `agent-service.ts` that create or resume a session (the id exists before either) |
| `agent/figure-store.ts` (new) | Path helpers; `removeAgentFigures(agentId)`, called by `AgentManager.deleteAgent` (a failure is logged and does not stop the delete); once per daemon start, after it is listening and in the background, removal of every folder under `figures/` whose name is not a known agent id |
| `providers/pi/tool-arguments.ts` | A `show_figure` call carries no `images` and no `imagesOmitted` (P10), live and hydrated. Its `details` already reach clients on both paths |

Archiving an agent keeps its figures. The dev daemon has no Pi process; see the mock below.

### Mock provider (`#figure` recipes)

A new `#figure` script (pure parser plus help, like `#tool` and `#ask`) writes a snapshot into a temporary
figures folder and emits a running, then completed, `tool_call {kind:"tool", name:"show_figure"}` with
`details.figure`.

| Recipe | What it emits |
|---|---|
| `#figure` | One SVG line chart with a title, a caption, a script with its saved copy, and a data path |
| `#figure live` | The same with `script` and no `scriptSnapshot` (a script over the limit) |
| `#figure png` | One PNG generated in code, no caption, no script |
| `#figure many` | Three figures, three calls |
| `#figure wide` | A 4:1 figure and a 1:3 figure, to check sizing |
| `#figure missing` | A valid `details.figure` whose snapshot file does not exist |
| `#figure bad` | `details.figure` with `version: 2` (recognition must fail closed) |
| `#figure help` | This list |

### Workbench

| Unit | Responsibility |
|---|---|
| `features/figures/figure-details.ts` | (pure) `parseFigure(row)`: the figure of a tool row, or `null` (§ Recognition) |
| `features/figures/FigureCard.tsx` (+ `.module.css`) | The row: header, image, caption, links, actions, and the loading and failed states |
| `features/chat/Timeline.tsx` | A tool row with a figure renders `FigureCard` instead of `ToolCard` |
| `lib/inline-image-cache.ts` | `acquireInlineImage(path, {immutable: true})` for snapshots: never revalidated. For every image: two downloads at a time, a download cancelled when no row shows it any more, a failure remembered for 5 minutes (§ Load safety) |
| `features/files/open-file-tab.ts` | `openTextTab` takes an optional tab label, so a saved script opens as `<name> (saved)` in its own tab beside the current file's |
| The fold rule ([timeline-row-folding.md](timeline-row-folding.md)) | Leaves a figure row out: it is neither folded nor grouped with neighbouring tool calls |

### pi-molagent (separate repository, its own release)

- `plot-standards` ends each build or restyle by calling `show_figure` for the figures the user asked about, with
  `script` and `data` set to the figure folder's `<name>.py` and `data.csv`. After a whole `rebuild_all.py` it
  shows only those, not every figure.
- No code of the pack depends on the tool: where it does not exist (plain Pi), the step is skipped.

## Behavior & algorithms

### The tool

```
on load (the whole body in one try/catch: a failure registers nothing and never ends the Pi process):
    if PI_STUDIO_FIGURES_DIR or PI_STUDIO_AGENT_ID is unset: register nothing        // P9
    register show_figure with executionMode "sequential"                              // P2
    looks = 0
    on Pi's turn_start (one model response and its tool calls): looks = 0             // D9

execute(params, ctx):
    file  = resolve(params.path)             // "~" to the home folder, relative to ctx.cwd
    stat  = stat(file)                       // not a regular file            -> error
    mime  = raster type from the content (Pi's detectSupportedImageMimeTypeFromFile),
            else image/svg+xml when the name ends in .svg and the first 4 KiB hold an <svg> element,
            else                                                              -> error
    if stat.size > 20 MiB, or SVG and > 5 MiB                                 -> error
    size  = width and height from the first 64 KiB (PNG, JPEG, GIF, WebP; SVG: width/height or viewBox), or none

    copy the file to a temporary name in PI_STUDIO_FIGURES_DIR / PI_STUDIO_AGENT_ID,
        hashing the bytes as they pass (never the whole file in memory)
    snap  = that folder / (sha256 + extension of mime)
    rename the temporary file to snap; when snap exists, remove the temporary file and set snap's
        modification time to now                       // still in use, so not the oldest for P12

    script, data = each resolved like path; kept only when it is a regular file
    scriptSnap = none
    if script and its size <= 1 MiB:                                          // D10, P15
        copy it the same way to that folder / (sha256 + the script's extension)
        // extension: the name's last ".ext" when ext is 1 to 10 letters or digits, else none
        // any failure: no copy and no error; the figure is still shown
    // data is never opened (P16)

    add the new files' sizes to the folder's total (counted once per Pi process); while the total is over
        500 MiB, remove the oldest file that is not one of this call's        // P12

    preview = none
    wanted  = params.look != false and mime is a raster type and ctx.model accepts images   // model.input has "image"
              and size is known and width × height <= 40 000 000
    limited = wanted and looks >= 3                                                    // D9
    if wanted and not limited:
        preview = resizeImage(read(snap), mime, {maxWidth: 1024, maxHeight: 1024, maxBytes: 128 KiB})
        // null or a throw: no preview, no error (D4)
        if preview: looks = looks + 1

    return { content: [text (with the "Not looked at" sentence when limited), preview as an image block when present],
             details: { figure: {...} } }
    any error after the temporary file exists: remove it
```

Pi itself replaces image blocks of tool results with a text placeholder for a model without image input (pi-ai
`downgradeUnsupportedImages`, seen in 1.8.0), so a session whose model changes after a look keeps working.

### Recognition

```
parseFigure(row):
    row.tool.kind == "tool" and row.tool.name == "show_figure"
    and row.status == "completed"
    and row.tool.detailsCut is absent
    and figureDetailsSchema parses row.tool.details and figure.version == 1
        -> the figure
    otherwise -> null          // running, failed, older daemon, changed shape: ToolCard
```

### The figure row

- **Header:** a figure icon, the title, and on the right the actions **Open** (the snapshot in an image tab) and
  **Save** (the host's save-to-disk, named `<title>.<ext>`).
- **Image:** the snapshot, through the inline image cache, as an `<img>` (an SVG is never inserted into the
  page). Full width of the row up to its natural size, at most 480 px high, aspect ratio kept; the space is
  reserved from `width` and `height` before the image loads, so the virtualised list does not jump. On the paper
  surface (P7). A click opens it full size, as tool images and user images do.
- **Caption:** below the image, plain text.
- **Links,** in two groups, one line each. A link whose path is absent is not shown, and a group without a link
  is not shown.
  - `Saved with the figure`: `Script <name>` opens the copy (`scriptSnapshot`) in a file tab labelled
    `<name> (saved)`: the script as it was when the figure was shown.
  - `Current files`: `Script`, `Data` and `Source` with the file names; each opens a file tab on the live path,
    as file links in prose do. The group's tooltip: "These files may have changed since the figure was shown."
  Both script links open as text (`openTextTab`), whatever the extension. File tabs are read-only (`CodeView`),
  so neither the copy nor the current file is edited from the row.
- **Loading:** the reserved space with a spinner. **Failed:** "This figure's image is no longer on the daemon."
  with the snapshot path; the caption and links stay.
- **Alt text:** the title, then the caption.
- Design tokens only; the paper surface is a token with one value in every theme.

### Inline image refresh (D8)

Applies to `![](path)` images in prose, which stay references.

```
on the debounced "files changed" signal after tool calls (lib/connection/files-changed.ts):
    for every cache record that a row on screen is showing, is not immutable,
    and was not checked in the last 5 seconds:
        ask the daemon for the file's size and modification time only       // no bytes
        equal to the record's: nothing
        different: download it, show the new image, then release the old URL
        the file is gone: keep the shown image
```

The check is a `file_download_request` with `length: 0`, whose answer carries `totalBytes` and `mtimeMs` and no
data; the host's `ViewableFile` gains both. Where a host cannot make that request, images are not refreshed:
there is no path that downloads a file to find out whether it changed. A record that no row shows is checked
when it is next shown.

## Load safety

The daemon often runs on a machine the user shares with others (an SSH host, a cluster's login node). The
model-list spawn storm there (pull request 83, 2026-12-09: one tab's nine requests each started a Pi process, the
workbench retried failures, the node ran out of memory) is the case every path here is checked against.

| # | Rule | How |
|---|---|---|
| L1 | Nothing here starts a process | The tool runs inside the agent's own Pi process. The daemon starts none for a figure, and no client request does more than read one file |
| L2 | One figure at a time per agent | `executionMode: "sequential"` (P2): forty calls in one message are forty short steps, not forty decodes at once |
| L3 | Bounded memory in the Pi process | Copy and hash are streamed. The whole file is read only for a look (20 MiB at most), and an image over 40 megapixels or of unknown size is never decoded |
| L4 | Bounded disk | 500 MiB of images and script copies per agent, oldest removed (P12); the same bytes stored once; the folder goes with the agent |
| L5 | Bounded session file and frames | A look is at most 128 KiB (about 170 KiB in the session file) and never reaches a client (P10); `details.figure` is under 8 KiB |
| L6 | Two image downloads at a time per connection | Figures and inline images share one queue. A download whose rows have all left the screen is cancelled (`file_download_cancel_request`) |
| L7 | No automatic retry | A failed download is remembered for 5 minutes and until then asked again only by the row's **Retry** or after a reconnect. Today a failed inline image is asked for again at every mount |
| L8 | A snapshot is fetched once | It never changes, so it is never revalidated; the 32-entry cache decides when it is fetched again |
| L9 | Refresh without downloads | P14: size and time only, images on screen only, once per image per 5 s |
| L10 | A start does one sweep | The removal of figure folders without an agent runs once, after the daemon is listening, one folder at a time; a failure is logged and not tried again in that process |
| L11 | The extension cannot fail a session | Its load catches every error (no tool is the worst case), so a broken file never turns into sessions that fail to start and are started again |
| L12 | Three looks per reply | D9: the tool counts the looks it attached since the model's last response began and attaches no more than three. Forty figures in one message cost three images of context, not forty; the limit does not depend on the model passing `look: false` |
| L13 | The script copy is small and the data is never read | A script over 1 MiB is not copied (P15), and a copy is streamed like the image. The tool never opens the data file (P16), whatever its size |

## Data & persistence touchpoints

- `$PI_STUDIO_HOME/figures/<agentId>/<sha256>.<ext>`: the snapshots, images and script copies in one flat
  folder. Written by the extension (inside the Pi process), removed by the daemon on agent delete and by the
  start-up sweep. Never rewritten; a file shown again only gets a new modification time.
- Pi's session file: the tool result with `details.figure` and, after a look, one image block of at most 128 KiB.
  This is what rebuilds the row after a daemon restart. A conversation with 300 looked-at figures adds up to
  about 50 MB to its session file in the worst case; a typical plot's look is well under the limit.
- The daemon's in-memory timeline holds `details.figure` only, never the look (P10).
- Workbench: nothing stored; object URLs live in the inline image cache (32 entries).
- Root `AGENTS.md` § Persistence layout gains the `figures/` entry when this ships.

## Error handling & edge cases

| Condition | Expected behavior |
|---|---|
| The model has no image input, or the resize fails | No look; the figure is shown; the result text is the same |
| SVG figure | Shown; never looked at |
| The same file shown twice unchanged | Two rows, one snapshot file |
| The file is rebuilt and shown again | Two rows, two snapshots; the first row keeps the first image |
| The source file is deleted later | The row is unchanged; the `Source` link opens a tab that reports the missing file |
| `script` or `data` does not exist at call time | Left out of `details`; no link |
| The script is changed or deleted after the figure was shown | `Saved with the figure` opens the script as it was; `Current files` opens the new one, or a tab that reports the missing file |
| The data is changed or deleted later | The `Data` link opens the current file, or a tab that reports the missing file. Nothing of the earlier data is kept |
| A script over 1 MiB (a notebook with stored output), or one that cannot be read | No copy; only the `Current files` link; the call succeeds |
| One script makes ten figures | One copy, ten rows that name it |
| A script copy removed by the store's limit | Its link opens a tab that reports the missing file; the `Current files` link stays |
| Snapshot removed by hand | The row's failed state |
| Agent deleted | Its `figures/<agentId>/` folder is removed, unless another agent record (archived included) lists that id in `figureSources` (`AgentManager.keepsFigures`). The start-up sweep removes folders that no record names as its own id or in `figureSources` |
| A session imported into another agent, whose original agent is later deleted | The imported rows show the failed state. Accepted |
| Fork | A new agent. Its history rows still point into the source's folder; the fork's `figureSources` is the source's own `figureSources` plus the source id, so deleting the source keeps the folder until the fork is deleted too (then the next start-up sweep removes it). Nothing is copied, and the per-agent cap applies to the folder's own agent |
| Daemon restart | Rows rebuild from the session file; snapshots are on disk |
| Client connected through the relay | The image is one download by path per figure, cached; frames carry `details.figure` only |
| Older daemon (no tool) | The model has no `show_figure`; nothing changes |
| Older workbench against a new daemon | The ordinary tool card, without an image |
| The built-in extension fails to load | It registers nothing; Pi runs without the tool; sessions start as before |
| `agents.providers.pi.command` points at another Pi | The same `-e` is passed; the extension needs only what Pi supplies |
| Home folder full, or its quota reached | The tool fails with the write error and removes its temporary file; nothing is shown |
| An agent shows figures in a loop | One at a time; the store stays under 500 MiB, the oldest rows lose their image and their script copy |
| A 15000 × 15000 PNG under 20 MiB | Shown; no look (over 40 megapixels), no decode in the Pi process |
| Forty figures shown in one message | Forty rows, made one after another; the model gets a copy of the first three that qualify for a look, and the other results say "Not looked at" |
| One figure per reply, restyled over many replies | Every one is looked at: the count starts again with each reply |
| Five figures in one message, the first two with `look: false` | The third, fourth and fifth are looked at: only attached looks count |
| A history with hundreds of figure rows, scrolled fast | Two downloads at a time; those for rows that left the screen are cancelled |
| A snapshot that cannot be downloaded | The failed state with **Retry**; no request for it for 5 minutes otherwise |
| An agent rewrites an inline image's file in each of 100 tool calls | One size-and-time request per 5 s for that image while it is on screen, and one download per change seen |

## Dependencies on other specs

- [extension-tool-calls.md](extension-tool-calls.md), [questionnaire-form.md](questionnaire-form.md): `details`
  and `images` on a completed `tool`-kind call, live and hydrated (seen live 2026-12-08 for rpiv's tool).
- [inline-image-rendering.md](inline-image-rendering.md): the cache this feature reuses and changes (D8). D8
  reverses its accepted behaviour "Image file changes on disk after being rendered: stale image is kept" and
  its out-of-scope item "Live refresh of an inline image"; that spec is updated when D8 is built.
- [managed-python.md](managed-python.md): independent. `show_figure` needs no Python.
- Root `AGENTS.md` § Pi dependency posture: the built-in extension uses Pi's extension API (`registerTool`,
  `resizeImage`, `detectSupportedImageMimeTypeFromFile`, `ctx.model.input`); re-check it on a Pi bump. It mirrors
  nothing outside the repository: tool and renderer are both here.

## Acceptance criteria

- [ ] Given a daemon-started Pi session, then the model's tool list has `show_figure`; a Pi process started for
      the model list does not load the extension.
- [ ] Given `show_figure` on a PNG, then a file `figures/<agentId>/<sha256>.png` equal to the source exists, the
      completed call carries `details.figure` that `figureDetailsSchema` accepts, and the row is a figure card
      with title, caption and links.
- [ ] Given the source file is overwritten and shown again, then the first row still shows the first image.
- [ ] Given `show_figure` with a `script`, then `details.figure.scriptSnapshot` names a file under
      `figures/<agentId>/` equal to the script, with the script's extension; given the script is then
      rewritten, the row's saved link shows the first version in a tab labelled `<name> (saved)` and its
      current link shows the new one.
- [ ] Given a `script` of 2 MiB, then the call succeeds, `scriptSnapshot` is absent and the row has only the
      current link.
- [ ] Given `data` naming a file, then the tool never opens it and the figures folder holds no copy of it.
- [ ] Given a model with image input, then the result holds one image block of at most 1024 px a side and
      128 KiB; given a model without it, or `look: false`, or an SVG, or an image over 40 megapixels, then it
      holds none and the call succeeds. In every case the frames sent to clients hold no image.
- [ ] Given a missing file, a 21 MiB file or a PDF, then the call fails with a message naming the cause, and the
      row is an ordinary failed tool card.
- [ ] Given a daemon restart, then the figure row and its image are back from the session file.
- [ ] Given the agent is deleted, then its figures folder is gone; given a folder under `figures/` with no agent,
      then the next start removes it.
- [ ] Given `#figure`, `png`, `many` and `wide` on the dev daemon, then the cards render, no row jumps when an
      image loads, and each image sits on the light surface in a dark theme.
- [ ] Given `#figure missing`, then the failed state shows; given `#figure bad`, then the ordinary tool card.
- [ ] Given a figure row among tool calls, then it is never folded or grouped.
- [ ] Given an inline `![](plot.png)` on screen and a tool call that rewrites `plot.png`, then the image updates
      within a second of the call's end, after one size-and-time request and one download.
- [ ] The single binary: a Pi session started by a compiled daemon has the tool, and a look works.
- [ ] Given 40 `show_figure` calls in one assistant message, then they run one after another (asserted on
      overlapping start and end times).
- [ ] Given 40 `show_figure` calls in one assistant message with a vision model, then exactly three results
      hold an image block and the other 37 end with "Not looked at: three looks per reply."; given the model's
      next message shows one figure, then that one holds an image block.
- [ ] Given an agent that shows 600 MiB of distinct images, then its figures folder is under 500 MiB and the
      newest figure is present.
- [ ] Given the extension file replaced by one that throws on load, then a session starts and runs a turn.
- [ ] Given a timeline of 200 figure rows scrolled top to bottom, then no more than two downloads were open at
      any time, and the daemon received a cancel for those that left the screen.
- [ ] Given a figure whose snapshot is missing, when its row is mounted ten times in a minute, then the daemon
      received one request for it.
- [ ] Given an inline image on screen and 100 tool calls that do not touch its file, then no bytes of it were
      downloaded again.
- [ ] Given a figure turn of any size, then the daemon started no process for it (process count before and
      after, live check).
- [ ] Live check against a real Pi: a Matplotlib plot made, shown, restyled and shown again; the look caught by
      a vision model; a text-only model; results in `packages/server/docs/timeline-figures-live-results.md`.

## Test plan

- Protocol: `figureDetailsSchema` accepts the shape, tolerates unknown fields, rejects a missing `snapshot`.
- Server: the extension's `execute` against a temporary folder (snapshot bytes and name, types, size limit,
  `script`/`data` rule, the script copy with its extension and its 1 MiB limit, a data path that is never
  opened, look on, off, no image input, failed resize), its output parsed by the protocol schema;
  `buildPiArgs` (create and resume agree, `-e` present); `figure-store` (delete, sweep); the mock's
  `figure-script.test.ts`.
- Workbench (pure, Vitest): `figure-details.test.ts` (each rejection rule, the two link groups with and without
  a script copy), the fold rule with a figure row, the cache's stale and immutable paths.
- Browser: dev daemon with the `#figure` recipes, both themes, a narrow pane.
- Binary: `npm run test:binary` gains a check that the extension file is in the version folder.
- Load (§ Load safety): the sequential mode on the registration; the store's limit and its one count per
  process; the look skipped by pixel count without a decode; the count of three, its reset on `turn_start`, a
  failed resize and a `look: false` call not counting; `tool-arguments.ts` dropping `images` for `show_figure`;
  the cache's queue of two, its cancel at zero rows and its 5-minute memory of a failure; the refresh asking for
  size and time only.

## TODO(verify)

- ~~`-e <file>` loads inside the compiled single binary from the version folder, and `typebox` and
  `@earendil-works/pi-coding-agent` resolve there.~~ Seen 2026-12-10 (s179/t003): a linux-x64 binary with
  the file in `builtin-extensions/` beside it listed `show_figure` among the session's tools, and a second
  extension imported both modules (`resizeImage` is a function there; it was not run). macOS: not run.
- What Pi does in RPC mode with `-e` on a missing or throwing file (expected: reports it and keeps running).
- ~~`resizeImage` works inside the compiled binary (its own notes say the worker may not load there and that it
  then resizes in-process).~~ Seen 2026-12-10 (s180/t005): a compiled daemon's session showed a PNG and the model
  described it.
- Whether Pi's `images.blockImages` and `images.autoResize` settings apply to an extension tool's image blocks.
- `ctx.model.input` for a custom OpenAI-compatible provider row (expected `["text"]`, so no look).
- ~~`file_download_request` with `length: 0` and no `offset` answers `totalBytes` and `mtimeMs` and sends no data.~~
  It was refused (`invalid_range`); since s180/t004 it answers them with `Begin` and `End` and no chunk.
- `executionMode: "sequential"` on a tool also holds against calls of other tools in the same message, or only
  against its own (either is enough here). Read in Pi 1.8.0's `agent-loop.js` (s179/t002): one sequential call
  makes the whole batch of that message sequential. Not run live (s180/t005).
- `turn_start` reaches an extension in RPC mode before the tool calls of that response run (Pi's extension
  guide, 1.8.0: "Fired for each turn (one LLM response + tool calls)"), so the count is zero for a reply's
  first figure. Read in Pi 1.8.0's `agent-loop.js` (s179/t002): emitted at the start of each turn, before the
  model request. Not run live (s180/t005).
- The cost of counting a 500 MiB figures folder once per Pi process on network storage.
- The existing inline `![](path)` route has not been run live with a Matplotlib output.

## Appendix — proposed layout (2026-12-10, not yet approved)

The SVG uses the workbench's theme variables and renders in the omp chat view; in other viewers read it as a
layout sketch.

```svg
<svg viewBox="0 0 900 490" xmlns="http://www.w3.org/2000/svg" font-family="ui-sans-serif, system-ui, sans-serif" font-size="14">
  <line x1="22" y1="38" x2="22" y2="490" stroke="var(--border)" stroke-width="2"/>
  <circle cx="22" cy="24" r="11" fill="none" stroke="var(--accent)" stroke-width="1.5"/>
  <path d="M16 29 L20 23 L24 26 L28 19" fill="none" stroke="var(--accent)" stroke-width="1.5"/>
  <rect x="48" y="8" width="840" height="470" rx="8" fill="var(--surface)" stroke="var(--border)"/>
  <text x="64" y="34" font-weight="600" fill="var(--fg)">Dihedral energy, fit against scan</text>
  <text x="808" y="34" text-anchor="end" fill="var(--accent)" font-size="13">Open</text>
  <text x="872" y="34" text-anchor="end" fill="var(--accent)" font-size="13">Save</text>
  <line x1="48" y1="50" x2="888" y2="50" stroke="var(--border)"/>
  <rect x="64" y="62" width="808" height="310" rx="4" fill="#ffffff" stroke="var(--border)"/>
  <line x1="130" y1="330" x2="820" y2="330" stroke="#333333"/>
  <line x1="130" y1="90" x2="130" y2="330" stroke="#333333"/>
  <path d="M130 300 C 220 120, 300 120, 380 250 S 540 320, 620 180 S 760 120, 820 240" fill="none" stroke="#1f77b4" stroke-width="2"/>
  <g fill="#d62728">
    <circle cx="130" cy="298" r="3.5"/><circle cx="215" cy="170" r="3.5"/><circle cx="300" cy="150" r="3.5"/>
    <circle cx="380" cy="252" r="3.5"/><circle cx="470" cy="300" r="3.5"/><circle cx="560" cy="262" r="3.5"/>
    <circle cx="640" cy="170" r="3.5"/><circle cx="730" cy="150" r="3.5"/><circle cx="820" cy="238" r="3.5"/>
  </g>
  <text x="475" y="358" text-anchor="middle" font-size="12" fill="#333333">Dihedral angle (deg)</text>
  <text x="96" y="214" text-anchor="middle" font-size="12" fill="#333333" transform="rotate(-90 96 214)">Energy (kcal/mol)</text>
  <text x="64" y="398" fill="var(--fg)">Fitted OPLS dihedral (line) against the Gaussian scan (points); RMSE 0.21 kcal/mol.</text>
  <text x="64" y="430" font-size="13" fill="var(--muted)">Saved with the figure</text>
  <text x="210" y="430" font-size="13" fill="var(--muted)">Script</text>
  <text x="254" y="430" font-size="13" fill="var(--accent)" font-family="monospace">dihedral_fit.py</text>
  <text x="64" y="454" font-size="13" fill="var(--muted)">Current files</text>
  <text x="210" y="454" font-size="13" fill="var(--muted)">Script</text>
  <text x="254" y="454" font-size="13" fill="var(--accent)" font-family="monospace">dihedral_fit.py</text>
  <text x="398" y="454" font-size="13" fill="var(--muted)">Data</text>
  <text x="434" y="454" font-size="13" fill="var(--accent)" font-family="monospace">data.csv</text>
  <text x="522" y="454" font-size="13" fill="var(--muted)">Source</text>
  <text x="572" y="454" font-size="13" fill="var(--accent)" font-family="monospace">dihedral_fit.png</text>
</svg>
```
