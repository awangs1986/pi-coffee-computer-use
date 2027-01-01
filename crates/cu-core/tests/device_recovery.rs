use cu_core::device_log::DeviceJournal;
use cu_core::document::{CloseTarget, SaveProof, SaveTarget, SaveWitness, Snapshot, Subject};
use cu_core::journal::{digest, Error};
use cu_core::protocol::Binding;
use serde_json::json;

#[test]
fn device_persists_original_receipt_and_excludes_writes_after_losing_result() {
    let root = tempfile::tempdir().unwrap();
    let binding: Binding = serde_json::from_value(json!({
        "scope":"test","task":"device-write","generation":1,
        "target":{"purpose":"testing","revision":"desk"}
    }))
    .unwrap();
    let instance = "f".repeat(64);
    let before = DeviceJournal::new(root.path(), &binding, &instance).unwrap();
    let mut other_binding = binding.clone();
    other_binding.target.revision = "other-binding".into();
    let other = DeviceJournal::new(root.path(), &other_binding, &instance).unwrap();
    assert_eq!(other.ensure_no_pending(), Ok(()));
    let args = json!({"base":"v-test","steps":[{"op":"set","ref":"r-test","value":"原号恢复"}]});
    let lost = before.reserve("write-1", &args).unwrap();
    assert_eq!(other.ensure_no_pending(), Err(Error::Pending));
    let restarted = DeviceJournal::new(root.path(), &binding, &instance).unwrap();
    assert_eq!(
        restarted.reserve("write-2", &args).err(),
        Some(Error::Pending)
    );
    assert_eq!(
        restarted.receipt("write-1").unwrap().unwrap()["dispatch"],
        "unknown"
    );
    before
        .record(
            lost,
            &json!({"status":"verified","dispatch":"sent","effect":"value_readback"}),
        )
        .unwrap();
    assert_eq!(other.ensure_no_pending(), Ok(()));
    let result = restarted.receipt("write-1").unwrap().unwrap();
    assert_eq!(result["operationId"], "write-1");
    assert_eq!(result["effect"], "value_readback");
    assert_eq!(
        restarted.reserve("write-1", &args).err(),
        Some(Error::AlreadyRecorded)
    );
    let other_login = DeviceJournal::new(root.path(), &binding, &"e".repeat(64)).unwrap();
    assert_eq!(other_login.receipt("write-1"), Err(Error::Unavailable));
}

#[test]
fn independent_evidence_releases_the_device_fence_on_the_original_login() {
    let root = tempfile::tempdir().unwrap();
    let binding = serde_json::from_value(json!({
        "scope":"test","task":"device-write","generation":1,
        "target":{"purpose":"testing","revision":"desk"}
    }))
    .unwrap();
    let instance = "a".repeat(64);
    let evidence = "b".repeat(64);
    let action = json!({"op":"set"});
    let device = DeviceJournal::new(root.path(), &binding, &instance).unwrap();
    device.reserve("original", &action).unwrap();
    let other = DeviceJournal::new(root.path(), &binding, &"c".repeat(64)).unwrap();
    assert!(!other
        .resolve_uncertain("original", "verified", &evidence)
        .unwrap());
    assert!(!device
        .resolve_uncertain("wrong-id", "not_sent", &evidence)
        .unwrap());
    assert_eq!(device.reserve("next", &action).err(), Some(Error::Pending));
    assert!(device
        .resolve_uncertain("original", "verified", &evidence)
        .unwrap());

    let restarted = DeviceJournal::new(root.path(), &binding, &instance).unwrap();
    assert!(!restarted
        .resolve_uncertain("original", "not_sent", &"d".repeat(64))
        .unwrap());
    assert!(restarted
        .resolve_uncertain("original", "verified", &evidence)
        .unwrap());
    assert_eq!(
        restarted.reserve("original", &action).err(),
        Some(Error::AlreadyRecorded)
    );
    restarted.reserve("next", &action).unwrap();
    assert!(restarted
        .resolve_uncertain("original", "verified", &evidence)
        .unwrap());
    assert_eq!(
        restarted.reserve("third", &action).err(),
        Some(Error::Pending)
    );
}

#[test]
fn saved_file_recovery_retains_the_original_result_and_never_dispatches_again() {
    assert_file_recovery_preserves_evidence(
        json!({"status":"effect_unknown","dispatch":"unknown","reason":"write_unconfirmed"}),
        Some(json!({"status":"effect_unknown","dispatch":"unknown","reason":"write_unconfirmed"})),
    );
}

#[test]
fn a_dispatched_save_can_be_recovered_when_its_file_becomes_verifiable() {
    assert_file_recovery_preserves_evidence(
        json!({"status":"delivered","dispatch":"sent","effect":"save_requested"}),
        Some(json!({"status":"effect_unknown","dispatch":"sent","reason":"save_unconfirmed"})),
    );
}

#[test]
fn a_dispatched_save_survives_exit_before_the_final_result_is_written() {
    assert_file_recovery_preserves_evidence(
        json!({"status":"delivered","dispatch":"sent","effect":"save_requested"}),
        None,
    );
}

fn assert_file_recovery_preserves_evidence(
    driver: serde_json::Value,
    result: Option<serde_json::Value>,
) {
    let root = tempfile::tempdir().unwrap();
    let binding = serde_json::from_value(json!({
        "scope":"test","task":"recover-save","generation":1,
        "target":{"purpose":"testing","revision":"desk"}
    }))
    .unwrap();
    let instance = "a".repeat(64);
    let device = DeviceJournal::new(root.path(), &binding, &instance).unwrap();
    let original = "save-1";
    let action = json!({"op":"key","key":"Ctrl+s"});
    let before = digest(b"old text");
    let target = SaveTarget {
        path: "verified.txt".into(),
        expected_text: Some("new text".into()),
        sha256: None,
    };
    let intent = device.reserve(original, &action).unwrap();
    device
        .record_witness(
            &intent,
            &SaveWitness {
                before: Some(before.clone()),
                spec: target.key(),
                proof: SaveProof {
                    subject: Subject::new(30, 1000, 90, Some((0, "verified.txt"))),
                    path: target.path_key(),
                    sha256: None,
                },
            },
        )
        .unwrap();
    device.record_driver(&intent, &driver).unwrap();
    if let Some(result) = &result {
        device.record(intent, result).unwrap();
    }

    let device = DeviceJournal::new(root.path(), &binding, &instance).unwrap();
    let foreign = DeviceJournal::new(root.path(), &binding, &"b".repeat(64)).unwrap();
    assert!(matches!(
        foreign.pending_save(original),
        Err(Error::Pending)
    ));
    assert!(device.pending_save("other-id").unwrap().is_none());
    let (intent, _) = device.pending_save(original).unwrap().unwrap();
    let evidence = target
        .assess(
            Some(&before),
            Snapshot {
                sha256: digest(b"new text"),
                bytes: 8,
            },
        )
        .unwrap();
    let wrong_path = SaveTarget {
        path: "other.txt".into(),
        ..target.clone()
    };
    assert_eq!(
        device.record_save_recovery(&intent, &wrong_path, &evidence),
        Err(Error::Unavailable)
    );
    let mut wrong_file = evidence.clone();
    wrong_file.snapshot.sha256 = before;
    assert_eq!(
        device.record_save_recovery(&intent, &target, &wrong_file),
        Err(Error::Unavailable)
    );
    assert_eq!(device.reserve("next", &action).err(), Some(Error::Pending));
    let pending = device.receipt(original).unwrap().unwrap();
    assert_eq!(pending["status"], "effect_unknown");
    assert_eq!(pending["dispatch"], driver["dispatch"]);
    assert_eq!(pending["canReplay"], false);
    assert_eq!(
        pending["reason"].as_str(),
        result.as_ref().and_then(|row| row["reason"].as_str())
    );
    if driver["dispatch"] == "sent" {
        assert!(!device
            .resolve_uncertain(original, "not_sent", &"d".repeat(64))
            .unwrap());
    }
    assert!(device.settle_receipt(original, false).unwrap().is_none());

    device
        .record_save_recovery(&intent, &target, &evidence)
        .unwrap();
    let device = DeviceJournal::new(root.path(), &binding, &instance).unwrap();
    assert_eq!(device.reserve("next", &action).err(), Some(Error::Pending));
    assert_eq!(
        foreign.settle_receipt(original, false),
        Err(Error::Unavailable)
    );
    let reply = device.settle_receipt(original, false).unwrap().unwrap();
    assert_eq!(reply["operationId"], original);
    assert_eq!(reply["effect"], "disk_verified");
    assert_eq!(reply["canReplay"], false);
    assert_eq!(device.settle_receipt(original, false).unwrap(), Some(reply));
    assert_eq!(
        device.reserve(original, &action).err(),
        Some(Error::AlreadyRecorded)
    );

    let device_dir = std::fs::read_dir(root.path().join("windows-intents"))
        .unwrap()
        .next()
        .unwrap()
        .unwrap()
        .path();
    let task_dir = std::fs::read_dir(device_dir)
        .unwrap()
        .next()
        .unwrap()
        .unwrap()
        .path();
    let operation = digest(json!(["operation", original]).to_string().as_bytes());
    let driver_row = std::fs::read_to_string(task_dir.join(format!("{operation}.driver"))).unwrap();
    assert_eq!(
        serde_json::from_str::<serde_json::Value>(&driver_row).unwrap(),
        driver
    );
    let result_row = std::fs::read_to_string(task_dir.join(format!("{operation}.result")));
    if let Some(result) = result {
        assert_eq!(
            serde_json::from_str::<serde_json::Value>(&result_row.unwrap()).unwrap(),
            result
        );
    } else {
        assert_eq!(result_row.unwrap_err().kind(), std::io::ErrorKind::NotFound);
    }
    device.reserve("next", &action).unwrap();
}

#[test]
fn reopening_requires_original_closure_and_never_resubmits_a_reserved_launch() {
    let root = tempfile::tempdir().unwrap();
    let binding: Binding = serde_json::from_value(json!({
        "scope":"test","task":"document-reopen","generation":1,
        "target":{"purpose":"testing","revision":"desk"}
    }))
    .unwrap();
    let instance = "a".repeat(64);
    let devices = DeviceJournal::new(root.path(), &binding, &instance).unwrap();
    let subject = Subject::new(25, 1200, 80, Some((0, "Notes")));
    let proof = SaveProof {
        subject: subject.clone(),
        path: "c".repeat(64),
        sha256: Some("d".repeat(64)),
    };
    let save = devices.reserve("save-1", &json!({"op":"save"})).unwrap();
    devices.record_save(&save, &proof).unwrap();
    devices
        .record(
            save,
            &json!({"status":"verified","dispatch":"sent","progress":"waiting_reopen"}),
        )
        .unwrap();
    assert_eq!(
        devices.reserve_reopen("save-1", &proof).err(),
        Some(Error::Unavailable)
    );

    let close = devices.reserve("close-1", &json!({"op":"close"})).unwrap();
    devices
        .record_closure(&close, &subject, "document_closed")
        .unwrap();
    devices
        .record(
            close,
            &json!({"status":"verified","dispatch":"sent","effect":"document_closed"}),
        )
        .unwrap();
    assert_eq!(devices.closed_save("save-1").unwrap(), Some(proof.clone()));

    let original = devices.reserve_reopen("save-1", &proof).unwrap();
    let restarted = DeviceJournal::new(root.path(), &binding, &instance).unwrap();
    assert_eq!(
        restarted.reserve_reopen("save-1", &proof).err(),
        Some(Error::AlreadyRecorded)
    );
    assert_eq!(
        restarted.reserve("new-write", &json!({"op":"set"})).err(),
        Some(Error::Pending)
    );
    let opened = Subject::new(25, 1200, 80, Some((1, "Notes")));
    devices.record_opened(&original, &opened).unwrap();
    let child = json!({"source":"runner","launchId":"direct-reopen","pid":125,"sessionId":2,
        "createdAt":"639000000000000000","label":"Editor"});
    let mut reply = json!({"status":"verified","dispatch":"sent","effect":"document_opened",
        "requiresVerification":true,"_launch":child});
    reply["_launch"]["path"] = json!("private");
    devices.record(original, &reply).unwrap();
    assert!(restarted
        .receipt("save-1")
        .unwrap()
        .unwrap()
        .get("_launch")
        .is_none());
    assert_eq!(
        restarted.mark_reopened("save-1", &subject),
        Err(Error::Unavailable)
    );
    assert_eq!(
        restarted.opened_subject("save-1").unwrap(),
        Some(opened.clone())
    );
    assert_eq!(restarted.settle_receipt("save-1", true).unwrap(), None);
    assert_eq!(
        restarted
            .launch_for_receipt("save-1", true)
            .unwrap()
            .as_ref(),
        Some(&child)
    );
    restarted.mark_reopened("save-1", &opened).unwrap();
    let after = DeviceJournal::new(root.path(), &binding, &instance).unwrap();
    for journal in [&restarted, &after] {
        let settled = journal.settle_receipt("save-1", true).unwrap().unwrap();
        assert_eq!(settled["progress"], "reopened");
        assert_eq!(settled["_launch"], child);
        assert!(cu_core::journal::proved_reply(&settled));
    }
    assert!(DeviceJournal::new(root.path(), &binding, &"e".repeat(64))
        .unwrap()
        .settle_receipt("save-1", true)
        .is_err());
    assert_eq!(
        restarted.receipt("save-1").unwrap().unwrap()["progress"],
        "reopened"
    );
    assert_eq!(
        restarted.reserve_reopen("save-1", &proof).err(),
        Some(Error::AlreadyRecorded)
    );
    assert_eq!(
        DeviceJournal::new(root.path(), &binding, &"e".repeat(64))
            .unwrap()
            .opened_subject("save-1"),
        Err(Error::Unavailable)
    );
}

#[test]
fn independently_verified_close_requires_the_original_save_and_pending_close() {
    let root = tempfile::tempdir().unwrap();
    let binding: Binding = serde_json::from_value(json!({
        "scope":"test","task":"recover-close","generation":1,
        "target":{"purpose":"testing","revision":"desk"}
    }))
    .unwrap();
    let instance = "a".repeat(64);
    let device = DeviceJournal::new(root.path(), &binding, &instance).unwrap();
    let proof = SaveProof {
        subject: Subject::new(25, 1200, 80, None),
        path: "b".repeat(64),
        sha256: Some("c".repeat(64)),
    };
    let save = device.reserve("save-1", &json!({"op":"save"})).unwrap();
    device.record_save(&save, &proof).unwrap();
    device
        .record(
            save,
            &json!({"status":"verified","dispatch":"sent","progress":"waiting_reopen"}),
        )
        .unwrap();
    let evidence = "d".repeat(64);
    let ordinary = device.reserve("unrelated-1", &json!({"op":"set"})).unwrap();
    device
        .record(
            ordinary,
            &json!({"status":"effect_unknown","dispatch":"unknown"}),
        )
        .unwrap();
    assert!(device
        .record_closure_recovery("unrelated-1", "save-1", &proof, &evidence)
        .is_err());
    assert!(device
        .resolve_uncertain("unrelated-1", "verified", &evidence)
        .unwrap());

    let close = device.reserve("close-1", &json!({"op":"close"})).unwrap();
    let target = CloseTarget {
        subject: proof.subject.clone(),
        pid: 25,
        birth: 1200,
        window: 80,
    };
    let wrong_process = CloseTarget {
        pid: 26,
        ..target.clone()
    };
    assert!(device.record_close_target(&close, &wrong_process).is_err());
    device.record_close_target(&close, &target).unwrap();
    assert!(device
        .record_closure_recovery("close-1", "save-1", &proof, &evidence)
        .is_err());
    device
        .record(
            close,
            &json!({"status":"effect_unknown","dispatch":"unknown"}),
        )
        .unwrap();
    let device = DeviceJournal::new(root.path(), &binding, &instance).unwrap();

    assert!(device.closed_save("save-1").unwrap().is_none());
    assert!(!device
        .resolve_uncertain("close-1", "verified", &evidence)
        .unwrap());
    assert_eq!(
        device.close_target("close-1", "save-1", &proof).unwrap(),
        target
    );
    assert!(device
        .record_closure_recovery("close-2", "save-1", &proof, &evidence)
        .is_err());
    assert!(device
        .record_closure_recovery("close-1", "save-2", &proof, &evidence)
        .is_err());
    let different_login = DeviceJournal::new(root.path(), &binding, &"e".repeat(64)).unwrap();
    assert!(different_login
        .record_closure_recovery("close-1", "save-1", &proof, &evidence)
        .is_err());
    assert_eq!(
        device.receipt("close-1").unwrap().unwrap()["status"],
        "effect_unknown"
    );

    device
        .record_closure_recovery("close-1", "save-1", &proof, &evidence)
        .unwrap();
    assert_eq!(device.closed_save("save-1").unwrap(), Some(proof.clone()));
    let device = DeviceJournal::new(root.path(), &binding, &instance).unwrap();
    assert!(device
        .record_closure_recovery("close-1", "save-1", &proof, &"f".repeat(64))
        .is_err());
    device
        .record_closure_recovery("close-1", "save-1", &proof, &evidence)
        .unwrap();
    assert_eq!(
        device.reserve_reopen("save-1", &proof).err(),
        Some(Error::Pending)
    );
    let close = device.settle_receipt("close-1", false).unwrap().unwrap();
    assert_eq!(close["operationId"], "close-1");
    assert_eq!(close["effect"], "window_closed");
    assert_eq!(close["canReplay"], false);
    device
        .record_closure_recovery("close-1", "save-1", &proof, &evidence)
        .unwrap();
    assert!(device
        .record_closure_recovery("close-1", "save-1", &proof, &"f".repeat(64))
        .is_err());
    assert_eq!(
        device.reserve("close-1", &json!({"op":"close"})).err(),
        Some(Error::AlreadyRecorded)
    );
    device.reserve_reopen("save-1", &proof).unwrap();
}
