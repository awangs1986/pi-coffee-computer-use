use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::path::PathBuf;

pub type Apps = BTreeMap<String, Program>;

#[derive(Clone, Debug, Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LoginConstraint {
    pub seat: Option<String>,
    // None preserves the standalone Host's managed-only reconnect contract.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub seat_service: Option<bool>,
    pub session_id: Option<String>,
    pub expected_instance: Option<String>,
    #[serde(default)]
    pub allow_login: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub mac_resume_timeout_ms: Option<u64>,
}

impl LoginConstraint {
    pub fn restricts_virtual_fallback(&self) -> bool {
        self.session_id.is_some() || self.expected_instance.is_some() || self.allow_login
    }
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Program {
    pub executable: PathBuf,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub args: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cwd: Option<PathBuf>,
}

pub fn validate(apps: &Apps) -> Result<(), &'static str> {
    if apps.len() > 128
        || apps.iter().any(|(name, program)| {
            name.trim() != name
                || name.is_empty()
                || name.encode_utf16().count() > 160
                || name.chars().any(char::is_control)
                || !absolute(&program.executable)
                || program.cwd.as_ref().is_some_and(|cwd| !absolute(cwd))
                || program.args.len() > 64
                || program
                    .args
                    .iter()
                    .any(|arg| arg.len() > 4096 || arg.contains('\0'))
        })
    {
        return Err("invalid_posix_apps");
    }
    Ok(())
}

fn absolute(path: &std::path::Path) -> bool {
    // This data is validated on a Host that may not have the target OS.
    path.to_str().is_some_and(|path| {
        path.starts_with('/') && path.len() <= 4096 && !path.chars().any(char::is_control)
    })
}
