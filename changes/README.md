# Changelog fragments

Each user-visible change gets one file here, added in the pull request that makes the change. A
release's notes are the fragments added since that product's previous release
(`scripts/release/changelog.mjs`). Nothing is committed back when a release is made, so the files stay
here after they ship.

```md
---
type: fixed
products: desktop, daemon
---

Pasting an image into the composer no longer drops the text typed before it.
```

- **File name:** lowercase letters, digits and dashes, ending in `.md` (`composer-paste-image.md`). Put
  it directly in `changes/`, not in a subfolder.
- **`type`:** `breaking`, `added`, `changed`, `fixed` or `removed`.
- **`products`:** a comma-separated list of the releases that carry the change:
  - `desktop`: the desktop app (`desktop-v*`). This includes everything the window shows, which comes
    from the workbench and the ui-library.
  - `daemon`: the daemon, the CLI and the npm packages (`daemon-v*`, npm).

  A workbench change is `desktop`, and a server change is `daemon`. A change that both sides need is
  both.
- **The text:** one or two sentences in plain language, written for someone who uses Pi Studio, not
  for someone who builds it. Say what changed for them. Leave out sprint numbers, file names and
  internal names. Markdown works (code spans, links, a short list), but headings do not.

One file per change: a pull request with three changes adds three files. A pull request that changes
nothing a user sees (tests, CI, specs, internal refactors) adds no file and gets the label
`no-changelog`. The `Changelog` check (`.github/workflows/changelog.yml`) fails without one or the
other, and it also fails when any fragment here is malformed.

Do not edit or rename a fragment after it has shipped: renaming one puts it in the next release's
notes a second time. To correct published notes, edit the GitHub release. You may delete fragments
that have shipped; past notes stay as they are.
