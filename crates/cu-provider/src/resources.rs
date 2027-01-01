//! R16 Work resource tracking. A resource reference can produce a reminder
//! or an exit observation. It is never a command or a process handle.
use crate::work_state::{self, key};
use cu_core::protocol::Binding;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::BTreeSet;
use std::path::{Path, PathBuf};

const MAX_FILE: u64 = 2 * 1024 * 1024;
const UNAVAILABLE: &str = "resources_unavailable";
const DOTNET_EPOCH_MS: u64 = 62_135_596_800_000;
const RETENTION: [&str; 6] = [
    "shared",
    "requested",
    "active",
    "unsaved",
    "pending",
    "unknown",
];

#[derive(Default, Deserialize, Serialize)]
struct State {
    rows: Vec<Resource>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    migrated: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    alert: Option<Alert>,
}

#[derive(Deserialize, Serialize)]
struct Alert {
    fingerprint: String,
    rank: usize,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct Resource {
    #[serde(rename = "ref")]
    reference: String,
    source: String,
    receipt: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pid: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    session_id: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    created_at: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    label: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    schedule: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    parent_ref: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    retention: Option<String>,
}

pub struct Resources(PathBuf);

impl Resources {
    pub fn new(root: &Path, binding: &Binding) -> Self {
        let id = key(json!([
            work_state::scope(binding),
            binding.task,
            binding.target.purpose,
            binding.target.revision
        ]));
        Self(root.join("process-tracker").join(id))
    }

    // R13 carried task-scoped process references across grants. Never
    // transfer ownership to a PID without matching its original birth.
    pub fn import_posix(
        &self,
        root: &Path,
        b: &Binding,
        platform: &str,
    ) -> Result<(), &'static str> {
        if !matches!(platform, "linux" | "macos") {
            return Ok(());
        }
        let source = root.join("posix-resources").join(key(json!([
            b.scope,
            b.task,
            platform,
            b.target.purpose,
            b.target.revision
        ])));
        match std::fs::symlink_metadata(&source) {
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(()),
            Ok(m) if m.is_file() && m.len() <= MAX_FILE => {}
            _ => return Err(UNAVAILABLE),
        }
        let old: Vec<Value> = work_state::read(&source, MAX_FILE).map_err(|_| UNAVAILABLE)?;
        let marker = key(json!(old));
        work_state::edit(&self.0, MAX_FILE, UNAVAILABLE, |state: &mut State| {
            if state.migrated.as_ref() == Some(&marker) {
                return Ok(((), false));
            }
            for row in &old {
                let number = pid(&row["pid"]).filter(|&p| p > 1).ok_or(UNAVAILABLE)?;
                let id = row["ref"]
                    .as_str()
                    .filter(|s| {
                        s.len() == 36 && s.bytes().all(|b| b == b'-' || b.is_ascii_hexdigit())
                    })
                    .ok_or(UNAVAILABLE)?;
                let birth = row["birth"]
                    .as_str()
                    .filter(|s| !s.is_empty() && s.len() <= 512);
                if state
                    .rows
                    .iter()
                    .any(|entry| entry.reference == id || entry.pid == Some(number))
                {
                    continue;
                }
                state.rows.push(Resource {
                    reference: id.into(),
                    source: "desktop".into(),
                    receipt: key(json!(["r13", id])),
                    pid: Some(number),
                    session_id: None,
                    created_at: birth.map(|s| format!("r13:{s}")),
                    label: None,
                    schedule: None,
                    parent_ref: None,
                    retention: None,
                });
            }
            state.migrated = Some(marker);
            Ok(((), true))
        })
    }

    pub fn register(&self, input: &Value) -> Result<Value, &'static str> {
        let mut resource = resource(input)?;
        work_state::edit(&self.0, MAX_FILE, UNAVAILABLE, |state: &mut State| {
            for row in &state.rows {
                let same_process = resource.pid == row.pid
                    && resource.session_id == row.session_id
                    && resource.created_at == row.created_at;
                if row.receipt == resource.receipt {
                    if same_process
                        && resource.source == row.source
                        && resource.schedule == row.schedule
                        && resource.parent_ref == row.parent_ref
                    {
                        return Ok((json!({"ref":row.reference}), false));
                    }
                    return Err("launch_conflict");
                }
                if resource.pid.is_some() && same_process {
                    return Err("launch_conflict");
                }
            }
            if let Some(parent) = &resource.parent_ref {
                if !state.rows.iter().any(|row| {
                    &row.reference == parent
                        && row.pid.is_some()
                        && row.session_id == resource.session_id
                        && row.created_at <= resource.created_at
                }) {
                    return Err("unknown_parent");
                }
            }
            resource.reference = work_state::id().map_err(|_| UNAVAILABLE)?;
            let result = json!({"ref":resource.reference});
            state.rows.push(resource);
            Ok((result, true))
        })
    }

    pub fn retain(&self, input: &Value) -> Result<Value, &'static str> {
        let reason = match input.get("reason") {
            Some(Value::Null) => None,
            Some(value) => Some(
                value
                    .as_str()
                    .filter(|reason| RETENTION.contains(reason))
                    .ok_or("invalid_retention")?
                    .to_owned(),
            ),
            None => return Err("invalid_retention"),
        };
        work_state::edit(&self.0, MAX_FILE, UNAVAILABLE, |state: &mut State| {
            let row = state
                .rows
                .iter_mut()
                .find(|row| input["ref"] == row.reference)
                .ok_or("unknown_resource")?;
            let changed = row.retention != reason;
            row.retention = reason;
            if changed {
                state.alert = None;
            }
            Ok((Value::Null, changed))
        })
    }

    pub fn pids(&self) -> Result<BTreeSet<u32>, &'static str> {
        let state: State = work_state::read(&self.0, MAX_FILE).map_err(|_| UNAVAILABLE)?;
        Ok(state.rows.iter().filter_map(|row| row.pid).collect())
    }

    pub fn check(
        &self,
        snapshot: &Value,
        stage: &str,
        unresolved: bool,
    ) -> Result<Value, &'static str> {
        work_state::edit(&self.0, MAX_FILE, UNAVAILABLE, |state: &mut State| {
            let mut items = Vec::with_capacity(state.rows.len());
            let mut counts = [0; 4];
            let ranks = ["running", "retained", "exited", "unknown"];
            let rows_before = state.rows.len();
            state.rows.retain(|row| {
                let item = inspect(row, snapshot, unresolved);
                counts[ranks
                    .iter()
                    .position(|&status| item["status"] == status)
                    .unwrap_or(3)] += 1;
                let keep = item["status"] != "exited";
                items.push(item);
                keep
            });
            let mut changed = rows_before != state.rows.len();
            let available = snapshot["availableMB"]
                .as_f64()
                .filter(|value| *value >= 0.0);
            let total = snapshot["totalMB"].as_f64().filter(|value| *value > 0.0);
            let ratio = available.zip(total).map_or(1.0, |(a, t)| a / t);
            let rank = if ratio < 0.05 {
                2
            } else if ratio < 0.1 {
                1
            } else {
                0
            };
            let counts = json!({"running":counts[0],"retained":counts[1],"exited":counts[2],"unknown":counts[3]});
            let pressure = if available
                .zip(total)
                .is_some_and(|(free, total)| free <= total)
            {
                ["normal", "low", "critical"][rank]
            } else {
                "unknown"
            };
            let mut summary = json!({"items":items,"counts":counts,"pressure":pressure});
            if let Some(available) = available {
                summary["availableMB"] = json!(available);
            }
            let mut running: Vec<_> = items
                .iter()
                .filter(|item| item["status"] == "running")
                .collect();
            let due = matches!(stage, "before_batch" | "finish") || stage == "pressure" && rank > 0;
            if !running.is_empty() && due {
                let references: Vec<_> = running.iter().map(|item| &item["ref"]).collect();
                let fingerprint = key(json!([stage, references]));
                if state
                    .alert
                    .as_ref()
                    .is_none_or(|alert| alert.fingerprint != fingerprint || rank > alert.rank)
                {
                    let total = running
                        .iter()
                        .map(|item| working_set(item).unwrap_or(0.0))
                        .sum::<f64>()
                        .ceil();
                    running.sort_by(|a, b| {
                        working_set(b)
                            .unwrap_or(0.0)
                            .total_cmp(&working_set(a).unwrap_or(0.0))
                    });
                    let names: Vec<_> = running
                        .iter()
                        .take(4)
                        .map(|item| {
                            let label = item["label"]
                                .as_str()
                                .or(item["source"].as_str())
                                .unwrap_or("process");
                            format!("{label} ({} MB)", working_set(item).unwrap_or(0.0))
                        })
                        .collect();
                    let pressure = if rank > 0 {
                        "可用内存不足。"
                    } else {
                        ""
                    };
                    summary["reminder"] = json!(format!(
                        "{pressure}本任务有 {} 个临时进程，约占 {total} MB，包括 {}。请正常退出不再使用的实例，核实退出并说明保留原因。",
                        running.len(), names.join("、")
                    ));
                    state.alert = Some(Alert { fingerprint, rank });
                    changed = true;
                }
            }
            if state.rows.is_empty() && state.alert.take().is_some() {
                changed = true;
            }
            Ok((summary, changed))
        })
    }
}

fn launch_key(value: &Value) -> Option<&str> {
    value
        .as_str()
        .filter(|id| !id.trim().is_empty() && id.encode_utf16().count() <= 512)
}

fn pid(value: &Value) -> Option<u32> {
    value
        .as_u64()
        .filter(|&id| id > 0 && id <= i32::MAX as u64)
        .map(|id| id as u32)
}

fn ticks(value: &Value) -> Option<&str> {
    value
        .as_str()
        .filter(|id| id.len() == 18 && id.bytes().all(|b| b.is_ascii_digit()))
}

fn process_birth(value: &Value) -> Option<&str> {
    ticks(value).or_else(|| {
        let id = value.as_str()?;
        let posix = id.strip_prefix("posix:")?;
        (posix.len() == 16 && posix.bytes().all(|byte| byte.is_ascii_hexdigit())).then_some(id)
    })
}

fn working_set(process: &Value) -> Option<f64> {
    process["workingSetMB"]
        .as_f64()
        .filter(|set| set.is_finite() && *set >= 0.0)
}

fn resource(input: &Value) -> Result<Resource, &'static str> {
    let source = input["source"]
        .as_str()
        .filter(|source| matches!(*source, "runner" | "verifier" | "scheduled" | "child"))
        .ok_or("invalid_launch")?;
    let receipt = key(json!(
        launch_key(&input["launchId"]).ok_or("invalid_launch")?
    ));
    let number = pid(&input["pid"]);
    let session = input["sessionId"]
        .as_u64()
        .filter(|&id| id <= 9_007_199_254_740_991);
    let birth = process_birth(&input["createdAt"]);
    let retention = match input.get("retention") {
        None => None,
        Some(value) => Some(
            value
                .as_str()
                .filter(|reason| RETENTION.contains(reason))
                .ok_or("invalid_launch")?,
        ),
    };
    let untracked = retention == Some("unknown")
        && ["pid", "sessionId", "createdAt"]
            .iter()
            .all(|name| input.get(name).is_none());
    if !untracked && (number.is_none() || session.is_none() || birth.is_none()) {
        return Err("invalid_launch");
    }
    let parent = conditional_key(input, "parentRef", source == "child")?;
    let schedule = conditional_key(input, "scheduleId", source == "scheduled")?;
    let label = match input.get("label") {
        Some(value) => Some(
            value
                .as_str()
                .filter(|label| {
                    (1..=48).contains(&label.chars().count())
                        && label
                            .chars()
                            .all(|c| c.is_alphanumeric() || "-_. ()".contains(c))
                })
                .ok_or("invalid_launch")?
                .to_owned(),
        ),
        None => None,
    };
    Ok(Resource {
        reference: String::new(),
        source: source.into(),
        receipt,
        pid: number,
        session_id: session,
        created_at: birth.map(str::to_owned),
        label,
        schedule: schedule.map(|id| key(json!(id))),
        parent_ref: parent.map(str::to_owned),
        retention: retention.map(str::to_owned),
    })
}

fn conditional_key<'a>(
    input: &'a Value,
    field: &str,
    required: bool,
) -> Result<Option<&'a str>, &'static str> {
    match (required, input.get(field)) {
        (true, Some(value)) => launch_key(value).map(Some).ok_or("invalid_launch"),
        (false, None) => Ok(None),
        _ => Err("invalid_launch"),
    }
}

fn inspect(row: &Resource, snapshot: &Value, unresolved: bool) -> Value {
    let mut item = json!({"ref":row.reference,"source":row.source,"status":"unknown","reason":"probe_unavailable"});
    if let Some(label) = &row.label {
        item["label"] = json!(label);
    }
    if let Some(parent) = &row.parent_ref {
        item["parentRef"] = json!(parent);
    }
    let Some(id) = row.pid else {
        item["reason"] = json!("untracked");
        return item;
    };
    let measured = || {
        let created = row.created_at.as_deref()?;
        let runtime = if created.starts_with("posix:") || created.starts_with("r13:") {
            None
        } else {
            let start = created.parse::<u64>().ok()? / 10_000;
            Some(
                snapshot["observedAt"]
                    .as_u64()?
                    .checked_sub(start.checked_sub(DOTNET_EPOCH_MS)?)?,
            )
        };
        let processes = snapshot["processes"].as_array()?;
        if snapshot["complete"] != true
            || snapshot.get("queried").is_some_and(|value| {
                !value
                    .as_array()
                    .is_some_and(|ids| ids.iter().any(|value| pid(value) == Some(id)))
            })
            || processes
                .iter()
                .any(|process| pid(&process["pid"]).is_none())
        {
            return None;
        }
        let mut matches = processes
            .iter()
            .filter(|process| pid(&process["pid"]) == Some(id));
        let Some(process) = matches.next() else {
            return Some(None);
        };
        if matches.next().is_some() {
            return None;
        }
        if let Some(original) = created.strip_prefix("r13:") {
            let actual = process["legacyBirth"].as_str()?;
            return Some((original == actual).then_some((None, working_set(process)?)));
        }
        if process["sessionId"].as_u64() != row.session_id {
            return None;
        }
        let birth = process_birth(&process["createdAt"])?;
        let set = working_set(process)?;
        Some((Some(birth) == row.created_at.as_deref()).then_some((runtime, set)))
    };
    match measured() {
        Some(Some((runtime, set))) => {
            item["workingSetMB"] = json!(set);
            if let Some(runtime) = runtime {
                item["runtimeMs"] = json!(runtime);
            }
            if let Some(reason) = row.retention.as_deref().or(unresolved.then_some("pending")) {
                item["status"] = json!("retained");
                item["reason"] = json!(reason);
            } else {
                item["status"] = json!("running");
                item.as_object_mut().unwrap().remove("reason");
            }
        }
        Some(None) => {
            item["status"] = json!("exited");
            item.as_object_mut().unwrap().remove("reason");
        }
        None => {}
    }
    item
}

#[cfg(test)]
mod migration {
    use super::*;
    #[test]
    fn missing_memory_is_not_normal_and_old_pid_reuse_is_never_accepted() {
        let tmp = tempfile::tempdir().unwrap();
        let binding: Binding =
            serde_json::from_value(json!({"scope":"test","task":"task","generation":2,
            "target":{"purpose":"testing","revision":"rev"}}))
            .unwrap();
        let file = tmp
            .path()
            .join("posix-resources")
            .join(key(json!(["test", "task", "linux", "testing", "rev"])));
        std::fs::create_dir(file.parent().unwrap()).unwrap();
        std::fs::write(
            &file,
            json!([{"ref":"0eb7d279-4543-4ff6-aade-e5b2ae72fc3e","pid":123,"birth":"123/11/99"}])
                .to_string(),
        )
        .unwrap();
        let tracker = Resources::new(tmp.path(), &binding);
        tracker.import_posix(tmp.path(), &binding, "linux").unwrap();
        let result = tracker
            .check(
                &json!({"complete":true,"queried":[123],"processes":[
            {"pid":123,"legacyBirth":"123/12/100","workingSetMB":12}]}),
                "finish",
                false,
            )
            .unwrap();
        assert_eq!(result["pressure"], "unknown");
        assert_eq!(result["counts"]["exited"], 1);
        assert!(result["reminder"].is_null());
        assert!(file.exists());
    }
}
