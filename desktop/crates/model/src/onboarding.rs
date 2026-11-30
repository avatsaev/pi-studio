//! The first-run onboarding's stored state (`settings.json`, key `onboarding`): which stage the
//! configuration folder is in, and the entry the onboarding added and has not connected yet.
//! The app writes it, never `settings.set` (`swe/features/desktop-onboarding.md` O1, O2).

use serde::{Deserialize, Deserializer, Serialize};
use serde_json::Value;

use crate::{EntryId, LOCAL_ENTRY, RegistryV3};

/// Where the onboarding stands for one configuration folder.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Stage {
    /// A folder with no prior use: the onboarding shows from its first screen.
    New,
    /// A folder that shows prior use: the onboarding shows its existing-install path.
    Existing,
    /// The onboarding has ended; it never shows again.
    Done,
}

impl Stage {
    fn parse(s: &str) -> Option<Stage> {
        match s {
            "new" => Some(Stage::New),
            "existing" => Some(Stage::Existing),
            "done" => Some(Stage::Done),
            _ => None,
        }
    }

    /// The stage of a folder that has no stored one (O2): `Existing` when the folder shows prior
    /// use, else `New`. The facts: a registry entry other than "This machine", a `lastUsedId`,
    /// any file in `daemon-state/` (`state_files`) or any key under the settings' `workbench`.
    /// The result is stored and never derived again.
    pub fn classify(registry: &RegistryV3, workbench_keys: usize, state_files: bool) -> Stage {
        let prior_use = registry.entries.iter().any(|e| e.id.as_str() != LOCAL_ENTRY) || registry.last_used_id.is_some() || state_files || workbench_keys > 0;
        if prior_use { Stage::Existing } else { Stage::New }
    }
}

/// The `onboarding` setting.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct Onboarding {
    pub stage: Stage,
    /// The entry the onboarding added and has not connected yet; removed at the next start while
    /// the stage is not `Done` (O5).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub attempt: Option<EntryId>,
}

impl Onboarding {
    pub fn at(stage: Stage) -> Onboarding {
        Onboarding { stage, attempt: None }
    }

    pub fn is_done(&self) -> bool {
        self.stage == Stage::Done
    }

    /// Reads a stored value. `None` when it is not an object with a known `stage`, which is then
    /// treated as absent (and classified again); an `attempt` that is not an entry id is dropped.
    fn from_value(value: &Value) -> Option<Onboarding> {
        let object = value.as_object()?;
        let stage = Stage::parse(object.get("stage")?.as_str()?)?;
        let attempt = object.get("attempt").and_then(Value::as_str).and_then(|s| EntryId::parse(s).ok());
        Some(Onboarding { stage, attempt })
    }
}

/// Never fails: an unreadable `onboarding` value is the same as none.
pub(crate) fn lenient<'de, D: Deserializer<'de>>(d: D) -> Result<Option<Onboarding>, D::Error> {
    Ok(Value::deserialize(d).ok().as_ref().and_then(Onboarding::from_value))
}
