# Sunset of the relay and the web client

> Part of: [MAIN-SCOPE.md](../MAIN-SCOPE.md)
> Status: planned 2026-12-23 (sprints 206–210)
> Retires: [relay-multi-client.md](relay-multi-client.md), [../architecture/relay-e2ee.md](../architecture/relay-e2ee.md),
> [../architecture/relay-protocol.md](../architecture/relay-protocol.md), the relay half of
> [desktop-relay-ssh.md](desktop-relay-ssh.md), [web-ui-agent-deep-link.md](web-ui-agent-deep-link.md)

## Purpose

Remove the relay (server, protocol 2, encrypted channel, pairing links) and the web client ("Pi Studio Lite") from Pi
Studio. Nobody uses them, the hosted servers and their DNS records are gone, and a pairing link is a non-expiring
credential that bypasses the daemon's password. What is left: the desktop app and the CLI, connecting directly or over SSH.

## Decisions

| # | Decision | Source |
|---|---|---|
| R1 | Both are removed completely; no deprecation period, no fallback, no compatibility alias | Owner, 2026-12-23 |
| R2 | The hosted relay, web client and DNS records are already decommissioned; nothing in this plan touches production | Owner, 2026-12-23 |
| R3 | The desktop app drops `relay` entries from `daemons.json` when it opens it and keeps every other entry | Proposal, accepted with "go" |
| R4 | Dropping an entry also deletes its pairing link from the secret store and its `daemon-state/<id>.json`; the user is told once | Proposal |
| R5 | `daemons.json` stays version 3: an older app reads the rewritten file unchanged | Proposal |
| R6 | `SecretKind::PairingLink` stays in `crates/secrets`, only so that old items can be named and deleted | Proposal |
| R7 | The daemon ignores an old `daemon.relay` block and logs one warning; it deletes `daemon-keypair.json` at start | Proposal, confirm in s208 |
| R8 | `createBrowserHost` stays: the desktop host is built on it. Its relay and "Lite" parts go | Proposal |
| R9 | Browser-based UI development moves to the desktop frontend's Vite server with a dev-only daemon proxy | Proposal |
| R10 | Wire values already published (`daemon_status` `transport: "relay"`) stay in the schema, unread (append-only rule); the relay fixtures go, with a `formatVersion` bump | Proposal |
| R11 | All five sprints ship in one pull request: between them the UI, the CLI and the daemon disagree | Proposal |

## Desktop migration (R3–R6)

`decode_registry_any` removes every entry whose `kind` is `relay` from the JSON **before** the typed decode, for file
versions 1, 2 and 3, and returns their ids. Without this step the unknown kind makes the whole document `WrongShape`: the
file is set aside and the user loses the direct and SSH entries too.

At open, for each returned id: delete the store item `<id>/pairingLink`, delete `daemon-state/<id>.json`, then write
`daemons.json` without the entries. Secrets go first, so a crash in between is repaired by the next start (every step can
be repeated). A `lastUsedId` that named a dropped entry becomes null, so the app opens on `local`.

| Condition | Behaviour |
|---|---|
| The store will not delete a link | The entry is dropped all the same; notice `secret_not_removed` with the id |
| A version 1 file holds the link itself | It is never copied to the store; the rewritten file does not have it |
| A relay entry with a malformed id | Dropped; there is no item to delete |
| No relay entry | No store call, no notice, the file's bytes are unchanged |

New boot notice: `{ "kind": "relay_entries_removed" }`. The page must also accept `secret_not_removed` at boot: it did
not, so a refused delete at start failed the whole boot.

## Acceptance criteria

- [x] An app folder with local, direct, SSH and relay entries opens with the first three intact and one notice.
- [x] After that start no pairing link is in the secret store or in any file of the folder.
- [x] `git grep -iE 'relay|pairing'` over `packages desktop docker scripts .github` finds only: the migration, R6, R7, R10,
      and unrelated uses of the word.
- [ ] `packages/relay` and `packages/web-client` are gone; four packages are published; one Docker image is built.
- [x] `pi-studio daemon start --json` has no pairing field; `daemon pair`, `daemon rotate-key` and the `relay` group are gone.
- [ ] The desktop app connects to a local, a direct and an SSH daemon.
- [x] npm gates and `cargo xtask ci` are green.

Not seen: 4 (the Docker image was not built) and 6 (no live run of the desktop app against local, direct and SSH daemons).
