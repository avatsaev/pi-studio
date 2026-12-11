//! The daemon registry as the page and the background runner reach it: the view both the boot
//! snapshot and `ui.inspect` hold, the commands the page may run, who is told about a change, and
//! the local-daemon operations that cross to the thread that owns the session.
//!
//! The view never holds a password or a pairing link. The only answers that do, "what to dial"
//! and "what to bridge", are [`Request::Local`] with [`LocalOp::Resolve`] or [`LocalOp::Bridge`]
//! and nothing else, and those answers carry the
//! name of the secret to read, not the secret: the caller reads the store off the owner thread
//! (see `docs/architecture.md` § Decisions).

use pistudiodesktop_engine::{BridgePassword, BridgePlan, Dial, DialPlan, LocalRequest, RemoteAction, RemoteRequest, Session, SshPlan};
use pistudiodesktop_model::{EntryId, FailReason, Kind, LocalState, RemoteState, Secret, SshFields};
use serde_json::{Value, json};

use crate::AppShell;
use crate::cli_answers;

/// The engine commands the page may run (`engine_command`). `daemon.switch` is not here: a switch
/// needs a confirm, a flush and a reload, which the app does itself. The `update.*` commands are:
/// they take no params, and the state decides what they do. The `cli_tool.*` commands are too, but the app runs them
/// on a worker thread (they look at the file system and ask the login shell), not on the thread that owns the session.
pub const PAGE_COMMANDS: &[&str] = &[
    "daemon.list",
    "daemon.add",
    "daemon.update",
    "daemon.remove",
    "daemon.local.start",
    "daemon.local.stop",
    "daemon.local.restart",
    "daemon.local.refresh",
    "daemon.local.update",
    "daemon.remote.start",
    "daemon.remote.refresh",
    "daemon.remote.install",
    "daemon.remote.update",
    "daemon.remote.stop",
    "daemon.remote.restart",
    "settings.get",
    "settings.set",
    "cli_tool.state",
    "cli_tool.install",
    "update.check",
    "update.install",
    "update.restart",
];

/// The event the page is told of a change with.
pub const CHANGED_EVENT: &str = "daemons_changed";

/// Whether the page may run the engine command `id`.
pub fn page_may_run(id: &str) -> bool {
    PAGE_COMMANDS.contains(&id)
}

/// The oldest daemon the app works with, as the page is told it.
pub fn min_daemon_version() -> String {
    cli_answers::MIN_CLI_VERSION.to_string()
}

/// `{ currentId, entries, local, settings, secretStore }`: the registry view, with no secret in it.
/// `secretStore` is the kind of the launch's secret store ([`secret_store_kind`]).
pub fn view(app: &mut AppShell) -> Value {
    let mut list = app.session.execute("daemon.list", Value::Null).unwrap_or(Value::Null);
    if let Some(fields) = list.as_object_mut() {
        fields.insert("settings".into(), app.session.execute("settings.get", Value::Null).unwrap_or(Value::Null));
        fields.insert("secretStore".into(), Value::from(secret_store_kind(app)));
    }
    list
}

/// The kind of secret store this launch uses: `keychain`, `file` or `memory` (a session without a
/// configuration directory, and the browser build). Fixed for the launch.
pub fn secret_store_kind(app: &AppShell) -> &'static str {
    #[cfg(not(target_arch = "wasm32"))]
    {
        app.session.secret_store().kind().as_str()
    }
    #[cfg(target_arch = "wasm32")]
    {
        let _ = app;
        "memory"
    }
}

/// The view to send the page when the registry, the local state, a setting or the onboarding's
/// effective stage (the menus' gate) changed since the last call; `None` when nothing did. The one
/// place that decides who is told.
pub fn take_change(app: &mut AppShell) -> Option<Value> {
    // Both are taken, so that neither is left to tell the next time.
    let (registry, onboarding) = (app.session.take_registry_changed(), app.onboarding.take_changed());
    (registry || onboarding).then(|| view(app))
}

/// Run an engine command for the page, if it is on [`PAGE_COMMANDS`].
pub fn page_command(app: &mut AppShell, id: &str, params: Value) -> Result<Value, String> {
    if !page_may_run(id) {
        return Err(format!("the page may not run `{}`", id.chars().take(64).collect::<String>()));
    }
    app.run(id, params)
}

/// What the supervisor needs from the session, taken together.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Batch {
    pub requests: Vec<LocalRequest>,
    /// The binary could not be run, its install failed, or the daemon is outdated: the user may have fixed
    /// the cause since (a start-up file that sets `PI_STUDIO_HOME`), so the shell
    /// environment is read again (the Retry of the Daemons screen).
    pub refresh_env: bool,
}

/// A short operation of the supervisor on the session, run on the thread that owns it.
#[derive(Clone, Debug, PartialEq)]
pub enum LocalOp {
    /// Take the queued requests and the settings they need.
    Take,
    /// Store a state a request passes through (`downloading`, `installing`); the session stays busy.
    Progress(LocalState),
    /// Store the state a request reached.
    Apply(LocalState),
    /// What to dial for the current entry: a [`DialPlan`], which names the secret to read and
    /// never reads it (a store read may block, and the owner thread never waits on one).
    Resolve,
    /// What the transport bridge dials for the current entry: a [`BridgePlan`] (the entry, the
    /// address, where the password is), or the code `transport_open` refuses with. Never reads the store.
    Bridge,
    /// Run the engine command `id` (`daemon.local.refresh` and the like).
    Request(String),
    /// An operation of the remote daemon's side, for the current SSH entry.
    Ssh(SshOp),
}

/// A short operation of the app's SSH side on the session, run on the thread that owns it. None of
/// them reads the secret store, and no answer holds a secret.
#[derive(Clone, Debug, PartialEq)]
pub enum SshOp {
    /// What opening the current SSH entry needs: an [`SshPlan`] (the fields, and which secrets
    /// exist), or `no_current` or `wrong_kind`.
    Plan,
    /// Take the remote daemon requests queued since the last call.
    Take,
    /// Store the state a request reached for `entry` (`true` unless `entry` is no longer current).
    Apply { entry: EntryId, state: RemoteState },
    /// Store a state learned without a request (`true` unless `entry` is no longer current).
    Set { entry: EntryId, state: RemoteState },
}

/// Answer a [`LocalOp`]: `{"ok": true, "result": …}` or `{"ok": false, "error": "…"}` like every reply.
pub fn local_op(app: &mut AppShell, op: &LocalOp) -> Value {
    crate::control::reply(match op {
        LocalOp::Take => Ok(batch_to_json(&take_batch(&mut app.session))),
        LocalOp::Progress(state) => {
            app.session.apply_local_progress(state.clone());
            Ok(Value::Null)
        }
        LocalOp::Apply(state) => {
            app.session.apply_local_outcome(state.clone());
            Ok(Value::Null)
        }
        LocalOp::Resolve => app.session.plan_dial(cli_answers::dial_address).map(plan_to_json).map_err(str::to_owned),
        LocalOp::Bridge => app.session.plan_bridge(cli_answers::dial_address).map(bridge_to_json).map_err(str::to_owned),
        LocalOp::Request(id) => app.session.execute(id, Value::Null).map(|_| Value::Null).map_err(|e| e.to_string()),
        LocalOp::Ssh(op) => ssh_op(app, op),
    })
}

fn ssh_op(app: &mut AppShell, op: &SshOp) -> Result<Value, String> {
    Ok(match op {
        SshOp::Plan => ssh_plan_to_json(&app.session.plan_ssh().map_err(str::to_owned)?),
        SshOp::Take => Value::Array(app.session.take_remote_requests().iter().map(remote_request_to_json).collect()),
        SshOp::Apply { entry, state } => Value::Bool(app.session.apply_remote_outcome(entry, state.clone())),
        SshOp::Set { entry, state } => Value::Bool(app.session.set_remote_state_for(entry, state.clone())),
    })
}

/// Take the queued local requests and what they need from the session.
pub fn take_batch(s: &mut Session) -> Batch {
    let requests = s.take_local_requests();
    // The binary could not be run, its install failed, or the daemon is outdated: the cause may be fixed since
    // (a start-up file that sets `PI_STUDIO_HOME`), so the shell environment is read again (the Retry of the
    // Daemons screen).
    let refresh_env =
        matches!(s.local_state(), LocalState::Outdated { .. } | LocalState::Failed { reason: FailReason::SpawnFailed | FailReason::InstallFailed, .. });
    Batch { requests, refresh_env }
}

fn request_name(request: LocalRequest) -> &'static str {
    match request {
        LocalRequest::Start => "start",
        LocalRequest::Stop => "stop",
        LocalRequest::Restart => "restart",
        LocalRequest::Probe => "probe",
        LocalRequest::Update => "update",
    }
}

fn request_of(name: &str) -> Option<LocalRequest> {
    Some(match name {
        "start" => LocalRequest::Start,
        "stop" => LocalRequest::Stop,
        "restart" => LocalRequest::Restart,
        "probe" => LocalRequest::Probe,
        "update" => LocalRequest::Update,
        _ => return None,
    })
}

fn batch_to_json(batch: &Batch) -> Value {
    json!({
        "requests": batch.requests.iter().map(|r| request_name(*r)).collect::<Vec<_>>(),
        "refreshEnv": batch.refresh_env,
    })
}

/// The inverse of [`LocalOp::Take`]'s answer; what cannot be read is an empty batch.
pub fn batch_from_json(value: &Value) -> Batch {
    Batch {
        requests: value["requests"].as_array().map(|names| names.iter().filter_map(|n| request_of(n.as_str()?)).collect()).unwrap_or_default(),
        refresh_env: value["refreshEnv"].as_bool().unwrap_or(false),
    }
}

/// What the owner thread answers [`LocalOp::Resolve`] with. For a local or direct entry it is the
/// bridge plan (see [`bridge_to_json`]): it holds a password only when a version 1 file's secrets
/// could not be moved to the store (see the engine's `Storage::open`); otherwise it names where the
/// password is, and the page's answer never needs it. For a relay entry it names the item to read.
fn plan_to_json(plan: DialPlan) -> Value {
    match plan {
        DialPlan::Ready(Dial::Connect { url }) => json!({"dial": "connect", "url": url}),
        DialPlan::Ready(Dial::StartNeeded) => json!({"dial": "start_needed"}),
        DialPlan::Ready(Dial::Wait) => json!({"dial": "wait"}),
        DialPlan::Open(plan) => json!({"dial": "open", "plan": bridge_to_json(plan)}),
        DialPlan::PairingLink { entry } => json!({"dial": "pairing_link", "entry": entry.as_str()}),
    }
}

/// The inverse of [`LocalOp::Resolve`]'s answer.
pub fn plan_from_json(value: &Value) -> Result<DialPlan, &'static str> {
    match value["dial"].as_str() {
        Some("connect") => Ok(DialPlan::Ready(Dial::Connect { url: value["url"].as_str().ok_or("internal")?.to_owned() })),
        Some("start_needed") => Ok(DialPlan::Ready(Dial::StartNeeded)),
        Some("wait") => Ok(DialPlan::Ready(Dial::Wait)),
        Some("open") => Ok(DialPlan::Open(bridge_from_json(&value["plan"])?)),
        Some("pairing_link") => Ok(DialPlan::PairingLink { entry: value["entry"].as_str().and_then(|id| EntryId::parse(id).ok()).ok_or("internal")? }),
        _ => Err("internal"),
    }
}

/// What the owner thread answers [`LocalOp::Bridge`] with: where the secret is, named
/// (`"stored"`) or held in memory (`held`); never read here. The key is `source`, not `password`:
/// no JSON this crate writes has a key of that name unless it holds the secret itself.
fn bridge_to_json(plan: BridgePlan) -> Value {
    let (source, held) = match &plan.password {
        BridgePassword::None => ("none", None),
        BridgePassword::Held(password) => ("held", Some(password.expose())),
        BridgePassword::Stored => ("stored", None),
    };
    json!({"entry": plan.entry.as_str(), "kind": plan.kind, "url": plan.url, "source": source, "held": held})
}

/// The inverse of [`LocalOp::Bridge`]'s answer.
pub fn bridge_from_json(value: &Value) -> Result<BridgePlan, &'static str> {
    let password = match value["source"].as_str() {
        Some("none") => BridgePassword::None,
        Some("held") => BridgePassword::Held(Secret::new(value["held"].as_str().ok_or("internal")?)),
        Some("stored") => BridgePassword::Stored,
        _ => return Err("internal"),
    };
    Ok(BridgePlan {
        kind: serde_json::from_value::<Kind>(value["kind"].clone()).map_err(|_| "internal")?,
        entry: value["entry"].as_str().and_then(|id| EntryId::parse(id).ok()).ok_or("internal")?,
        url: value["url"].as_str().ok_or("internal")?.to_owned(),
        password,
    })
}

/// What the owner thread answers [`SshOp::Plan`] with. The fields name where the host is; the two
/// flags say which secrets the store holds, never what they are.
fn ssh_plan_to_json(plan: &SshPlan) -> Value {
    let fields = &plan.fields;
    json!({
        "entry": plan.entry.as_str(),
        "url": plan.url,
        "fields": {"host": fields.host, "user": fields.user, "port": fields.port, "identityFile": fields.identity_file, "jump": fields.jump, "daemonPort": fields.daemon_port},
        "hasSshPassword": plan.has_ssh_password,
        "hasPassphrase": plan.has_passphrase,
    })
}

/// The inverse of [`SshOp::Plan`]'s answer.
pub fn ssh_plan_from_json(value: &Value) -> Result<SshPlan, &'static str> {
    let fields = &value["fields"];
    let text = |name: &str| fields[name].as_str().map(str::to_owned);
    Ok(SshPlan {
        entry: value["entry"].as_str().and_then(|id| EntryId::parse(id).ok()).ok_or("internal")?,
        url: value["url"].as_str().ok_or("internal")?.to_owned(),
        fields: SshFields {
            host: text("host").ok_or("internal")?,
            user: text("user"),
            port: fields["port"].as_u64().map(u16::try_from).transpose().map_err(|_| "internal")?,
            identity_file: text("identityFile"),
            jump: text("jump"),
            daemon_port: fields["daemonPort"].as_u64().and_then(|port| u16::try_from(port).ok()).ok_or("internal")?,
        },
        has_ssh_password: value["hasSshPassword"].as_bool().ok_or("internal")?,
        has_passphrase: value["hasPassphrase"].as_bool().ok_or("internal")?,
    })
}

fn remote_request_to_json(request: &RemoteRequest) -> Value {
    let action = match request.action {
        RemoteAction::Start => "start",
        RemoteAction::Probe => "probe",
        RemoteAction::Install => "install",
        RemoteAction::Update => "update",
        RemoteAction::Stop => "stop",
        RemoteAction::Restart => "restart",
    };
    json!({"entry": request.entry.as_str(), "action": action})
}

/// The inverse of [`SshOp::Take`]'s answer; what cannot be read is left out.
pub fn remote_requests_from_json(value: &Value) -> Vec<RemoteRequest> {
    let read = |item: &Value| {
        let action = match item["action"].as_str()? {
            "start" => RemoteAction::Start,
            "probe" => RemoteAction::Probe,
            "install" => RemoteAction::Install,
            "update" => RemoteAction::Update,
            "stop" => RemoteAction::Stop,
            "restart" => RemoteAction::Restart,
            _ => return None,
        };
        Some(RemoteRequest { entry: EntryId::parse(item["entry"].as_str()?).ok()?, action })
    };
    value.as_array().map(|items| items.iter().filter_map(read).collect()).unwrap_or_default()
}

/// The page's answer for a dial: `{ url, connect: true }`. Never a password or a pairing link: the
/// socket to any entry's daemon is Rust's, which reads the secret itself; for a relay entry `url`
/// is the relay's address, derived from the link. Anything but a connection
/// is not an answer here (the supervisor settles those first).
pub fn dial_for_page(dial: Dial) -> Result<Value, String> {
    match dial {
        Dial::Connect { url } => Ok(json!({"url": url, "connect": true})),
        Dial::StartNeeded | Dial::Wait => Err("internal".to_owned()),
    }
}

/// The code a rejected resolve carries, as a `&'static str` (the supervisor's trait wants one).
pub fn static_code(code: &str) -> &'static str {
    const KNOWN: &[&str] = &[
        "no_current",
        "not_found",
        "unsupported",
        "outdated",
        "local_stopped",
        "local_not_ready",
        "invalid_link",
        "busy",
        "wrong_kind",
        "secret_missing",
        "secret_unavailable",
    ];
    const FAILS: [FailReason; 9] = [
        FailReason::NotHealthy,
        FailReason::Timeout,
        FailReason::BadOutput,
        FailReason::SpawnFailed,
        FailReason::DownloadFailed,
        FailReason::ChecksumMismatch,
        FailReason::InstallFailed,
        FailReason::UnprotectedBind,
        FailReason::ConfigUnreadable,
    ];
    KNOWN.iter().copied().find(|known| *known == code).or_else(|| FAILS.iter().map(|f| f.code()).find(|known| *known == code)).unwrap_or("internal")
}

#[cfg(test)]
mod tests {
    use pistudiodesktop_engine::Session;

    use super::*;
    use crate::Services;

    fn app() -> AppShell {
        AppShell::new(Session::new(), Services::default())
    }

    #[test]
    fn only_the_listed_commands_run_for_the_page() {
        let mut app = app();
        for id in ["daemon.switch", "command.list", "test.panic", "", "settings.get ", "daemon.local"] {
            assert!(!page_may_run(id), "{id}");
            assert!(page_command(&mut app, id, Value::Null).unwrap_err().contains("may not run"));
        }
        for id in PAGE_COMMANDS {
            assert!(page_may_run(id));
        }
        assert!(page_command(&mut app, "settings.get", Value::Null).is_ok());
    }

    #[test]
    fn the_view_holds_entries_local_state_and_settings_and_no_secret() {
        let mut app = app();
        page_command(&mut app, "daemon.add", json!({"kind": "direct", "name": "B", "address": "h:1", "password": "hunter2"})).unwrap();
        page_command(
            &mut app,
            "daemon.add",
            json!({"kind": "relay", "name": "R", "pairingLink": "#offer=AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8&host=secret-link"}),
        )
        .unwrap();
        let view = view(&mut app);
        let text = view.to_string();
        assert!(!text.contains("hunter2") && !text.contains("secret-link"), "{text}");
        assert_eq!(view["entries"].as_array().map(Vec::len), Some(3));
        assert_eq!(view["settings"]["autoStartLocalDaemon"], true);
        assert!(view.get("currentId").is_some() && view.get("local").is_some());
        assert_eq!(view["secretStore"], "memory", "a session without a configuration directory holds its secrets in memory");
    }

    #[test]
    fn a_change_is_told_once_and_a_quiet_session_tells_nothing() {
        let mut app = app();
        assert!(take_change(&mut app).is_none() || take_change(&mut app).is_none());
        page_command(&mut app, "daemon.add", json!({"kind": "direct", "name": "B", "address": "h:1"})).unwrap();
        assert!(take_change(&mut app).is_some());
        assert!(take_change(&mut app).is_none());
        page_command(&mut app, "settings.set", json!({"key": "autoStartLocalDaemon", "value": false})).unwrap();
        assert_eq!(take_change(&mut app).map(|v| v["settings"]["autoStartLocalDaemon"].clone()), Some(json!(false)));
        page_command(&mut app, "daemon.list", Value::Null).unwrap();
        assert!(take_change(&mut app).is_none(), "reading changes nothing");
    }

    #[test]
    fn batches_and_dial_plans_survive_the_trip_to_the_owner_thread() {
        let batch = Batch { requests: vec![LocalRequest::Probe, LocalRequest::Start], refresh_env: true };
        assert_eq!(batch_from_json(&batch_to_json(&batch)), batch);
        assert_eq!(batch_from_json(&Value::Null), Batch::default());
        let entry = EntryId::parse("3f2b8a40-1111-4222-8333-444455556666").unwrap();
        let plans = [
            DialPlan::Ready(Dial::Connect { url: "ws://h:1".into() }),
            DialPlan::Ready(Dial::Wait),
            DialPlan::Ready(Dial::StartNeeded),
            DialPlan::Open(BridgePlan { entry: entry.clone(), kind: Kind::Direct, url: "ws://h:1".into(), password: BridgePassword::Stored }),
            DialPlan::Open(BridgePlan { entry: entry.clone(), kind: Kind::Direct, url: "ws://h:1".into(), password: BridgePassword::None }),
            DialPlan::Open(BridgePlan { entry: entry.clone(), kind: Kind::Relay, url: "ws://h:1".into(), password: BridgePassword::Held(Secret::new("pw")) }),
            DialPlan::PairingLink { entry },
        ];
        for plan in plans {
            assert_eq!(plan_from_json(&plan_to_json(plan.clone())), Ok(plan));
        }
        assert_eq!(plan_from_json(&Value::Null), Err("internal"));
        assert_eq!(plan_from_json(&json!({"dial": "pairing_link", "entry": "../x"})), Err("internal"));
        assert_eq!(plan_from_json(&json!({"dial": "open", "plan": {"entry": "../x", "url": "u", "source": "none"}})), Err("internal"));
        for code in ["no_current", "timeout", "spawn_failed", "local_stopped", "secret_missing", "secret_unavailable", "unprotected_bind", "config_unreadable"]
        {
            assert_eq!(static_code(code), code);
        }
        assert_eq!(static_code("surprise"), "internal");
    }

    #[test]
    fn the_ssh_plan_and_the_remote_requests_survive_the_trip_to_the_owner_thread() {
        let entry = EntryId::parse("3f2b8a40-1111-4222-8333-444455556666").unwrap();
        let plan = SshPlan {
            entry: entry.clone(),
            url: "ws://127.0.0.1:7001".into(),
            fields: SshFields { host: "box".into(), user: Some("me".into()), port: None, identity_file: Some("~/k".into()), jump: None, daemon_port: 7001 },
            has_ssh_password: true,
            has_passphrase: false,
        };
        assert_eq!(ssh_plan_from_json(&ssh_plan_to_json(&plan)), Ok(plan));
        assert_eq!(ssh_plan_from_json(&Value::Null), Err("internal"));
        assert_eq!(ssh_plan_from_json(&json!({"entry": "../x"})), Err("internal"));
        let requests = vec![
            RemoteRequest { entry: entry.clone(), action: RemoteAction::Start },
            RemoteRequest { entry: entry.clone(), action: RemoteAction::Install },
            RemoteRequest { entry: entry.clone(), action: RemoteAction::Update },
            RemoteRequest { entry: entry.clone(), action: RemoteAction::Stop },
            RemoteRequest { entry: entry.clone(), action: RemoteAction::Restart },
            RemoteRequest { entry, action: RemoteAction::Probe },
        ];
        let wire = Value::Array(requests.iter().map(remote_request_to_json).collect());
        assert_eq!(remote_requests_from_json(&wire), requests);
        assert!(remote_requests_from_json(&json!([{"entry": "../x", "action": "start"}, {"entry": "local", "action": "bogus"}])).is_empty());
        assert!(remote_requests_from_json(&Value::Null).is_empty());
        assert_eq!(static_code("wrong_kind"), "wrong_kind");
    }

    #[test]
    fn the_page_answer_for_a_dial_is_the_address_and_never_a_password() {
        let answer = dial_for_page(Dial::Connect { url: "ws://h:1".into() }).unwrap();
        assert_eq!(answer, json!({"url": "ws://h:1", "connect": true}));
        assert!(dial_for_page(Dial::Wait).is_err());
        assert!(dial_for_page(Dial::StartNeeded).is_err());
    }

    #[test]
    fn the_minimum_daemon_version_is_the_clis() {
        assert_eq!(min_daemon_version(), "0.0.143");
    }
}
