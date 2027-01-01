use cu_core::frame::{read_frame, write_frame, RESPONSE_LIMIT};
use serde_json::{json, Value};
use std::io::BufReader;
use std::path::Path;
use std::process::{Child, ChildStdin, ChildStdout, Command, Stdio};

// A transport fixture at the Host protocol boundary. Its state survives
// restarting the Provider just as the device and target application do.
#[derive(Default)]
struct Device {
    value: Option<String>,
    writes: usize,
    login_changed: bool,
    connect_reply: Option<Value>,
    command_session: Option<String>,
    commands: Vec<String>,
    interrupt_command: bool,
    save_target: Option<Value>,
}

struct Host {
    child: Child,
    input: ChildStdin,
    output: BufReader<ChildStdout>,
    sequence: u64,
}

impl Host {
    fn start(root: &Path) -> Self {
        let mut child = Command::new(env!("CARGO_BIN_EXE_cu-provider"))
            .arg("--stdio")
            .arg(root)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .spawn()
            .unwrap();
        Self {
            sequence: 0,
            input: child.stdin.take().unwrap(),
            output: BufReader::new(child.stdout.take().unwrap()),
            child,
        }
    }

    fn request(
        &mut self,
        name: &str,
        args: Value,
        device: &mut Device,
        lose_write_ack: bool,
    ) -> Value {
        self.sequence += 1;
        self.send(json!({"id":self.sequence,"name":name,"args":args}));
        loop {
            let mut frame = Vec::new();
            assert!(read_frame(&mut self.output, &mut frame, RESPONSE_LIMIT).unwrap());
            let message: Value = serde_json::from_slice(&frame).unwrap();
            let callback = &message["callback"];
            if callback.is_null() {
                assert_eq!(message["id"], self.sequence);
                assert!(message["error"].is_null(), "{message}");
                return message["result"].clone();
            }
            let request = &callback["args"];
            let result = match callback["method"].as_str().unwrap() {
                "current" | "device.ping" => json!(true),
                "ssh.execute" => json!({"code":0,"stdout":"ready"}),
                "device.connect" => device.connect_reply.clone().unwrap_or(json!(true)),
                "device.release" => json!({"confirmed":true}),
                "document.target" => {
                    assert_eq!(request["operationId"], "save-original");
                    device.save_target.clone().unwrap_or(Value::Null)
                }
                "device.command" => {
                    let message = &request["request"];
                    let session = message["session"].as_str().unwrap();
                    assert_eq!(session.len(), 64);
                    assert!(!request["command"].as_str().unwrap().contains(session));
                    let name = message["name"].as_str().unwrap();
                    if let Some(known) = &device.command_session {
                        assert_eq!(session, known);
                    } else {
                        assert_eq!(name, "open");
                        device.command_session = Some(session.into());
                    }
                    device.commands.push(name.into());
                    if std::mem::take(&mut device.interrupt_command) {
                        self.send(json!({"answer":{"id":callback["id"],"error":"unavailable"}}));
                        continue;
                    }
                    let result = match name {
                        "open" => json!({
                            "platform":"windows","assistantVersion":"0.17.0","driverVersion":"0.84.1",
                            "profile":"read","buildId":"b".repeat(64),"instance":"a".repeat(64),"workerId":"fixture",
                            "executor":"cua","scheduler":{"engine":"rust","protocol":1,"version":"0.17.0"},
                            "capabilities":{"input":{"background":false}}
                        }),
                        "inspect" => {
                            json!({"status":"observed","access":"view","windowId":"w-fixture"})
                        }
                        "close" => json!({"confirmed":true}),
                        other => panic!("unexpected single command: {other}"),
                    };
                    json!({"id":message["id"],"result":result})
                }
                "device.request" => match request["name"].as_str().unwrap() {
                    "open" => {
                        let instance = if device.login_changed { "c" } else { "a" }.repeat(64);
                        if request["args"]["expectedInstance"]
                            .as_str()
                            .is_some_and(|id| id != instance)
                        {
                            json!({"id":request["id"],"error":"login_changed"})
                        } else {
                            json!({"id":request["id"],"result":{
                                "platform":"windows","assistantVersion":"0.17.0","driverVersion":"0.84.1",
                                "profile":"business","buildId":"b".repeat(64),"instance":instance,"workerId":"fixture",
                                "executor":"cua","scheduler":{"engine":"rust","protocol":1,"version":"0.17.0"},
                                "capabilities":{"input":{"background":true}}
                            }})
                        }
                    }
                    "inspect" => json!({"id":request["id"],"result":{
                        "status":"observed","access":"control","view":"v-fixture","windowId":"w-fixture"
                    }}),
                    "run" => {
                        if request["args"]["operationId"] == "save-original" {
                            device.writes += 1;
                            assert_eq!(
                                request["args"]["spec"],
                                device.save_target.clone().unwrap()
                            );
                            self.send(json!({"answer":{"id":callback["id"],"result":{
                                "id":request["id"],"result":{"operationId":"save-original",
                                    "status":"delivered","dispatch":"sent","effect":"save_requested"}
                            }}}));
                            continue;
                        }
                        assert_eq!(request["args"]["operationId"], "task-edit-1");
                        device.writes += 1;
                        device.value = request["args"]["steps"][0]["value"]
                            .as_str()
                            .map(str::to_owned);
                        assert!(lose_write_ack, "an uncertain action was dispatched again");
                        self.child.kill().unwrap();
                        self.child.wait().unwrap();
                        return Value::Null;
                    }
                    "receipt" => {
                        assert!(
                            !device.login_changed,
                            "receipt was queried on a different login"
                        );
                        assert_eq!(request["args"]["operationId"], "task-edit-1");
                        assert_eq!(device.value.as_deref(), Some("迁移验证"));
                        json!({"id":request["id"],"result":{
                            "operationId":"task-edit-1","status":"verified","dispatch":"sent","effect":"value_readback"
                        }})
                    }
                    "settleReceipt" => {
                        assert!(!device.login_changed);
                        assert_eq!(request["args"]["operationId"], "task-edit-1");
                        assert_eq!(device.value.as_deref(), Some("迁移验证"));
                        json!({"id":request["id"],"result":{
                            "operationId":"task-edit-1","status":"verified","dispatch":"sent",
                            "effect":"value_readback"
                        }})
                    }
                    "close" => json!({"id":request["id"],"result":{"confirmed":true}}),
                    other => panic!("unexpected device method {other}"),
                },
                other => panic!("unexpected Host callback {other}"),
            };
            self.send(json!({"answer":{"id":callback["id"],"result":result}}));
        }
    }

    fn send(&mut self, value: Value) {
        write_frame(&mut self.input, &value, RESPONSE_LIMIT).unwrap();
    }

    fn bind(&mut self, device: &mut Device) {
        self.request("open", json!({
            "mode":"background",
            "binding":{"scope":"isolated","task":"write-proof","generation":1,"target":{"purpose":"testing","revision":"fixture-153"}},
            "release":{"assistant":"0.17.0","driver":"0.84.1","protocol":1,"profile":"business","buildId":"b".repeat(64)}
        }), device, false);
    }
}

#[test]
fn reconciliation_persists_original_evidence_and_never_dispatches_the_action_again() {
    let root = tempfile::tempdir().unwrap();
    let mut device = Device::default();
    let mut host = Host::start(root.path());
    host.bind(&mut device);
    host.request("inspect", json!({"window":"editor"}), &mut device, false);
    assert_eq!(
        host.request(
            "inspect",
            json!({"window":"editor","requestControl":true}),
            &mut device,
            false
        )["status"],
        "ok"
    );
    let action = json!({"base":"v-fixture","operationId":"task-edit-1",
        "steps":[{"op":"set","ref":"edit","value":"迁移验证"}]});
    host.request("run", action.clone(), &mut device, true);

    let mut restarted = Host::start(root.path());
    restarted.bind(&mut device);
    assert_eq!(
        restarted.request(
            "reconcile",
            json!({"operationId":"task-edit-1"}),
            &mut device,
            false
        )["settled"],
        true
    );
    drop(restarted);
    let mut recovered = Host::start(root.path());
    recovered.bind(&mut device);
    recovered.request("inspect", json!({"window":"editor"}), &mut device, false);
    let saved = recovered.request(
        "receipt",
        json!({"operationId":"task-edit-1"}),
        &mut device,
        false,
    );
    assert_eq!(saved["result"]["effect"], "value_readback");
    assert_eq!(
        recovered.request(
            "inspect",
            json!({"window":"editor","requestControl":true}),
            &mut device,
            false
        )["status"],
        "ok"
    );
    assert_eq!(
        recovered.request("run", action, &mut device, false)["reason"],
        "operation_already_recorded"
    );
    assert_eq!(device.writes, 1);
}

#[test]
fn a_save_uses_only_the_host_target_and_unverified_delivery_keeps_its_reservation() {
    let root = tempfile::tempdir().unwrap();
    let mut device = Device {
        save_target: Some(json!({"path":r"C:\test\note.txt","expectedText":"保存内容"})),
        ..Device::default()
    };
    let mut host = Host::start(root.path());
    host.request("open",json!({
        "mode":"control","allowDocumentTarget":true,
        "binding":{"scope":"isolated","task":"save-proof","generation":1,"target":{"purpose":"testing","revision":"fixture-153"}},
        "release":{"assistant":"0.17.0","driver":"0.84.1","protocol":1,"profile":"business","buildId":"b".repeat(64)}
    }),&mut device,false);
    host.request("inspect", json!({"window":"editor"}), &mut device, false);
    let inspect = json!({"window":"w-fixture","requestControl":true});
    assert_eq!(
        host.request("inspect", inspect.clone(), &mut device, false)["result"]["access"],
        "control"
    );
    let mut action = json!({"base":"v-fixture","operationId":"save-original","steps":[{"op":"key","key":"Ctrl+S"}],
        "spec":{"path":r"C:\test\wrong.txt"}});
    let rejected = host.request("run", action.clone(), &mut device, false);
    assert_eq!(rejected["reason"], "invalid_arguments");
    assert_eq!(device.writes, 0);
    action.as_object_mut().unwrap().remove("spec");
    assert_eq!(
        host.request("inspect", inspect.clone(), &mut device, false)["result"]["access"],
        "control"
    );
    let sent = host.request("run", action, &mut device, false);
    assert_eq!(sent["status"], "effect_unknown");
    assert_eq!(sent["result"]["dispatch"], "sent");
    assert_eq!(sent["reason"], "save_unconfirmed");
    assert_eq!(
        host.request("inspect", inspect, &mut device, false)["reason"],
        "pending_receipt"
    );
    assert_eq!(device.writes, 1);
}

#[test]
fn command_transport_requires_proof_that_rpc_never_started() {
    for dispatch in ["not_sent", "unknown"] {
        let root = tempfile::tempdir().unwrap();
        let mut host = Host::start(root.path());
        let mut device = Device {
            connect_reply: Some(json!({"dispatch":dispatch,"reason":"rpc_unavailable"})),
            ..Device::default()
        };
        host.request("open",json!({
            "mode":"view",
            "binding":{"scope":"isolated","task":"cli","generation":1,"target":{"purpose":"testing","revision":"fixture-153"}},
            "release":{"assistant":"0.17.0","driver":"0.84.1","protocol":1,"profile":"read","buildId":"b".repeat(64)},
            "package":{"source":root.path().join("archive.zip"),"size":12,"sha256":"c".repeat(64),"manifestSha256":"d".repeat(64)}
        }),&mut device,false);
        let view = host.request("inspect", json!({"window":"fixture"}), &mut device, false);
        if dispatch == "unknown" {
            assert_eq!(view["reason"], "device_connect_unconfirmed");
            assert!(device.commands.is_empty());
            continue;
        }
        assert_eq!(view["result"]["windowId"], "w-fixture");
        let status = host.request("status", json!({}), &mut device, false);
        assert_eq!(status["result"]["transport"], "cli");
        device.interrupt_command = true;
        let read = json!({"window":"fixture"});
        let lost = host.request("inspect", read.clone(), &mut device, false);
        assert_eq!(lost["result"]["dispatch"], "not_sent");
        let recovered = host.request("inspect", read, &mut device, false);
        assert_eq!(recovered["result"]["access"], "view");
        assert_eq!(recovered["result"]["reconnected"], true);
        assert_eq!(
            host.request("retire", json!({}), &mut device, false)["ready"],
            true
        );
        assert_eq!(
            device.commands,
            ["open", "inspect", "inspect", "inspect", "close"]
        );
    }
}

impl Drop for Host {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

#[test]
fn provider_restart_queries_original_login_and_never_replays_a_dispatched_write() {
    let root = tempfile::tempdir().unwrap();
    let mut device = Device::default();
    let mut first = Host::start(root.path());
    first.bind(&mut device);
    first.request("inspect", json!({"window":"editor"}), &mut device, false);
    let view = first.request(
        "inspect",
        json!({"window":"w-fixture","requestControl":true}),
        &mut device,
        false,
    );
    assert_eq!(view["result"]["access"], "control");
    let write = json!({
        "operationId":"task-edit-1","base":"v-fixture",
        "steps":[{"op":"set","ref":"r-fixture","value":"迁移验证"}]
    });
    assert!(first
        .request("run", write.clone(), &mut device, true)
        .is_null());
    assert_eq!(device.value.as_deref(), Some("迁移验证"));

    let mut restarted = Host::start(root.path());
    restarted.bind(&mut device);
    let control = restarted.request(
        "inspect",
        json!({"window":"w-fixture","requestControl":true}),
        &mut device,
        false,
    );
    assert_eq!(control["reason"], "pending_receipt");
    let repeated = restarted.request("run", write, &mut device, false);
    assert_eq!(repeated["reason"], "pending_receipt");
    let args = json!({"operationId":"task-edit-1"});
    let receipt = restarted.request("receipt", args.clone(), &mut device, false);
    assert_eq!(receipt["result"]["effect"], "value_readback");
    assert_eq!(receipt["result"]["operationId"], "task-edit-1");
    assert_eq!(device.writes, 1);
    assert_eq!(
        restarted.request("retire", json!({}), &mut device, false)["ready"],
        false
    );

    let mut changed = Host::start(root.path());
    device.login_changed = true;
    changed.bind(&mut device);
    let receipt = changed.request("receipt", args, &mut device, false);
    assert_eq!(receipt["status"], "effect_unknown");
    assert_eq!(device.writes, 1);
}

#[test]
fn unavailable_receipt_storage_prevents_any_application_dispatch() {
    let root = tempfile::tempdir().unwrap();
    let mut device = Device::default();
    let mut host = Host::start(root.path());
    host.bind(&mut device);
    host.request("inspect", json!({"window":"editor"}), &mut device, false);
    let view = host.request(
        "inspect",
        json!({"window":"w-fixture","requestControl":true}),
        &mut device,
        false,
    );
    assert_eq!(view["result"]["access"], "control");
    std::fs::write(root.path().join("cua-receipts"), "invalid directory").unwrap();

    let rejected = host.request(
        "run",
        json!({
            "operationId":"task-edit-1","base":"v-fixture",
            "steps":[{"op":"set","ref":"r-fixture","value":"迁移验证"}]
        }),
        &mut device,
        false,
    );
    assert_eq!(rejected["reason"], "receipt_unavailable");
    assert_eq!(rejected["result"]["dispatch"], "not_sent");
    assert_eq!(device.writes, 0);
}
