use crate::work_state::{self, key};
use cu_core::frame::{read_frame, write_frame};
use cu_core::protocol::{identifier, Binding, ASSISTANT_VERSION};
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};
use std::io::{self, BufReader};
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};
use unicode_normalization::UnicodeNormalization;

const FIELDS: [&str; 5] = ["expected", "actual", "cause", "evidence", "outcome"];
// 64 diagnostic events, 16 notes per event and five bounded Unicode fields.
const STORE_LIMIT: u64 = 12 * 1024 * 1024;

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct Event {
    event_id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    key: Option<String>,
    kind: String,
    system: Map<String, Value>,
    notes: Vec<Map<String, Value>>,
}

impl Event {
    fn public(&self) -> Value {
        json!({"eventId":self.event_id,"kind":self.kind,"system":self.system,"notes":self.notes})
    }
}

pub struct Reports(PathBuf);

impl Reports {
    pub fn new(root: &Path, binding: &Binding) -> Self {
        // Match bindDiagnostics/createReports in the R16 package.
        let owner = work_state::scope(binding);
        Self::for_owner(root, &owner, &binding.task)
    }

    fn for_owner(root: &Path, scope: &str, task: &str) -> Self {
        let file = format!("{}.json", key(json!([scope, task])));
        Self(root.join("reports").join(file))
    }

    fn load(&self) -> Result<Vec<Event>, &'static str> {
        work_state::read(&self.0, STORE_LIMIT).map_err(|_| "report_unavailable")
    }

    fn edit<T>(
        &self,
        update: impl FnOnce(&mut Vec<Event>) -> Result<(T, bool), &'static str>,
    ) -> Result<T, &'static str> {
        work_state::edit(&self.0, STORE_LIMIT, "report_unavailable", |events| {
            let (result, changed) = update(events)?;
            if changed {
                rotate(events);
            }
            Ok((result, changed))
        })
    }

    /// Record only the structured protocol outcome, never the operation
    /// arguments, visible text, screenshots or transport diagnostics.
    pub fn record(
        &self,
        tool: &str,
        phase: &str,
        operation: Option<&str>,
        reply: &Value,
    ) -> Result<Option<Value>, &'static str> {
        let status = token(reply["status"].as_str()).unwrap_or("error");
        let succeeded = status == "ok";
        let observation = tool == "desktop.inspect";
        let operation_key = operation.filter(|id| identifier(id)).map(id_key);
        if succeeded && operation_key.is_none() && !observation {
            return Ok(None);
        }

        self.edit(|events| {
            if let Some(existing) = operation_key
                .as_ref()
                .and_then(|key| events.iter().find(|event| event.key.as_ref() == Some(key)))
            {
                let visible = existing.kind != "call";
                return Ok((visible.then(|| existing.public()), false));
            }
            let result = &reply["result"];
            let code = token(reply["reason"].as_str().or(result["reason"].as_str()))
                .or((!succeeded).then_some("unknown"));
            let mut system = Map::from_iter([
                ("at".into(), json!(timestamp()?)),
                ("version".into(), json!(ASSISTANT_VERSION)),
                ("tool".into(), json!(tool)),
                ("status".into(), json!(status)),
                ("phase".into(), json!(phase)),
            ]);
            for (name, value) in [
                ("operationId", operation.and_then(public_id)),
                (
                    "deviceOperationId",
                    result["id"].as_str().and_then(public_id),
                ),
                (
                    "dispatch",
                    token(result["dispatch"].as_str()).map(str::to_owned),
                ),
                ("code", code.map(str::to_owned)),
            ] {
                if let Some(value) = value {
                    system.insert(name.into(), json!(value));
                }
            }
            let event = Event {
                event_id: work_state::id().map_err(|_| "report_unavailable")?,
                key: operation_key,
                kind: classify(status, code).into(),
                system,
                notes: Vec::new(),
            };
            let visible = (!succeeded || observation).then(|| event.public());
            events.push(event);
            Ok((visible, true))
        })
    }

    pub fn report(&self, input: &Value) -> Result<Value, &'static str> {
        let (event_id, operation) = match (input.get("eventId"), input.get("operationId")) {
            (Some(event_id), None) => (Some(valid_id(event_id)?), None),
            (None, Some(operation)) => (None, Some(id_key(valid_id(operation)?))),
            _ => return Err("invalid_report"),
        };
        let mut note = Map::new();
        let mut resolution = None;
        let mut confidence = None;
        for (name, value) in input.as_object().ok_or("invalid_report")? {
            match name.as_str() {
                "eventId" | "operationId" => {}
                "confidence" => {
                    confidence = Some(match value.as_str() {
                        Some(value @ ("suspected" | "verified" | "unknown")) => value,
                        _ => return Err("invalid_report"),
                    });
                }
                "resolutionOperationId" => resolution = Some(valid_id(value)?),
                field if FIELDS.contains(&field) => {
                    let text = value
                        .as_str()
                        .filter(|s| !s.trim().is_empty())
                        .ok_or("invalid_report")?;
                    note.insert(name.clone(), json!(clean(text)));
                }
                _ => return Err("invalid_report"),
            }
        }
        if note.is_empty() {
            return Err("invalid_report");
        }
        let confidence = confidence.unwrap_or(if note.contains_key("cause") {
            "suspected"
        } else {
            "unknown"
        });
        note.insert("confidence".into(), json!(confidence));
        if let Some(id) = resolution {
            note.insert("resolutionOperationId".into(), json!(public_id(id)));
        }

        self.edit(|events| {
            let index = events
                .iter()
                .position(|event| {
                    event_id == Some(event.event_id.as_str())
                        || operation.is_some() && operation == event.key
                })
                .ok_or("report_not_found")?;
            if let Some(resolution) = resolution {
                let key = id_key(resolution);
                if !events
                    .iter()
                    .enumerate()
                    .any(|(other, event)| index != other && event.key.as_deref() == Some(&key))
                {
                    return Err("report_not_found");
                }
            }
            let mut event = events.remove(index);
            if event.kind == "call" {
                event.kind = "business".into();
            }
            let duplicate = event.notes.iter().any(|prior| {
                prior.len() == note.len() + 1
                    && note
                        .iter()
                        .all(|(key, value)| prior.get(key) == Some(value))
            });
            if duplicate {
                let result = event.public();
                events.insert(index, event);
                Ok((result, false))
            } else {
                note.insert("at".into(), json!(timestamp()?));
                event.notes.push(note);
                if event.notes.len() > 16 {
                    event.notes.remove(1);
                }
                let result = event.public();
                events.push(event);
                Ok((result, true))
            }
        })
    }

    pub fn list(&self, filter: &Value) -> Result<Value, &'static str> {
        let operation = filter
            .get("operationId")
            .and_then(Value::as_str)
            .map(id_key);
        let rows: Vec<_> = self
            .load()?
            .iter()
            .filter(|event| {
                event.kind != "call"
                    && filter.get("eventId").is_none_or(|id| id == &event.event_id)
                    && (filter.get("operationId").is_none()
                        || operation.is_some() && operation == event.key)
                    && filter
                        .get("code")
                        .is_none_or(|code| event.system.get("code") == Some(code))
            })
            .map(Event::public)
            .collect();
        Ok(json!(rows))
    }
}

/// V2's trusted report store handles operations that never open a desktop.
/// It retains the existing scope/task file identity for historical lookups.
pub fn serve_host(root: &Path) -> io::Result<()> {
    let mut bytes = Vec::new();
    if !read_frame(&mut BufReader::new(io::stdin().lock()), &mut bytes, 65536)? {
        return Ok(());
    }
    let request: cu_core::protocol::Request = serde_json::from_slice(&bytes)?;
    let Some(id) = request.id.filter(|_| request.valid()) else {
        return Err(io::Error::other("invalid_report"));
    };
    let result = (|| {
        let scope = valid_id(&request.args["scope"])?;
        let task = valid_id(&request.args["task"])?;
        let reports = Reports::for_owner(root, scope, task);
        let args = &request.args["args"];
        match request.name.as_str() {
            "list" if args.is_object() => reports.list(args),
            "report" => reports
                .report(args)
                .map(|event| json!({"eventId":event["eventId"]})),
            "record" => {
                let reply = &args["reply"];
                let tool = token(args["name"].as_str()).ok_or("invalid_report")?;
                let phase = token(reply["phase"].as_str()).unwrap_or("dispatch");
                reports
                    .record(tool, phase, args["operationId"].as_str(), reply)
                    .map(|event| {
                        event.map_or(Value::Null, |event| json!({"eventId":event["eventId"]}))
                    })
            }
            _ => Err("invalid_report"),
        }
    })();
    let reply = match result {
        Ok(result) => json!({"id":id,"result":result}),
        Err(reason) => json!({"id":id,"error":reason}),
    };
    write_frame(
        &mut io::stdout().lock(),
        &reply,
        cu_core::frame::RESPONSE_LIMIT,
    )
}

fn id_key(id: &str) -> String {
    key(json!(id))
}

fn valid_id(value: &Value) -> Result<&str, &'static str> {
    value
        .as_str()
        .filter(|id| identifier(id))
        .ok_or("invalid_report")
}

fn classify(status: &str, code: Option<&str>) -> &'static str {
    match (status, code) {
        ("ok", _) => "call",
        ("stopped", _) | (_, Some("user_stopped" | "desktop_stopped" | "cancelled")) => "stop",
        (
            _,
            Some(
                "desktop_not_authorized"
                | "desktop_authorization_unavailable"
                | "view_only"
                | "background_only"
                | "device_view_only"
                | "permission_denied",
            ),
        ) => "permission",
        _ => "failure",
    }
}

fn rotate(events: &mut Vec<Event>) {
    events.reverse();
    let (mut calls, mut issues) = (0, 0);
    events.retain(|event| {
        if event.kind == "call" {
            calls += 1;
            calls <= 32
        } else {
            issues += 1;
            issues <= 64
        }
    });
    events.reverse();
}

fn identifier_bytes(value: &str) -> bool {
    value
        .bytes()
        .all(|b| b.is_ascii_alphanumeric() || b"_.-".contains(&b))
}

fn token(value: Option<&str>) -> Option<&str> {
    value.filter(|value| {
        value.len() <= 64
            && value.as_bytes().first().is_some_and(u8::is_ascii_lowercase)
            && identifier_bytes(value)
            && !value.bytes().any(|b| b.is_ascii_uppercase())
            && (!sensitive(value) || *value == "desktop_authorization_unavailable")
    })
}

fn public_id(value: &str) -> Option<String> {
    if value.len() <= 80
        && value
            .as_bytes()
            .first()
            .is_some_and(u8::is_ascii_alphanumeric)
        && identifier_bytes(value)
        && !sensitive(value)
    {
        Some(value.to_owned())
    } else {
        identifier(value).then(|| id_key(value))
    }
}

fn sensitive(lower: &str) -> bool {
    let lower = lower.to_ascii_lowercase();
    [
        "password",
        "passphrase",
        "apikey",
        "api key",
        "api_key",
        "api-key",
        "secret",
        "credential",
        "cookie",
        "authorization",
        "bearer",
        "token",
        "private key",
        "sk-",
        "ghp_",
        "gho_",
        "ghu_",
        "ghs_",
        "ghr_",
        "密码",
        "口令",
        "密钥",
        "凭据",
        "令牌",
        "验证码",
        "原文",
        "用户输入",
    ]
    .into_iter()
    .any(|marker| lower.contains(marker))
}

fn clean(text: &str) -> String {
    const REDACTED: &str = "[redacted]";
    if text.encode_utf16().count() > 4096 {
        return REDACTED.into();
    }
    let normalized: String = text.nfkc().collect();
    let value = normalized.trim();
    let lower = value.to_ascii_lowercase();
    let address = lower
        .split(|c: char| !(c.is_ascii_digit() || c == '.'))
        .any(|part| {
            let fields: Vec<_> = part.split('.').filter(|s| !s.is_empty()).collect();
            fields
                .windows(4)
                .any(|ip| ip.iter().all(|field| field.len() <= 3))
        });
    let machine_string = lower
        .split(|c: char| !(c.is_ascii_alphanumeric() || "+=_-".contains(c)))
        .any(|part| part.len() >= 36);
    let command = lower.split_whitespace().any(|word| {
        matches!(
            word,
            "powershell"
                | "pwsh"
                | "cmd"
                | "bash"
                | "sh"
                | "ssh"
                | "curl"
                | "node"
                | "npm"
                | "python"
                | "python3"
                | "start-process"
        ) || word.starts_with("invoke-")
            || word.starts_with("get-")
            || word.ends_with(".exe")
    });
    if sensitive(&lower)
        || value
            .chars()
            .any(|c| c.is_control() || "\\/@;|`<>".contains(c))
        || lower
            .as_bytes()
            .windows(2)
            .any(|pair| pair[0].is_ascii_lowercase() && pair[1] == b':')
        || address
        || machine_string
        || command
    {
        return REDACTED.into();
    }
    let mut units = 0;
    value
        .chars()
        .take_while(|c| {
            units += c.len_utf16();
            units <= 512
        })
        .collect()
}

fn timestamp() -> Result<String, &'static str> {
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(|_| "report_unavailable")?;
    let seconds = now.as_secs();
    // Gregorian calendar conversion in March-based 400-year eras. This
    // preserves the UTC timestamp representation already used by R16.
    let days = seconds / 86400 + 719468;
    let era = days / 146097;
    let day_of_era = days % 146097;
    let year_of_era =
        (day_of_era - day_of_era / 1460 + day_of_era / 36524 - day_of_era / 146096) / 365;
    let day_of_year = day_of_era - (365 * year_of_era + year_of_era / 4 - year_of_era / 100);
    let march_month = (5 * day_of_year + 2) / 153;
    let day = day_of_year - (153 * march_month + 2) / 5 + 1;
    let month = (march_month + 2) % 12 + 1;
    let year = era * 400 + year_of_era + u64::from(month <= 2);
    let hour = seconds / 3600 % 24;
    let minute = seconds / 60 % 60;
    let second = seconds % 60;
    let millis = now.subsec_millis();
    Ok(format!(
        "{year:04}-{month:02}-{day:02}T{hour:02}:{minute:02}:{second:02}.{millis:03}Z"
    ))
}
