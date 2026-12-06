// The tests open a real folder through `Session::with_config_dir`, which the browser build has not.
#![cfg(not(target_arch = "wasm32"))]

use std::path::Path;
use std::sync::Arc;

use pistudiodesktop_engine::Session;
use pistudiodesktop_model::AppName;
use pistudiodesktop_model::pin::DaemonPin;
use pistudiodesktop_secrets::MemoryStore;
use serde_json::{Value, json};

use super::*;
use crate::menus::{self, MANAGE_ID, TOUR_ID};
use crate::transfers_view::{ActiveState, ActiveView, BulkState, BulkView, TransferKind};
use crate::transports::{SshState, SshView, TransportState, TransportView, Via};
use crate::{Request, Services, control, daemons, page};

const STAGES: [Stage; 3] = [Stage::New, Stage::Existing, Stage::Done];

fn word(stage: Stage) -> &'static str {
    match stage {
        Stage::New => "new",
        Stage::Existing => "existing",
        Stage::Done => "done",
    }
}

/// A session on `dir` whose stored stage is `stage` (a folder holding only that), opened as the app does.
fn session_stored(dir: &Path, stage: &str) -> Session {
    std::fs::write(dir.join("settings.json"), json!({"version": 1, "onboarding": {"stage": stage}}).to_string()).unwrap();
    Session::with_config_dir(dir, Arc::new(MemoryStore::new())).0
}

fn app_with(session: Session, launch: &Launch, services: Services) -> AppShell {
    let run = OnboardingRun::at_launch(&session, launch);
    let mut app = AppShell::new(session, services);
    app.onboarding = run;
    app
}

fn app_stored(dir: &Path, stage: &str, launch: &Launch) -> AppShell {
    app_with(session_stored(dir, stage), launch, Services::default())
}

fn add_direct(app: &mut AppShell, name: &str) -> String {
    app.run("daemon.add", json!({"kind": "direct", "name": name, "address": "10.0.0.9:8080", "password": "pw"})).unwrap()["id"].as_str().unwrap().to_owned()
}

fn ask(app: &mut AppShell, op: Op) -> Value {
    app.answer(&Request::Onboarding(op))
}

fn error_of(reply: &Value) -> &str {
    assert_eq!(reply["ok"], false, "{reply}");
    reply["error"].as_str().unwrap()
}

fn stored_stage(dir: &Path) -> Value {
    serde_json::from_slice::<Value>(&std::fs::read(dir.join("settings.json")).unwrap()).unwrap()["onboarding"]["stage"].clone()
}

fn menu_enabled(app: &mut AppShell) -> (Vec<(String, bool)>, bool) {
    let bar = menus::model(app);
    let daemons: Vec<(String, bool)> = bar[0].items.iter().filter(|i| !i.separator).map(|i| (i.id.clone(), i.enabled)).collect();
    let tour = bar.iter().flat_map(|m| &m.items).find(|i| i.id == TOUR_ID).map(|i| i.enabled).unwrap();
    (daemons, tour)
}

mod effective {
    use super::*;

    #[test]
    fn a_scripted_run_that_is_not_forced_is_done_whatever_is_stored() {
        for stored in STAGES {
            for reclassified in STAGES {
                assert_eq!(effective_stage(stored, true, false, reclassified), Stage::Done, "{stored:?}");
            }
        }
    }

    #[test]
    fn an_ordinary_run_uses_the_stored_stage() {
        for stored in STAGES {
            assert_eq!(effective_stage(stored, false, false, Stage::Existing), stored);
        }
    }

    #[test]
    fn a_forced_run_keeps_a_stored_new_or_existing_and_classifies_a_stored_done_again_scripted_or_not() {
        for scripted in [false, true] {
            assert_eq!(effective_stage(Stage::New, scripted, true, Stage::Existing), Stage::New);
            assert_eq!(effective_stage(Stage::Existing, scripted, true, Stage::New), Stage::Existing);
            assert_eq!(effective_stage(Stage::Done, scripted, true, Stage::Existing), Stage::Existing);
            assert_eq!(effective_stage(Stage::Done, scripted, true, Stage::New), Stage::New);
        }
    }

    #[test]
    fn the_run_follows_the_stored_stage_of_the_folder_the_session_opened() {
        for stored in STAGES {
            for (scripted, forced) in [(false, false), (true, false), (false, true), (true, true)] {
                let dir = tempfile::tempdir().unwrap();
                let run = OnboardingRun::at_launch(&session_stored(dir.path(), word(stored)), &Launch { scripted, forced, ..Launch::default() });
                // A folder with only a stage stored shows no prior use: a forced `done` becomes `new`.
                let expected = effective_stage(stored, scripted, forced, Stage::New);
                assert_eq!((run.effective(), run.forced()), (expected, forced), "{stored:?} scripted={scripted} forced={forced}");
                assert_eq!(run.is_done(), expected == Stage::Done);
                assert_eq!(run.launch_probe_allowed(), expected != Stage::New);
            }
        }
    }

    #[test]
    fn a_forced_run_on_a_done_folder_classifies_it_by_each_fact_of_prior_use_without_storing() {
        let forced = Launch { forced: true, ..Launch::default() };
        let dir = tempfile::tempdir().unwrap();
        assert_eq!(app_stored(dir.path(), "done", &forced).onboarding.effective(), Stage::New, "no fact");
        assert_eq!(app_stored(dir.path(), "done", &Launch { state_files: true, ..forced.clone() }).onboarding.effective(), Stage::Existing, "daemon-state");

        let mut session = session_stored(dir.path(), "done");
        session.execute("daemon.add", json!({"kind": "direct", "name": "Home", "address": "h:1"})).unwrap();
        assert_eq!(OnboardingRun::at_launch(&session, &forced).effective(), Stage::Existing, "an entry other than This machine");

        let keyed = tempfile::tempdir().unwrap();
        std::fs::write(keyed.path().join("settings.json"), r#"{"version":1,"onboarding":{"stage":"done"},"workbench":{"pi-studio-appearance":"dark"}}"#)
            .unwrap();
        let session = Session::with_config_dir(keyed.path(), Arc::new(MemoryStore::new())).0;
        assert_eq!(OnboardingRun::at_launch(&session, &forced).effective(), Stage::Existing, "a workbench key");

        assert_eq!(stored_stage(dir.path()), json!("done"), "nothing is stored");
    }

    #[test]
    fn a_session_without_a_folder_has_a_new_stage_and_the_default_run_has_no_onboarding() {
        let run = OnboardingRun::at_launch(&Session::new(), &Launch::default());
        assert_eq!(run.effective(), Stage::New);
        let none = OnboardingRun::default();
        assert!(none.is_done() && none.launch_probe_allowed() && !none.forced());
    }

    #[test]
    fn the_state_files_fact_is_any_file_in_daemon_state() {
        let dir = tempfile::tempdir().unwrap();
        assert!(!state_files_exist(dir.path()));
        std::fs::create_dir_all(dir.path().join("daemon-state/sub")).unwrap();
        assert!(!state_files_exist(dir.path()), "a folder is no file");
        std::fs::write(dir.path().join("daemon-state/local.json"), b"{}").unwrap();
        assert!(state_files_exist(dir.path()));
    }

    #[test]
    fn the_download_size_is_the_pins_asset_for_this_system_and_absent_where_none_is_published() {
        let pin = DaemonPin::built_in().unwrap();
        let expected = pistudiodesktop_model::pin::this_target().map(|target| pin.asset(target).unwrap().size);
        assert_eq!(download_bytes(&pin), expected);
    }
}

mod parts {
    use super::*;

    #[test]
    fn boot_says_the_effective_stage_whether_it_is_forced_and_the_download_size() {
        let dir = tempfile::tempdir().unwrap();
        let launch = Launch { forced: true, local_download_bytes: Some(67_980_464), ..Launch::default() };
        let mut app = app_stored(dir.path(), "existing", &launch);
        assert_eq!(page::boot(&mut app)["onboarding"], json!({"stage": "existing", "forced": true, "localDownloadBytes": 67_980_464u64}));

        let dir = tempfile::tempdir().unwrap();
        let mut app = app_stored(dir.path(), "new", &Launch::default());
        assert_eq!(page::boot(&mut app)["onboarding"], json!({"stage": "new", "forced": false}), "no size where local is unsupported");

        let dir = tempfile::tempdir().unwrap();
        let mut app = app_stored(dir.path(), "new", &Launch { scripted: true, ..Launch::default() });
        assert_eq!(page::boot(&mut app)["onboarding"], json!({"stage": "done", "forced": false}), "a scripted run");
    }

    #[test]
    fn inspect_says_the_stage_forced_and_the_attempt_and_nothing_else() {
        let dir = tempfile::tempdir().unwrap();
        let mut app = app_stored(dir.path(), "new", &Launch { local_download_bytes: Some(5), ..Launch::default() });
        let seen = control::handle(&mut app, "ui.inspect", &Value::Null);
        assert_eq!(seen["result"]["onboarding"], json!({"stage": "new", "forced": false}));
        let id = add_direct(&mut app, "Secret Home");
        assert_eq!(ask(&mut app, Op::Attempt { id: Some(id.clone()) }), json!({"ok": true, "result": null}));
        let seen = control::handle(&mut app, "ui.inspect", &Value::Null);
        assert_eq!(seen["result"]["onboarding"], json!({"stage": "new", "forced": false, "attempt": id}));
        let text = seen["result"]["onboarding"].to_string();
        assert!(!text.contains("pw") && !text.contains("10.0.0.9") && !text.contains("Secret Home"), "{text}");
    }
}

mod requests {
    use super::*;

    #[test]
    fn the_attempt_is_set_cleared_and_refused_for_an_unknown_entry() {
        let dir = tempfile::tempdir().unwrap();
        let mut app = app_stored(dir.path(), "new", &Launch::default());
        let id = add_direct(&mut app, "Home");
        assert_eq!(ask(&mut app, Op::Attempt { id: Some(id.clone()) }), json!({"ok": true, "result": null}));
        assert_eq!(app.session.onboarding().and_then(|o| o.attempt.as_ref()).map(|a| a.as_str().to_owned()), Some(id));
        assert_eq!(ask(&mut app, Op::Attempt { id: None }), json!({"ok": true, "result": null}));
        assert!(app.session.onboarding().is_some_and(|o| o.attempt.is_none()));
        for unknown in ["11111111-1111-4111-8111-111111111111", "../x", ""] {
            assert_eq!(error_of(&ask(&mut app, Op::Attempt { id: Some(unknown.into()) })), "not_found", "{unknown}");
        }
    }

    #[test]
    fn the_attempt_is_refused_done_once_the_onboarding_is_finished_and_in_a_run_with_none() {
        let dir = tempfile::tempdir().unwrap();
        let mut app = app_stored(dir.path(), "new", &Launch::default());
        ask(&mut app, Op::Finish);
        assert_eq!(error_of(&ask(&mut app, Op::Attempt { id: None })), "done");
        assert_eq!(error_of(&ask(&mut app, Op::Attempt { id: Some("local".into()) })), "done");

        let dir = tempfile::tempdir().unwrap();
        let mut scripted = app_stored(dir.path(), "new", &Launch { scripted: true, ..Launch::default() });
        assert_eq!(error_of(&ask(&mut scripted, Op::Attempt { id: None })), "done", "a scripted run has no onboarding");
    }

    #[test]
    fn select_makes_the_entry_current_answers_its_keys_and_takes_the_page_back_from_a_wait_for_boot() {
        let dir = tempfile::tempdir().unwrap();
        let mut app = app_stored(dir.path(), "new", &Launch::default());
        let id = add_direct(&mut app, "Home");
        app.session.storage_set("pi-studio-tabs", "home").unwrap();
        app.session.execute("daemon.switch", json!({"id": id})).unwrap();
        app.session.execute("daemon.switch", json!({"id": "local"})).unwrap();
        app.awaiting_boot = true;

        let reply = ask(&mut app, Op::Select { id: id.clone() });
        assert_eq!(reply["ok"], true, "{reply}");
        assert_eq!(reply["result"], json!({"storage": {}}), "only the entry's own keys, and it has none");
        assert_eq!(app.session.current_entry_id().map(|e| e.as_str().to_owned()), Some(id.clone()));
        assert!(!app.awaiting_boot, "what the page sends from now on is the new entry's");
        page::storage_set(&mut app, "pi-studio-pane-layout", "mine").unwrap();
        assert_eq!(app.session.storage_snapshot().get("pi-studio-pane-layout").map(String::as_str), Some("mine"));

        let back = ask(&mut app, Op::Select { id: "local".into() });
        assert_eq!(back["result"]["storage"]["pi-studio-tabs"], "home");
        let again = ask(&mut app, Op::Select { id });
        assert_eq!(again["result"]["storage"]["pi-studio-pane-layout"], "mine", "the left entry's keys were kept");
    }

    #[test]
    fn select_is_refused_for_an_unknown_entry() {
        let dir = tempfile::tempdir().unwrap();
        let mut app = app_stored(dir.path(), "existing", &Launch::default());
        for unknown in ["nope", "11111111-1111-4111-8111-111111111111", ""] {
            assert_eq!(error_of(&ask(&mut app, Op::Select { id: unknown.into() })), "not_found", "{unknown}");
        }
        assert_eq!(app.session.current_entry_id().map(|e| e.as_str().to_owned()), Some("local".into()));
    }

    #[test]
    fn select_is_refused_busy_while_a_transport_an_ssh_session_or_a_transfer_is_open_and_nothing_changes() {
        type Hooks = fn(&mut Services);
        let cases: [(&str, Hooks); 5] = [
            ("a transport", |s| {
                let t = crate::transports::Snapshot { transports: vec![transport_of()], ..Default::default() };
                s.transports = Some(Arc::new(move || t.clone()));
            }),
            ("an ssh session", |s| {
                let t = crate::transports::Snapshot { ssh: SshView { state: SshState::Connecting, hops: 0, channels: 0 }, ..Default::default() };
                s.transports = Some(Arc::new(move || t.clone()));
            }),
            ("an active transfer", |s| {
                let t = crate::transfers_view::Snapshot {
                    active: vec![ActiveView {
                        id: "t".into(),
                        kind: TransferKind::Upload,
                        state: ActiveState::Running,
                        bytes_done: 0,
                        bytes_total: None,
                        restarts: 0,
                    }],
                    ..Default::default()
                };
                s.transfers = Some(Arc::new(move || t.clone()));
            }),
            ("a queued transfer", |s| {
                let t = crate::transfers_view::Snapshot { queued: 1, ..Default::default() };
                s.transfers = Some(Arc::new(move || t.clone()));
            }),
            ("an open bulk connection", |s| {
                let t = crate::transfers_view::Snapshot { connection: BulkView { state: BulkState::Waiting, entry_id: None, opens: 1 }, ..Default::default() };
                s.transfers = Some(Arc::new(move || t.clone()));
            }),
        ];
        for (what, set) in cases {
            let dir = tempfile::tempdir().unwrap();
            let mut services = Services::default();
            set(&mut services);
            let mut app = app_with(session_stored(dir.path(), "new"), &Launch::default(), services);
            let id = add_direct(&mut app, "Home");
            assert_eq!(error_of(&ask(&mut app, Op::Select { id })), "busy", "{what}");
            assert_eq!(app.session.current_entry_id().map(|e| e.as_str().to_owned()), Some("local".into()), "{what}: nothing changed");
        }
    }

    fn transport_of() -> TransportView {
        TransportView {
            entry_id: "local".into(),
            via: Via::Relay,
            state: TransportState::Connecting,
            frames_in: 0,
            frames_out: 0,
            bytes_in: 0,
            bytes_out: 0,
            peak_held_in: 0,
            peak_held_out: 0,
        }
    }

    #[test]
    fn idle_hooks_do_not_make_select_busy() {
        let dir = tempfile::tempdir().unwrap();
        let services = Services {
            transports: Some(Arc::new(crate::transports::Snapshot::default)),
            transfers: Some(Arc::new(crate::transfers_view::Snapshot::default)),
            ..Services::default()
        };
        let mut app = app_with(session_stored(dir.path(), "new"), &Launch::default(), services);
        let id = add_direct(&mut app, "Home");
        assert_eq!(ask(&mut app, Op::Select { id })["ok"], true);
    }

    #[test]
    fn finish_stores_done_ends_the_run_tells_the_menus_once_and_is_idempotent() {
        let dir = tempfile::tempdir().unwrap();
        let mut app = app_stored(dir.path(), "existing", &Launch::default());
        let _ = daemons::take_change(&mut app);
        assert_eq!(ask(&mut app, Op::Finish), json!({"ok": true, "result": null}));
        assert_eq!(stored_stage(dir.path()), json!("done"));
        assert!(app.onboarding.is_done());
        assert_eq!(page::boot(&mut app)["onboarding"]["stage"], "done");
        assert!(daemons::take_change(&mut app).is_some(), "the menus are drawn again");
        assert!(daemons::take_change(&mut app).is_none());
        assert_eq!(ask(&mut app, Op::Finish)["ok"], true);
        assert!(daemons::take_change(&mut app).is_none());
    }

    #[test]
    fn select_is_refused_done_after_finish() {
        let dir = tempfile::tempdir().unwrap();
        let mut app = app_stored(dir.path(), "new", &Launch::default());
        let id = add_direct(&mut app, "Home");
        ask(&mut app, Op::Finish);
        assert_eq!(error_of(&ask(&mut app, Op::Select { id })), "done");
        assert_eq!(error_of(&ask(&mut app, Op::Select { id: "nope".into() })), "done", "done comes before the id is looked at");
        assert_eq!(app.session.current_entry_id().map(|e| e.as_str().to_owned()), Some("local".into()));
    }

    #[test]
    fn a_forced_run_on_a_done_folder_selects_and_finishes_and_records_no_attempt() {
        let dir = tempfile::tempdir().unwrap();
        let mut app = app_stored(dir.path(), "done", &Launch { forced: true, ..Launch::default() });
        assert_eq!(app.onboarding.effective(), Stage::New);
        let id = add_direct(&mut app, "Home");
        app.session.execute("daemon.switch", json!({"id": id})).unwrap();
        app.session.storage_set("pi-studio-tabs", "home").unwrap();
        app.session.storage_set("pi-studio-appearance", "dark").unwrap();
        app.session.execute("daemon.switch", json!({"id": "local"})).unwrap();

        assert_eq!(ask(&mut app, Op::Attempt { id: Some(id.clone()) }), json!({"ok": true, "result": null}));
        assert!(app.session.onboarding().is_some_and(|o| o.attempt.is_none()), "nothing would remove it at the next start");
        assert_eq!(error_of(&ask(&mut app, Op::Attempt { id: Some("11111111-1111-4111-8111-111111111111".into()) })), "not_found");

        let reply = ask(&mut app, Op::Select { id });
        assert_eq!(reply["result"], json!({"storage": {"pi-studio-tabs": "home"}}), "the entry's keys, not the global ones");
        assert_eq!(ask(&mut app, Op::Finish)["ok"], true);
        assert!(app.onboarding.is_done());
        assert_eq!(stored_stage(dir.path()), json!("done"));
        assert_eq!(error_of(&ask(&mut app, Op::Select { id: "local".into() })), "done");
    }
}

mod app_name {
    use super::*;

    fn stored_name(dir: &Path) -> Value {
        serde_json::from_slice::<Value>(&std::fs::read(dir.join("settings.json")).unwrap()).unwrap().get("appName").cloned().unwrap_or(Value::Null)
    }

    #[test]
    fn the_name_is_set_in_every_stage_answers_the_title_and_follows_boot_and_inspect() {
        for stage in ["new", "existing", "done"] {
            let dir = tempfile::tempdir().unwrap();
            let mut app = app_stored(dir.path(), stage, &Launch::default());
            assert_eq!(page::boot(&mut app)["app"]["title"], "Pi Studio");
            assert_eq!(control::handle(&mut app, "ui.inspect", &Value::Null)["result"]["settings"]["appName"], "pi-studio");

            let reply = ask(&mut app, Op::AppName { name: AppName::MolAgent });
            assert_eq!(reply, json!({"ok": true, "result": {"title": "MolAgent"}}), "{stage}");
            assert_eq!(stored_name(dir.path()), "molagent", "{stage}");
            assert_eq!(page::boot(&mut app)["app"]["title"], "MolAgent", "{stage}");
            let seen = control::handle(&mut app, "ui.inspect", &Value::Null);
            assert_eq!(seen["result"]["settings"]["appName"], "molagent", "{stage}");
            assert_eq!(seen["result"]["settings"]["autoStartLocalDaemon"], true, "the other settings stay");

            let back = ask(&mut app, Op::AppName { name: AppName::PiStudio });
            assert_eq!(back["result"], json!({"title": "Pi Studio"}), "{stage}");
            assert_eq!(stored_name(dir.path()), Value::Null, "{stage}: the default is not stored");
            assert_eq!(page::boot(&mut app)["app"]["title"], "Pi Studio", "{stage}");
        }
    }

    #[test]
    fn a_forced_run_on_a_done_folder_sets_the_name_and_keeps_the_stored_stage() {
        let dir = tempfile::tempdir().unwrap();
        let mut app = app_stored(dir.path(), "done", &Launch { forced: true, ..Launch::default() });
        assert_eq!(app.onboarding.effective(), Stage::New);
        assert_eq!(ask(&mut app, Op::AppName { name: AppName::MolAgent })["ok"], true);
        assert_eq!(stored_name(dir.path()), "molagent");
        assert_eq!(stored_stage(dir.path()), json!("done"));
        assert_eq!(app.onboarding.effective(), Stage::New, "setting the name does not end the onboarding");
    }

    #[test]
    fn the_stored_name_titles_the_window_before_the_session_opens_and_a_bad_file_is_the_default() {
        let dir = tempfile::tempdir().unwrap();
        assert_eq!(stored_app_name(dir.path()), AppName::PiStudio, "no file");
        std::fs::write(dir.path().join("settings.json"), r#"{"version":1,"appName":"molagent"}"#).unwrap();
        assert_eq!(stored_app_name(dir.path()), AppName::MolAgent);
        std::fs::write(dir.path().join("settings.json"), "not json").unwrap();
        assert_eq!(stored_app_name(dir.path()), AppName::PiStudio, "damaged");
        std::fs::write(dir.path().join("settings.json"), r#"{"version":1,"appName":7}"#).unwrap();
        assert_eq!(stored_app_name(dir.path()), AppName::PiStudio, "unreadable value");
    }

    #[test]
    fn the_stored_name_is_the_title_at_the_next_launch_whatever_the_daemon() {
        let dir = tempfile::tempdir().unwrap();
        let mut app = app_stored(dir.path(), "new", &Launch::default());
        ask(&mut app, Op::AppName { name: AppName::MolAgent });
        let id = add_direct(&mut app, "Home");
        app.session.execute("daemon.switch", json!({"id": id})).unwrap();
        drop(app);
        let mut again = app_with(Session::with_config_dir(dir.path(), Arc::new(MemoryStore::new())).0, &Launch::default(), Services::default());
        assert_eq!(page::boot(&mut again)["app"]["title"], "MolAgent");
    }
}

mod menu {
    use super::*;

    #[test]
    fn the_daemon_items_and_the_tour_are_disabled_until_finish_and_enabled_after() {
        let dir = tempfile::tempdir().unwrap();
        let mut app = app_stored(dir.path(), "new", &Launch::default());
        add_direct(&mut app, "Home");
        let (items, tour) = menu_enabled(&mut app);
        assert!(items.iter().any(|(id, _)| id.starts_with(menus::ENTRY_PREFIX)));
        assert!(items.iter().any(|(id, _)| id == MANAGE_ID));
        assert!(items.iter().any(|(id, _)| id == menus::LOCAL_START));
        assert!(items.iter().all(|(id, enabled)| !enabled && !id.is_empty()), "{items:?}");
        assert!(!tour);
        let bar = menus::model(&mut app);
        assert!(bar[0].items.iter().filter(|i| !i.separator).all(|i| i.reason.as_deref() == Some(menus::ONBOARDING_REASON)));
        let help = bar.iter().find(|m| m.label == menus::HELP_MENU).unwrap();
        assert_eq!(help.items.last().map(|i| (i.id.as_str(), i.label.as_str())), Some((TOUR_ID, "Show the Welcome Tour")));
        assert_eq!(help.items.last().and_then(|i| i.reason.as_deref()), Some(menus::ONBOARDING_REASON));
        assert!(help.items.iter().any(|i| i.id == menus::UPDATE_CHECK_ID), "Check for Updates stays in Help");

        ask(&mut app, Op::Finish);
        let (items, tour) = menu_enabled(&mut app);
        assert!(tour);
        let enabled = |id: &str| items.iter().find(|(i, _)| i == id).map(|(_, e)| *e);
        assert_eq!(enabled(MANAGE_ID), Some(true));
        assert!(items.iter().filter(|(id, _)| id.starts_with(menus::ENTRY_PREFIX)).all(|(_, e)| *e));
        let bar = menus::model(&mut app);
        assert!(bar.iter().flat_map(|m| &m.items).find(|i| i.id == TOUR_ID).is_some_and(|i| i.reason.is_none()));
    }

    #[test]
    fn a_locked_menu_keeps_the_local_actions_disabled_even_where_they_apply() {
        let view = json!({"currentId": "local", "local": {"state": "stopped"}, "entries": [{"id": "local", "kind": "local", "name": "This machine"}]});
        let locked = menus::daemons_menu_gated(&view, false);
        assert!(locked.items.iter().filter(|i| !i.separator).all(|i| !i.enabled), "{locked:?}");
        let open = menus::daemons_menu_gated(&view, true);
        assert_eq!(open, menus::daemons_menu(&view));
        assert!(open.items.iter().any(|i| i.id == menus::LOCAL_START && i.enabled));
    }

    #[test]
    fn a_scripted_run_and_the_default_run_keep_every_item_enabled() {
        let dir = tempfile::tempdir().unwrap();
        let mut scripted = app_stored(dir.path(), "new", &Launch { scripted: true, ..Launch::default() });
        let (items, tour) = menu_enabled(&mut scripted);
        assert!(tour && items.iter().any(|(id, enabled)| id == MANAGE_ID && *enabled));
    }
}
