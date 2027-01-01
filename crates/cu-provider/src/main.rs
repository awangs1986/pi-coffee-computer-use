mod actions;
mod broker;
mod cli;
mod deploy;
mod display;
mod guidance;
mod observation;
mod posix_policy;
#[cfg(target_os = "linux")]
mod rdp;
mod recovery;
mod reports;
mod resources;
mod visual;
mod work_state;

use cu_core::linux_policy::VirtualPolicy;

use broker::{Broker, Event};
use cu_core::document::{FileEvidence, SaveAction, SaveTarget};
use cu_core::journal::{proved_reply, Error as JournalError, Journal, Kind};
use cu_core::protocol::{
    Binding, Mode, Reply, Request, SingleCommand, ASSISTANT_VERSION, CUA_VERSION, PROTOCOL_VERSION,
};
use reports::Reports;
use resources::Resources;
use serde::Deserialize;
use serde_json::{json, Value};
use std::io::{self, Write};
use std::path::Path;
use std::time::{Duration, Instant};

const CONTROL_DEADLINE: Duration = Duration::from_secs(30);
const START_DEADLINE: Duration = Duration::from_secs(300);

#[derive(Deserialize, serde::Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct Release {
    assistant: String,
    driver: String,
    protocol: u32,
    profile: String,
    build_id: String,
}

impl Release {
    fn valid(&self) -> bool {
        self.assistant == ASSISTANT_VERSION
            && self.driver == CUA_VERSION
            && self.protocol == PROTOCOL_VERSION
            && matches!(self.profile.as_str(), "read" | "business")
            && self.build_id.len() == 64
            && self.build_id.bytes().all(|byte| byte.is_ascii_hexdigit())
    }

    fn matches(&self, hello: &Value, platform: &str) -> bool {
        hello["platform"] == platform
            && hello["assistantVersion"] == self.assistant
            && hello["driverVersion"] == self.driver
            && hello["buildId"] == self.build_id
            && hello["profile"] == self.profile
            && hello["executor"] == "cua"
            && hello["scheduler"]["engine"] == "rust"
            && hello["scheduler"]["protocol"] == self.protocol
            && hello["scheduler"]["version"] == self.assistant
            && nonempty(&hello["instance"])
            && nonempty(&hello["workerId"])
            && hello["capabilities"].is_object()
    }
}

fn nonempty(value: &Value) -> bool {
    value.as_str().is_some_and(|v| !v.is_empty())
}

#[derive(Deserialize)]
struct Setup {
    images: Option<bool>,
    binding: Binding,
    mode: Mode,
    release: Release,
    package: Option<deploy::Package>,
    #[serde(default = "windows")]
    platform: String,
    display: Option<display::Policy>,
    #[serde(default, rename = "allowProcesses")]
    allow_processes: bool,
    #[serde(default, rename = "linuxReconnect")]
    linux_reconnect: bool,
    #[serde(rename = "linuxVirtual")]
    linux_virtual: Option<VirtualPolicy>,
    #[serde(default, rename = "allowMacSetup")]
    allow_mac_setup: bool,
    #[serde(default, rename = "macReconnect")]
    mac_reconnect: bool,
    #[serde(default, rename = "allowDocumentTarget")]
    allow_document_target: bool,
    #[serde(default, rename = "allowLaunch")]
    allow_launch: bool,
    #[serde(rename = "documentExecutable")]
    document_executable: Option<String>,
    #[serde(default)]
    apps: cu_core::posix_apps::Apps,
    #[serde(default, rename = "posixPolicyFile")]
    posix_policy_file: Option<std::path::PathBuf>,
    #[serde(skip)]
    posix_login: cu_core::posix_apps::LoginConstraint,
    #[serde(skip)]
    allow_win_rects: bool,
}

fn windows() -> String {
    "windows".into()
}

struct Provider {
    root: std::path::PathBuf,
    setup: Option<Setup>,
    journal: Option<Journal>,
    reports: Option<Reports>,
    resources: Option<Resources>,
    last_resource_check: Instant,
    remote_started: bool,
    worker_not_started: bool,
    hello: Option<Value>,
    closed: Option<Value>,
    sequence: u64,
    display: Option<display::Display>,
    control_view: Option<String>,
    frame: Option<String>,
    selected: Option<String>,
    foreground_offer: Option<String>,
    command: Option<CommandTransport>,
    interrupted: Option<&'static str>,
    prior_worker: Option<String>,
    prefer_command: bool,
    deployment: Option<Value>,
    cli: Option<cli::Binding>,
    last_operation: Option<Value>,
}

struct CommandTransport {
    executable: String,
    session: String,
}

fn refused(reason: &str) -> Value {
    json!({"status":"refused","reason":reason,"result":{"status":"refused","reason":reason,"dispatch":"not_sent","canReplay":false}})
}

fn envelope(mut result: Value) -> Value {
    let status = match result["status"].as_str() {
        Some("observed" | "verified" | "delivered") => "ok",
        Some("effect_unknown") => "effect_unknown",
        Some("refused") => "refused",
        Some("needs_decision") => "needs_decision",
        Some("stopped") => "stopped",
        _ => "error",
    };
    let image = result.as_object_mut().and_then(|data| {
        data.remove("_target");
        data.remove("image")
    });
    let reason = result.get("reason").cloned();
    let mut envelope = json!({"status":status,"result":result});
    if let Some(reason) = reason {
        envelope["reason"] = reason;
    }
    if let Some(image) = image {
        envelope["image"] = image;
    }
    envelope
}

impl Provider {
    fn new(root: &Path) -> Self {
        Self {
            root: root.to_path_buf(),
            setup: None,
            journal: None,
            reports: None,
            resources: None,
            last_resource_check: Instant::now(),
            remote_started: false,
            worker_not_started: false,
            hello: None,
            closed: None,
            sequence: 0,
            display: None,
            control_view: None,
            frame: None,
            selected: None,
            foreground_offer: None,
            command: None,
            interrupted: None,
            prior_worker: None,
            prefer_command: false,
            deployment: None,
            cli: None,
            last_operation: None,
        }
    }

    fn check_binding(&self, broker: &mut Broker<impl Write>) -> Result<(), &'static str> {
        if broker.cancelled() || self.setup.is_none() {
            return Err("binding_changed");
        }
        let current = broker.host("current", json!({}), CONTROL_DEADLINE)?;
        if broker.cancelled() || current != Value::Bool(true) {
            return Err("binding_changed");
        }
        Ok(())
    }

    fn check(&mut self, broker: &mut Broker<impl Write>) -> Result<(), &'static str> {
        if self.closed.is_some() || self.display.as_ref().is_some_and(display::Display::lost) {
            return Err("binding_changed");
        }
        self.check_binding(broker).inspect_err(|_| {
            self.control_view = None;
            self.frame = None;
            self.foreground_offer = None;
        })
    }

    fn exchange(
        &mut self,
        broker: &mut Broker<impl Write>,
        name: &str,
        args: Value,
    ) -> Result<Value, &'static str> {
        self.sequence += 1;
        let id = self.sequence;
        let deadline = match name {
            "open" => Duration::from_secs(90),
            "inspect" => Duration::from_secs(55),
            _ => CONTROL_DEADLINE,
        };
        let message = if let Some(command) = &self.command {
            let request = SingleCommand::new(
                command.session.clone(),
                Request {
                    id: Some(id),
                    name: name.into(),
                    args,
                },
            );
            broker.host(
                "device.command",
                json!({"command":command.executable,"request":request}),
                deadline,
            )?
        } else {
            broker.host(
                "device.request",
                json!({"id":id,"name":name,"args":args}),
                deadline,
            )?
        };
        let response: Reply =
            serde_json::from_value(message).map_err(|_| "invalid_device_reply")?;
        if response.id() != id {
            return Err("device_reply_mismatch");
        }
        match response {
            Reply::Result { result, .. } => Ok(result),
            Reply::Error {
                error,
                worker_started: Some(false),
                ..
            } if name == "open" && id == 1 => {
                self.worker_not_started = true;
                Err(match error.as_str() {
                    "desktop_session_disconnected" => "desktop_session_disconnected",
                    "desktop_session_locked" => "desktop_session_locked",
                    "desktop_login_required" => "desktop_login_required",
                    "desktop_session_unknown" => "desktop_session_unknown",
                    "desktop_session_cancelled" => "binding_changed",
                    "desktop_resume_timeout" => "desktop_resume_timeout",
                    "desktop_session_changed" => "desktop_session_changed",
                    _ => "device_refused",
                })
            }
            Reply::Error { error, .. } => Err(match (name, error.as_str()) {
                ("open", "desktop_resume_timeout") => "desktop_resume_timeout",
                ("open", "desktop_authentication_required") => "desktop_authentication_required",
                ("open", "desktop_resume_unconfirmed") => "desktop_resume_unconfirmed",
                ("open", "display_return_unconfirmed") => "display_return_unconfirmed",
                ("open", "desktop_session_locked") => "desktop_session_locked",
                ("open", "desktop_service_unavailable") => "desktop_service_unavailable",
                ("open", "virtual_not_authorized") => "virtual_not_authorized",
                ("open", "virtual_start_failed") => "virtual_start_failed",
                ("open", "virtual_timeout") => "virtual_timeout",
                ("open", "winrects_incompatible") => "winrects_incompatible",
                ("open", "desktop_helper_stage") => "desktop_helper_stage",
                ("open", "desktop_helper_digest") => "desktop_helper_digest",
                ("open", "kwin_abi_mismatch") => "kwin_abi_mismatch",
                ("open", "mac_accessibility_required") => "mac_accessibility_required",
                ("open", "mac_screen_recording_required") => "mac_screen_recording_required",
                ("open", "mac_app_missing") => "mac_app_missing",
                ("open", "stop_unknown") => "stop_unknown",
                ("open", "login_changed" | "desktop_session_changed") => "desktop_session_changed",
                _ => "device_refused",
            }),
        }
    }

    fn check_display(&mut self, broker: &mut Broker<impl Write>) -> Result<(), &'static str> {
        if let Some(display) = self.display.as_mut() {
            display.valid(broker)?;
        }
        self.check(broker)
    }

    fn ensure_device(
        &mut self,
        broker: &mut Broker<impl Write>,
        expected_instance: Option<&str>,
    ) -> Result<(), &'static str> {
        if let Some(hello) = &self.hello {
            if expected_instance.is_some_and(|expected| hello["instance"] != expected) {
                return Err("login_changed");
            }
            return Ok(());
        }
        // A launch without a reply may have started something. Close must ask
        // the Host to account for it even if no device handshake came back.
        let setup = self.setup.as_ref().ok_or("invalid_binding")?;
        let mut prepared = if let Some(package) = &setup.package {
            deploy::prepare(
                broker,
                &self.root,
                &setup.binding,
                &setup.release.build_id,
                package,
                &setup.platform,
            )?
        } else {
            json!({})
        };
        self.check(broker)?;
        let instance = self
            .display
            .as_mut()
            .map(|display| {
                display.set_command(prepared["displayCommand"].as_str());
                display.prepare(broker, expected_instance)
            })
            .transpose()?;
        self.check(broker)?;
        self.remote_started = true;
        self.deployment = prepared.get("deployment").cloned();
        if self.prefer_command && prepared["commandOnce"].is_string() {
            prepared["commandOnly"] = json!(true);
        }
        let command_once = prepared["commandOnce"].as_str().map(str::to_owned);
        let connected = broker.host("device.connect", prepared, START_DEADLINE)?;
        if connected != true {
            if connected["dispatch"] != "not_sent" || connected["reason"] != "rpc_unavailable" {
                return Err("device_connect_unconfirmed");
            }
            self.remote_started = false;
            let executable = command_once.ok_or("rpc_unavailable")?;
            let mut capability = [0u8; 32];
            getrandom::fill(&mut capability).map_err(|_| "command_session_unavailable")?;
            self.command = Some(CommandTransport {
                executable,
                session: capability
                    .iter()
                    .map(|byte| format!("{byte:02x}"))
                    .collect(),
            });
        }
        self.check(broker)?;
        self.remote_started = true;
        let setup = self.setup.as_ref().ok_or("invalid_binding")?;
        let known_instance = instance.as_deref().or(expected_instance);
        let mut open = json!({"binding":setup.binding,"mode":setup.mode,
            "expectedInstance":known_instance});
        if setup.platform == "windows" && setup.mode == Mode::Control && setup.allow_launch {
            open["allowLaunch"] = json!(true);
            open["documentExecutable"] = json!(setup.document_executable);
        }
        if setup.platform == "linux" {
            open["allowReconnect"] = json!(setup.linux_reconnect);
            if setup.allow_win_rects {
                open["allowWinRects"] = json!(true);
            }
            if let Some(policy) = &setup.linux_virtual {
                let mut policy = policy.clone();
                if !policy.startup.is_empty() && self.startup_blocked() {
                    policy.startup.clear();
                }
                open["virtualDesktop"] = json!(policy);
            }
        }
        if setup.platform == "macos" {
            let pending = self
                .journal
                .as_ref()
                .is_none_or(|j| j.pending().unwrap_or(true));
            open["allowReconnect"] = json!(setup.mac_reconnect && !pending);
        }
        if setup.platform != "windows" && setup.mode == Mode::Control && !setup.apps.is_empty() {
            open["apps"] = json!(setup.apps);
        }
        if setup.platform != "windows" {
            open["posixLogin"] = json!(setup.posix_login);
        }
        if let Some(previous) = &self.prior_worker {
            open["previousWorker"] = json!(previous);
        }
        let mut hello = self.exchange(broker, "open", open)?;
        if let Some(previous) = &self.prior_worker {
            if hello["stoppedWorker"] != previous.as_str() {
                return Err("stop_unknown");
            }
            self.prior_worker = None;
        }
        if !self
            .setup
            .as_ref()
            .is_some_and(|setup| setup.release.matches(&hello, &setup.platform))
        {
            return Err("release_mismatch");
        }
        if known_instance.is_some_and(|expected| hello["instance"] != expected) {
            return Err("login_changed");
        }
        self.check_display(broker)?;
        if let Some(launches) = hello
            .as_object_mut()
            .and_then(|fields| fields.remove("_launches"))
        {
            if let (Some(tracker), Some(launches)) = (&self.resources, launches.as_array()) {
                let mut failed = false;
                for launch in launches {
                    failed |= tracker.register(launch).is_err();
                }
                if failed {
                    hello["resourceWarning"] = json!("registration_failed");
                }
            }
        }
        self.hello = Some(hello);
        Ok(())
    }

    fn writable(&self) -> bool {
        self.setup
            .as_ref()
            .is_some_and(|setup| setup.mode != Mode::View)
    }

    fn close(&mut self, broker: &mut Broker<impl Write>) -> Value {
        if let Some(closed) = &self.closed {
            return closed.clone();
        }
        self.control_view = None;
        let resources = (self.resources.is_some() && self.hello.is_some() && !broker.cancelled())
            .then(|| self.check_resources(broker, "finish"));
        let started = self.remote_started;
        let stopped = (started && !self.worker_not_started)
            .then(|| self.exchange(broker, "close", json!({})).ok())
            .flatten();
        let worker = !started
            || self.worker_not_started
            || stopped
                .as_ref()
                .is_some_and(|reply| reply["confirmed"] == true);
        let host_return = if started {
            broker
                .host(
                    "device.release",
                    json!({"workerAcknowledged":worker}),
                    CONTROL_DEADLINE,
                )
                .ok()
        } else {
            Some(json!({"confirmed":true}))
        };
        let mut result = json!({"confirmed":self.prior_worker.is_none() && worker && host_return.as_ref().is_some_and(|reply|reply["confirmed"] == true)});
        if let Some(resources) = resources {
            match resources {
                Ok(summary) => result["resources"] = summary,
                Err(_) => result["reportUnavailable"] = json!(true),
            }
        }
        if let Some(returned) = self
            .display
            .as_mut()
            .and_then(|display| display.close(broker))
            .or_else(|| stopped.and_then(|reply| reply["displayReturned"].as_bool()))
            .or_else(|| host_return.and_then(|reply| reply["displayReturned"].as_bool()))
        {
            result["displayReturned"] = json!(returned);
        }
        if result["confirmed"] != true || result["displayReturned"] == false {
            let reason = if result["confirmed"] != true {
                "stop_unknown"
            } else {
                "display_return_unconfirmed"
            };
            if let Some(reports) = &self.reports {
                let failure = json!({"status":"error","reason":reason});
                match reports.record("desktop.close", "cleanup", None, &failure) {
                    Ok(Some(event)) => {
                        result["eventId"] = event["eventId"].clone();
                        result["_event"] = event;
                    }
                    Ok(None) => {}
                    Err(_) => result["reportUnavailable"] = json!(true),
                }
            }
        }
        self.closed = Some(result.clone());
        result
    }

    fn check_resources(
        &mut self,
        broker: &mut Broker<impl Write>,
        stage: &str,
    ) -> Result<Value, &'static str> {
        if !matches!(stage, "finish" | "before_batch" | "pressure" | "verify") {
            return Err("invalid_stage");
        }
        let resources = self.resources.as_ref().ok_or("resources_unavailable")?;
        let pids = resources.pids()?;
        if self.hello.is_none() {
            return Err("inspect_first");
        }
        self.check(broker)?;
        let mut snapshot = Value::Null;
        if !pids.is_empty()
            && self
                .hello
                .as_ref()
                .is_some_and(|hello| hello["capabilities"]["resources"] == true)
        {
            self.check_display(broker)?;
            snapshot = self.exchange(broker, "resources", json!({"pids":pids}))?;
            self.check_display(broker)?;
        }
        self.check(broker)?;
        let unresolved = self
            .journal
            .as_ref()
            .is_none_or(|journal| journal.pending().unwrap_or(true));
        self.resources
            .as_ref()
            .ok_or("resources_unavailable")?
            .check(&snapshot, stage, unresolved)
    }

    fn handle(
        &mut self,
        broker: &mut Broker<impl Write>,
        request: Request,
    ) -> Result<Value, &'static str> {
        match request.name.as_str() {
            "open" if self.setup.is_none() => {
                let mut setup: Setup =
                    serde_json::from_value(request.args).map_err(|_| "invalid_binding")?;
                if !setup.binding.valid()
                    || !setup.release.valid()
                    || !matches!(setup.platform.as_str(), "windows" | "linux" | "macos")
                    || setup.display.is_some() && setup.platform != "windows"
                    || setup.linux_virtual.is_some() && setup.platform != "linux"
                    || setup
                        .package
                        .as_ref()
                        .is_some_and(|package| !package.valid())
                {
                    return Err("invalid_binding");
                }
                if setup.platform != "windows" {
                    if let Some(path) = &setup.posix_policy_file {
                        let policy = posix_policy::load(path, &setup.binding, &setup.platform)?;
                        setup.posix_login = policy.login;
                        setup.linux_reconnect = policy.allow_reconnect;
                        setup.mac_reconnect = policy.allow_reconnect;
                        setup.allow_win_rects = policy.allow_win_rects;
                        if setup.linux_virtual.is_none() {
                            setup.linux_virtual = policy.virtual_desktop;
                        }
                        if setup.mode == Mode::Control && setup.apps.is_empty() {
                            setup.apps = policy.apps;
                        }
                    }
                }
                if let Some(policy) = &setup.linux_virtual {
                    policy.validate(setup.mode)?;
                }
                if !setup.apps.is_empty()
                    && (setup.platform == "windows" || setup.mode != Mode::Control)
                {
                    return Err("launch_not_authorized");
                }
                cu_core::posix_apps::validate(&setup.apps)?;
                if setup.mode != Mode::View && setup.release.profile != "business" {
                    return Err("read_only_candidate");
                }
                let journal = if setup.platform == "windows" {
                    Journal::new(&self.root, setup.binding.clone())
                } else {
                    Journal::for_posix(&self.root, setup.binding.clone())
                };
                self.journal = Some(journal.map_err(|error| error.reason())?);
                self.reports = Some(Reports::new(&self.root, &setup.binding));
                if setup.allow_processes && setup.mode != Mode::View {
                    let resources = Resources::new(&self.root, &setup.binding);
                    if resources
                        .import_posix(&self.root, &setup.binding, &setup.platform)
                        .is_err()
                    {
                        eprintln!("resource_migration_unavailable");
                    }
                    self.resources = Some(resources);
                }
                self.display = setup.display.map(display::Display::new);
                let mode = setup.mode;
                self.setup = Some(setup);
                Ok(json!({"status":"open","access":mode}))
            }
            "status" => {
                if self.check(broker).is_err() {
                    return Ok(refused("binding_changed"));
                }
                let mut result = json!({"status":"observed","state":"unverified","access":"view"});
                if let Some(hello) = &self.hello {
                    result = hello.clone();
                    result["status"] = json!("observed");
                    result["state"] = json!(if self.closed.is_some() {
                        "closed"
                    } else {
                        "connected"
                    });
                    result["access"] = json!("view");
                    result["transport"] = json!(if self.command.is_some() { "cli" } else { "rpc" });
                }
                if let Some(setup) = &self.setup {
                    result["access"] = json!(setup.mode);
                }
                if let Some(reason) = self.interrupted {
                    result["state"] = json!("interrupted");
                    result["reason"] = json!(reason);
                }
                if let Some(deployment) = &self.deployment {
                    result["deployment"] = deployment.clone();
                }
                result["displayStarted"] =
                    json!(self.display.as_ref().is_some_and(display::Display::started));
                result["newLogin"] = json!(self
                    .display
                    .as_ref()
                    .is_some_and(display::Display::new_login));
                if let Some(last) = &self.last_operation {
                    result["lastOperation"] = last.clone();
                }
                Ok(envelope(result))
            }
            "cliOpen" => self.open_cli(broker, &request.args),
            "cli" => self.call_cli(broker, request.args),
            "inspect" | "run" | "reopen" if self.cli.is_some() => Ok(refused("cli_already_bound")),
            "inspect" => self.inspect(broker, request.args),
            "run" => self.run_write(broker, request.args),
            "reopen" => self.reopen(broker, request.args),
            "verifyReopenedText" => self
                .verify_reopened(broker, request.args)
                .or_else(|_| Ok(json!({"verified":false}))),
            "events" => {
                self.check_binding(broker)?;
                let rows = self
                    .reports
                    .as_ref()
                    .ok_or("invalid_binding")?
                    .list(&request.args)?;
                self.check_binding(broker)?;
                Ok(rows)
            }
            "report" => {
                self.check_binding(broker)?;
                let event = self
                    .reports
                    .as_ref()
                    .ok_or("invalid_binding")?
                    .report(&request.args)?;
                self.check_binding(broker)?;
                Ok(json!({"eventId":event["eventId"],"_event":event}))
            }
            "registerProcess" | "retainProcess" => {
                self.check(broker)?;
                let resources = self.resources.as_ref().ok_or("registration_unavailable")?;
                if request.name == "registerProcess" {
                    resources.register(&request.args)
                } else {
                    resources.retain(&request.args)
                }
            }
            "resources" => self.check_resources(
                broker,
                request.args["stage"].as_str().ok_or("invalid_stage")?,
            ),
            "macSetup" => {
                self.check_binding(broker)?;
                let setup = self.setup.as_ref().ok_or("invalid_binding")?;
                if setup.platform != "macos" || !setup.allow_mac_setup {
                    return Err("guide_not_authorized");
                }
                let package = setup.package.as_ref().ok_or("deployment_asset_missing")?;
                match request.args["action"].as_str() {
                    Some("status") => {
                        deploy::mac_setup_status(broker, &setup.release.build_id, package)
                    }
                    Some("start") if self.remote_started && self.closed.is_none() => {
                        Err("desktop_busy")
                    }
                    Some("start") => {
                        let prepared = deploy::prepare(
                            broker,
                            &self.root,
                            &setup.binding,
                            &setup.release.build_id,
                            package,
                            "macos",
                        )?;
                        deploy::start_mac_setup(broker, &prepared)
                    }
                    _ => Err("invalid_action"),
                }
            }
            "resumeReceipt" => {
                let id = required_id(&request.args["operationId"])?;
                self.check(broker)?;
                let journal = self.journal.as_ref().ok_or("invalid_binding")?;
                let last = journal
                    .lookup(id, Kind::Run)
                    .ok()
                    .flatten()
                    .map(|row| self.checked_receipt(envelope(row), id))
                    .unwrap_or_else(|| unknown(id, "receipt_unconfirmed"));
                let ready = last["result"]["status"] == "verified"
                    && last["result"]["dispatch"] == "sent"
                    && journal.current(id).unwrap_or(false)
                    && self.interrupted.is_none();
                self.check(broker)?;
                Ok(json!({"last":last,"next":if ready {"inspect"}else{"verify_only"}}))
            }
            "retirementStatus" if self.setup.is_none() => {
                let binding: Binding = serde_json::from_value(request.args["binding"].clone())
                    .map_err(|_| "invalid_binding")?;
                let journal = if request.args["platform"] == "windows" {
                    Journal::new(&self.root, binding.clone())
                } else {
                    Journal::for_posix(&self.root, binding.clone())
                }
                .map_err(|e| e.reason())?;
                let reason = if journal.pending().map_err(|e| e.reason())? {
                    Some("pending_receipt")
                } else if deploy::pending(&self.root, &binding)? {
                    Some("deployment_pending")
                } else {
                    None
                };
                Ok(json!({"ready":reason.is_none(),"reason":reason}))
            }
            "receipt" => {
                let id = request.args["operationId"]
                    .as_str()
                    .ok_or("invalid_operation_id")?;
                self.receipt(broker, id)
            }
            "reconcile" => self.reconcile(broker, required_id(&request.args["operationId"])?),
            "resolveUncertain" => self.resolve_uncertain(
                broker,
                required_id(&request.args["operationId"])?,
                &request.args["proof"],
            ),
            "close" => Ok(self.close(broker)),
            "retire" => {
                let result = self.close(broker);
                let pending = self.journal.as_ref().map(Journal::pending).transpose();
                let deployment = self
                    .setup
                    .as_ref()
                    .map(|setup| deploy::pending(&self.root, &setup.binding))
                    .transpose();
                let reason = if result["confirmed"] != true {
                    Some("stop_unknown")
                } else if result["displayReturned"] == false {
                    Some("display_return_unconfirmed")
                } else {
                    match (pending, deployment) {
                        (Ok(Some(true)), _) => Some("pending_receipt"),
                        (Err(_), _) => Some("receipt_unavailable"),
                        (_, Ok(Some(true))) => Some("deployment_pending"),
                        (_, Err(reason)) => Some(reason),
                        _ => None,
                    }
                };
                Ok(json!({"ready":reason.is_none(),"reason":reason,"receipts":[result]}))
            }
            _ => Err("unsupported_operation"),
        }
    }

    fn record_report(&self, name: &str, args: &Value, reply: &mut Value) {
        if name == "inspect" && reply["status"] != "ok" && reply["phase"].is_null() {
            let reason = reply["reason"].as_str().unwrap_or_default();
            reply["phase"] = json!(if reason.starts_with("deployment")
                || reason.starts_with("powershell")
            {
                "install"
            } else if reason.starts_with("desktop_session")
                || reason.starts_with("display_")
                || reason.starts_with("desktop_rdp")
            {
                "display"
            } else if reason.contains("ssh") || reason.starts_with("host_callback") {
                "ssh"
            } else if reason == "release_mismatch" {
                "handshake"
            } else {
                "inspect"
            });
        }
        let Some(reports) = &self.reports else { return };
        let (tool, phase, operation) = match name {
            "inspect" => (
                "desktop.inspect",
                if args["requestControl"] == true || args["request_control"] == true {
                    "control"
                } else {
                    "inspect"
                },
                None,
            ),
            "run" => (
                "desktop.run",
                if reply["reason"] == "save_unconfirmed" {
                    "verification"
                } else {
                    "dispatch"
                },
                args["operationId"].as_str(),
            ),
            "reopen" if reply["status"] != "ok" => ("desktop.reopen", "reopen", None),
            _ => return,
        };
        if reply.get("phase").is_none() {
            reply["phase"] = json!(phase);
        }
        match reports.record(tool, phase, operation, reply) {
            Ok(Some(event)) => {
                reply["result"]["eventId"] = event["eventId"].clone();
                if reply["status"] != "ok" {
                    reply["_event"] = event;
                }
            }
            Ok(None) => {}
            Err(_) => reply["result"]["reportUnavailable"] = json!(true),
        }
    }

    fn pressure_reminder(&mut self, broker: &mut Broker<impl Write>, reply: &mut Value) {
        if self.resources.is_some()
            && self.hello.is_some()
            && self.closed.is_none()
            && self.last_resource_check.elapsed() >= Duration::from_secs(30)
        {
            self.last_resource_check = Instant::now();
            match self.check_resources(broker, "pressure") {
                Ok(summary) if summary.get("reminder").is_some() => {
                    reply["result"]["reminder"] = summary["reminder"].clone();
                    reply["_resources"] = summary;
                }
                Ok(_) => {}
                Err(_) => reply["result"]["resourceWarning"] = json!("probe_unavailable"),
            }
        }
    }

    fn heartbeat(&mut self, broker: &mut Broker<impl Write>) -> Result<(), &'static str> {
        self.check_display(broker)?;
        if self.command.is_some() {
            self.exchange(broker, "ping", json!({})).map(|_| ())
        } else if broker.host("device.ping", json!({}), CONTROL_DEADLINE)? == true {
            Ok(())
        } else {
            Err("transport_closed")
        }
    }
}

fn unknown(id: &str, reason: &str) -> Value {
    envelope(json!({"operationId":id,"status":"effect_unknown",
        "dispatch":"unknown","reason":reason,"canReplay":false}))
}

fn required_id(value: &Value) -> Result<&str, &'static str> {
    value
        .as_str()
        .filter(|id| cu_core::protocol::identifier(id))
        .ok_or("invalid_operation_id")
}

fn write_result(result: &Value, id: &str) -> bool {
    result["operationId"] == id
        && matches!(
            (result["status"].as_str(), result["dispatch"].as_str()),
            (Some("verified" | "delivered"), Some("sent"))
                | (Some("refused"), Some("not_sent"))
                | (Some("effect_unknown"), Some("sent" | "unknown"))
        )
}

fn checked_save_reply(
    result: Value,
    id: &str,
    target: Option<&SaveTarget>,
    windows: bool,
) -> Value {
    if result["dispatch"] != "sent" || result["status"] == "effect_unknown" {
        return result;
    }
    let observed_dialog = result["effect"] == "dialog_requested"
        && result["progress"] == "save_dialog"
        && result["dialogWindowId"]
            .as_str()
            .is_some_and(cu_core::protocol::identifier);
    let observed_disk = result["status"] == "verified"
        && (result["progress"] == "waiting_reopen" || !windows && result["progress"] == "reopened")
        && serde_json::from_value::<FileEvidence>(result["fileEvidence"].clone()).is_ok_and(
            |proof| {
                (if windows {
                    proof.valid()
                } else {
                    proof.content_verified()
                }) && result["effect"] == proof.effect()
                    && target.is_none_or(|spec| {
                        spec.assess(None, proof.snapshot.clone()).as_ref() == Some(&proof)
                    })
            },
        );
    if observed_dialog || observed_disk {
        result
    } else {
        json!({"operationId":id,"status":"effect_unknown","dispatch":"sent","reason":"save_unconfirmed",
            "progress":"verify_only","canReplay":false})
    }
}

fn run(root: &Path) -> io::Result<()> {
    let mut provider = Provider::new(root);
    let mut broker = Broker::new(io::stdin(), io::stdout().lock());
    loop {
        let request = match broker.next() {
            Event::Command(request) => request,
            Event::Idle if provider.hello.is_some() && provider.closed.is_none() => {
                broker.during_idle_check(|broker| {
                    if let Err(reason) = provider.heartbeat(broker) {
                        provider.control_view = None;
                        provider.frame = None;
                        provider.selected = None;
                        provider.foreground_offer = None;
                        if reason == "binding_changed"
                            || provider
                                .display
                                .as_ref()
                                .is_some_and(display::Display::lost)
                            || provider.interrupted.is_some()
                            || broker.cancelled()
                        {
                            provider.close(broker);
                        } else {
                            provider.interrupted = Some(reason);
                        }
                    }
                });
                continue;
            }
            Event::Idle => continue,
            Event::Cancelled => {
                provider.close(&mut broker);
                continue;
            }
            Event::Disconnected => break,
        };
        let id = request.id;
        let action = request.name.clone();
        // Only report metadata is retained after handle consumes the request.
        let report_args = match action.as_str() {
            "run" => json!({"operationId":request.args["operationId"].as_str()}),
            "inspect" => json!({"requestControl":
                request.args["requestControl"] == true || request.args["request_control"] == true}),
            _ => Value::Null,
        };
        let result = provider.handle(&mut broker, request).or_else(|reason| {
            if matches!(action.as_str(), "inspect" | "receipt" | "run" | "reopen") {
                Ok(refused(reason))
            } else {
                Err(reason)
            }
        });
        let response = match result {
            Ok(mut result) => {
                if matches!(action.as_str(), "inspect" | "run" | "reopen") {
                    provider.pressure_reminder(&mut broker, &mut result);
                }
                provider.record_report(&action, &report_args, &mut result);
                json!({"id":id,"result":result})
            }
            Err(reason) => json!({"id":id,"error":reason}),
        };
        broker.send(&response)?;
        if action == "retire" {
            break;
        }
    }
    if provider.remote_started && provider.closed.is_none() {
        return Err(io::Error::other("stop_unknown"));
    }
    Ok(())
}

fn main() {
    let args: Vec<_> = std::env::args_os().skip(1).collect();
    if args.as_slice() == ["--version"] {
        println!("{ASSISTANT_VERSION}");
        return;
    }
    #[cfg(target_os = "linux")]
    if args.as_slice() == ["--rdp-stdio"] {
        if rdp::run().is_err() {
            eprintln!("display_unavailable");
            std::process::exit(1);
        }
        return;
    }
    let [mode, root] = args.as_slice() else {
        eprintln!("usage: cu-provider --stdio RECEIPT_ROOT");
        std::process::exit(2);
    };
    let root = Path::new(root);
    if mode == "--report-stdio" && root.is_absolute() {
        if reports::serve_host(root).is_err() {
            eprintln!("report_unavailable");
            std::process::exit(1);
        }
        return;
    }
    if mode != "--stdio" || !root.is_absolute() {
        eprintln!("invalid_provider_arguments");
        std::process::exit(2);
    }
    if run(root).is_err() {
        eprintln!("provider_transport_failed");
        std::process::exit(1);
    }
}
