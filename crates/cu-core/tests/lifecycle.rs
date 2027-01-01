use cu_core::frame::{read_frame, write_frame};
use cu_core::journal::{Error, Journal, Kind};
use cu_core::protocol::{Binding, CommandSession, Request, SingleCommand};
use serde_json::json;
use std::io::Cursor;

fn binding() -> Binding {
    serde_json::from_value(json!({
        "scope":"test","task":"day","generation":1,
        "target":{"purpose":"testing","revision":"desk"}
    }))
    .unwrap()
}

#[test]
fn incomplete_reply_prevents_redispatch_after_provider_restart() {
    let dir = tempfile::tempdir().unwrap();
    let before = Journal::new(dir.path(), binding()).unwrap();
    let args = json!({"steps":[{"op":"set","value":"核验"}]});
    let dispatched = before.reserve("save-1", Kind::Run, &args).unwrap();
    assert_eq!(
        before.record(
            dispatched,
            &json!({"operationId":"unrelated","status":"verified","dispatch":"sent"})
        ),
        Err(Error::Pending)
    );
    drop(before);
    let after = Journal::new(dir.path(), binding()).unwrap();
    assert!(after.pending().unwrap());
    assert_eq!(
        after.reserve("save-2", Kind::Run, &args).err(),
        Some(Error::Pending)
    );
    assert_eq!(
        after.reserve("save-1", Kind::Run, &args).err(),
        Some(Error::Pending)
    );
    assert_eq!(
        after.lookup("save-1", Kind::Run).unwrap().unwrap()["status"],
        "effect_unknown"
    );
}

#[test]
fn verified_result_can_be_read_after_restart_but_never_resent() {
    let dir = tempfile::tempdir().unwrap();
    let first = Journal::new(dir.path(), binding()).unwrap();
    let args = json!({"steps":[{"op":"check"}]});
    let token = first.reserve("save-1", Kind::Run, &args).unwrap();
    let result = json!({"operationId":"save-1","status":"verified","dispatch":"sent"});
    first.record(token, &result).unwrap();
    let later = Journal::new(dir.path(), binding()).unwrap();
    assert!(!later.pending().unwrap());
    assert_eq!(
        later.lookup("save-1", Kind::Run).unwrap().unwrap()["status"],
        "verified"
    );
    assert_eq!(
        later.reserve("save-1", Kind::Run, &args).err(),
        Some(Error::AlreadyRecorded)
    );
    assert!(later.reserve("save-2", Kind::Run, &args).is_ok());
}

#[test]
fn a_late_reply_and_duplicate_reservation_respect_an_active_settlement() {
    let dir = tempfile::tempdir().unwrap();
    let writer = Journal::new(dir.path(), binding()).unwrap();
    let resolver = Journal::new(dir.path(), binding()).unwrap();
    let login = "a".repeat(64);
    let action = json!({"steps":[{"op":"invoke"}]});
    let reserve = || writer.reserve_for_instance("first", Kind::Run, &action, &login);
    let old = reserve().unwrap();
    let reply = json!({"operationId":"first","dispatch":"sent","status":"verified"});
    // Model a second process holding the target lock after checking the old owner.
    let path = cu_core::journal::target_directory(dir.path(), &binding()).join("settlement.lock");
    let lock = std::fs::File::create(path).unwrap();
    lock.try_lock().unwrap();
    assert_eq!(
        resolver.pending_instance("first", Kind::Run).unwrap(),
        Some(login.clone())
    );
    assert_eq!(writer.record(old, &reply), Err(Error::Pending));
    assert!(resolver.pending().unwrap());
    lock.unlock().unwrap();
    resolver.settle("first", Kind::Run, &login, &reply).unwrap();
    lock.try_lock().unwrap();
    assert_eq!(reserve().err(), Some(Error::Pending));
    drop(lock);
    assert_eq!(reserve().err(), Some(Error::AlreadyRecorded));
    assert!(!resolver.pending().unwrap());
}

fn assert_completes(work: impl FnOnce() -> Result<(), Error> + Send + 'static) {
    let (tx, rx) = std::sync::mpsc::channel();
    let task = std::thread::spawn(move || {
        let _ = tx.send(work());
    });
    assert_eq!(
        rx.recv_timeout(std::time::Duration::from_secs(2)),
        Ok(Ok(()))
    );
    task.join().unwrap();
}

#[test]
fn a_slow_witness_does_not_block_settlement_or_release_the_next_operation() {
    let dir = tempfile::tempdir().unwrap();
    let writer = Journal::new(dir.path(), binding()).unwrap();
    let resolver = Journal::new(dir.path(), binding()).unwrap();
    let login = "a".repeat(64);
    let action = json!({"steps":[{"op":"invoke"}]});
    let old = writer
        .reserve_for_instance("first", Kind::Run, &action, &login)
        .unwrap();
    let waiting = resolver
        .prepare_application_resolution("first", &login, &"b".repeat(64))
        .unwrap()
        .unwrap();
    let reply = json!({"operationId":"first","dispatch":"sent","status":"verified"});
    let peer = writer.clone();
    let proof = reply.clone();
    let instance = login.clone();
    // The remote witness has not replied yet. A verified receipt can still settle.
    assert_completes(move || peer.settle("first", Kind::Run, &instance, &proof));
    assert_eq!(
        writer
            .reserve_for_instance("first", Kind::Run, &action, &login)
            .err(),
        Some(Error::AlreadyRecorded)
    );
    let next = resolver
        .reserve_for_instance("next", Kind::Run, &action, &login)
        .unwrap();
    assert_eq!(writer.record(old, &reply), Err(Error::Pending));
    assert_eq!(waiting.finish(), Err(Error::Pending));
    assert_eq!(
        writer.pending_instance("next", Kind::Run).unwrap(),
        Some(login)
    );
    assert_eq!(
        writer.reserve("extra", Kind::Run, &action).err(),
        Some(Error::Pending)
    );
    resolver
        .record(
            next,
            &json!({"operationId":"next","dispatch":"sent","status":"verified"}),
        )
        .unwrap();
}

#[test]
fn another_task_cannot_complete_a_shared_target_reservation() {
    let dir = tempfile::tempdir().unwrap();
    let owner = Journal::new(dir.path(), binding()).unwrap();
    let other = Journal::new(
        dir.path(),
        Binding {
            task: "night".into(),
            ..binding()
        },
    )
    .unwrap();
    let instance = "a".repeat(64);
    let reservation = owner
        .reserve_for_instance("same-id", Kind::Run, &json!({}), &instance)
        .unwrap();
    let reply = json!({"operationId":"same-id","dispatch":"sent","status":"verified"});
    assert_eq!(
        other.settle("same-id", Kind::Run, &instance, &reply),
        Err(Error::Pending)
    );
    assert_eq!(other.record(reservation, &reply), Err(Error::Pending));
    assert_eq!(
        owner.pending_instance("same-id", Kind::Run).unwrap(),
        Some(instance)
    );
}

#[test]
fn a_posix_witness_cannot_ignore_dispatch_recorded_while_awaiting_confirmation() {
    let dir = tempfile::tempdir().unwrap();
    let writer = Journal::for_posix(dir.path(), binding()).unwrap();
    let resolver = Journal::for_posix(dir.path(), binding()).unwrap();
    let login = "a".repeat(64);
    let old = writer
        .reserve_for_instance("first", Kind::Run, &json!({}), &login)
        .unwrap();
    let first_proof = "12345678-1234-1234-1234-123456789abc";
    let corrected = "abcdefab-1234-1234-1234-123456789abc";
    let waiting = resolver
        .prepare_posix_resolution("first", &login, "not_sent", first_proof)
        .unwrap()
        .unwrap();
    assert!(resolver
        .prepare_posix_resolution("first", &login, "verified", corrected)
        .unwrap()
        .is_none());
    let sent = json!({"operationId":"first","dispatch":"sent","status":"effect_unknown"});
    let device = cu_core::device_log::DeviceJournal::new(dir.path(), &binding(), &login).unwrap();
    let intent = device.reserve("first", &json!({})).unwrap();
    device.record(intent, &sent).unwrap();
    assert_completes(move || writer.record(old, &sent));
    assert!(!device
        .resolve_uncertain("first", "not_sent", waiting.attestation())
        .unwrap());
    assert_eq!(waiting.finish(), Err(Error::Pending));
    assert_eq!(
        resolver.pending_instance("first", Kind::Run).unwrap(),
        Some(login.clone())
    );
    let restarted = Journal::for_posix(dir.path(), binding()).unwrap();
    let verified = restarted
        .prepare_posix_resolution("first", &login, "verified", corrected)
        .unwrap()
        .expect("a recorded dispatch rules out the earlier not-sent proposal");
    assert!(device
        .resolve_uncertain("first", "verified", verified.attestation())
        .unwrap());
    // A lost confirmation must pin the corrected proof across Host restart.
    assert!(resolver
        .prepare_posix_resolution("first", &login, "verified", first_proof)
        .unwrap()
        .is_none());
    let retry = resolver
        .prepare_posix_resolution("first", &login, "verified", corrected)
        .unwrap()
        .unwrap();
    assert_eq!(retry.attestation(), verified.attestation());
    assert!(device
        .resolve_uncertain("first", "verified", retry.attestation())
        .unwrap());
    retry.finish().unwrap();
    assert!(!resolver.pending().unwrap());
    assert_eq!(
        resolver.lookup("first", Kind::Run).unwrap().unwrap()["dispatch"],
        "sent"
    );
    let next = resolver
        .reserve_for_instance("next", Kind::Run, &json!({}), &login)
        .unwrap();
    let pending = resolver
        .prepare_posix_resolution("next", &login, "verified", first_proof)
        .unwrap()
        .unwrap();
    assert!(!device
        .resolve_uncertain("first", "verified", pending.attestation())
        .unwrap());
    let sent = json!({"operationId":"next","dispatch":"sent","status":"effect_unknown"});
    resolver.record(next, &sent).unwrap();
    assert_eq!(verified.finish(), Err(Error::Pending));
    // A dispatch does not contradict a previous verified proposal.
    assert!(restarted
        .prepare_posix_resolution("next", &login, "verified", corrected)
        .unwrap()
        .is_none());
    assert_eq!(
        restarted.pending_instance("next", Kind::Run).unwrap(),
        Some(login)
    );
}

#[test]
fn broken_frames_are_not_treated_as_complete_transport_messages() {
    for data in [
        &b"{\"id\":1}"[..],
        &[0xff, b'\n'],
        &b"12345678901234567\n"[..],
    ] {
        let mut reader = Cursor::new(data);
        assert!(read_frame(&mut reader, &mut Vec::new(), 16).is_err());
    }
    let msg = json!({"id":1,"name":"inspect","args":{"window":"标签"}});
    let mut bytes = Vec::new();
    write_frame(&mut bytes, &msg, 1024).unwrap();
    let mut line = Vec::new();
    assert!(read_frame(&mut Cursor::new(bytes), &mut line, 1024).unwrap());
    assert!(serde_json::from_slice::<Request>(&line).unwrap().valid());
}

#[test]
fn single_command_session_rejects_stale_input_and_has_one_initial_open() {
    let token = "3".repeat(64);
    let mut session = CommandSession::new(cu_core::journal::digest(token.as_bytes()));
    let command = |id, name, key: &str| {
        serde_json::from_value::<SingleCommand>(
            json!({"id":id,"name":name,"args":{},"session":key}),
        )
        .unwrap()
    };
    assert!(session.accept(command(2, "run", &token)).is_err());
    assert!(session.accept(command(1, "open", &token)).is_ok());
    assert!(session.accept(command(1, "open", &token)).is_err());
    assert!(session.accept(command(3, "ping", &token)).is_ok());
    assert!(session.accept(command(2, "inspect", &token)).is_ok());
    assert!(session.accept(command(2, "run", &token)).is_err());
    assert!(session.accept(command(4, "run", &"4".repeat(64))).is_err());
    assert!(session.accept(command(4, "close", &token)).is_ok());
    assert!(session.accept(command(5, "run", &token)).is_err());
}
