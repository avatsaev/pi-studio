//! The control protocol: what automation can ask of a running app. Transport-free: the desktop
//! app feeds it from a loopback socket, tests and the `view` example call [`handle`] directly.
//!
//! - `engine.execute {command, params?}`: run any command by id
//! - `engine.commands`: the registry, with what is enabled now
//! - `ui.inspect`: the UI state, the settings (and the stored `appName`, `pi-studio` or `molagent`), the daemon registry (no secret), `connection: { secretStore, transports, lastError, resumeSignals }`, `transfers`, `update` (the self-update's state, this app's version, the install kind, the setting and the manifest, never a path, a key or an address but the release page's), `usage` (`{ enabled, sending, blocked? }`: never the usage ID), `onboarding` (`{ stage, forced, attempt? }`: the effective stage of this run, the entry the onboarding added and has not connected) and the menu bar: exactly what the frontend draws
//! - `ui.set {}`: change UI state; it has no field yet, so any field is an error

use std::sync::mpsc::{Receiver, Sender, channel};

use serde_json::{Value, json};

use crate::daemons::{self, LocalOp};
use crate::{AppShell, menus, onboarding, usage};

pub const METHODS: &[&str] = &["engine.commands", "engine.execute", "ui.inspect", "ui.set"];

/// What can be asked of the shell.
#[derive(Clone, Debug, PartialEq)]
pub enum Request {
    /// A control-protocol call. The only kind automation can send.
    Control { method: String, params: Value },
    /// The page's first call: the boot snapshot, see [`crate::page::boot`].
    Boot,
    /// One workbench key from the page, see [`crate::page::storage_set`].
    StorageSet { key: String, value: String },
    /// Write every unwritten stored key now: the app asks it when it quits.
    Flush,
    /// Switch the current daemon entry for a page about to be reloaded: runs `daemon.switch`, then
    /// drops the keys the page being left still sends until the new page boots
    /// (see [`crate::AppShell::awaiting_boot`]). Never from automation.
    SwitchEntry { id: String },
    /// An engine command from the page, if it is on [`crate::daemons::PAGE_COMMANDS`].
    Engine { id: String, params: Value },
    /// A short operation of the local-daemon supervisor; never from automation.
    Local(LocalOp),
    /// The app's usage-data moments (launch, tick, close); never from automation. The answer's
    /// result is the request to send, or null (see [`crate::usage::answer`]).
    Usage(crate::usage::UsageOp),
    /// The first-run onboarding's three page requests (attempt, select, finish); never from
    /// automation. See [`crate::onboarding::Op`].
    Onboarding(crate::onboarding::Op),
}

/// One request on its way to the thread that owns the shell, with the channel its reply goes
/// back on.
pub struct Envelope {
    pub request: Request,
    pub reply: Sender<Value>,
}

impl Envelope {
    pub fn new(request: Request) -> (Self, Receiver<Value>) {
        let (reply, rx) = channel();
        (Self { request, reply }, rx)
    }
}

/// `{"ok": true, "result": …}` or `{"ok": false, "error": "…"}`.
pub fn reply(result: Result<Value, String>) -> Value {
    match result {
        Ok(result) => json!({"ok": true, "result": result}),
        Err(error) => json!({"ok": false, "error": error}),
    }
}

/// Answer one control-protocol call.
pub fn handle(app: &mut AppShell, method: &str, params: &Value) -> Value {
    reply(match method {
        "engine.execute" => execute(app, params),
        "engine.commands" => app.run("command.list", Value::Null),
        "ui.inspect" => Ok(view(app)),
        "ui.set" => set(app, params),
        other => Err(format!("unknown method `{other}`; methods: {}", METHODS.join(", "))),
    })
}

fn execute(app: &mut AppShell, params: &Value) -> Result<Value, String> {
    let id = params.get("command").and_then(Value::as_str).ok_or("missing `command`")?;
    app.run(id, params.get("params").cloned().unwrap_or(Value::Null))
}

/// Everything the frontend draws, and everything `ui.inspect` returns: what a person sees is
/// what an agent reads. `connection` is what an agent reads about how the app reaches daemons:
/// the kind of secret store (`keychain`, `file` or `memory`), never a secret; the proxied
/// connections now (`transports`: entry id, how it goes (`via`: `direct`, `relay` or `ssh`), state and four counters plus the peak bytes held in
/// each direction, from the app's [`crate::Services::transports`] hook; empty without one), the SSH session (`ssh: { state, hops, channels }`, counts only)
/// and the last connection error (`lastError: { code, atMs }` or null); and the counts of resume signals
/// sent since launch (`resumeSignals: { wake, network }`). `transfers` is the transfer engine's view (the launch
/// mode, the bulk connection, the active transfers, counts and the peak bytes held, from
/// [`crate::Services::transfers`]; empty without a hook). `update` is [`crate::update::Updater::inspect`]: the state's fields and
/// `current` (this app's version), `kind`, `checksEnabled` (the `checkForUpdates` setting), `manifest`, `lastCheckAt?` and `lastError?`.
/// No address, user name, fingerprint, token, path, handle or message is in it.
pub fn view(app: &mut AppShell) -> Value {
    let proxied = app.services.transports.as_ref().map(|hook| hook()).unwrap_or_default();
    let transfers = crate::transfers_view::TransfersView::new(app.transfers, app.services.transfers.as_ref().map(|hook| hook()).unwrap_or_default());
    json!({
        "ui": app.ui,
        "settings": onboarding::settings_view(app),
        "daemons": daemons::view(app),
        "connection": {
            "secretStore": daemons::secret_store_kind(app),
            "transports": proxied.transports,
            "ssh": proxied.ssh,
            "lastError": proxied.last_error,
            "resumeSignals": app.resume.counts(),
        },
        "transfers": transfers,
        "update": app.update.inspect(&app.info.version, app.session.settings().check_for_updates),
        "usage": usage::inspect_view(app),
        "onboarding": onboarding::inspect_view(app),
        "menus": menus::model(app),
    })
}

/// `ui.set` takes an object with no field yet: `{}` succeeds, any field is an error and nothing
/// changes.
fn set(_: &mut AppShell, params: &Value) -> Result<Value, String> {
    let fields = params.as_object().ok_or("`ui.set` takes a JSON object")?;
    match fields.keys().next() {
        Some(other) => Err(format!("unknown field `{other}`")),
        None => Ok(Value::Null),
    }
}
