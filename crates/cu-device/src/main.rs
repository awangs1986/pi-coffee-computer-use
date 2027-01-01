mod desktop;
#[cfg(any(windows, unix))]
mod document;
mod driver;
#[cfg(target_os = "linux")]
mod linux;
#[cfg(target_os = "linux")]
mod linux_seat;
#[cfg(target_os = "linux")]
mod linux_virtual;
#[cfg(target_os = "linux")]
mod linux_wayland;
#[cfg(target_os = "macos")]
mod mac;
#[cfg(target_os = "macos")]
mod mac_driver;
#[cfg(target_os = "macos")]
mod mac_guide;
mod picture;
mod platform;
#[cfg(unix)]
mod posix_launch;
#[cfg(unix)]
mod posix_processes;
#[cfg(unix)]
mod posix_receipt;
#[cfg(unix)]
mod posix_writer;
#[cfg(windows)]
mod processes;
#[cfg(windows)]
mod relay;
#[cfg(any(target_os = "linux", target_os = "macos"))]
mod system_command;
#[cfg(windows)]
mod windows_document;
mod work;

use cu_core::frame::{read_frame, write_frame, REQUEST_LIMIT, RESPONSE_LIMIT};
#[cfg(target_os = "linux")]
use cu_core::linux_policy::{Display as LinuxDisplay, VirtualPolicy};
use cu_core::protocol::{
    Binding, Mode, Reply, Request, ASSISTANT_VERSION, CUA_VERSION, PROTOCOL_VERSION,
};
use desktop::{nonce, Desktop};
use driver::Driver;
use platform::Seat;
use serde::Deserialize;
use serde_json::{json, Value};
use std::io::{self, BufReader, Read, Write};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{mpsc, Arc};
use std::time::Duration;
use work::Work;

const PROFILE: &str = if cfg!(feature = "business") {
    "business"
} else {
    "read"
};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Open {
    mode: Mode,
    binding: Binding,
    expected_instance: Option<String>,
    #[cfg(windows)]
    previous_worker: Option<String>,
    #[cfg(windows)]
    #[serde(default)]
    allow_launch: bool,
    #[cfg(windows)]
    document_executable: Option<String>,
    #[cfg(any(target_os = "linux", target_os = "macos"))]
    #[serde(default)]
    allow_reconnect: bool,
    #[cfg(target_os = "linux")]
    virtual_desktop: Option<VirtualPolicy>,
    #[cfg(target_os = "linux")]
    #[serde(default)]
    allow_win_rects: bool,
    #[cfg(unix)]
    #[serde(default)]
    apps: cu_core::posix_apps::Apps,
    #[cfg(unix)]
    #[serde(default)]
    posix_login: cu_core::posix_apps::LoginConstraint,
}

#[cfg(unix)]
impl Open {
    fn expected_login(&self) -> Result<Option<&str>, &'static str> {
        let pinned = self.posix_login.expected_instance.as_deref();
        let expected = self.expected_instance.as_deref();
        if pinned
            .zip(expected)
            .is_some_and(|(pinned, expected)| pinned != expected)
        {
            return Err("login_changed");
        }
        Ok(expected.or(pinned))
    }
}

fn is_hash(value: &str) -> bool {
    value.len() == 64 && value.bytes().all(|byte| byte.is_ascii_hexdigit())
}

fn serve(
    input: impl Read + Send + 'static,
    mut output: impl Write,
    _instance: &str,
    build_id: &str,
    profile: &str,
) -> io::Result<()> {
    let (messages, receive) = mpsc::sync_channel(1);
    let alive = Arc::new(AtomicBool::new(true));
    let connection_alive = alive.clone();
    std::thread::spawn(move || {
        let mut input = BufReader::new(input);
        let mut bytes = Vec::new();
        while let Ok(true) = read_frame(&mut input, &mut bytes, REQUEST_LIMIT) {
            let Ok(request) = serde_json::from_slice::<Request>(&bytes) else {
                break;
            };
            if request.name == "cancel" && request.id.is_none() && request.args == json!({}) {
                connection_alive.store(false, Ordering::Release);
                continue;
            }
            if request.name == "close" {
                connection_alive.store(false, Ordering::Release);
            }
            if !request.valid() || messages.send(request).is_err() {
                break;
            }
        }
        connection_alive.store(false, Ordering::Release);
    });
    let mut worker = Worker::new(_instance, build_id, profile, alive);
    while let Ok(request) = receive.recv_timeout(Duration::from_secs(30)) {
        let closing = request.name == "close";
        let Some(response) = worker.receive(request) else {
            continue;
        };
        if let Err(error) = write_frame(&mut output, &response, RESPONSE_LIMIT) {
            if worker.stop() {
                #[cfg(windows)]
                worker.record_disconnection();
            }
            return Err(error);
        }
        if closing {
            return Ok(());
        }
    }
    if worker.stop() {
        #[cfg(windows)]
        worker.record_disconnection();
        Ok(())
    } else {
        Err(io::Error::other("stop_unknown"))
    }
}

struct Worker<'a> {
    _instance: &'a str,
    build_id: &'a str,
    profile: &'a str,
    alive: Arc<AtomicBool>,
    desktop: Option<Desktop>,
    work: Option<Work>,
    #[cfg(target_os = "linux")]
    linux_lease: Option<(linux::Seat, linux_seat::ManagedSeat)>,
    #[cfg(target_os = "linux")]
    virtual_lease: Option<linux_virtual::Lease>,
    #[cfg(windows)]
    disconnect_record: Option<PathBuf>,
    #[cfg(any(windows, test))]
    previous_stop: Option<PathBuf>,
    display_returned: Option<bool>,
}

impl<'a> Worker<'a> {
    fn new(instance: &'a str, build_id: &'a str, profile: &'a str, alive: Arc<AtomicBool>) -> Self {
        Self {
            _instance: instance,
            build_id,
            profile,
            alive,
            work: None,
            desktop: None,
            #[cfg(target_os = "linux")]
            linux_lease: None,
            #[cfg(target_os = "linux")]
            virtual_lease: None,
            #[cfg(windows)]
            disconnect_record: None,
            #[cfg(any(windows, test))]
            previous_stop: None,
            display_returned: None,
        }
    }

    // Only an acknowledged driver shutdown and released writer create this
    // witness. A broken pipe, SSH exit or timeout alone can never create it.
    #[cfg(windows)]
    fn record_disconnection(&self) {
        if let Some(path) = &self.disconnect_record {
            let _ = std::fs::create_dir_all(path.parent().unwrap());
            if let Ok(mut f) = std::fs::OpenOptions::new()
                .create_new(true)
                .write(true)
                .open(path)
            {
                let _ = f.write_all(b"stopped").and_then(|_| f.sync_all());
            }
        }
    }

    #[cfg(windows)]
    fn stop_path(&self, binding: &Binding, id: &str) -> Result<PathBuf, &'static str> {
        let name = cu_core::journal::digest(
            json!([binding, self._instance, self.build_id, id])
                .to_string()
                .as_bytes(),
        );
        let root = std::env::var_os("LOCALAPPDATA").ok_or("stop_unknown")?;
        Ok(PathBuf::from(root)
            .join("PI-Coffee")
            .join("receipts")
            .join("disconnected")
            .join(name))
    }

    fn stop(&mut self) -> bool {
        self.alive.store(false, Ordering::Release);
        let confirmed = self.desktop.as_mut().is_none_or(Desktop::close);
        if confirmed {
            self.work.take();
            self.desktop.take();
        }
        #[cfg(target_os = "linux")]
        if let Some((seat, lease)) = self.linux_lease.take() {
            let acknowledged = lease.release();
            let observed = seat.released();
            self.display_returned = Some(acknowledged && observed);
        }
        #[cfg(target_os = "linux")]
        if let Some(mut lease) = self.virtual_lease.take() {
            self.display_returned = Some(lease.close());
        }
        confirmed
    }

    #[cfg(target_os = "linux")]
    fn linux_display(&mut self, args: &Open) -> Result<Seat, &'static str> {
        if self.linux_lease.is_some() || self.virtual_lease.is_some() {
            return Err("desktop_busy");
        }
        let policy = args.virtual_desktop.as_ref();
        if let Some(policy) = policy {
            policy.validate(args.mode)?;
        }
        let explicit = policy.is_some_and(|policy| policy.display == LinuxDisplay::Virtual);
        let expected = args.expected_login()?;
        if !explicit {
            match linux::Seat::prepare(
                args.allow_reconnect,
                expected,
                &args.posix_login,
                &self.alive,
            ) {
                Ok((seat, lease)) => {
                    self.linux_lease = lease.map(|lease| (seat.clone(), lease));
                    return Ok(Seat::Original(seat));
                }
                Err("desktop_login_required")
                    if expected.is_none()
                        && !args.posix_login.restricts_virtual_fallback()
                        && policy.is_some_and(|policy| {
                            policy.when_logged_out == Some(LinuxDisplay::Virtual)
                        }) => {}
                Err(reason) => return Err(reason),
            }
        }
        if expected.is_some() || args.posix_login.session_id.is_some() {
            return Err("login_changed");
        }
        let policy = policy.ok_or("virtual_not_authorized")?;
        let (seat, lease) = linux_virtual::open(policy, &args.apps, &self.alive, &driver_path()?)?;
        self.virtual_lease = Some(lease);
        Ok(Seat::Virtual(seat))
    }

    fn attach_desktop(&mut self, desktop: Desktop) -> Result<(), &'static str> {
        #[cfg(target_os = "linux")]
        let desktop = match &self.linux_lease {
            Some((_, lease)) => desktop.watch_seat(lease)?,
            None => desktop,
        };
        self.desktop = Some(desktop);
        Ok(())
    }

    fn receive(&mut self, request: Request) -> Option<Reply> {
        // The only valid notification is a heartbeat. It must still check
        // the lease, but its internal zero id must never reach the wire.
        let id = request.id;
        let reply = self.dispatch(id.unwrap_or_default(), request);
        id.map(|_| reply)
    }

    fn dispatch(&mut self, id: u64, request: Request) -> Reply {
        // A subsequent request on this ordered channel proves that the
        // Provider accepted the new hello. A close can also mean hello failed.
        #[cfg(any(windows, test))]
        if id > 1
            && matches!(request.name.as_str(), "inspect" | "receipt" | "ping")
            && self.alive.load(Ordering::Acquire)
        {
            if let Some(path) = &self.previous_stop {
                if path
                    .symlink_metadata()
                    .is_ok_and(|m| m.is_file() && m.len() == 7)
                    && std::fs::read(path).is_ok_and(|bytes| bytes == b"stopped")
                    && std::fs::remove_file(path).is_ok()
                {
                    self.previous_stop = None;
                }
            }
        }
        let mut no_worker = false;
        let omit_launch = matches!(request.name.as_str(), "receipt" | "settleReceipt")
            && request.args["includeLaunch"] != true;
        let result = match request.name.as_str() {
            "open" if self.desktop.is_none() => {
                let result = (|| {
                    if !self.alive.load(Ordering::Acquire) {
                        no_worker = true;
                        return Err("desktop_session_cancelled");
                    }
                    let args: Open =
                        serde_json::from_value(request.args).map_err(|_| "invalid_binding")?;
                    if !args.binding.valid() {
                        return Err("invalid_binding");
                    }
                    let writable = args.mode != Mode::View;
                    if writable && self.profile != "business" {
                        return Err("read_only_candidate");
                    }
                    #[cfg(unix)]
                    {
                        if args.mode != Mode::Control && !args.apps.is_empty() {
                            return Err("launch_not_authorized");
                        }
                        cu_core::posix_apps::validate(&args.apps)?;
                    }
                    #[cfg(windows)]
                    if let Some(previous) = &args.previous_worker {
                        let stop = self.stop_path(&args.binding, previous)?;
                        let until = std::time::Instant::now() + Duration::from_secs(5);
                        while std::fs::read(&stop).ok().as_deref() != Some(&b"stopped"[..]) {
                            if !self.alive.load(Ordering::Acquire)
                                || std::time::Instant::now() >= until
                            {
                                return Err("stop_unknown");
                            }
                            std::thread::sleep(Duration::from_millis(100));
                        }
                    }
                    #[cfg(windows)]
                    let seat = Seat::open()?;
                    #[cfg(target_os = "linux")]
                    let seat = self.linux_display(&args).map_err(|reason| {
                        if matches!(
                            reason,
                            "desktop_resume_unconfirmed" | "display_return_unconfirmed"
                        ) {
                            self.display_returned = Some(false);
                        }
                        reason
                    })?;
                    #[cfg(target_os = "macos")]
                    let seat = {
                        if args
                            .posix_login
                            .seat
                            .as_deref()
                            .is_some_and(|seat| seat != "console")
                        {
                            return Err("desktop_session_changed");
                        }
                        Seat::wait_for_login(
                            &self.alive,
                            args.expected_login()?,
                            args.posix_login.session_id.as_deref(),
                            args.allow_reconnect
                                .then_some(args.posix_login.mac_resume_timeout_ms.unwrap_or(12000)),
                        )
                        .map_err(|reason| {
                            no_worker = true;
                            if reason == "binding_changed" {
                                "desktop_session_cancelled"
                            } else {
                                reason
                            }
                        })?
                    };
                    #[cfg(target_os = "linux")]
                    let actual_instance = seat.instance()?;
                    #[cfg(target_os = "macos")]
                    let actual_instance = seat.instance().to_owned();
                    #[cfg(not(any(target_os = "linux", target_os = "macos")))]
                    let actual_instance = self._instance.to_owned();
                    if args
                        .expected_instance
                        .is_some_and(|expected| expected != actual_instance)
                    {
                        return Err("login_changed");
                    }
                    #[cfg(target_os = "macos")]
                    let driver = Driver::open_mac(&driver_path()?, &seat, &self.alive)?;
                    #[cfg(not(target_os = "macos"))]
                    let driver_path = driver_path()?;
                    #[cfg(target_os = "linux")]
                    let (capture_helper, original_gnome) = match &seat {
                        Seat::Original(seat) => linux_wayland::prepare_original_gnome(
                            seat,
                            &driver_path,
                            args.allow_win_rects,
                            &self.alive,
                        ),
                        Seat::Virtual(_) => (None, None),
                    };
                    #[cfg(not(target_os = "macos"))]
                    let driver = Driver::open(&driver_path, seat.driver_environment())?;
                    if writable && !driver.supports_set() {
                        return Err("incomplete_driver");
                    }
                    if !seat.current() {
                        return Err("desktop_session_changed");
                    }
                    if self.profile == "business" {
                        let work = Work::new(&args.binding, &actual_instance)?;
                        #[cfg(windows)]
                        let work = {
                            let mut work = work;
                            work.set_launch_policy(
                                args.mode == Mode::Control && args.allow_launch,
                                args.document_executable,
                            );
                            work
                        };
                        #[cfg(unix)]
                        let work = work.with_posix_apps(args.apps);
                        self.work = Some(work);
                    }
                    let worker = nonce("worker-")?;
                    #[cfg(windows)]
                    {
                        self.disconnect_record = Some(self.stop_path(&args.binding, &worker)?);
                    }
                    let foreground = args.mode == Mode::Control && driver.supports_click();
                    #[cfg(target_os = "linux")]
                    let (display, startup) = match &seat {
                        Seat::Virtual(seat) => (
                            json!({"kind":"virtual","desktop":seat.desktop().name()}),
                            seat.startup_receipts(),
                        ),
                        Seat::Original(_) => {
                            let mut display = json!({"kind":"original"});
                            if let Some(state) = capture_helper {
                                display["captureHelper"] = json!(state);
                            }
                            (display, Vec::new())
                        }
                    };
                    let desktop = Desktop::new(seat, driver, args.mode, self.alive.clone());
                    #[cfg(target_os = "linux")]
                    let desktop = desktop.with_original_gnome(original_gnome);
                    #[cfg(target_os = "macos")]
                    let desktop = desktop.allow_mac_reconnect(
                        args.allow_reconnect,
                        args.posix_login.mac_resume_timeout_ms.unwrap_or(12000),
                    );
                    self.attach_desktop(desktop)?;
                    let info = json!({
                        "platform":if cfg!(windows) {"windows"} else {std::env::consts::OS},
                        "profile":self.profile,"buildId":self.build_id,"assistantVersion":ASSISTANT_VERSION,
                        "driverVersion":CUA_VERSION,"executor":"cua","instance":actual_instance,"workerId":worker,
                        "scheduler":{"engine":"rust","version":ASSISTANT_VERSION,"protocol":PROTOCOL_VERSION},
                        "capabilities":{
                            "windows":true,"controls":true,"capture":{"cua":true,"wgc":false},
                            "input":{"background":writable,"foreground":foreground},"stop":true,
                            "resources":writable
                        }
                    });
                    #[cfg(windows)]
                    let info = {
                        let mut info = info;
                        if let Some(previous) = args.previous_worker {
                            self.previous_stop = Some(self.stop_path(&args.binding, &previous)?);
                            info["stoppedWorker"] = json!(previous);
                        }
                        info["capabilities"]["reopen"] =
                            json!(self.work.as_ref().is_some_and(Work::can_reopen));
                        info
                    };
                    #[cfg(target_os = "linux")]
                    let info = {
                        let mut info = info;
                        info["desktopSession"] = display;
                        if !startup.is_empty() {
                            info["_launches"] = json!(startup);
                        }
                        info
                    };
                    Ok(info)
                })();
                result
            }
            "inspect" => self
                .desktop
                .as_mut()
                .ok_or("inspect_first")
                .and_then(|desktop| {
                    #[cfg(target_os = "linux")]
                    desktop.check_lease()?;
                    let result = if let Some(work) = self.work.as_mut() {
                        work.inspect(desktop, request.args)?
                    } else {
                        desktop.inspect(request.args)?
                    };
                    if result["access"] == "control" {
                        let lease = self
                            .work
                            .as_mut()
                            .ok_or("view_only")
                            .and_then(Work::acquire_control);
                        if let Err(reason) = lease {
                            desktop.invalidate_control();
                            return Err(reason);
                        }
                    }
                    Ok(result)
                })
                .or_else(|reason| {
                    Ok::<Value, &str>(
                        json!({"status":"refused","reason":reason,"dispatch":"not_sent"}),
                    )
                }),
            "run" => Ok(match (self.work.as_mut(), self.desktop.as_mut()) {
                (Some(work), Some(desktop)) => work.run(desktop, request.args),
                _ => json!({"status":"refused","reason":"view_only","dispatch":"not_sent"}),
            }),
            "receipt" => self
                .work
                .as_ref()
                .filter(|_| self.desktop.as_ref().is_some_and(Desktop::session_current))
                .ok_or("receipt_unavailable")
                .and_then(|work| {
                    let id = request.args["operationId"]
                        .as_str()
                        .ok_or("invalid_operation_id")?;
                    Ok(work.receipt(id, request.args["reopen"] == true))
                }),
            "settleReceipt" => (|| {
                let desktop = self.desktop.as_mut().ok_or("binding_changed")?;
                self.work
                    .as_mut()
                    .ok_or("receipt_unavailable")?
                    .settle_receipt(desktop, request.args)
            })(),
            "resolveUncertain" => (|| {
                #[cfg(windows)]
                if request.args["outcome"] != "verified" {
                    return Err("invalid_attestation");
                }
                if !self.desktop.as_ref().is_some_and(Desktop::session_current) {
                    return Err("binding_changed");
                }
                self.work
                    .as_mut()
                    .ok_or("receipt_unavailable")?
                    .resolve_uncertain(
                        request.args["operationId"]
                            .as_str()
                            .ok_or("invalid_operation_id")?,
                        request.args["outcome"]
                            .as_str()
                            .ok_or("invalid_attestation")?,
                        request.args["attestation"]
                            .as_str()
                            .ok_or("invalid_attestation")?,
                    )
            })(),
            #[cfg(windows)]
            "reopen" => Ok(match (self.work.as_mut(), self.desktop.as_mut()) {
                (Some(work), Some(desktop)) => work.reopen(desktop, request.args),
                _ => json!({"status":"refused","reason":"view_only","dispatch":"not_sent"}),
            }),
            "verifyReopenedText" => Ok(
                json!({"verified":match (self.work.as_ref(), self.desktop.as_mut()) {
                    (Some(work),Some(desktop)) => work.verify_reopened(desktop,request.args).unwrap_or(false),
                    _ => false,
                }}),
            ),
            #[cfg(windows)]
            "resources" => self
                .work
                .as_ref()
                .and(self.desktop.as_ref())
                .ok_or("resources_unavailable")
                .and_then(|desktop| desktop.resources(&request.args)),
            #[cfg(unix)]
            "resources" => self
                .work
                .as_ref()
                .filter(|_| self.desktop.as_ref().is_some_and(Desktop::session_current))
                .ok_or("resources_unavailable")
                .and_then(|work| work.resources(&request.args["pids"])),
            "ping" => Ok(json!({})),
            "close" => {
                let mut result = json!({"confirmed":self.stop()});
                if let Some(returned) = self.display_returned {
                    result["displayReturned"] = json!(returned);
                }
                Ok(result)
            }
            _ => Err("unsupported_operation"),
        };
        #[cfg(target_os = "linux")]
        if let Some(desktop) = &mut self.desktop {
            if let Err(reason) = desktop.check_lease() {
                // Do not keep an acquired writer or launch ticket on takeover.
                // Preserve the real dispatch result of a possibly sent write.
                self.alive.store(false, Ordering::Release);
                desktop.invalidate_control();
                if let Some(work) = &mut self.work {
                    work.revoke_control();
                }
                if request.name == "inspect" {
                    return Reply::success(
                        id,
                        json!({"status":"refused","reason":reason,"dispatch":"not_sent"}),
                    );
                }
            }
        }
        match result {
            Ok(mut result) => {
                if omit_launch {
                    if let Some(fields) = result.as_object_mut() {
                        fields.remove("_launch");
                    }
                }
                Reply::success(id, result)
            }
            Err(reason) if no_worker => Reply::Error {
                id,
                error: reason.into(),
                worker_started: Some(false),
            },
            Err(reason) => Reply::error(id, reason),
        }
    }
}

fn driver_path() -> Result<PathBuf, &'static str> {
    let binary = std::env::current_exe().map_err(|_| "driver_unavailable")?;
    let root = binary.parent().ok_or("driver_unavailable")?;
    let driver = root.join("cua").join(if cfg!(windows) {
        "cua-driver.exe"
    } else {
        "cua-driver"
    });
    #[cfg(target_os = "macos")]
    let driver = mac_driver::preferred_driver(driver);
    Ok(driver)
}

fn main() {
    let args: Vec<_> = std::env::args().skip(1).collect();
    if args.as_slice() == ["--version"] {
        println!("{ASSISTANT_VERSION}");
        return;
    }
    if args.as_slice() == ["--profile"] {
        println!("{PROFILE}");
        return;
    }
    #[cfg(unix)]
    if args.as_slice() == ["--receipt-stdio"] && PROFILE == "business" {
        if posix_receipt::serve(io::stdin().lock(), io::stdout().lock()).is_err() {
            eprintln!("receipt_unavailable");
            std::process::exit(1);
        }
        return;
    }
    #[cfg(target_os = "linux")]
    if args.as_slice() == ["--seat-status"] {
        println!("{}", linux::seat_status());
        return;
    }
    #[cfg(target_os = "linux")]
    if let [action, root] = args.as_slice() {
        if action == "--linux-virtual-worker" {
            if let Err(reason) = linux_virtual::supervise(std::path::Path::new(root)) {
                eprintln!("{reason}");
                std::process::exit(1);
            }
            return;
        }
    }
    #[cfg(target_os = "linux")]
    if let [mode, id, seat] = args.as_slice() {
        if mode == "--serve-linux-seat" {
            if linux_seat::serve_original(id, seat).is_err() {
                std::process::exit(1);
            }
            return;
        }
    }
    #[cfg(target_os = "linux")]
    if let [mode, uid, id, seat, seconds] = args.as_slice() {
        if mode == "--serve-linux-seat" {
            if linux_seat::serve(uid, id, seat, seconds).is_err() {
                eprintln!("desktop_service_unavailable");
                std::process::exit(1);
            }
            return;
        }
    }
    #[cfg(target_os = "macos")]
    if args.as_slice() == ["--seat-status"] {
        println!("{}", mac::seat_status());
        return;
    }
    #[cfg(target_os = "macos")]
    if let [action] = args.as_slice() {
        if matches!(action.as_str(), "--mac-setup-status" | "--mac-setup-start") {
            let result = mac_guide::setup(action == "--mac-setup-start")
                .unwrap_or_else(|reason| json!({"state":"unavailable","reason":reason}));
            println!("{result}");
            return;
        }
    }
    #[cfg(target_os = "macos")]
    if let [mode, driver, instance, status] = args.as_slice() {
        if mode == "--mac-guide" {
            if let Err(reason) = mac_guide::run(driver, instance, status) {
                eprintln!("{reason}");
                std::process::exit(1);
            }
            return;
        }
    }
    #[cfg(windows)]
    if matches!(
        args.first().map(String::as_str),
        Some("--relay" | "--worker" | "--once" | "--command-worker" | "--display-state")
    ) {
        if relay::run(&args).is_err() {
            eprintln!("desktop_relay_failed");
            std::process::exit(1);
        }
        return;
    }
    let [mode, instance, build_id] = args.as_slice() else {
        eprintln!("usage: cu-device --stdio INSTANCE BUILD_ID");
        std::process::exit(2);
    };
    if mode != "--stdio" || !is_hash(instance) || !is_hash(build_id) {
        eprintln!("invalid_device_arguments");
        std::process::exit(2);
    }
    if serve(
        io::stdin(),
        io::stdout().lock(),
        instance,
        build_id,
        PROFILE,
    )
    .is_err()
    {
        eprintln!("device_transport_failed");
        std::process::exit(1);
    }
}

#[test]
fn a_stop_witness_is_consumed_only_after_confirmed_handoff() {
    let root = tempfile::tempdir().unwrap();
    let closed = root.path().join("closed");
    let unrelated = root.path().join("another");
    for path in [&closed, &unrelated] {
        std::fs::write(path, b"stopped").unwrap();
    }
    for (name, bytes, remove) in [
        ("close", "stopped", false),
        ("ping", "unconfirmed", false),
        ("ping", "stopped", true),
    ] {
        std::fs::write(&closed, bytes).unwrap();
        let mut worker = Worker::new(
            "instance",
            "build",
            PROFILE,
            Arc::new(AtomicBool::new(true)),
        );
        worker.previous_stop = Some(closed.clone());
        worker.dispatch(
            2,
            Request {
                id: Some(2),
                name: name.into(),
                args: json!({}),
            },
        );
        assert_eq!(!closed.exists(), remove);
        assert_eq!(std::fs::read(&unrelated).unwrap(), b"stopped");
    }
}
