use std::sync::Arc;
use std::sync::atomic::Ordering;

use pistudiodesktop_model::{EntryId, Stage, decode_registry_v3, encode_registry_v3};
use pistudiodesktop_secrets::{Secret, SecretKey, SecretKind, SecretStore as _};
use serde_json::json;

use crate::test_store::FakeStore;
use crate::{BridgePassword, Dial, DialPlan, Notice, Session};

const DIRECT: &str = "3f2b8a40-1111-4222-8333-444455556666";
const RELAY: &str = "3f2b8a40-1111-4222-8333-444455557777";
const SSH: &str = "3f2b8a40-1111-4222-8333-444455558888";

fn v1() -> String {
    json!({"version": 1, "lastUsedId": DIRECT, "extra": 7, "entries": [
        {"id": "local", "kind": "local", "name": "This machine", "password": "MARK-local"},
        {"id": DIRECT, "kind": "direct", "name": "d", "address": "h:1", "password": "MARK-direct", "note": 1},
        {"id": RELAY, "kind": "relay", "name": "r", "pairingLink": "#offer=AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8&host=MARK-link"},
    ]})
    .to_string()
}

fn open(dir: &std::path::Path, store: &Arc<FakeStore>) -> (Session, Vec<Notice>) {
    Session::with_config_dir(dir, store.clone())
}

fn url(host: &str, port: u16) -> String {
    format!("ws://{host}:{port}")
}

#[test]
fn a_version_1_file_moves_its_secrets_to_the_store_and_becomes_version_3() {
    let dir = tempfile::tempdir().unwrap();
    std::fs::write(dir.path().join("daemons.json"), v1()).unwrap();
    let store = Arc::new(FakeStore::default());
    let (mut s, notices) = open(dir.path(), &store);
    assert_eq!(notices, [Notice::RelayEntriesRemoved]);
    let text = std::fs::read_to_string(dir.path().join("daemons.json")).unwrap();
    assert!(!text.contains("MARK") && !text.contains("pairingLink") && !text.contains("\"password\""), "{text}");
    let doc = decode_registry_v3(text.as_bytes()).unwrap();
    assert_eq!(doc.entries.iter().map(|e| e.has_password).collect::<Vec<_>>(), [true, true]);
    assert!(text.contains("\"extra\"") && text.contains("\"note\""), "unknown fields survive");
    assert_eq!(store.value("local/password").as_deref(), Some("MARK-local"));
    assert_eq!(store.value(&format!("{DIRECT}/password")).as_deref(), Some("MARK-direct"));
    assert_eq!(store.all().len(), 2, "the relay entry's link is not moved to the store");
    assert!(!s.execute("daemon.list", json!({})).unwrap().to_string().contains("MARK"));

    // A second load finds version 3: no store call, the file's bytes are the same.
    let calls = store.calls.load(Ordering::SeqCst);
    let before = std::fs::read(dir.path().join("daemons.json")).unwrap();
    let (_, again) = open(dir.path(), &store);
    assert!(again.is_empty());
    assert_eq!(std::fs::read(dir.path().join("daemons.json")).unwrap(), before);
    assert_eq!(store.calls.load(Ordering::SeqCst), calls);
    assert_eq!(encode_registry_v3(&doc), before);
}

#[test]
fn a_version_1_file_without_secrets_becomes_version_3_and_asks_nothing_of_the_store() {
    let dir = tempfile::tempdir().unwrap();
    std::fs::write(dir.path().join("daemons.json"), json!({"version": 1, "entries": [{"id": "local", "kind": "local", "name": "This machine"}]}).to_string())
        .unwrap();
    let store = Arc::new(FakeStore::default());
    store.fail_all();
    let (_, notices) = open(dir.path(), &store);
    assert!(notices.is_empty());
    assert_eq!(decode_registry_v3(&std::fs::read(dir.path().join("daemons.json")).unwrap()).unwrap().version, 3);
    assert_eq!(store.calls.load(Ordering::SeqCst), 0);
}

#[test]
fn a_store_that_refuses_leaves_the_file_as_it_was_and_serves_this_run_from_memory() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("daemons.json");
    std::fs::write(&path, v1()).unwrap();
    let store = Arc::new(FakeStore::default());
    store.fail_set.store(true, Ordering::SeqCst);
    let (mut s, notices) = open(dir.path(), &store);
    assert_eq!(notices, [Notice::SecretsNotMoved]);
    assert_eq!(notices[0].to_json(), json!({"kind": "secrets_not_moved"}));
    assert_eq!(std::fs::read_to_string(&path).unwrap(), v1(), "byte for byte");
    assert!(store.all().is_empty());

    // The held password is for the bridge's dial: the page's dial answer has the address only, and
    // neither touches the store.
    let calls = store.calls.load(Ordering::SeqCst);
    assert_eq!(s.current_entry_id().map(|i| i.as_str()), Some(DIRECT));
    let plan = s.plan_dial(url).unwrap();
    assert_eq!(plan.clone().into_dial(), Dial::Connect { url: "h:1".into() });
    match &plan {
        DialPlan::Open(bridge) => assert_eq!(bridge.password, BridgePassword::Held(pistudiodesktop_model::Secret::new("MARK-direct"))),
        other => panic!("{other:?}"),
    }
    assert!(s.registry().get(RELAY).is_none(), "a relay entry is not served, whatever becomes of the file");
    assert_eq!(store.calls.load(Ordering::SeqCst), calls);

    // Nothing may rewrite the file or the store meanwhile: the file would lose secrets the store lacks.
    for (id, params) in [
        ("daemon.add", json!({"kind": "direct", "name": "N", "address": "a:1", "password": "pw"})),
        ("daemon.update", json!({"id": DIRECT, "name": "z"})),
        ("daemon.remove", json!({"id": DIRECT})),
    ] {
        assert_eq!(s.execute(id, params).unwrap_err().to_string(), "secret_store_failed", "{id}");
    }
    assert_eq!(std::fs::read_to_string(&path).unwrap(), v1());
    assert_eq!(store.calls.load(Ordering::SeqCst), calls);

    // The next launch tries again, and with a store that works, moves them.
    store.fail_set.store(false, Ordering::SeqCst);
    let (_, notices) = open(dir.path(), &store);
    assert_eq!(notices, [Notice::RelayEntriesRemoved]);
    assert_eq!(store.all().len(), 2);
    assert!(!std::fs::read_to_string(&path).unwrap().contains("MARK"));
}

/// A folder as the last version with a relay left it: every kind of entry, the relay one in use,
/// its link in the store and its state on disk.
fn folder_with_a_relay_entry() -> (tempfile::TempDir, Arc<FakeStore>) {
    let dir = tempfile::tempdir().unwrap();
    let text = json!({"version": 3, "lastUsedId": RELAY, "extra": 7, "entries": [
        {"id": "local", "kind": "local", "name": "This machine", "hasPassword": false},
        {"id": DIRECT, "kind": "direct", "name": "d", "address": "h:1", "hasPassword": true, "note": 1},
        {"id": RELAY, "kind": "relay", "name": "r", "hasPassword": false},
        {"id": SSH, "kind": "ssh", "name": "s", "host": "box", "daemonPort": 6767, "hasPassword": false},
    ]});
    std::fs::write(dir.path().join("daemons.json"), text.to_string()).unwrap();
    std::fs::create_dir(dir.path().join("daemon-state")).unwrap();
    for id in [DIRECT, RELAY] {
        std::fs::write(dir.path().join(format!("daemon-state/{id}.json")), json!({"version": 1, "keys": {"k": id}}).to_string()).unwrap();
    }
    let store = Arc::new(FakeStore::default());
    for (id, kind) in [(DIRECT, SecretKind::Password), (RELAY, SecretKind::PairingLink)] {
        store.set(&SecretKey::new(EntryId::parse(id).unwrap(), kind), &Secret::new("MARK")).unwrap();
    }
    (dir, store)
}

#[test]
fn a_relay_entry_goes_with_its_link_and_its_state_and_every_other_entry_stays() {
    let (dir, store) = folder_with_a_relay_entry();
    let (mut s, notices) = open(dir.path(), &store);
    assert_eq!(notices, [Notice::RelayEntriesRemoved]);
    assert_eq!(notices[0].to_json(), json!({"kind": "relay_entries_removed"}));
    assert_eq!(s.current_entry_id().map(|i| i.as_str()), Some("local"), "the entry last used is gone");
    let ids: Vec<_> = s.registry().entries.iter().map(|e| e.id.as_str().to_owned()).collect();
    assert_eq!(ids, ["local", DIRECT, SSH]);
    assert_eq!(store.all(), [format!("{DIRECT}/password")]);
    assert!(!dir.path().join(format!("daemon-state/{RELAY}.json")).exists());
    assert!(dir.path().join(format!("daemon-state/{DIRECT}.json")).exists());
    let text = std::fs::read_to_string(dir.path().join("daemons.json")).unwrap();
    assert!(!text.contains("relay") && !text.contains(RELAY) && text.contains("\"extra\"") && text.contains("\"note\""), "{text}");
    assert!(!dir.path().read_dir().unwrap().any(|f| f.unwrap().file_name().to_string_lossy().contains("corrupt")), "nothing is set aside");
    s.execute("daemon.switch", json!({"id": DIRECT})).unwrap();

    // The next start has nothing left to do, and the store is not asked.
    let calls = store.calls.load(Ordering::SeqCst);
    let (_, again) = open(dir.path(), &store);
    assert!(again.is_empty(), "{again:?}");
    assert_eq!(store.calls.load(Ordering::SeqCst), calls);
}

#[test]
fn a_link_the_store_will_not_delete_is_reported_and_the_relay_entry_goes_all_the_same() {
    let (dir, store) = folder_with_a_relay_entry();
    store.fail_delete.store(true, Ordering::SeqCst);
    let (s, notices) = open(dir.path(), &store);
    assert_eq!(notices, [Notice::SecretNotRemoved { entry: RELAY.into() }, Notice::RelayEntriesRemoved]);
    assert!(s.registry().get(RELAY).is_none() && s.registry().get(DIRECT).is_some());
    assert!(open(dir.path(), &store).1.is_empty(), "told once");
}

#[test]
fn a_folder_that_only_had_relay_entries_was_used_before() {
    let dir = tempfile::tempdir().unwrap();
    std::fs::write(dir.path().join("daemons.json"), json!({"version": 3, "entries": [{"id": RELAY, "kind": "relay", "name": "r"}]}).to_string()).unwrap();
    let (s, notices) = open(dir.path(), &Arc::new(FakeStore::default()));
    assert_eq!(notices, [Notice::RelayEntriesRemoved]);
    assert_eq!(s.registry().entries.len(), 1);
    assert_eq!(s.onboarding().map(|o| o.stage), Some(Stage::Existing));
}

#[test]
fn a_store_that_is_down_is_no_notice_when_the_file_is_already_version_2() {
    let dir = tempfile::tempdir().unwrap();
    let store = Arc::new(FakeStore::default());
    open(dir.path(), &store);
    store.fail_set.store(true, Ordering::SeqCst);
    let (_, notices) = open(dir.path(), &store);
    assert!(notices.is_empty());
}

#[test]
fn a_secret_the_store_will_not_take_for_its_size_is_a_refused_migration_too() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("daemons.json");
    let text = json!({"version": 1, "entries": [{"id": "local", "kind": "local", "name": "This machine", "password": "p".repeat(1025)}]}).to_string();
    std::fs::write(&path, &text).unwrap();
    let (_, notices) = open(dir.path(), &Arc::new(FakeStore::default()));
    assert_eq!(notices, [Notice::SecretsNotMoved]);
    assert_eq!(std::fs::read_to_string(&path).unwrap(), text);
}

#[test]
fn a_corrupt_registry_is_still_set_aside_and_nothing_is_stored() {
    let dir = tempfile::tempdir().unwrap();
    std::fs::write(dir.path().join("daemons.json"), b"{not json MARK").unwrap();
    let store = Arc::new(FakeStore::default());
    let (_, notices) = open(dir.path(), &store);
    assert!(matches!(notices.as_slice(), [Notice::FileReset { file, .. }] if file == "daemons.json"));
    assert!(store.all().is_empty());
}
