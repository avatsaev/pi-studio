//! The first-run onboarding as the shell sees it (`swe/features/desktop-onboarding.md` O3, O4, O6,
//! O7, O13-O15): which stage this run is in, what `boot` and `ui.inspect` say of it, and the page's
//! four requests. No Tauri and no socket (rule 4 of `desktop/AGENTS.md`).
//!
//! The *stored* stage is the engine's (`Session::onboarding`, written to `settings.json` when the
//! folder is opened); the *effective* stage ([`OnboardingRun`]) is what this run does with it: a
//! scripted run (`--control`, `--config-dir` or their environment forms) behaves as `done` unless
//! `--onboarding` forces the onboarding, and a forced run on a `done` folder classifies the folder
//! again, without storing the result. The effective stage is fixed at launch except that
//! [`Op::Finish`] makes it `done`.
//!
//! The requests are [`crate::Request::Onboarding`], never from automation: the page's
//! `onboarding_attempt`, `onboarding_select`, `onboarding_finish` and `onboarding_app_name` carry
//! them in.

use pistudiodesktop_engine::Session;
use pistudiodesktop_model::pin::{DaemonPin, this_target};
use pistudiodesktop_model::{AppName, EntryId, Scope, Stage, scope_of};
use serde_json::{Value, json};

use crate::AppShell;
use crate::control::reply;

/// What the app tells the shell at launch.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Launch {
    /// `--control`, `--config-dir` or their environment forms were given (O13).
    pub scripted: bool,
    /// `--onboarding` was given (O14).
    pub forced: bool,
    /// Whether `daemon-state/` holds a file ([`state_files_exist`]): the one fact of prior use the
    /// session does not keep. Read only to classify a folder again, so it may be left `false`
    /// when the run is not forced.
    pub state_files: bool,
    /// The pinned archive's size for this system ([`download_bytes`]); `None` where "This machine"
    /// is unsupported.
    pub local_download_bytes: Option<u64>,
}

/// The size of the pinned archive for this system: what the onboarding tells before "This machine"
/// downloads. `None` where no binary is published.
pub fn download_bytes(pin: &DaemonPin) -> Option<u64> {
    pin.asset(this_target()?).map(|asset| asset.size)
}

/// Whether `<config_dir>/daemon-state/` holds any file (the entries' stored workbench keys): a fact
/// of prior use (O2) that [`Launch::state_files`] carries.
#[cfg(not(target_arch = "wasm32"))]
pub fn state_files_exist(config_dir: &std::path::Path) -> bool {
    std::fs::read_dir(config_dir.join("daemon-state")).is_ok_and(|mut files| files.any(|f| f.is_ok_and(|f| f.file_type().is_ok_and(|t| !t.is_dir()))))
}

/// The effective stage of a run (O13, O14): `stored` unless the run is forced on a `done` folder
/// (`reclassified` is then the stage of the folder as O2 sees it), and `done` for a scripted run
/// that is not forced.
pub fn effective_stage(stored: Stage, scripted: bool, forced: bool, reclassified: Stage) -> Stage {
    if scripted && !forced {
        return Stage::Done;
    }
    if forced && stored == Stage::Done { reclassified } else { stored }
}

/// This run's onboarding state: only the thread that owns the shell reads or changes it.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct OnboardingRun {
    effective: Stage,
    forced: bool,
    local_download_bytes: Option<u64>,
    /// The effective stage changed and the menus have not been told.
    changed: bool,
}

impl Default for OnboardingRun {
    /// Before [`OnboardingRun::at_launch`]: a run with no onboarding.
    fn default() -> Self {
        Self { effective: Stage::Done, forced: false, local_download_bytes: None, changed: false }
    }
}

impl OnboardingRun {
    /// The run for the folder `session` opened. Needs the session only, so the app can ask
    /// [`OnboardingRun::launch_probe_allowed`] before it builds the shell.
    pub fn at_launch(session: &Session, launch: &Launch) -> Self {
        let reclassified = Stage::classify(session.registry(), session.settings().workbench.len(), launch.state_files);
        // The session classifies a folder when it opens it; `None` only for a session that has no folder.
        let stored = session.onboarding().map_or(reclassified, |o| o.stage);
        Self {
            effective: effective_stage(stored, launch.scripted, launch.forced, reclassified),
            forced: launch.forced,
            local_download_bytes: launch.local_download_bytes,
            changed: false,
        }
    }

    /// This run's effective stage.
    pub fn effective(&self) -> Stage {
        self.effective
    }

    /// Whether `--onboarding` was given.
    pub fn forced(&self) -> bool {
        self.forced
    }

    /// Whether the onboarding has ended (or this run has none): the Daemons menu works and the page
    /// connects at once.
    pub fn is_done(&self) -> bool {
        self.effective == Stage::Done
    }

    /// Whether the launch's `daemon.local.refresh` may run (O3): not while the stage is `new`, because
    /// the probe installs the pinned binary, which downloads it before the user chose a daemon.
    pub fn launch_probe_allowed(&self) -> bool {
        self.effective != Stage::New
    }

    /// The effective stage changed since this was last asked: the menus must be drawn again.
    pub fn take_changed(&mut self) -> bool {
        std::mem::take(&mut self.changed)
    }

    fn finish(&mut self) {
        if self.effective != Stage::Done {
            self.effective = Stage::Done;
            self.changed = true;
        }
    }
}

/// The app's name stored in `<config_dir>/settings.json` (N1): what the window is titled at creation, before the
/// session thread has opened the folder. A missing, unreadable or damaged file is the default.
#[cfg(not(target_arch = "wasm32"))]
pub fn stored_app_name(config_dir: &std::path::Path) -> AppName {
    std::fs::read(config_dir.join("settings.json"))
        .ok()
        .and_then(|bytes| pistudiodesktop_model::decode_settings(&bytes).ok())
        .map(|settings| settings.app_name)
        .unwrap_or_default()
}

/// The title the window and the toolbar show (N3): "MolAgent", or the app's own name.
pub fn app_title(app: &AppShell) -> &str {
    app.session.settings().app_name.title(&app.info.title)
}

/// The `settings` part of `ui.inspect` (N5): what `settings.get` answers and the stored `appName`
/// (`"pi-studio"` or `"molagent"`), which no setting command reads or sets.
pub fn settings_view(app: &mut AppShell) -> Value {
    let mut view = app.session.execute("settings.get", Value::Null).unwrap_or(Value::Null);
    if let Some(fields) = view.as_object_mut() {
        fields.insert("appName".into(), json!(app.session.settings().app_name));
    }
    view
}

/// `{ stage, forced, localDownloadBytes? }`: the `onboarding` part of `boot`.
pub fn boot_view(app: &AppShell) -> Value {
    let run = &app.onboarding;
    let mut view = json!({ "stage": run.effective, "forced": run.forced });
    if let (Some(bytes), Some(fields)) = (run.local_download_bytes, view.as_object_mut()) {
        fields.insert("localDownloadBytes".into(), Value::from(bytes));
    }
    view
}

/// `{ stage, forced, attempt? }`: the `onboarding` part of `ui.inspect`. The attempt is an entry id,
/// never a name, an address or a secret.
pub fn inspect_view(app: &AppShell) -> Value {
    let run = &app.onboarding;
    let mut view = json!({ "stage": run.effective, "forced": run.forced });
    let attempt = app.session.onboarding().and_then(|stored| stored.attempt.as_ref());
    if let (Some(id), Some(fields)) = (attempt, view.as_object_mut()) {
        fields.insert("attempt".into(), Value::from(id.as_str()));
    }
    view
}

/// What a request on the owner's channel asks ([`crate::Request::Onboarding`]).
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Op {
    /// `onboarding_attempt`: record (`Some`) or clear (`None`) the entry the onboarding added and
    /// has not connected (O5). Refused `done` and `not_found`.
    Attempt { id: Option<String> },
    /// `onboarding_select`: make an entry current without reloading the page (O4). Refused `done`,
    /// `not_found` and `busy`; answers `{ storage }`.
    Select { id: String },
    /// `onboarding_finish`: the onboarding ends (O6). Never refused; idempotent.
    Finish,
    /// `onboarding_app_name`: store the name the window title and the toolbar show (N1). Allowed in
    /// every stage, also in a forced run on a `done` folder; refused `write_failed` when
    /// `settings.json` cannot be written. Answers `{ title }`, the title now shown.
    AppName { name: AppName },
}

/// Run one request and answer `{"ok": true, "result": …}` or `{"ok": false, "error": "<code>"}`.
pub fn answer(app: &mut AppShell, op: &Op) -> Value {
    reply(match op {
        Op::Attempt { id } => attempt(app, id.as_deref()),
        Op::Select { id } => select(app, id),
        Op::Finish => {
            app.session.finish_onboarding();
            app.onboarding.finish();
            Ok(Value::Null)
        }
        Op::AppName { name } => app_name(app, *name),
    })
}

/// Whether the stage stored in `settings.json` is `done`. A forced run on such a folder shows the
/// onboarding anyway (O14), and the engine, which looks at the stored stage only, refuses it.
fn stored_done(session: &Session) -> bool {
    session.onboarding().is_some_and(|stored| stored.stage == Stage::Done)
}

fn app_name(app: &mut AppShell, name: AppName) -> Result<Value, String> {
    app.session.set_app_name(name).map_err(str::to_owned)?;
    Ok(json!({ "title": app_title(app) }))
}

fn attempt(app: &mut AppShell, id: Option<&str>) -> Result<Value, String> {
    if app.onboarding.is_done() {
        return Err("done".into());
    }
    let entry = match id {
        None => None,
        // An id that is not an entry id names no entry.
        Some(id) => Some(EntryId::parse(id).map_err(|_| "not_found".to_owned())?),
    };
    // A forced run on a folder stored as `done` is not cleaned up at the next start (O5 runs while
    // the stage is not `done`), so there is nothing to record; the entry is removed by the page's
    // "Choose another". The id is still checked.
    if stored_done(&app.session) {
        return match entry {
            Some(entry) if app.session.registry().get(entry.as_str()).is_none() => Err("not_found".into()),
            _ => Ok(Value::Null),
        };
    }
    app.session.set_onboarding_attempt(entry).map(|()| Value::Null).map_err(str::to_owned)
}

/// Whether a daemon connection, an SSH session or a file transfer is open, as the app's hooks say.
/// No hook means none.
fn busy(app: &AppShell) -> bool {
    let proxied = app.services.transports.as_ref().map(|hook| hook()).unwrap_or_default();
    let transfers = app.services.transfers.as_ref().map(|hook| hook()).unwrap_or_default();
    !proxied.transports.is_empty()
        || proxied.ssh.state != crate::transports::SshState::None
        || !transfers.active.is_empty()
        || transfers.queued > 0
        || transfers.connection.state != crate::transfers_view::BulkState::Closed
}

fn select(app: &mut AppShell, id: &str) -> Result<Value, String> {
    if app.onboarding.is_done() {
        return Err("done".into());
    }
    if app.session.registry().get(id).is_none() {
        return Err("not_found".into());
    }
    // Nothing is open while the onboarding runs; if something is, switching under it would leave it
    // on the entry it was opened for.
    if busy(app) {
        return Err("busy".into());
    }
    let keys = if stored_done(&app.session) {
        // A forced run on a `done` folder: the engine's `select_for_onboarding` refuses it, so it is
        // a plain switch, and the entry's keys are the answer's.
        app.session.execute("daemon.switch", json!({ "id": id })).map_err(|e| e.to_string())?;
        app.session.storage_snapshot().into_iter().filter(|(key, _)| scope_of(key) == Scope::Entry).collect()
    } else {
        app.session.select_for_onboarding(id).map_err(str::to_owned)?
    };
    // The page adopts the answered keys as `boot` would have given them, so what it sends from now
    // on is the new entry's, not a page being left (`AppShell::awaiting_boot`).
    app.awaiting_boot = false;
    Ok(json!({ "storage": keys }))
}

#[cfg(test)]
mod tests;
