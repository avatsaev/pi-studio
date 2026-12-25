//! The desktop app's own data as plain, validated types with JSON codecs: the settings, one
//! daemon entry's stored state, the rule that says where a workbench storage key lives, and the
//! address rule (a stored address to the URL the workbench opens).
//! Pure data: no file access, no clock, no randomness.
#![forbid(unsafe_code)]
#![deny(clippy::unwrap_used, clippy::expect_used, clippy::panic, clippy::unimplemented, clippy::todo, clippy::unreachable)]

mod address_rule;
mod cli_tool;
mod onboarding;
pub mod pin;
mod registry;

pub use address_rule::{address_matches, normalize_daemon_url};
pub use cli_tool::CliToolState;
pub use onboarding::{AppName, Onboarding, Stage};
pub use registry::{
    AnyRegistry, DEFAULT_DAEMON_PORT, EntryV3, EntryView, FailReason, Kind, LocalState, MAX_ADDRESS_CHARS, MAX_ENTRIES, MAX_HOST_CHARS,
    MAX_IDENTITY_FILE_CHARS, MAX_JUMP_CHARS, MAX_NAME_CHARS, MAX_PASSWORD_CHARS, MAX_USER_CHARS, MigratedSecret, NewEntry, REGISTRY_V3, RegistryError,
    RegistryV3, RemoteFailReason, RemoteInstallStage, RemoteState, Secret, SshFields, SshView, Update, check_host, check_identity_file, check_jump,
    check_password, check_port, check_user, decode_registry_any, decode_registry_v3, encode_registry_v3,
};

use std::collections::BTreeMap;

use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};

/// Schema version of both documents.
pub const VERSION: u32 = 1;
/// Longest stored value, in bytes.
pub const MAX_VALUE_BYTES: usize = 4 * 1024 * 1024;
/// Longest key, in bytes (a key is at least one byte).
pub const MAX_KEY_BYTES: usize = 256;
/// Most keys in one scope.
pub const MAX_KEYS: usize = 256;
/// Most bytes of values in one scope.
pub const MAX_SCOPE_BYTES: usize = 16 * 1024 * 1024;
/// The one workbench key that is shared by every daemon entry.
pub const GLOBAL_KEY: &str = "pi-studio-appearance";
/// The id of the local daemon's entry.
pub const LOCAL_ENTRY: &str = "local";

/// Why a document could not be decoded.
#[derive(Clone, Copy, Debug, PartialEq, Eq, thiserror::Error)]
pub enum DecodeError {
    #[error("not valid JSON")]
    NotJson,
    #[error("JSON has the wrong shape")]
    WrongShape,
    #[error("unknown document version")]
    UnknownVersion,
}

/// A storage cap that a write would break.
#[derive(Clone, Copy, Debug, PartialEq, Eq, thiserror::Error)]
pub enum LimitError {
    #[error("key must be 1..={MAX_KEY_BYTES} bytes")]
    KeyLength,
    #[error("value is larger than {MAX_VALUE_BYTES} bytes")]
    ValueTooLarge,
    #[error("more than {MAX_KEYS} keys")]
    TooManyKeys,
    #[error("values total more than {MAX_SCOPE_BYTES} bytes")]
    ScopeTooLarge,
}

/// Why a setting could not be changed.
#[derive(Clone, Debug, PartialEq, Eq, thiserror::Error)]
pub enum SettingError {
    #[error("unknown setting `{0}`")]
    UnknownKey(String),
    #[error("wrong type for setting `{0}`")]
    WrongType(String),
}

/// Where a workbench storage key is kept.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Scope {
    /// In the settings file, shared by every daemon entry.
    Global,
    /// In the current daemon entry's state file.
    Entry,
}

/// `pi-studio-appearance` is global; every other key belongs to the current daemon entry.
pub fn scope_of(key: &str) -> Scope {
    if key == GLOBAL_KEY { Scope::Global } else { Scope::Entry }
}

/// Checks that storing `value` under `key` in `scope` (which replaces any existing value of that
/// key) keeps every cap.
pub fn check_put(scope: &BTreeMap<String, String>, key: &str, value: &str) -> Result<(), LimitError> {
    if key.is_empty() || key.len() > MAX_KEY_BYTES {
        return Err(LimitError::KeyLength);
    }
    if value.len() > MAX_VALUE_BYTES {
        return Err(LimitError::ValueTooLarge);
    }
    let replaced = scope.get(key);
    if replaced.is_none() && scope.len() >= MAX_KEYS {
        return Err(LimitError::TooManyKeys);
    }
    let others: usize = scope.iter().filter(|(k, _)| k.as_str() != key).map(|(_, v)| v.len()).sum();
    if others + value.len() > MAX_SCOPE_BYTES {
        return Err(LimitError::ScopeTooLarge);
    }
    Ok(())
}

/// Checks a whole scope against every cap.
pub fn check_scope(scope: &BTreeMap<String, String>) -> Result<(), LimitError> {
    if scope.len() > MAX_KEYS {
        return Err(LimitError::TooManyKeys);
    }
    let mut total = 0usize;
    for (k, v) in scope {
        if k.is_empty() || k.len() > MAX_KEY_BYTES {
            return Err(LimitError::KeyLength);
        }
        if v.len() > MAX_VALUE_BYTES {
            return Err(LimitError::ValueTooLarge);
        }
        total += v.len();
    }
    if total > MAX_SCOPE_BYTES {
        return Err(LimitError::ScopeTooLarge);
    }
    Ok(())
}

/// The app's settings. Unknown fields are kept and written back.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Settings {
    pub version: u32,
    #[serde(default = "default_true")]
    pub auto_start_local_daemon: bool,
    /// Whether the app looks for a newer build by itself (at launch, daily, after a wake).
    /// "Check for Updates…" works either way. Absent reads as `true`.
    #[serde(default = "default_true")]
    pub check_for_updates: bool,
    /// Whether the app reports anonymous usage data. Absent reads as `true`.
    #[serde(default = "default_true")]
    pub share_usage_data: bool,
    /// The stored usage ID (a lower-case v4 UUID). No command sets it; the shell writes it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub usage_id: Option<String>,
    /// The first-run onboarding's stage and unconnected attempt. No command sets it; the app
    /// writes it. An unreadable stored value reads as `None`.
    #[serde(default, deserialize_with = "onboarding::lenient", skip_serializing_if = "Option::is_none")]
    pub onboarding: Option<Onboarding>,
    /// The name the window title and the toolbar show. Only `molagent` is stored; absent (or any
    /// other value) reads as `PiStudio`. No command sets it; the app writes it.
    #[serde(default, deserialize_with = "onboarding::lenient_app_name", skip_serializing_if = "AppName::is_default")]
    pub app_name: AppName,
    /// The workbench's global keys.
    #[serde(default)]
    pub workbench: BTreeMap<String, String>,
    #[serde(flatten)]
    pub unknown: Map<String, Value>,
}

fn default_true() -> bool {
    true
}

impl Default for Settings {
    fn default() -> Self {
        Settings {
            version: VERSION,
            auto_start_local_daemon: true,
            check_for_updates: true,
            share_usage_data: true,
            usage_id: None,
            onboarding: None,
            app_name: AppName::PiStudio,
            workbench: BTreeMap::new(),
            unknown: Map::new(),
        }
    }
}

impl Settings {
    /// Sets one setting by name (`settings.set`). On error nothing changes.
    pub fn set(&mut self, name: &str, value: &Value) -> Result<(), SettingError> {
        match name {
            "autoStartLocalDaemon" => {
                self.auto_start_local_daemon = value.as_bool().ok_or_else(|| SettingError::WrongType(name.to_owned()))?;
            }
            "checkForUpdates" => {
                self.check_for_updates = value.as_bool().ok_or_else(|| SettingError::WrongType(name.to_owned()))?;
            }
            "shareUsageData" => {
                self.share_usage_data = value.as_bool().ok_or_else(|| SettingError::WrongType(name.to_owned()))?;
            }
            _ => return Err(SettingError::UnknownKey(name.to_owned())),
        }
        Ok(())
    }

    fn valid(&self) -> bool {
        check_scope(&self.workbench).is_ok()
    }
}

/// Whether `s` is a lower-case hyphenated UUID version 4 (the usage ID's form).
pub fn is_usage_id(s: &str) -> bool {
    let b = s.as_bytes();
    b.len() == 36
        && b.iter().enumerate().all(|(i, c)| match i {
            8 | 13 | 18 | 23 => *c == b'-',
            14 => *c == b'4',
            19 => matches!(*c, b'8' | b'9' | b'a' | b'b'),
            _ => matches!(*c, b'0'..=b'9' | b'a'..=b'f'),
        })
}

/// One daemon entry's stored state. Unknown fields are kept and written back.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct EntryState {
    pub version: u32,
    #[serde(default)]
    pub keys: BTreeMap<String, String>,
    #[serde(flatten)]
    pub unknown: Map<String, Value>,
}

impl Default for EntryState {
    fn default() -> Self {
        EntryState { version: VERSION, keys: BTreeMap::new(), unknown: Map::new() }
    }
}

impl EntryState {
    fn valid(&self) -> bool {
        check_scope(&self.keys).is_ok()
    }
}

fn decode<T: DeserializeOwned>(bytes: &[u8], valid: fn(&T) -> bool) -> Result<T, DecodeError> {
    decode_at(bytes, VERSION, valid)
}

fn decode_at<T: DeserializeOwned>(bytes: &[u8], version: u32, valid: fn(&T) -> bool) -> Result<T, DecodeError> {
    let json: Value = serde_json::from_slice(bytes).map_err(|_| DecodeError::NotJson)?;
    let Value::Object(object) = &json else { return Err(DecodeError::WrongShape) };
    match object.get("version") {
        Some(v) if v.as_u64() == Some(u64::from(version)) => {}
        Some(v) if v.is_u64() || v.is_i64() => return Err(DecodeError::UnknownVersion),
        _ => return Err(DecodeError::WrongShape),
    }
    let doc: T = serde_json::from_value(json).map_err(|_| DecodeError::WrongShape)?;
    if valid(&doc) { Ok(doc) } else { Err(DecodeError::WrongShape) }
}

fn encode<T: Serialize>(doc: &T) -> Vec<u8> {
    // A map with string keys always serializes; the fallback only keeps the signature total.
    let mut out = serde_json::to_vec_pretty(doc).unwrap_or_else(|_| b"{}".to_vec());
    out.push(b'\n');
    out
}

pub fn decode_settings(bytes: &[u8]) -> Result<Settings, DecodeError> {
    decode(bytes, Settings::valid)
}

pub fn encode_settings(settings: &Settings) -> Vec<u8> {
    encode(settings)
}

pub fn decode_entry_state(bytes: &[u8]) -> Result<EntryState, DecodeError> {
    decode(bytes, EntryState::valid)
}

pub fn encode_entry_state(state: &EntryState) -> Vec<u8> {
    encode(state)
}

/// A daemon entry's id: `local` or a lower-case hyphenated UUID. It becomes a file name, so
/// nothing else is accepted.
#[derive(Clone, Debug, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize)]
#[serde(transparent)]
pub struct EntryId(String);

#[derive(Clone, Copy, Debug, PartialEq, Eq, thiserror::Error)]
#[error("invalid entry id")]
pub struct EntryIdError;

impl EntryId {
    pub fn parse(s: &str) -> Result<EntryId, EntryIdError> {
        if s == LOCAL_ENTRY || is_uuid(s) { Ok(EntryId(s.to_owned())) } else { Err(EntryIdError) }
    }

    /// The id of the local daemon's entry.
    pub fn local() -> EntryId {
        EntryId(LOCAL_ENTRY.to_owned())
    }

    pub fn as_str(&self) -> &str {
        &self.0
    }
}

impl<'de> Deserialize<'de> for EntryId {
    fn deserialize<D: serde::Deserializer<'de>>(d: D) -> Result<EntryId, D::Error> {
        let s = String::deserialize(d)?;
        EntryId::parse(&s).map_err(serde::de::Error::custom)
    }
}

fn is_uuid(s: &str) -> bool {
    let groups: Vec<&str> = s.split('-').collect();
    groups.len() == 5
        && groups.iter().zip([8, 4, 4, 4, 12]).all(|(g, len)| g.len() == len && g.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b)))
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    #[test]
    fn defaults_and_unknown_fields_round_trip() {
        let s = decode_settings(br#"{"version":1}"#).unwrap();
        assert_eq!(s, Settings::default());
        assert!(s.check_for_updates, "absent reads as true");
        let off = decode_settings(br#"{"version":1,"checkForUpdates":false,"future":1}"#).unwrap();
        assert!(!off.check_for_updates);
        let back: Value = serde_json::from_slice(&encode_settings(&off)).unwrap();
        assert_eq!((&back["checkForUpdates"], &back["future"]), (&json!(false), &json!(1)));
        let src = br#"{"version":1,"future":{"a":[1]},"workbench":{"k":"v"}}"#;
        let s = decode_settings(src).unwrap();
        let back: Value = serde_json::from_slice(&encode_settings(&s)).unwrap();
        assert_eq!(back["future"], json!({"a":[1]}));
        assert_eq!(back["workbench"], json!({"k":"v"}));
        let e = decode_entry_state(br#"{"version":1,"x":true}"#).unwrap();
        let back: Value = serde_json::from_slice(&encode_entry_state(&e)).unwrap();
        assert_eq!(back, json!({"version":1,"keys":{},"x":true}));
        assert!(encode_entry_state(&e).ends_with(b"}\n"));
    }

    #[test]
    fn decode_errors() {
        assert_eq!(decode_settings(br#"{"version":2}"#), Err(DecodeError::UnknownVersion));
        assert_eq!(decode_settings(b"[]"), Err(DecodeError::WrongShape));
        assert_eq!(decode_settings(b"\xff nope"), Err(DecodeError::NotJson));
        assert_eq!(decode_settings(b"{}"), Err(DecodeError::WrongShape));
        assert_eq!(decode_settings(br#"{"version":1,"autoStartLocalDaemon":"x"}"#), Err(DecodeError::WrongShape));
        assert_eq!(decode_entry_state(br#"{"version":1,"keys":{"a":1}}"#), Err(DecodeError::WrongShape));
        assert_eq!(decode_entry_state(br#"{"version":3}"#), Err(DecodeError::UnknownVersion));
    }

    #[test]
    fn scopes() {
        assert_eq!(scope_of("pi-studio-appearance"), Scope::Global);
        assert_eq!(scope_of("pi-studio-pane-layout"), Scope::Entry);
        assert_eq!(scope_of("pi-studio-agent-todos-ui"), Scope::Entry);
        assert_eq!(scope_of("whatever"), Scope::Entry);
    }

    #[test]
    fn caps() {
        let empty = BTreeMap::new();
        assert_eq!(check_put(&empty, "k", &"a".repeat(MAX_VALUE_BYTES)), Ok(()));
        assert_eq!(check_put(&empty, "k", &"a".repeat(MAX_VALUE_BYTES + 1)), Err(LimitError::ValueTooLarge));
        assert_eq!(check_put(&empty, "", "v"), Err(LimitError::KeyLength));
        assert_eq!(check_put(&empty, &"k".repeat(MAX_KEY_BYTES), "v"), Ok(()));
        assert_eq!(check_put(&empty, &"k".repeat(MAX_KEY_BYTES + 1), "v"), Err(LimitError::KeyLength));
        let full: BTreeMap<String, String> = (0..MAX_KEYS).map(|i| (format!("k{i}"), String::new())).collect();
        assert_eq!(check_put(&full, "new", "v"), Err(LimitError::TooManyKeys));
        assert_eq!(check_put(&full, "k0", "v"), Ok(()));
        let big: BTreeMap<String, String> = (0..4).map(|i| (format!("k{i}"), "a".repeat(MAX_VALUE_BYTES))).collect();
        assert_eq!(check_put(&big, "n", "a"), Err(LimitError::ScopeTooLarge));
        assert_eq!(check_put(&big, "k0", &"a".repeat(MAX_VALUE_BYTES)), Ok(()));
        assert_eq!(check_scope(&big), Ok(()));
    }

    #[test]
    fn entry_ids() {
        assert!(EntryId::parse("local").is_ok());
        assert!(EntryId::parse("123e4567-e89b-12d3-a456-426614174000").is_ok());
        for bad in ["../x", "a/b", "", "LOCAL", "123E4567-E89B-12D3-A456-426614174000", "123e4567-e89b-12d3-a456-42661417400"] {
            assert!(EntryId::parse(bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn set_setting() {
        let mut s = Settings::default();
        assert_eq!(s.set("autoStartLocalDaemon", &json!(false)), Ok(()));
        assert_eq!(s.set("checkForUpdates", &json!(false)), Ok(()));
        assert!(!s.check_for_updates);
        assert_eq!(s.set("checkForUpdates", &json!("no")), Err(SettingError::WrongType("checkForUpdates".into())));
        assert!(!s.check_for_updates);
        s.set("checkForUpdates", &json!(true)).unwrap();
        assert!(!s.auto_start_local_daemon);
        let before = s.clone();
        assert_eq!(s.set("autoStartLocalDaemon", &json!("yes")), Err(SettingError::WrongType("autoStartLocalDaemon".into())));
        assert_eq!(s.set("nope", &json!(1)), Err(SettingError::UnknownKey("nope".into())));
        // `cliPath` was a setting until the app installed its own binary (S12): now it is no setting.
        assert_eq!(s.set("cliPath", &json!("/bin/pi")), Err(SettingError::UnknownKey("cliPath".into())));
        assert_eq!(s.set("cliPath", &json!(null)), Err(SettingError::UnknownKey("cliPath".into())));
        assert_eq!(s, before);
    }

    #[test]
    fn share_usage_data_and_usage_id() {
        let mut s = Settings::default();
        assert!(s.share_usage_data);
        assert_eq!(s.set("shareUsageData", &json!(false)), Ok(()));
        assert!(!s.share_usage_data);
        let before = s.clone();
        assert_eq!(s.set("shareUsageData", &json!("no")), Err(SettingError::WrongType("shareUsageData".into())));
        assert_eq!(s.set("usageId", &json!("x")), Err(SettingError::UnknownKey("usageId".into())));
        assert_eq!(s, before);
        let id = "123e4567-e89b-42d3-a456-426614174000";
        let src = format!(r#"{{"version":1,"shareUsageData":false,"usageId":"{id}","future":1}}"#);
        let loaded = decode_settings(src.as_bytes()).unwrap();
        assert_eq!(loaded.usage_id.as_deref(), Some(id));
        let back: Value = serde_json::from_slice(&encode_settings(&loaded)).unwrap();
        assert_eq!((&back["usageId"], &back["shareUsageData"], &back["future"]), (&json!(id), &json!(false), &json!(1)));
        let none: Value = serde_json::from_slice(&encode_settings(&Settings::default())).unwrap();
        assert!(none.get("usageId").is_none());
        assert_eq!(none["shareUsageData"], json!(true));
        assert!(none.get("onboarding").is_none());
    }

    #[test]
    fn usage_id_form() {
        for ok in ["123e4567-e89b-42d3-a456-426614174000", "00000000-0000-4000-8000-000000000000", "ffffffff-ffff-4fff-bfff-ffffffffffff"] {
            assert!(is_usage_id(ok), "{ok}");
        }
        for bad in [
            "",
            "123E4567-E89B-42D3-A456-426614174000",
            "123e4567-e89b-12d3-a456-426614174000",
            "018f3a52-7c1d-7abc-8def-0123456789ab",
            "123e4567-e89b-42d3-c456-426614174000",
            "123e4567-e89b-42d3-a456-42661417400",
            "123e4567-e89b-42d3-a456-4266141740000",
            "123e4567e89b42d3a456426614174000xxxx",
            "123e4567-e89b-42d3-a456-42661417400g",
        ] {
            assert!(!is_usage_id(bad), "{bad}");
        }
    }

    #[test]
    fn an_old_cli_path_is_an_unknown_field() {
        let old = decode_settings(br#"{"version":1,"autoStartLocalDaemon":false,"cliPath":"/opt/pi-studio","workbench":{"k":"v"}}"#).unwrap();
        assert!(!old.auto_start_local_daemon);
        assert_eq!(old.workbench.get("k").map(String::as_str), Some("v"));
        assert_eq!(old.unknown.get("cliPath"), Some(&json!("/opt/pi-studio")));
        // Not even a wrong type or an over-long value stops the file from loading.
        assert!(decode_settings(br#"{"version":1,"cliPath":7}"#).is_ok());
        assert!(decode_settings(format!(r#"{{"version":1,"cliPath":"{}"}}"#, "a".repeat(5000)).as_bytes()).is_ok());
    }

    #[test]
    fn onboarding_is_stored_camel_case_and_set_refuses_it() {
        let id = "3f2b8a40-1111-4222-8333-444455557777";
        let src = format!(r#"{{"version":1,"onboarding":{{"stage":"new","attempt":"{id}"}},"future":1}}"#);
        let loaded = decode_settings(src.as_bytes()).unwrap();
        assert_eq!(loaded.onboarding, Some(Onboarding { stage: Stage::New, attempt: EntryId::parse(id).ok() }));
        let back: Value = serde_json::from_slice(&encode_settings(&loaded)).unwrap();
        assert_eq!(back["onboarding"], json!({"stage": "new", "attempt": id}));
        assert_eq!(back["future"], json!(1));
        for stage in ["new", "existing", "done"] {
            let doc = format!(r#"{{"version":1,"onboarding":{{"stage":"{stage}"}}}}"#);
            let loaded = decode_settings(doc.as_bytes()).unwrap();
            assert_eq!(loaded.onboarding.as_ref().map(|o| o.attempt.is_none()), Some(true));
            let back: Value = serde_json::from_slice(&encode_settings(&loaded)).unwrap();
            assert_eq!(back["onboarding"], json!({"stage": stage}), "no attempt key without an attempt");
        }
        let mut s = Settings::default();
        let before = s.clone();
        assert_eq!(s.set("onboarding", &json!({"stage": "done"})), Err(SettingError::UnknownKey("onboarding".into())));
        assert_eq!(s, before);
    }

    #[test]
    fn app_name_is_stored_only_as_molagent_and_set_refuses_it() {
        let loaded = decode_settings(br#"{"version":1,"appName":"molagent","future":1}"#).unwrap();
        assert_eq!(loaded.app_name, AppName::MolAgent);
        let back: Value = serde_json::from_slice(&encode_settings(&loaded)).unwrap();
        assert_eq!((&back["appName"], &back["future"]), (&json!("molagent"), &json!(1)));
        let default: Value = serde_json::from_slice(&encode_settings(&Settings::default())).unwrap();
        assert!(default.get("appName").is_none(), "the default is not written");
        let mut s = Settings::default();
        let before = s.clone();
        assert_eq!(s.set("appName", &json!("molagent")), Err(SettingError::UnknownKey("appName".into())));
        assert_eq!(s, before);
    }

    #[test]
    fn an_unreadable_app_name_reads_as_pi_studio() {
        for bad in ["7", "null", r#""pi-studio""#, r#""MolAgent""#, r#"["molagent"]"#, r#"{"name":"molagent"}"#, r#""""#] {
            let loaded = decode_settings(format!(r#"{{"version":1,"appName":{bad}}}"#).as_bytes()).unwrap();
            assert_eq!(loaded.app_name, AppName::PiStudio, "{bad}");
        }
        assert_eq!(decode_settings(br#"{"version":1}"#).unwrap().app_name, AppName::PiStudio);
    }

    #[test]
    fn the_title_is_molagent_or_the_product_name() {
        assert_eq!(AppName::MolAgent.title("Pi Studio"), "MolAgent");
        assert_eq!(AppName::PiStudio.title("Pi Studio"), "Pi Studio");
        assert_eq!(
            (AppName::parse("molagent"), AppName::parse("pi-studio"), AppName::parse("MolAgent")),
            (Some(AppName::MolAgent), Some(AppName::PiStudio), None)
        );
    }

    #[test]
    fn an_unreadable_onboarding_value_reads_as_absent() {
        for bad in [r#"7"#, r#""new""#, r#"null"#, r#"[]"#, r#"{}"#, r#"{"stage":"later"}"#, r#"{"stage":1}"#, r#"{"attempt":"local"}"#] {
            let doc = format!(r#"{{"version":1,"onboarding":{bad}}}"#);
            let loaded = decode_settings(doc.as_bytes()).unwrap();
            assert_eq!(loaded.onboarding, None, "{bad}");
        }
        // A valid stage keeps its value when the attempt is not an entry id.
        let loaded = decode_settings(br#"{"version":1,"onboarding":{"stage":"existing","attempt":"../x"}}"#).unwrap();
        assert_eq!(loaded.onboarding, Some(Onboarding::at(Stage::Existing)));
    }

    #[test]
    fn classification_uses_each_fact_of_prior_use_alone() {
        let id = EntryId::parse("3f2b8a40-1111-4222-8333-444455557777").unwrap();
        let fresh = RegistryV3::default();
        assert_eq!(Stage::classify(&fresh, 0, false), Stage::New);
        assert_eq!(Stage::classify(&fresh, 1, false), Stage::Existing, "a workbench key");
        assert_eq!(Stage::classify(&fresh, 0, true), Stage::Existing, "a file in daemon-state");
        let used = RegistryV3 { last_used_id: Some(EntryId::local()), ..RegistryV3::default() };
        assert_eq!(Stage::classify(&used, 0, false), Stage::Existing, "lastUsedId");
        let added = fresh.add(id, NewEntry::Direct { name: "Work".to_owned(), address: "h:1".to_owned(), has_password: false }).unwrap();
        assert_eq!(Stage::classify(&added, 0, false), Stage::Existing, "a non-local entry");
    }
}
