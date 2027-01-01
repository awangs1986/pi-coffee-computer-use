//! Exercise the worker's public wire requests with an isolated writer, an
//! unlocked original login and a live guardian socket. No system desktop.
use super::*;
use crate::{linux, linux_seat::ManagedSeat, Driver, Mode, Reply, Request, Seat, Worker};
use std::fs;
use std::os::unix::net::{UnixListener, UnixStream};
use std::sync::{atomic::AtomicBool, Arc};

// The fake external Cua endpoint also holds the guardian's peer. When armed,
// it returns the display while the worker is awaiting its final observation.
fn worker(root: &std::path::Path, focused: bool) -> impl FnMut(&str, Value) -> Value {
    worker_with_lease(root, focused, None)
}

fn worker_with_lease(
    root: &std::path::Path,
    focused: bool,
    socket: Option<UnixStream>,
) -> impl FnMut(&str, Value) -> Value {
    let sink = root.join("inputs");
    fs::write(&sink, "").unwrap();
    // A parallel fork can inherit an open writer to a generated executable,
    // making exec return ETXTBSY. Use the immutable fixture in the source tree.
    let executable = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("tests/fixtures/managed_seat_driver.py");
    let listener = UnixListener::bind(root.join("lease")).unwrap();
    let env = linux::Fields::from([
        ("CUA_VERSION".into(), crate::CUA_VERSION.into()),
        ("FIXTURE_ROOT".into(), root.to_str().unwrap().to_owned()),
    ]);
    let driver = Driver::open(&executable, Some(&env)).unwrap();
    let seat = linux::Seat::unlocked_fixture(focused);
    let alive = Arc::new(AtomicBool::new(true));
    let mut worker = Worker::new("fixture", "fixture", "business", alive.clone());
    worker.linux_lease = Some((
        seat.clone(),
        ManagedSeat::fixture(socket.unwrap_or(listener.accept().unwrap().0)),
    ));
    worker
        .attach_desktop(Desktop::new(
            Seat::Original(seat),
            driver,
            Mode::Control,
            alive,
        ))
        .unwrap();
    let instance = "a".repeat(64);
    let writer = root.join("state");
    let binding = serde_json::from_value(json!({"scope":"test","task":"takeover","generation":1,
        "target":{"revision":"fixture"}}))
    .unwrap();
    worker.work = Some(Work {
        journal: DeviceJournal::new(&writer, &binding, &instance).unwrap(),
        instance,
        writer,
        lease: None,
        dialog: None,
        app_ticket: None,
        apps: serde_json::from_value(json!({"Other":{"executable":"/usr/bin/touch",
            "args":[root.join("started")],"cwd":root}}))
        .unwrap(),
    });
    move |name: &str, args| {
        let req = Request {
            id: (name != "ping").then_some(1),
            name: name.into(),
            args,
        };
        match worker.receive(req) {
            Some(Reply::Result { result, .. }) => result,
            None => Value::Null,
            _ => panic!("{name} failed"),
        }
    }
}

fn exercise(op: &str, release: bool, refusal: Option<Value>) -> (Value, String) {
    let temp = tempfile::tempdir().unwrap();
    let root = temp.path();
    let sink = root.join("inputs");
    let mut request = worker(root, op != "activate");
    let window = if op == "launch" { "Other" } else { "Editor" };
    let read = request("inspect", json!({"window":window}));
    let view = request(
        "inspect",
        json!({"window":read["windowId"],"requestControl":true,
        "region":{"x":0,"y":0,"width":1,"height":1}}),
    );
    assert_eq!(view["access"], "control", "{view}");
    let steps = match op {
        "set" => json!([{"op":op,"ref":view["controls"][0]["id"],"value":"new"}]),
        "key" => json!([{"op":op,"key":"tab"}]),
        "activate" => json!([{"op":op}]),
        "click" => json!([{"op":op,"x":0,"y":0,"frame":view["frame"]},{"op":"waitChange"}]),
        "launch" => json!([{"op":op,"ref":view["launchRef"]}]),
        _ => unreachable!(),
    };
    if release {
        fs::write(root.join("release"), "").unwrap();
    }
    if let Some(refusal) = refusal {
        fs::write(root.join("refusal"), refusal.to_string()).unwrap();
    }
    let mut args = json!({"base":view["view"],"steps":steps,"operationId":"op"});
    if op == "click" && !release {
        fs::write(root.join("modify"), "").unwrap();
        args["spec"] = json!({"path":root.join("target")});
    }
    let reply = request("run", args);
    if release {
        let again = request("inspect", json!({"window":window}));
        assert_eq!(again["status"], "refused");
        assert_eq!(again["reason"], "desktop_taken_over");
        let stale = request(
            "run",
            json!({"base":view["view"],"steps":steps,"operationId":"stale"}),
        );
        assert_eq!(stale["operationId"], "stale");
        assert_eq!(stale["dispatch"], "not_sent");
        assert_eq!(stale["reason"], "desktop_taken_over");
        assert!(crate::posix_writer::acquire(&root.join("state")).is_ok());
    }
    let stopped = request("close", json!({}));
    assert_eq!(stopped["confirmed"], true);
    if release {
        assert_eq!(stopped["displayReturned"], false);
    }
    let mut inputs = fs::read_to_string(sink).unwrap();
    if root.join("started").exists() {
        inputs.push_str("launch\n");
    }
    (reply, inputs)
}

#[test]
fn managed_seat_takeover_during_preparation_stops_acquired_control() {
    let (valid, inputs) = exercise("set", false, None);
    assert_eq!(inputs, "set_value\n");
    assert_eq!(valid["status"], "verified", "{valid}");
    let mut violations = Vec::new();
    for op in ["set", "key", "activate", "click", "launch"] {
        let (reply, inputs) = exercise(op, true, None);
        if !inputs.is_empty()
            || reply["operationId"] != "op"
            || reply["dispatch"] != "not_sent"
            || reply["status"] != "refused"
            || !matches!(
                reply["reason"].as_str(),
                Some("desktop_taken_over" | "binding_changed")
            )
        {
            violations.push((op, inputs, reply));
        }
    }
    assert!(violations.is_empty(), "{violations:?}");
}

#[test]
fn idle_takeover_releases_writer_on_unacknowledged_heartbeat() {
    let temp = tempfile::tempdir().unwrap();
    let root = temp.path();
    let (socket, mut guardian) = UnixStream::pair().unwrap();
    let mut request = worker_with_lease(root, true, Some(socket));
    let read = request("inspect", json!({"window":"Editor"}));
    let view = request(
        "inspect",
        json!({"window":read["windowId"],"requestControl":true}),
    );
    assert_eq!(view["access"], "control");
    assert_eq!(request("ping", json!({})), Value::Null);
    let state = root.join("state");
    assert_eq!(
        crate::posix_writer::acquire(&state).unwrap_err(),
        "desktop_busy"
    );
    cu_core::frame::write_frame(&mut guardian, &json!({"v":1,"state":"released"}), 1024).unwrap();
    assert_eq!(request("ping", json!({})), Value::Null);
    assert!(crate::posix_writer::acquire(&state).is_ok());
    assert_eq!(fs::read_to_string(root.join("inputs")).unwrap(), "");
    assert_eq!(request("close", json!({}))["displayReturned"], false);
}

#[test]
fn semantic_refusal_preserves_stale_and_unsupported_reasons_without_sending_input() {
    for refusal in [
        json!({"committed":false,"effect":"refused","code":"stale_element"}),
        json!({"error":true,"effect":"refused","code":"background_occluded"}),
    ] {
        let (reply, inputs) = exercise("set", false, Some(refusal.clone()));
        assert_eq!(reply["dispatch"], "not_sent", "{reply}");
        assert_eq!(reply["reason"], refusal["code"]);
        assert!(inputs.is_empty());
    }
}

#[test]
fn clicking_during_an_unrelated_file_change_is_not_a_verified_save() {
    let (reply, inputs) = exercise("click", false, None);
    assert_eq!(inputs, "click\n");
    assert_eq!(reply["fileEvidence"]["state"], "file_changed", "{reply}");
    assert_eq!(reply["status"], "effect_unknown", "{reply}");
    assert_ne!(reply["progress"], "waiting_reopen");
}

#[test]
fn x11_scale_change_invalidates_control_and_key_dispatch_from_a_region() {
    let temp = tempfile::tempdir().unwrap();
    let root = temp.path();
    let mut request = worker(root, true);
    let read = request("inspect", json!({"window":"Editor"}));
    let inspect = json!({"window":read["windowId"],"requestControl":true,
        "region":{"x":0,"y":0,"width":1,"height":1}});
    let scale =
        |value| fs::write(root.join("geometry"), json!({"scale":value}).to_string()).unwrap();
    let set = |view: &Value| json!({"op":"set","ref":view["controls"][0]["id"],"value":"new"});
    for op in ["set", "key"] {
        scale(1);
        let view = request("inspect", inspect.clone());
        assert!(view["frame"].is_string(), "{view}");
        scale(2);
        let step = if op == "set" {
            set(&view)
        } else {
            json!({"op":"key","key":"tab"})
        };
        let result = request(
            "run",
            json!({"base":view["view"],"operationId":op,"steps":[step]}),
        );
        assert_eq!(result["dispatch"], "not_sent", "{op}: {result}");
        assert_eq!(result["reason"], "window_changed");
    }
    assert_eq!(fs::read_to_string(root.join("inputs")).unwrap(), "");
    let fresh = request("inspect", inspect);
    let result = request(
        "run",
        json!({"base":fresh["view"],"operationId":"updated","steps":[set(&fresh)]}),
    );
    assert_eq!(result["route"], "background");
    assert_eq!(result["status"], "verified");
    assert_eq!(
        fs::read_to_string(root.join("inputs")).unwrap(),
        "set_value\n"
    );
    assert_eq!(request("close", json!({}))["confirmed"], true);
}

#[test]
fn x11_stale_geometry_blocks_input_but_preserves_read_only_capture() {
    let temp = tempfile::tempdir().unwrap();
    let root = temp.path();
    let mut request = worker(root, true);
    let geometry = |value: Value| fs::write(root.join("geometry"), value.to_string()).unwrap();
    let read = request("inspect", json!({"window":"Editor"}));
    let control = json!({"window":read["windowId"],"requestControl":true,
        "region":{"x":0,"y":0,"width":1,"height":1}});
    let click = |view: &Value, id: &str| {
        json!({"base":view["view"],"operationId":id,
        "steps":[{"op":"click","x":0,"y":0,"frame":view["frame"]},{"op":"waitChange"}]})
    };
    for (id, change) in [
        ("moved", json!({"x":50})),
        ("monitor", json!({"display":2})),
        ("during_capture", json!({"shift_capture":true})),
        ("scale", json!({"scale":2})),
        ("unknown", json!({"missing":true})),
    ] {
        geometry(json!({}));
        let view = request("inspect", control.clone());
        assert!(view["frame"].is_string(), "{view}");
        geometry(change);
        let reply = request("run", click(&view, id));
        assert_eq!(reply["dispatch"], "not_sent", "{id}: {reply}");
    }
    assert_eq!(fs::read_to_string(root.join("inputs")).unwrap(), "");
    let image = request("inspect", json!({"window":read["windowId"],"image":true}));
    assert_eq!(image["access"], "view");
    assert!(image["image"]["data"].is_string());
    assert_eq!(request("inspect", control.clone())["status"], "refused");
    geometry(json!({"x":-100,"display":2}));
    let fresh = request("inspect", control);
    let reply = request("run", click(&fresh, "relocated"));
    assert_eq!(reply["effect"], "region_changed", "{reply}");
    assert_eq!(fs::read_to_string(root.join("inputs")).unwrap(), "click\n");
    assert_eq!(request("close", json!({}))["confirmed"], true);
}

#[test]
fn fixed_title_reopen_requires_original_closed_save_and_matching_live_text() {
    fixed_title_case(false);
    fixed_title_case(true);
}

fn fixed_title_case(twins: bool) {
    use cu_core::document::Subject;
    use cu_core::journal::digest;
    let temp = tempfile::tempdir().unwrap();
    let root = temp.path();
    let mut request = worker(root, true);
    let binding = serde_json::from_value(json!({"scope":"test","task":"takeover","generation":1,
        "target":{"revision":"fixture"}}))
    .unwrap();
    let journal = DeviceJournal::new(&root.join("state"), &binding, &"a".repeat(64)).unwrap();
    let spec = |name: &str| {
        let path = root.join(name);
        fs::write(&path, "old").unwrap();
        serde_json::from_value::<SaveTarget>(json!({"path":path,"expectedText":"old"})).unwrap()
    };
    let original = spec("saved.txt");
    let other = spec("other.txt");
    let subject = Subject::new(25, 1200, 80, None);
    let save = journal.reserve("original", &json!({"op":"save"})).unwrap();
    journal
        .record_save(
            &save,
            &SaveProof {
                subject: subject.clone(),
                path: original.path_key(),
                sha256: Some(digest(b"old")),
            },
        )
        .unwrap();
    journal
        .record(
            save,
            &json!({"status":"verified","dispatch":"sent","progress":"waiting_reopen"}),
        )
        .unwrap();
    let read = request("inspect", json!({"window":"Editor"}));
    assert!(read["controls"][0]["id"].is_string(), "{read}");
    let verify = |request: &mut dyn FnMut(&str, Value) -> Value,
                  read: &Value,
                  id: &str,
                  target: &SaveTarget| {
        request(
            "verifyReopenedText",
            json!({"operationId":id,"ref":read["controls"][0]["id"],"spec":target}),
        )["verified"]
            .clone()
    };
    assert_eq!(verify(&mut request, &read, "original", &original), false);
    let sibling = if twins {
        fs::write(root.join("twins"), "").unwrap();
        let twins = request("inspect", json!({"window":"Editor"}));
        assert_eq!(twins["reason"], "ambiguous_window");
        Some(
            twins["windows"]
                .as_array()
                .unwrap()
                .iter()
                .find(|w| w["id"] != read["windowId"])
                .unwrap()["id"]
                .clone(),
        )
    } else {
        None
    };
    let close = journal.reserve("close", &json!({"op":"close"})).unwrap();
    journal
        .record_closure(&close, &subject, "window_closed")
        .unwrap();
    journal
        .record(
            close,
            &json!({"status":"verified","dispatch":"sent","effect":"window_closed"}),
        )
        .unwrap();
    // The other editor was already known before the original was closed.
    assert_eq!(verify(&mut request, &read, "original", &original), false);
    if let Some(sibling) = sibling {
        let existing = request("inspect", json!({"window":sibling}));
        assert_eq!(existing["windowId"], sibling);
        assert_eq!(existing["controls"][0]["value"], "old");
        assert_eq!(
            verify(&mut request, &existing, "original", &original),
            false
        );
        fs::remove_file(root.join("twins")).unwrap();
    }
    let stale = request("inspect", json!({"window":"Editor"}));
    assert_eq!(verify(&mut request, &stale, "original", &original), false);
    fs::write(root.join("reopened"), "").unwrap();
    let fresh = request("inspect", json!({"window":"Editor"}));
    assert_ne!(fresh["windowId"], read["windowId"]);
    let mut verify = |id: &str, target: &SaveTarget| verify(&mut request, &fresh, id, target);
    let path_only = SaveTarget {
        expected_text: None,
        ..original.clone()
    };
    assert_eq!(verify("original", &path_only), false);
    assert_eq!(verify("another", &original), false);
    assert_eq!(verify("original", &other), false);
    fs::write(root.join("changed"), "").unwrap();
    assert_eq!(verify("original", &original), false);
    fs::remove_file(root.join("changed")).unwrap();
    fs::write(root.join("title"), "Another").unwrap();
    assert_eq!(verify("original", &original), false);
    fs::write(root.join("title"), "Editor").unwrap();
    assert_eq!(verify("original", &original), true);
    assert_eq!(
        journal.receipt("original").unwrap().unwrap()["progress"],
        "reopened"
    );
    assert_eq!(fs::read_to_string(root.join("inputs")).unwrap(), "");
    assert_eq!(request("close", json!({}))["confirmed"], true);
}
