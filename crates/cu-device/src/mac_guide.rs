//! The permission guide probes only its own window through the signed Cua app.
use crate::driver::Driver;
use crate::mac::Seat;
use crate::mac_driver::{Application, Lease};
use crate::picture::validate_window_png;
use serde_json::{json, Value};
use std::fs;
use std::io::Write;
use std::os::unix::fs::MetadataExt;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{mpsc, Arc};
use std::time::{SystemTime, UNIX_EPOCH};

#[path = "mac_guide_ui.rs"]
mod ui;

#[derive(Clone, Copy, PartialEq, Eq)]
enum Phase {
    Checking,
    Locked,
    Accessibility,
    Capture,
    Verify,
    Ready,
    Interrupted,
}

struct Check {
    window: u64,
    refresh: bool,
}

struct ResultState {
    phase: Phase,
    reason: Option<&'static str>,
}

impl ResultState {
    fn phase(phase: Phase) -> Self {
        Self {
            phase,
            reason: None,
        }
    }
}

struct Guide {
    app: PathBuf,
    status: PathBuf,
    instance: String,
    checks: mpsc::Sender<Check>,
    replies: mpsc::Receiver<ResultState>,
    alive: Arc<AtomicBool>,
}

pub fn run(driver: &str, instance: &str, status: &str) -> Result<(), &'static str> {
    let driver = PathBuf::from(driver);
    let status = PathBuf::from(status);
    if !driver.is_absolute()
        || !status.is_absolute()
        || !crate::is_hash(instance)
        || status.file_name().and_then(|name| name.to_str()) != Some("guide-status.json")
    {
        return Err("guide_invalid_arguments");
    }
    let dir = status.parent().ok_or("guide_storage_unavailable")?;
    let owner = fs::symlink_metadata(dir).map_err(|_| "guide_storage_unavailable")?;
    if !owner.is_dir() || owner.uid() != unsafe { libc::getuid() } || owner.mode() & 0o777 != 0o700
    {
        return Err("guide_storage_unavailable");
    }
    let app = Application::checked(&driver)?.bundle;
    let (checks, requests) = mpsc::channel::<Check>();
    let (answers, replies) = mpsc::channel();
    let alive = Arc::new(AtomicBool::new(true));
    let worker_alive = Arc::clone(&alive);
    let original = instance.to_owned();
    let worker = std::thread::spawn(move || {
        let mut lease: Option<Lease> = None;
        while let Ok(request) = requests.recv() {
            if !worker_alive.load(Ordering::Acquire) {
                break;
            }
            let reply = inspect(&driver, &original, &worker_alive, &mut lease, request)
                .unwrap_or_else(|reason| ResultState {
                    phase: Phase::Interrupted,
                    reason: Some(reason),
                });
            if answers.send(reply).is_err() {
                break;
            }
        }
        lease.is_none_or(|mut lease| lease.close())
    });
    let result = ui::run(Guide {
        app,
        status,
        instance: instance.into(),
        checks,
        replies,
        alive: Arc::clone(&alive),
    });
    alive.store(false, Ordering::Release);
    if !worker.join().unwrap_or(false) {
        return Err("mac_daemon_return_unconfirmed");
    }
    result
}

pub fn setup(start: bool) -> Result<Value, &'static str> {
    let binary = std::env::current_exe().map_err(|_| "guide_invalid_application")?;
    let release = binary.parent().ok_or("guide_invalid_application")?;
    let root = release.parent().ok_or("guide_storage_unavailable")?;
    let id = release
        .file_name()
        .and_then(|name| name.to_str())
        .filter(|name| name.starts_with("rust-") && name.len() == 21)
        .ok_or("guide_invalid_application")?;
    let folder = root.join(format!("setup-{id}"));
    let status = folder.join("guide-status.json");
    let guide = release.join("PI Coffee Setup.app");
    let seat = crate::mac::seat_status();
    let Some(instance) = seat["instance"].as_str().filter(|id| crate::is_hash(id)) else {
        return Ok(json!({"state":"unavailable","reason":"desktop_session_changed"}));
    };
    let prior = progress(&status, &guide, instance)?;
    if !start || prior["state"] == "pending" {
        return Ok(prior);
    }
    let driver = crate::driver_path()?;
    Application::checked(&driver)?;
    crate::system_command::run(
        "/usr/bin/codesign",
        &["--verify", "--strict", "--deep", path(&guide)?],
        None,
        None,
        65536,
    )
    .map_err(|_| "mac_guide_signature_invalid")?;
    let uid = unsafe { libc::getuid() };
    let root_info = fs::symlink_metadata(root).map_err(|_| "guide_storage_unavailable")?;
    if !root_info.is_dir() || root_info.uid() != uid || root_info.mode() & 0o777 != 0o700 {
        return Err("guide_storage_unavailable");
    }
    match fs::symlink_metadata(&folder) {
        Ok(info) if info.is_dir() && info.uid() == uid && info.mode() & 0o777 == 0o700 => {}
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            use std::os::unix::fs::DirBuilderExt;
            fs::DirBuilder::new()
                .mode(0o700)
                .create(&folder)
                .map_err(|_| "guide_storage_unavailable")?;
        }
        _ => return Err("guide_storage_unavailable"),
    }
    if prior["state"] == "ready" && seat["state"] == "active" {
        let alive = AtomicBool::new(true);
        let session = Seat::wait_for_unlock(&alive, Some(instance))?;
        let mut probe = Lease::start(&driver, &session, &alive)?;
        let permissions = probe.permission_status();
        if !probe.close() {
            return Err("mac_daemon_return_unconfirmed");
        }
        if permissions.is_ok_and(|p| p.accessibility && p.screen_recording) {
            return Ok(prior);
        }
    }
    if crate::mac::seat_status()["instance"] != instance {
        return Err("desktop_session_changed");
    }
    crate::system_command::run(
        "/usr/bin/open",
        &[
            "-a",
            path(&guide)?,
            "--args",
            "--mac-guide",
            path(&driver)?,
            instance,
            path(&status)?,
        ],
        None,
        None,
        65536,
    )
    .map_err(|_| "guide_launch_failed")?;
    let mut reply = json!({"state":"pending","step":"accessibility"});
    if seat["state"] == "locked" {
        reply["reason"] = json!("desktop_locked");
    }
    Ok(reply)
}

fn path(path: &Path) -> Result<&str, &'static str> {
    path.to_str().ok_or("guide_invalid_application")
}

fn progress(status: &Path, guide: &Path, instance: &str) -> Result<Value, &'static str> {
    let uid = unsafe { libc::getuid() };
    let directory = status.parent().ok_or("guide_status_invalid")?;
    match fs::symlink_metadata(directory) {
        Ok(info) if info.is_dir() && info.uid() == uid && info.mode() & 0o777 == 0o700 => {}
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            return Ok(json!({"state":"not_started"}));
        }
        _ => return Err("guide_status_invalid"),
    }
    let info = match fs::symlink_metadata(status) {
        Ok(info) => info,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            return Ok(json!({"state":"not_started"}))
        }
        Err(_) => return Err("guide_status_invalid"),
    };
    if !info.is_file()
        || info.len() > 4096
        || info.nlink() != 1
        || info.uid() != uid
        || info.mode() & 0o777 != 0o600
    {
        return Err("guide_status_invalid");
    }
    let data = fs::read(status).map_err(|_| "guide_status_invalid")?;
    let record: Value = serde_json::from_slice(&data).map_err(|_| "guide_status_invalid")?;
    if record["instance"] != instance {
        return Ok(json!({"state":"not_started"}));
    }
    let step = record["step"]
        .as_str()
        .filter(|step| matches!(*step, "accessibility" | "screen" | "verify"))
        .ok_or("guide_status_invalid")?;
    let state = record["state"]
        .as_str()
        .filter(|state| {
            matches!(*state, "ready" | "pending" | "deferred" | "unavailable")
                && (*state != "ready" || step == "verify")
        })
        .ok_or("guide_status_invalid")?;
    if state == "pending" {
        let boot = record["at"].as_u64().ok_or("guide_status_invalid")?;
        let now = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_err(|_| "guide_status_invalid")?
            .as_millis() as u64;
        let managed = record["pid"]
            .as_u64()
            .and_then(|pid| u32::try_from(pid).ok())
            .is_some_and(|pid| {
                if crate::mac::process_birth(pid, uid).is_err() {
                    return false;
                }
                crate::system_command::run(
                    "/bin/ps",
                    &["-p", &pid.to_string(), "-o", "comm="],
                    None,
                    None,
                    8192,
                )
                .ok()
                .and_then(|raw| String::from_utf8(raw).ok())
                .is_some_and(|command| {
                    Path::new(command.trim()) == guide.join("Contents/MacOS/CoffeeSetup")
                })
            });
        if !managed || now.saturating_sub(boot) > 90_000 {
            return Ok(json!({"state":"deferred","step":step}));
        }
    }
    let mut value = json!({"state":state,"step":step});
    if let Some(reason) = record["reason"]
        .as_str()
        .filter(|reason| known_reason(reason))
    {
        value["reason"] = json!(reason);
    }
    Ok(value)
}

fn known_reason(reason: &str) -> bool {
    matches!(
        reason,
        "guide_capture_unverified"
            | "guide_window_required"
            | "desktop_session_changed"
            | "desktop_locked"
            | "mac_daemon_return_unconfirmed"
    )
}

fn inspect(
    path: &Path,
    original: &str,
    alive: &AtomicBool,
    lease: &mut Option<Lease>,
    request: Check,
) -> Result<ResultState, &'static str> {
    let received = crate::mac::seat_status();
    if received["instance"] != original {
        release(lease)?;
        return Err("desktop_session_changed");
    }
    if received["state"] == "locked" {
        release(lease)?;
        return Ok(ResultState {
            phase: Phase::Locked,
            reason: Some("desktop_locked"),
        });
    }
    if request.refresh {
        release(lease)?;
    }
    let seat = Seat::wait_for_unlock(alive, Some(original))?;
    if lease.is_none() {
        *lease = Some(Lease::start(path, &seat, alive)?);
    }
    let permissions = lease
        .as_ref()
        .ok_or("mac_daemon_unavailable")?
        .permission_status()?;
    if !seat.current() || !alive.load(Ordering::Acquire) {
        return Err("desktop_session_changed");
    }
    if !permissions.accessibility {
        return Ok(ResultState::phase(Phase::Accessibility));
    }
    if !permissions.screen_recording {
        return Ok(ResultState::phase(Phase::Capture));
    }
    if request.window == 0 {
        return Ok(ResultState::phase(Phase::Verify));
    }
    let driver = lease.take().ok_or("mac_daemon_unavailable")?;
    let mut driver = Driver::connect_mac(driver)?;
    let verified = verify(&mut driver, &seat, request.window);
    if !driver.close() {
        return Err("mac_daemon_return_unconfirmed");
    }
    match verified {
        Ok(()) => Ok(ResultState::phase(Phase::Ready)),
        Err(reason) => Ok(ResultState {
            phase: Phase::Verify,
            reason: Some(reason),
        }),
    }
}

fn verify(driver: &mut Driver, seat: &Seat, window: u64) -> Result<(), &'static str> {
    let pid = std::process::id();
    let before = seat.window(pid, window)?;
    let windows = driver.observe("list_windows", json!({"pid":pid,"on_screen_only":true}))?;
    let seen = windows["windows"].as_array().is_some_and(|windows| {
        windows
            .iter()
            .any(|row| row["pid"] == pid && row["window_id"] == window)
    });
    if !seen {
        return Err("guide_window_required");
    }
    let result = driver.observe("get_window_state", json!({
        "pid":pid,"window_id":window,"include_accessibility_tree":false,"include_screenshot":true,
        "screenshot_format":"png","max_image_dimension":320,"timeout_ms":6500
    }))?;
    if !seat
        .window(pid, window)
        .is_ok_and(|after| after.birth == before.birth)
        || result["pid"] != pid
        || result["window_id"] != window
        || result["screenshot_frame_valid"] != true
        || validate_window_png(&result).is_err()
    {
        return Err("guide_capture_unverified");
    }
    Ok(())
}

fn release(lease: &mut Option<Lease>) -> Result<(), &'static str> {
    if let Some(active) = lease.as_mut() {
        if !active.close() {
            return Err("mac_daemon_return_unconfirmed");
        }
        lease.take();
    }
    Ok(())
}

fn save(guide: &Guide, phase: Phase, reason: Option<&str>, deferred: bool, visible: bool) -> bool {
    let step = match phase {
        Phase::Capture => "screen",
        Phase::Verify | Phase::Ready => "verify",
        _ => "accessibility",
    };
    let state = if deferred {
        "deferred"
    } else {
        match phase {
            Phase::Ready => "ready",
            Phase::Interrupted => "unavailable",
            _ => "pending",
        }
    };
    let mut entry: Value = json!({
        "state":state,"step":step,"pid":std::process::id(),"visible":visible,"instance":guide.instance,
        "waitingForUnlock":phase==Phase::Locked,
        "at":SystemTime::now().duration_since(UNIX_EPOCH).map_or(0,|time|time.as_millis()),
    });
    if let Some(reason) = reason.filter(|reason| known_reason(reason)) {
        entry["reason"] = json!(reason);
    }
    let success = || -> std::io::Result<()> {
        let folder = guide.status.parent().ok_or(std::io::ErrorKind::NotFound)?;
        let mut file = tempfile::NamedTempFile::new_in(folder)?;
        serde_json::to_writer(&mut file, &entry)?;
        file.flush()?;
        file.persist(&guide.status)?;
        Ok(())
    };
    success().is_ok()
}
