//! What the webview may call: twenty-six commands, and nothing else of the app is reachable from it.
//!
//! The list is enforced by Tauri, not by this file: `build.rs` names the commands, and
//! `capabilities/default.json` grants `allow-boot`, `allow-engine-command`, `allow-daemon-resolve-current`, `allow-daemon-switch`, `allow-storage-set`, `allow-dialog-confirm`,
//! `allow-dialog-alert`, `allow-open-external`, `allow-save-begin`, `allow-save-write`,
//! `allow-save-finish`, `allow-save-discard`, `allow-upload-pick`, `allow-transfer-upload`, `allow-transfer-save`,
//! `allow-transfer-cancel`, `allow-transfers-set`, `allow-preview-mount`,
//! `allow-preview-release`, `allow-transport-open`, `allow-ssh-config-hosts`, `allow-window-set-zoom`,
//! `allow-onboarding-attempt`, `allow-onboarding-select`, `allow-onboarding-finish` and `allow-onboarding-app-name` to the main window, and listening for events (`core:event:allow-listen`
//! and `allow-unlisten`: Tauri cannot scope them to names, so the app emits only `daemons_changed`,
//! `daemons_manage`, `onboarding_tour`, `connection_resume`, `transfer_progress` and `update_changed`). A command missing from either
//! is refused before it runs. Keep the three in step; the tests at the end of this file check what
//! the page can reach.
// `#[tauri::command]` generates code beside each function that names `unreachable!`. This module
// holds nothing but the commands, so the allowance covers no code written by hand.
#![allow(clippy::unreachable)]

use std::sync::Arc;

use pistudiodesktop_engine::{is_cli_tool_command, run_cli_tool};
use pistudiodesktop_model::AppName;
use pistudiodesktop_shell::onboarding::Op;
use pistudiodesktop_shell::picked::{PickError, Picked, PickedFile};
use pistudiodesktop_shell::preview::{self, Previews};
use pistudiodesktop_shell::saves::{MAX_WRITE_BYTES, SaveError, Saves};
use pistudiodesktop_shell::supervisor::Supervisor;
use pistudiodesktop_shell::transfer_mode::TransfersMode;
use pistudiodesktop_shell::{Request, Services, daemons, dialogs, links};
use serde_json::{Value, json};
use tauri::ipc::InvokeBody;
use tauri::{Manager as _, State, ipc};

use crate::bridge::{Bridge, OnboardingGate};
use crate::daemons as app_daemons;
use crate::ssh_session::{HostList, SshSessions};
use crate::transfers::{self, TransferEngine, TransferFailure, Transfers};
use crate::transport::{self, Failure, Opened, Transport};

/// The page's first call, made before the workbench renders: the app's identity, every stored
/// key, the notices about files that were reset (handed out once), and whether previewed documents
/// can run scripts on this platform (`preview`).
#[tauri::command]
pub async fn boot(
    bridge: State<'_, Bridge>,
    transfers: State<'_, Transfers>,
    previews: State<'_, Previews>,
    transport: State<'_, Transport>,
    engine: State<'_, TransferEngine>,
    picked: State<'_, Arc<Picked>>,
    ssh: State<'_, SshSessions>,
) -> Result<Value, String> {
    // A reloaded page has no transfers running, whatever the old one last said, and holds none of
    // the preview URLs, picked files, proxied connections or file transfers it was given or opened:
    // nothing outlives it. The transfers are cancelled and the engine's connection closed before
    // the page's first answer, so that a transfer of the old page cannot finish into the new one.
    transfers.set(0);
    previews.clear();
    picked.clear();
    transport.close_all().await;
    // A host key the person refused is asked about again on the new page (S6).
    ssh.forget_refused_keys();
    engine.leave().await;
    unwrap_reply(bridge.ask(Request::Boot).await?)
}

/// Run an engine command for the page. `id` must be one of
/// [`pistudiodesktop_shell::daemons::PAGE_COMMANDS`]; any other is refused (`daemon.switch` is not
/// on the list: a switch needs a confirm, a flush and a reload). Answers the command's result, or
/// its error text. `params` is an object, or absent for none.
///
/// `cli_tool.state` and `cli_tool.install` run on a thread of the blocking pool, on the local supervisor
/// ([`pistudiodesktop_engine::run_cli_tool`]): they look at the file system, and the install asks the login shell
/// for its environment again, which may take seconds; the thread that owns the session is never held up.
#[tauri::command]
pub async fn engine_command(bridge: State<'_, Bridge>, supervisor: State<'_, Arc<Supervisor>>, id: String, params: Option<Value>) -> Result<Value, String> {
    if daemons::page_may_run(&id) && is_cli_tool_command(&id) {
        let supervisor = Arc::clone(&supervisor);
        return off_thread(move || run_cli_tool(Some(&*supervisor), &id).map_err(|e| e.to_string())).await?;
    }
    unwrap_reply(bridge.ask(Request::Engine { id, params: params.unwrap_or(Value::Null) }).await?)
}

/// What to dial for the current entry: `{ url, connect: true }`, or an error code. While
/// the local daemon is starting or being probed this waits for it (at most a few minutes), and
/// starts it when it is stopped and the setting says so. It runs off the session's thread, which
/// is never held up. Takes no id: the page is trusted with the entry it opens and no other. For a
/// local or direct entry the answer holds no password (`transport_open` reads it, in Rust); for a
/// relay entry `url` is the relay's address (`ws(s)://<relay host>`, or `ws://<host>` for a link
/// with a host hint), derived from the stored link, which no command returns. Nothing here
/// logs a secret.
#[tauri::command]
pub async fn daemon_resolve_current(bridge: State<'_, Bridge>, supervisor: State<'_, Arc<Supervisor>>) -> Result<Value, String> {
    let (access, supervisor) = (bridge.access(), Arc::clone(&supervisor));
    off_thread(move || supervisor.resolve_current(&access).and_then(daemons::dial_for_page)).await?
}

/// Open a connection to the current entry's daemon and answer `{ localUrl }`: a single-use
/// `ws://127.0.0.1:<port>/<token>` the page connects its own `WebSocket` to, once Rust's socket to
/// the daemon is open. `url` is what the page derived from the entry (a local or direct entry's
/// stored address, a relay entry's relay address); it is checked against the entry, never dialled
/// for its own sake. A relay entry is opened here too, by relay protocol 2 with the key of its
/// stored pairing link, and an SSH entry through a channel of the entry's shared SSH session. The
/// passwords and the link stay in Rust. Errors are `{ code, message }`
/// ([`Failure`]): a dial's codes, the relay's reasons (`wrong_key`, `daemon_offline`, …),
/// `invalid_link` and the SSH codes (`auth_failed`, `host_key_unknown`, `daemon_not_running`, …).
/// Takes the calling webview's origin from the webview.
/// A connection that opened says the daemon is reachable, so a file transfer that waits to try
/// again does it now (the engine only ever serves the current entry, which is the one just opened).
#[tauri::command]
pub async fn transport_open<R: tauri::Runtime>(
    webview: tauri::Webview<R>,
    bridge: State<'_, Bridge>,
    transport: State<'_, Transport>,
    engine: State<'_, TransferEngine>,
    ssh: State<'_, SshSessions>,
    url: String,
) -> Result<Opened, Failure> {
    let page = webview.url().map_err(|e| Failure { code: "proxy_failed", message: format!("The page's address is not known: {e}.") })?;
    let origin = transport::origin_of(&page)?;
    let opened = transport.open(&bridge.access(), &ssh, &origin, &url).await.map(|local_url| Opened { local_url })?;
    engine.wake();
    Ok(opened)
}

/// The plain `Host` names of `~/.ssh/config` and its includes, in file order, at most 256, as
/// `{ hosts: [{ alias, hostName?, user?, port?, identityFile?, jump? }] }`: what the SSH form of
/// the Daemons screen offers (choosing one stores only its alias). An absent file is an empty list;
/// a file that does not parse is refused with `{ code: "ssh_config", message }`. The file is read
/// and never written, and nothing is logged.
#[tauri::command]
pub async fn ssh_config_hosts(ssh: State<'_, SshSessions>) -> Result<HostList, Failure> {
    ssh.config_hosts().await
}

/// Switch the window to another daemon entry: ask first when file transfers are running, have the
/// registry switch (the entry being left is written to disk, the new one recorded as last used)
/// and reload the page, which then boots on the new entry. Answers `"cancelled"` when the user
/// declined the question, an error (`not_found` for an unknown id), and nothing on success: the
/// page is gone by then. Whether to switch when `id` is already current is the caller's call.
#[tauri::command]
pub async fn daemon_switch<R: tauri::Runtime>(window: tauri::WebviewWindow<R>, id: String) -> Result<Option<&'static str>, String> {
    let handle = window.app_handle().clone();
    off_thread(move || app_daemons::switch_window(&handle, &window, &id)).await?
}

/// The first-run onboarding added the entry `id` and has not connected it (`null` clears the record): the next
/// start removes an entry that is still recorded (`swe/features/desktop-onboarding.md` O5). Answers `null`; refused
/// with `done` (the onboarding is over) or `not_found` (`id` is no entry's id).
#[tauri::command]
pub async fn onboarding_attempt(bridge: State<'_, Bridge>, id: Option<String>) -> Result<Value, String> {
    unwrap_reply(bridge.ask(Request::Onboarding(Op::Attempt { id })).await?)
}

/// Make the entry `id` current without reloading the page (O4) and answer `{ storage }`, the entry's workbench
/// keys, which the page adopts as `boot` would have given them. Refused with `done`, `not_found`, or `busy` while a
/// daemon connection, an SSH session or a file transfer is open.
#[tauri::command]
pub async fn onboarding_select(bridge: State<'_, Bridge>, id: String) -> Result<Value, String> {
    unwrap_reply(bridge.ask(Request::Onboarding(Op::Select { id })).await?)
}

/// End the onboarding (O6): `done` is stored, and the native menu's Daemons items and Welcome Tour are enabled.
/// Answers `null`; never refused, and a second call does nothing. The gate is opened first: the menu that the
/// owner thread's change draws then already reads it.
#[tauri::command]
pub async fn onboarding_finish(bridge: State<'_, Bridge>, gate: State<'_, Arc<OnboardingGate>>) -> Result<Value, String> {
    gate.set_done(true);
    unwrap_reply(bridge.ask(Request::Onboarding(Op::Finish)).await?)
}

/// Store the name the window title and the toolbar show (N1: `name` is `pi-studio` or `molagent`) and title the window
/// at once. Allowed in every stage of the onboarding. Answers `null`; refused with `write_failed` when `settings.json`
/// cannot be written and `unknown_name` for any other name. A title the window refuses is logged: the name is stored.
#[tauri::command]
pub async fn onboarding_app_name<R: tauri::Runtime>(window: tauri::WebviewWindow<R>, bridge: State<'_, Bridge>, name: String) -> Result<Value, String> {
    let name = AppName::parse(&name).ok_or_else(|| "unknown_name".to_owned())?;
    let answer = unwrap_reply(bridge.ask(Request::Onboarding(Op::AppName { name })).await?)?;
    if let Some(title) = answer["title"].as_str()
        && let Err(e) = window.set_title(title)
    {
        log::warn!("the window title was not changed: {e}");
    }
    Ok(Value::Null)
}

/// One workbench key. Answers once the write is queued, not once it is on disk: the owner thread
/// checks the caps, keeps the value in memory and writes the file within a second. A refused
/// write is logged there and the page is not told (the workbench's `set` never throws).
///
/// Not `async`: Tauri runs this on the thread that receives the page's calls, in the order the
/// page made them, and queueing never blocks. An async command could be scheduled out of order,
/// and then the older of two writes of one key could win.
#[tauri::command]
pub fn storage_set(bridge: State<'_, Bridge>, key: String, value: String) -> Result<(), String> {
    bridge.post(Request::StorageSet { key, value })
}

/// A native confirmation: `true` only when the user pressed the affirmative button, `false` for
/// the other button and for closing the dialog. The text is cut at 8,192 characters. Answers once
/// the dialog is closed; storage writes and the control socket are not held up meanwhile.
#[tauri::command]
pub async fn dialog_confirm(services: State<'_, Services>, message: String) -> Result<bool, String> {
    blocking(&services, move |services| dialogs::confirm(services, &message)).await
}

/// A native message. Answers, with nothing, once the user has closed it. The text is cut like
/// [`dialog_confirm`]'s.
#[tauri::command]
pub async fn dialog_alert(services: State<'_, Services>, message: String) -> Result<(), String> {
    blocking(&services, move |services| dialogs::alert(services, &message)).await
}

/// Open a link in the system's default application. The URL is checked here ([`links::check`]):
/// only `http`, `https` and `mailto` leave the app. A refused URL is ignored and logged with its
/// scheme only, and so is one the system could not open: the page is told nothing either way.
#[tauri::command]
pub async fn open_external(services: State<'_, Services>, url: String) -> Result<(), String> {
    blocking(&services, move |services| {
        if let Err(why) = links::open(services, &url) {
            log::warn!("open_external: {why}");
        }
    })
    .await
}

/// Start saving a file: show the native save dialog suggesting `suggestedName` (cut down to a bare
/// file name here), and create a temporary file beside the path the user chose. Answers
/// `{ "handle": … }`, the one handle of this save, or `null` when the dialog was cancelled. The
/// page never learns the path. Answers once the dialog is closed.
#[tauri::command]
pub async fn save_begin(services: State<'_, Services>, saves: State<'_, Arc<Saves>>, suggested_name: String) -> Result<Option<Value>, String> {
    let (services, saves) = (Services::clone(&services), Arc::clone(&saves));
    let started = off_thread(move || saves.choose(&services, &suggested_name)).await?;
    started.map(|handle| handle.map(|handle| json!({ "handle": handle }))).map_err(|e| e.to_string())
}

/// Append bytes to an open save. The body is the bytes, raw (not a JSON array), at most 16 MiB; the
/// save is named by the `handle` header. Answers once the bytes are written, so the page sends the
/// next chunk only after this one.
#[tauri::command]
pub async fn save_write(saves: State<'_, Arc<Saves>>, request: ipc::Request<'_>) -> Result<(), String> {
    let handle = request.headers().get("handle").and_then(|value| value.to_str().ok()).ok_or("the `handle` header is missing")?.to_string();
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err("the bytes must be sent as a raw binary body".to_string());
    };
    // Checked before the copy that crosses to the writing thread.
    if bytes.len() > MAX_WRITE_BYTES {
        return Err(SaveError::TooLarge(bytes.len()).to_string());
    }
    let (saves, bytes) = (Arc::clone(&saves), bytes.clone());
    off_thread(move || saves.write(&handle, &bytes)).await?.map_err(|e| e.to_string())
}

/// End a save: the temporary file is flushed to disk and renamed over the destination. Answers
/// once that is done. The handle is spent, also when this fails.
#[tauri::command]
pub async fn save_finish(saves: State<'_, Arc<Saves>>, handle: String) -> Result<(), String> {
    let saves = Arc::clone(&saves);
    off_thread(move || saves.finish(&handle)).await?.map_err(|e| e.to_string())
}

/// Abandon a save: the temporary file is removed and the destination is as it was.
#[tauri::command]
pub async fn save_discard(saves: State<'_, Arc<Saves>>, handle: String) -> Result<(), String> {
    let saves = Arc::clone(&saves);
    off_thread(move || saves.discard(&handle)).await?.map_err(|e| e.to_string())
}

/// Pick files to upload: show the native open dialog for one or more files and answer
/// `[{ handle, name, size? }]`, or `[]` when the user cancelled. Rust keeps each file's path; the
/// page holds the handle, which works once, for `transfer_upload`. No answer holds a path. Refused
/// with `engine_off` under `--transfers page` before any dialog is shown. Answers once the dialog
/// is closed.
#[tauri::command]
pub async fn upload_pick(
    mode: State<'_, TransfersMode>,
    services: State<'_, Services>,
    picked: State<'_, Arc<Picked>>,
) -> Result<Vec<PickedFile>, TransferFailure> {
    transfers::require_engine(*mode)?;
    let (services, picked) = (Services::clone(&services), Arc::clone(&picked));
    let picked = off_thread(move || picked.pick(&services)).await.map_err(|e| TransferFailure::new("internal", e))?;
    picked.map_err(|e| TransferFailure::new(if e == PickError::Unavailable { "unavailable" } else { "internal" }, e.to_string()))
}

/// Upload a picked file (`handle`, from `upload_pick`) to `path` on the current daemon, through the
/// app's own connection to it, and answer `{ bytes }` once the daemon has confirmed the file.
/// `id` (1 to 64 letters, digits or hyphens) names the transfer in `transfer_progress` and
/// `transfer_cancel`; `path` is at most 4096 bytes. The handle works once. Errors are `{ code, message }`
/// ([`TransferFailure`]): `engine_off`, `invalid_request`, `unknown_handle`, `duplicate_id`, `cancelled` and the
/// rest of the engine's codes; no message holds a local path. Answers when the transfer has settled.
#[tauri::command]
pub async fn transfer_upload(
    mode: State<'_, TransfersMode>,
    engine: State<'_, TransferEngine>,
    picked: State<'_, Arc<Picked>>,
    id: String,
    handle: String,
    path: String,
) -> Result<Value, TransferFailure> {
    transfers::require_engine(*mode)?;
    let bytes = transfers::upload(&engine, &picked, &id, &handle, &path).await?;
    Ok(json!({ "bytes": bytes }))
}

/// Save the file at `path` on the current daemon into the open save `handle` (from `save_begin`) and
/// answer `{ bytes }` once the file is in place. From here the engine owns the save: the page must not
/// call `save_write`, `save_finish` or `save_discard` for it, and the engine discards it on any
/// failure. Errors and `id` as for [`transfer_upload`], and `destination_busy` for a destination
/// another save is writing. Answers when the transfer has settled.
#[tauri::command]
pub async fn transfer_save(
    mode: State<'_, TransfersMode>,
    engine: State<'_, TransferEngine>,
    saves: State<'_, Arc<Saves>>,
    id: String,
    handle: String,
    path: String,
) -> Result<Value, TransferFailure> {
    transfers::require_engine(*mode)?;
    let bytes = transfers::save(&engine, &saves, &id, &handle, &path).await?;
    Ok(json!({ "bytes": bytes }))
}

/// Cancel the transfer `id`; its own command answers `cancelled`. `{ cancelled: true }` when it was
/// queued, waiting or running, `{ cancelled: false }` for any other id: a cancel that reaches Rust
/// before its transfer does is remembered for a few seconds, and the transfer settles as `cancelled`
/// when it arrives. Async only because the engine starts tasks.
#[tauri::command]
pub async fn transfer_cancel(mode: State<'_, TransfersMode>, engine: State<'_, TransferEngine>, id: String) -> Result<Value, TransferFailure> {
    transfers::require_engine(*mode)?;
    Ok(json!({ "cancelled": engine.cancel(&id) }))
}

/// The page's count of file transfers (uploads and saves) that have not settled. Closing the window
/// asks first while it is above zero. A hint from the page: a wrong number only causes or skips a question.
#[tauri::command]
pub fn transfers_set(transfers: State<'_, Transfers>, count: usize) {
    transfers.set(count);
}

/// The zoom the page may set: its own ladder (Settings → Appearance) spans 0.5 to 2.
const ZOOM_RANGE: std::ops::RangeInclusive<f64> = 0.5..=2.0;

/// Set the window's page zoom (1 = 100%): the native zoom a browser's Ctrl/Cmd + and − apply, so
/// layout, pointer coordinates and device pixels follow it. The page owns and stores the level and
/// calls this at start and on each change. A factor outside 0.5 to 2 (or not a number) is refused.
#[tauri::command]
pub fn window_set_zoom<R: tauri::Runtime>(webview: tauri::Webview<R>, factor: f64) -> Result<(), String> {
    if !ZOOM_RANGE.contains(&factor) {
        return Err(format!("the zoom {factor} is outside 0.5 to 2"));
    }
    webview.set_zoom(factor).map_err(|e| format!("the zoom was not applied: {e}"))
}

/// Mount an HTML document for preview. Answers `{ "url": … }`, the address the document is served
/// from on the app's preview origin; a frame loads it as `<iframe sandbox="allow-scripts" src=…>`.
/// An error on a platform that cannot serve previews from an origin (the page keeps its `srcdoc`
/// frame), and when 32 documents or 32 MiB in total are already mounted. The document is never logged.
///
/// Not `async`: queueing a document is a map insert. The page mounts, then releases.
#[tauri::command]
pub fn preview_mount(previews: State<'_, Previews>, html: String) -> Result<Value, String> {
    let id = previews.mount(html).map_err(|e| e.to_string())?;
    Ok(json!({ "url": preview::url_for(&id) }))
}

/// Drop a mounted document by the URL [`preview_mount`] answered. An unknown URL is ignored.
#[tauri::command]
pub fn preview_release(previews: State<'_, Previews>, url: String) {
    previews.release_url(&url);
}

/// Run `work` with the services on a thread of the blocking pool. A dialog hook waits for the user,
/// so it runs neither on the main thread (where a sync command would) nor on one of the async
/// runtime's workers, and not on the thread that owns the session either.
async fn blocking<T: Send + 'static>(services: &State<'_, Services>, work: impl FnOnce(&Services) -> T + Send + 'static) -> Result<T, String> {
    let services = Services::clone(services);
    off_thread(move || work(&services)).await
}

/// Run `work` on a thread of the blocking pool: file writes and dialogs wait, and must not hold up
/// the main thread, the async runtime or the thread that owns the session.
async fn off_thread<T: Send + 'static>(work: impl FnOnce() -> T + Send + 'static) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(work).await.map_err(|e| format!("internal error: {e}"))
}

/// A shell reply, `{"ok": true, "result": …}` or `{"ok": false, "error": "…"}`, as a `Result`.
fn unwrap_reply(mut reply: Value) -> Result<Value, String> {
    if reply["ok"] == true {
        Ok(reply.get_mut("result").map(Value::take).unwrap_or(Value::Null))
    } else {
        Err(reply["error"].as_str().unwrap_or("internal error: no reason given").to_string())
    }
}

#[cfg(test)]
mod tests;
