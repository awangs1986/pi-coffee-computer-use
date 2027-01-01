//! Read the R13 per-runner policy without involving the Agent or the device.
use cu_core::{
    linux_policy::VirtualPolicy,
    posix_apps::{Apps, LoginConstraint},
    protocol::Binding,
};
use serde::Deserialize;
use serde_json::{Map, Value};
use std::fs::OpenOptions;
use std::io::Read;
use std::path::Path;

const INVALID: &str = "invalid_desktop_policy";
const LIMIT: u64 = 256 * 1024;

#[derive(Deserialize)]
struct FilePolicy {
    version: u32,
    devices: Vec<Entry>,
}

#[derive(Deserialize)]
struct Entry {
    scope: String,
    platform: String,
    revision: String,
    policy: Option<Map<String, Value>>,
}

#[derive(Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Policy {
    #[serde(default)]
    pub apps: Apps,
    #[serde(default)]
    pub allow_reconnect: bool,
    #[serde(default)]
    pub allow_win_rects: bool,
    #[serde(flatten)]
    pub login: LoginConstraint,
    #[serde(skip)]
    pub virtual_desktop: Option<VirtualPolicy>,
}

pub fn load(path: &Path, binding: &Binding, platform: &str) -> Result<Policy, &'static str> {
    let mut options = OpenOptions::new();
    options.read(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK);
    }
    let file = options.open(path).map_err(|_| INVALID)?;
    let info = file.metadata().map_err(|_| INVALID)?;
    if !info.is_file() || info.len() > LIMIT {
        return Err(INVALID);
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        if info.mode() & 0o077 != 0 || info.nlink() != 1 || info.uid() != unsafe { libc::geteuid() }
        {
            return Err(INVALID);
        }
    }
    let mut bytes = Vec::new();
    file.take(LIMIT + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| INVALID)?;
    if bytes.len() as u64 > LIMIT {
        return Err(INVALID);
    }
    let config: FilePolicy = serde_json::from_slice(&bytes).map_err(|_| INVALID)?;
    if config.version != 1 {
        return Err(INVALID);
    }
    let mut matching = config.devices.into_iter().filter(|entry| {
        entry.scope == binding.scope
            && entry.platform == platform
            && entry.revision == binding.target.revision
    });
    let policy = matching
        .next()
        .and_then(|entry| entry.policy)
        .unwrap_or_default();
    if matching.next().is_some() {
        return Err(INVALID);
    }
    let mut options: Policy =
        serde_json::from_value(Value::Object(policy.clone())).map_err(|_| INVALID)?;
    if platform == "linux" {
        // Only an explicit opt-in in a legacy R13 file selects the service.
        options.login.seat_service.get_or_insert(false);
    }
    let requests_virtual = policy
        .get("display")
        .is_some_and(|value| value == "virtual")
        || policy
            .get("whenLoggedOut")
            .is_some_and(|value| value == "virtual");
    if requests_virtual {
        if platform != "linux" {
            return Err("virtual_not_authorized");
        }
        let settings = [
            "display",
            "allowVirtual",
            "whenLoggedOut",
            "desktop",
            "maxSeconds",
            "allowKwinCapture",
            "kwinHelper",
            "startup",
        ]
        .into_iter()
        .filter_map(|key| Some((key.to_owned(), policy.get(key)?.clone())))
        .collect();
        options.virtual_desktop =
            Some(serde_json::from_value(Value::Object(settings)).map_err(|_| INVALID)?);
    }
    Ok(options)
}
