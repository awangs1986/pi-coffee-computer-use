//! Query durable receipts even after the original display worker has exited.
use cu_core::device_log::DeviceJournal;
use cu_core::frame::{read_frame, write_frame};
use cu_core::journal::proved_reply;
use cu_core::protocol::Binding;
use serde::Deserialize;
use serde_json::Value;
use std::io::{self, BufReader, Read, Write};
use std::path::Path;

const LIMIT: usize = 8192;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Query {
    binding: Binding,
    instance: String,
    operation_id: String,
    settle: bool,
    #[serde(default)]
    include_launch: bool,
    attestation: Option<String>,
    outcome: Option<String>,
}

fn read(root: &Path, query: Query) -> io::Result<Option<Value>> {
    let journal = DeviceJournal::new(root, &query.binding, &query.instance)
        .map_err(|error| io::Error::other(error.reason()))?;
    let recorded = journal
        .receipt(&query.operation_id)
        .map_err(|error| io::Error::other(error.reason()))?;
    if query.attestation.is_some() || query.outcome.is_some() {
        let (Some(tag), Some(outcome)) = (query.attestation, query.outcome) else {
            return Ok(None);
        };
        if query.settle
            || recorded
                .as_ref()
                .is_none_or(|r| r["status"] != "effect_unknown")
        {
            return Ok(None);
        }
        let _writer = crate::posix_writer::acquire(root).map_err(io::Error::other)?;
        let settled = journal
            .resolve_uncertain(&query.operation_id, &outcome, &tag)
            .map_err(|e| io::Error::other(e.reason()))?;
        return Ok(Some(
            serde_json::json!({"operationId":query.operation_id,"settled":settled,"attestation":tag}),
        ));
    }
    let mut result = if query.settle && recorded.as_ref().is_some_and(proved_reply) {
        let _writer = crate::posix_writer::acquire(root).map_err(io::Error::other)?;
        journal
            .settle_receipt(&query.operation_id, false)
            .map_err(|error| io::Error::other(error.reason()))?
    } else if query.settle {
        None
    } else {
        recorded
    };
    if !query.include_launch {
        if let Some(fields) = result.as_mut().and_then(Value::as_object_mut) {
            fields.remove("_launch");
        }
    }
    Ok(result)
}

pub fn serve(input: impl Read, mut output: impl Write) -> io::Result<()> {
    let mut frame = Vec::new();
    if !read_frame(&mut BufReader::new(input), &mut frame, LIMIT)? {
        return Err(io::Error::other("invalid_receipt_query"));
    }
    let query = serde_json::from_slice::<Query>(&frame)?;
    let root = crate::posix_writer::state_directory().map_err(io::Error::other)?;
    write_frame(&mut output, &read(&root, query)?, LIMIT)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn queries_an_original_receipt_without_dispatching_or_opening_a_display() {
        use std::os::unix::fs::PermissionsExt;
        let directory = tempfile::Builder::new()
            .permissions(std::fs::Permissions::from_mode(0o700))
            .tempdir()
            .unwrap();
        let instance = "a".repeat(64);
        let binding: Binding = serde_json::from_value(json!({
            "scope":"test","task":"receipt-after-close","generation":1,
            "target":{"purpose":"testing","revision":"same-machine"}
        }))
        .unwrap();
        let query = |id: &str, login: &str, settle| Query {
            binding: binding.clone(),
            instance: login.into(),
            operation_id: id.into(),
            settle,
            include_launch: false,
            attestation: None,
            outcome: None,
        };
        let journal = DeviceJournal::new(directory.path(), &binding, &instance).unwrap();
        let launch = journal.reserve("start", &json!({"op":"launch"})).unwrap();
        let child = json!({"source":"runner","launchId":"started","pid":120,"sessionId":4,
            "createdAt":"posix:1234567890abcdef"});
        journal
            .record(
                launch,
                &json!({"status":"verified","dispatch":"sent",
            "effect":"window_opened","_launch":child}),
            )
            .unwrap();
        for settle in [false, true] {
            let plain = read(directory.path(), query("start", &instance, settle))
                .unwrap()
                .unwrap();
            assert!(plain.get("_launch").is_none());
            let authorized = serde_json::from_value(json!({"binding":binding,"instance":instance,
                "operationId":"start","settle":settle,"includeLaunch":true}))
            .unwrap();
            assert_eq!(
                read(directory.path(), authorized).unwrap().unwrap()["_launch"],
                child
            );
        }
        let action = json!({"op":"set"});
        let saved = journal.reserve("original-save", &action).unwrap();
        journal
            .record(saved, &json!({"status":"verified","dispatch":"sent"}))
            .unwrap();
        let unresolved = journal.reserve("still-pending", &action).unwrap();
        journal
            .record(
                unresolved,
                &json!({"status":"effect_unknown","dispatch":"unknown"}),
            )
            .unwrap();

        let receipt = read(directory.path(), query("original-save", &instance, false))
            .unwrap()
            .unwrap();
        assert_eq!(receipt["operationId"], "original-save");
        assert_eq!(receipt["status"], "verified");
        assert!(read(
            directory.path(),
            query("original-save", &"b".repeat(64), false)
        )
        .is_err());
        assert!(read(directory.path(), query("other-id", &instance, false))
            .unwrap()
            .is_none());
        assert!(
            read(directory.path(), query("still-pending", &instance, true))
                .unwrap()
                .is_none()
        );
        assert_eq!(
            journal.reserve("new-input", &action).err(),
            Some(cu_core::journal::Error::Pending)
        );
        let mut proof = query("still-pending", &instance, false);
        proof.attestation = Some("c".repeat(64));
        proof.outcome = Some("verified".into());
        let response = read(directory.path(), proof).unwrap().unwrap();
        assert_eq!(response["settled"], true);
        assert_eq!(
            journal.receipt("still-pending").unwrap().unwrap()["status"],
            "effect_unknown"
        );
        assert_eq!(
            journal.reserve("still-pending", &action).err(),
            Some(cu_core::journal::Error::AlreadyRecorded)
        );
    }
}
