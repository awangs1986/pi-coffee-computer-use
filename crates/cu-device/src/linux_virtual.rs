//! The R13 private Linux desktop. A transient user unit owns its display,
//! bus, compositor and approved startup processes.
use crate::linux::{caller_uid, credentials, window_process, Fields};
use crate::platform::WindowIdentity;
use crate::system_command::run_timeout;
use cu_core::linux_policy::{Desktop, Startup, VirtualPolicy};
use cu_core::posix_apps::Apps;
use serde::{Deserialize, Serialize};
use std::fs::{self, OpenOptions};
use std::io::{Read, Write};
use std::os::unix::fs::{DirBuilderExt, FileTypeExt, MetadataExt, OpenOptionsExt};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};
use tempfile::TempDir;

mod launcher;

const START_FAILED: &str = "virtual_start_failed";
const CHANGED: &str = "desktop_session_changed";
const CANCELLED: &str = "desktop_session_cancelled";
const DEADLINE: Duration = Duration::from_secs(13);

#[derive(Deserialize, Serialize)]
struct Config {
    desktop: Desktop,
    owner: u32,
    birth: u64,
    startup: Vec<Startup>,
    #[serde(default)]
    apps: Apps,
}

#[derive(Deserialize, Serialize)]
struct Ready {
    compositor: u32,
    environment: Fields,
    outer_display: String,
    xauthority: PathBuf,
    startup: Vec<crate::posix_processes::Started>,
}

#[derive(Clone)]
pub struct Session {
    id: String,
    uid: u32,
    desktop: Desktop,
    compositor: u32,
    compositor_binary: PathBuf,
    birth: u64,
    group: String,
    environment: Fields,
    edges: Vec<(PathBuf, u64, u64)>,
    outer_display: String,
    driver: PathBuf,
    kwin_capture: bool,
    launch_socket: Option<PathBuf>,
    startup: Vec<crate::posix_processes::Started>,
}

impl Session {
    pub fn instance(&self) -> &str {
        &self.id
    }

    pub fn desktop(&self) -> Desktop {
        self.desktop
    }

    pub fn driver_environment(&self) -> &Fields {
        &self.environment
    }

    pub fn compositor(&self) -> u32 {
        self.compositor
    }

    pub fn uid(&self) -> u32 {
        self.uid
    }

    pub fn driver(&self) -> &Path {
        &self.driver
    }

    pub fn kwin_capture(&self) -> bool {
        self.kwin_capture
    }

    pub fn startup_receipts(&self) -> Vec<serde_json::Value> {
        self.startup
            .iter()
            .filter_map(|process| {
                let launch = format!("startup-{}-{}", self.id, process.pid);
                process.receipt(&self.id, &launch, "Startup application")
            })
            .collect()
    }

    pub fn launch(
        &self,
        name: &str,
    ) -> Result<Option<crate::posix_processes::Started>, &'static str> {
        let socket = self.launch_socket.as_ref().ok_or("launch_not_authorized")?;
        if !self.current() {
            return Err(CHANGED);
        }
        let package = std::env::current_exe()
            .and_then(fs::canonicalize)
            .map_err(|_| CHANGED)?;
        launcher::send(socket, name, |uid, pid| {
            uid == self.uid
                && self.current()
                && group_of(pid).as_deref() == Some(self.group.as_str())
                && fs::canonicalize(format!("/proc/{pid}/exe")).is_ok_and(|path| path == package)
        })
    }

    pub fn outer_environment(&self) -> Fields {
        let mut env = self.environment.clone();
        for variable in ["WAYLAND_DISPLAY", "CUA_DRIVER_RS_ENABLE_WAYLAND"] {
            env.remove(variable);
        }
        for (variable, value) in [
            ("DISPLAY", self.outer_display.as_str()),
            ("XDG_SESSION_TYPE", "x11"),
            ("GDK_BACKEND", "x11"),
            ("QT_QPA_PLATFORM", "xcb"),
        ] {
            env.insert(variable.into(), value.into());
        }
        env
    }

    pub fn current(&self) -> bool {
        window_process(self.uid, self.compositor).is_ok_and(|process| process.birth == self.birth)
            && group_of(self.compositor).is_some_and(|group| group == self.group)
            && fs::canonicalize(format!("/proc/{}/exe", self.compositor))
                .is_ok_and(|path| path == self.compositor_binary)
            && self.edges.iter().all(|(path, dev, ino)| {
                fs::symlink_metadata(path)
                    .is_ok_and(|entry| entry.dev() == *dev && entry.ino() == *ino)
            })
    }

    pub fn window(&self, pid: u32, id: u64) -> Result<WindowIdentity, &'static str> {
        if id == 0 || !self.current() || group_of(pid).as_deref() != Some(self.group.as_str()) {
            return Err(CHANGED);
        }
        let mut window = window_process(self.uid, pid)?;
        if !self.desktop.wayland() {
            window.focused = crate::linux::x11_focused(&self.environment, pid, id);
        }
        if !self.current() || group_of(pid).as_deref() != Some(self.group.as_str()) {
            return Err(CHANGED);
        }
        Ok(window)
    }
}

pub struct Lease {
    dir: Option<TempDir>,
    unit: String,
    uid: u32,
    bus: Fields,
    started: bool,
}

impl Lease {
    fn system(&self, args: &[&str]) -> Result<String, &'static str> {
        let bytes = run_timeout(
            "/usr/bin/systemctl",
            args,
            Some(&self.bus),
            None,
            16 * 1024,
            DEADLINE,
        )
        .map_err(|_| START_FAILED)?;
        String::from_utf8(bytes).map_err(|_| START_FAILED)
    }

    fn stopped(&self) -> bool {
        let result = self.system(&[
            "--user",
            "show",
            "--property=LoadState",
            "--property=ActiveState",
            &self.unit,
        ]);
        result.is_ok_and(|text| {
            text.lines().any(|row| row == "LoadState=not-found")
                || text
                    .lines()
                    .any(|row| row == "ActiveState=inactive" || row == "ActiveState=failed")
        })
    }

    pub fn close(&mut self) -> bool {
        let Some(root) = self.dir.take() else {
            return true;
        };
        let stopped = if self.started {
            let _ = self.system(&["--user", "stop", &self.unit]);
            self.stopped()
        } else {
            true
        };
        if !stopped || !remove_portal_mount(root.path(), self.uid) {
            // Preserve evidence if the unit or its mounts cannot be verified.
            let _ = root.keep();
            return false;
        }
        match fs::remove_dir_all(root.keep()) {
            Ok(()) => true,
            Err(error) => error.kind() == std::io::ErrorKind::NotFound,
        }
    }
}

impl Drop for Lease {
    fn drop(&mut self) {
        let _ = self.close();
    }
}

pub fn open(
    policy: &VirtualPolicy,
    apps: &Apps,
    alive: &AtomicBool,
    driver: &Path,
) -> Result<(Session, Lease), &'static str> {
    if !alive.load(Ordering::Acquire) {
        return Err(CANCELLED);
    }
    let uid = caller_uid()?;
    let (user, _) = credentials(uid)?;
    let runtime = PathBuf::from(format!("/run/user/{uid}"));
    private_dir(&runtime, uid)?;
    socket_edge(&runtime.join("bus"), uid)?;
    let bus = Fields::from([
        ("XDG_RUNTIME_DIR".into(), text(&runtime)?.into()),
        (
            "DBUS_SESSION_BUS_ADDRESS".into(),
            format!("unix:path={}/bus", text(&runtime)?),
        ),
    ]);
    let dir = tempfile::Builder::new()
        .prefix("cu-desktop-")
        .tempdir_in(&runtime)
        .map_err(|_| START_FAILED)?;
    let root = dir.path().to_path_buf();
    let name = root
        .file_name()
        .and_then(|name| name.to_str())
        .ok_or(START_FAILED)?;
    let mut lease = Lease {
        dir: Some(dir),
        unit: format!("{name}.service"),
        uid,
        bus,
        started: false,
    };
    let result = start(&mut lease, &root, name, &user, policy, apps, alive, driver);
    match result {
        Ok(session) => Ok((session, lease)),
        Err(reason) if lease.close() => Err(reason),
        Err(_) => Err("display_return_unconfirmed"),
    }
}

fn start(
    lease: &mut Lease,
    root: &Path,
    name: &str,
    user: &str,
    policy: &VirtualPolicy,
    apps: &Apps,
    alive: &AtomicBool,
    driver: &Path,
) -> Result<Session, &'static str> {
    let mut environment = private_environment(root, user, policy.desktop)?;
    if policy.desktop == Desktop::Xfce {
        copy_config(Path::new("/etc/xdg/xfce4"), &root.join("xdg/xfce4"))?;
    }
    if policy.desktop.wayland() {
        crate::linux_wayland::stage(root, driver, policy, &mut environment)?;
    }
    let owner = std::process::id();
    let birth = window_process(lease.uid, owner)?.birth;
    let config = Config {
        desktop: policy.desktop,
        owner,
        birth,
        startup: policy.startup.clone(),
        apps: apps.clone(),
    };
    new_json(&root.join("config.json"), &config)?;
    let executable = std::env::current_exe().map_err(|_| START_FAILED)?;
    let seconds = policy.max_seconds.unwrap_or(1800).clamp(30, 14400);
    let mut args = vec![
        "--user".to_owned(),
        "--collect".into(),
        "--quiet".into(),
        format!("--unit={}", lease.unit),
        format!("--property=RuntimeDirectory={name}"),
        "--property=RuntimeDirectoryMode=0700".into(),
        format!("--property=RuntimeMaxSec={seconds}"),
        "--property=TimeoutStopSec=6".into(),
        format!("--property=WorkingDirectory={}", text(root)?),
        "--property=UMask=0077".into(),
        "/usr/bin/env".into(),
        "-i".into(),
    ];
    args.extend(environment.iter().map(|(key, val)| format!("{key}={val}")));
    args.extend([
        "/usr/bin/xvfb-run","-n","170","-a","-s",
        "-screen 0 1366x850x24 -nolisten tcp +extension Composite +extension DAMAGE +extension XFIXES",
        text(&executable)?,"--linux-virtual-worker",text(root)?,
    ].into_iter().map(str::to_owned));
    if !alive.load(Ordering::Acquire) {
        return Err(CANCELLED);
    }
    lease.started = true;
    let args: Vec<_> = args.iter().map(String::as_str).collect();
    run_timeout(
        "/usr/bin/systemd-run",
        &args,
        Some(&lease.bus),
        None,
        16 * 1024,
        DEADLINE,
    )
    .map_err(|_| START_FAILED)?;
    let deadline = Instant::now() + Duration::from_secs(22);
    let mut next_check = Instant::now();
    while Instant::now() < deadline {
        if !alive.load(Ordering::Acquire) {
            return Err(CANCELLED);
        }
        if root.join("ready").is_file() {
            let ready: Ready = read_json(&root.join("ready"), lease.uid)?;
            return witness(
                root,
                &lease.unit,
                lease.uid,
                policy,
                !apps.is_empty(),
                driver,
                ready,
            );
        }
        if Instant::now() >= next_check {
            if lease.stopped() {
                return Err(START_FAILED);
            }
            next_check = Instant::now() + Duration::from_millis(850);
        }
        std::thread::sleep(Duration::from_millis(125));
    }
    Err("virtual_timeout")
}

fn witness(
    root: &Path,
    unit: &str,
    uid: u32,
    policy: &VirtualPolicy,
    launch_allowed: bool,
    driver: &Path,
    ready: Ready,
) -> Result<Session, &'static str> {
    let desktop = policy.desktop;
    let group = group_of(ready.compositor)
        .filter(|group| group.rsplit('/').next() == Some(unit))
        .ok_or(CHANGED)?;
    let process = window_process(uid, ready.compositor)?;
    let compositor_binary = fs::canonicalize(compositor(desktop)).map_err(|_| CHANGED)?;
    if !fs::canonicalize(format!("/proc/{}/exe", ready.compositor))
        .is_ok_and(|actual| actual == compositor_binary)
    {
        return Err(CHANGED);
    }
    let display = ready
        .outer_display
        .strip_prefix(':')
        .and_then(|display| display.split('.').next())
        .and_then(|number| number.parse::<u16>().ok())
        .filter(|number| *number >= 170)
        .ok_or(CHANGED)?;
    let outer = PathBuf::from(format!("/tmp/.X11-unix/X{display}"));
    let (dev, ino) = socket_edge(&outer, uid)?;
    let mut edges = vec![(outer, dev, ino)];
    let cookie = fs::symlink_metadata(&ready.xauthority).map_err(|_| CHANGED)?;
    if !cookie.is_file()
        || cookie.uid() != uid
        || cookie.mode() & 0o077 != 0
        || !fs::canonicalize(&ready.xauthority)
            .is_ok_and(|path| path == ready.xauthority && path.starts_with(root.join("tmp")))
    {
        return Err(CHANGED);
    }
    edges.push((ready.xauthority, cookie.dev(), cookie.ino()));
    let path = root.join("runtime/session-bus");
    if ready.environment.get("DBUS_SESSION_BUS_ADDRESS")
        != Some(&format!("unix:path={}", text(&path)?))
    {
        return Err(CHANGED);
    }
    let (dev, ino) = socket_edge(&path, uid)?;
    edges.push((path, dev, ino));
    if desktop.wayland() {
        let path = root.join("runtime/wayland-coffee");
        let (dev, ino) = socket_edge(&path, uid)?;
        edges.push((path, dev, ino));
    }
    let launch_socket = if launch_allowed {
        let path = root.join("launch.sock");
        let (dev, ino) = socket_edge(&path, uid)?;
        edges.push((path.clone(), dev, ino));
        Some(path)
    } else {
        None
    };
    let id = cu_core::journal::digest(format!("{unit}/{uid}/{}", process.birth).as_bytes());
    let session = Session {
        id,
        uid,
        desktop,
        compositor: ready.compositor,
        compositor_binary,
        birth: process.birth,
        group,
        environment: ready.environment,
        edges,
        outer_display: ready.outer_display,
        driver: driver.to_path_buf(),
        kwin_capture: policy.allow_kwin_capture && policy.kwin_helper.is_some(),
        launch_socket,
        startup: ready.startup,
    };
    session.current().then_some(session).ok_or(CHANGED)
}

fn text(path: &Path) -> Result<&str, &'static str> {
    path.to_str().ok_or(START_FAILED)
}

fn group_of(pid: u32) -> Option<String> {
    fs::read_to_string(format!("/proc/{pid}/cgroup"))
        .ok()?
        .lines()
        .find_map(|line| line.strip_prefix("0::").map(str::to_owned))
}

fn private_dir(path: &Path, uid: u32) -> Result<(), &'static str> {
    let info = fs::symlink_metadata(path).map_err(|_| START_FAILED)?;
    (info.is_dir() && info.uid() == uid && info.mode() & 0o777 == 0o700)
        .then_some(())
        .ok_or(START_FAILED)
}

fn socket_edge(path: &Path, uid: u32) -> Result<(u64, u64), &'static str> {
    let info = fs::symlink_metadata(path).map_err(|_| CHANGED)?;
    (info.file_type().is_socket() && info.uid() == uid)
        .then_some((info.dev(), info.ino()))
        .ok_or(CHANGED)
}

fn read_json<T: serde::de::DeserializeOwned>(path: &Path, uid: u32) -> Result<T, &'static str> {
    let file = OpenOptions::new()
        .read(true)
        .custom_flags(libc::O_NOFOLLOW)
        .open(path)
        .map_err(|_| START_FAILED)?;
    let info = file.metadata().map_err(|_| START_FAILED)?;
    if !info.is_file() || info.uid() != uid || info.mode() & 0o077 != 0 {
        return Err(START_FAILED);
    }
    let mut bytes = Vec::new();
    file.take(256 * 1024 + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| START_FAILED)?;
    if bytes.len() > 256 * 1024 {
        return Err(START_FAILED);
    }
    serde_json::from_slice(&bytes).map_err(|_| START_FAILED)
}

fn new_json(path: &Path, data: &impl Serialize) -> Result<(), &'static str> {
    let mut file = OpenOptions::new()
        .write(true)
        .create_new(true)
        .mode(0o600)
        .open(path)
        .map_err(|_| START_FAILED)?;
    serde_json::to_writer(&mut file, data).map_err(|_| START_FAILED)?;
    file.flush().map_err(|_| START_FAILED)
}

fn private_environment(root: &Path, user: &str, desktop: Desktop) -> Result<Fields, &'static str> {
    let mut env = Fields::from([
        ("USER".into(), user.into()),
        ("LOGNAME".into(), user.into()),
        ("PATH".into(), "/usr/bin:/bin".into()),
        ("LANG".into(), "C.UTF-8".into()),
        ("XDG_SESSION_TYPE".into(), "x11".into()),
        ("GDK_BACKEND".into(), "x11".into()),
        ("QT_QPA_PLATFORM".into(), "xcb".into()),
        ("QT_LINUX_ACCESSIBILITY_ALWAYS_ON".into(), "1".into()),
        ("NO_AT_BRIDGE".into(), "0".into()),
        ("GTK_A11Y".into(), "atspi".into()),
        ("GSETTINGS_BACKEND".into(), "memory".into()),
        ("LIBGL_ALWAYS_SOFTWARE".into(), "1".into()),
    ]);
    for (var, folder) in [
        ("HOME", "home"),
        ("TMPDIR", "tmp"),
        ("XDG_RUNTIME_DIR", "runtime"),
        ("XDG_DATA_HOME", "data"),
        ("XDG_CACHE_HOME", "cache"),
        ("XDG_CONFIG_HOME", "config"),
        ("XDG_CONFIG_DIRS", "xdg"),
    ] {
        let path = root.join(folder);
        fs::DirBuilder::new()
            .mode(0o700)
            .create(&path)
            .map_err(|_| START_FAILED)?;
        env.insert(var.into(), text(&path)?.into());
    }
    let tag = desktop.name().split('-').next().ok_or(START_FAILED)?;
    env.insert("XDG_CURRENT_DESKTOP".into(), tag.to_ascii_uppercase());
    env.insert("XDG_SESSION_DESKTOP".into(), tag.into());
    Ok(env)
}

fn copy_config(src: &Path, dst: &Path) -> Result<(), &'static str> {
    fs::DirBuilder::new()
        .mode(0o700)
        .create(dst)
        .map_err(|_| START_FAILED)?;
    for entry in fs::read_dir(src).map_err(|_| START_FAILED)? {
        let entry = entry.map_err(|_| START_FAILED)?;
        let kind = entry.file_type().map_err(|_| START_FAILED)?;
        let target = dst.join(entry.file_name());
        if kind.is_dir() {
            copy_config(&entry.path(), &target)?;
        } else if kind.is_file() {
            fs::copy(entry.path(), target).map_err(|_| START_FAILED)?;
        }
    }
    Ok(())
}

fn compositor(desktop: Desktop) -> &'static str {
    match desktop {
        Desktop::Xfce => "/usr/bin/xfce4-session",
        Desktop::GnomeX11 | Desktop::GnomeWayland => "/usr/bin/gnome-shell",
        Desktop::KdeX11 => "/usr/bin/kwin_x11",
        Desktop::KdeWayland => "/usr/bin/kwin_wayland",
    }
}

fn child(binary: &str, args: &[&str], env: &Fields, root: &Path) -> Result<Child, &'static str> {
    Command::new(binary)
        .args(args)
        .env_clear()
        .envs(env)
        .current_dir(root)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|_| START_FAILED)
}

fn launched(child: &mut Child) -> bool {
    child.try_wait().is_ok_and(|exit| exit.is_none())
}

fn remove_portal_mount(root: &Path, uid: u32) -> bool {
    let Ok(root) = text(root) else { return false };
    let portal = format!("{root}/runtime/doc");
    let Ok(mounts) = fs::read_to_string("/proc/self/mountinfo") else {
        return false;
    };
    if mounts.lines().any(|line| {
        line.split_whitespace().nth(4) == Some(portal.as_str())
            && line.contains(" - fuse.portal ")
            && line.split_once(" - ").is_some_and(|(_, data)| {
                data.split([',', ' '])
                    .any(|value| value == format!("user_id={uid}"))
            })
    }) {
        let _ = run_timeout(
            "/usr/bin/fusermount3",
            &["-u", &portal],
            None,
            None,
            4096,
            Duration::from_secs(4),
        );
    }
    fs::read_to_string("/proc/self/mountinfo").is_ok_and(|file| {
        !file.lines().any(|line| {
            line.split_whitespace().nth(4).is_some_and(|path| {
                path == root
                    || path
                        .strip_prefix(root)
                        .is_some_and(|rest| rest.starts_with('/'))
            })
        })
    })
}

/// Executed only inside the newly created systemd unit. Returning causes
/// systemd to stop the entire cgroup, including children that forked.
pub fn supervise(root: &Path) -> Result<(), &'static str> {
    let uid = caller_uid()?;
    let runtime = PathBuf::from(format!("/run/user/{uid}"));
    let name = root
        .file_name()
        .and_then(|value| value.to_str())
        .filter(|name| {
            name.starts_with("cu-desktop-")
                && name
                    .bytes()
                    .all(|byte| byte.is_ascii_alphanumeric() || byte == b'-')
        })
        .ok_or(START_FAILED)?;
    if root.parent() != Some(runtime.as_path())
        || group_of(std::process::id())
            .and_then(|group| group.rsplit('/').next().map(str::to_owned))
            .as_deref()
            != Some(&format!("{name}.service"))
    {
        return Err(START_FAILED);
    }
    private_dir(root, uid)?;
    let config: Config = read_json(&root.join("config.json"), uid)?;
    let owner_alive =
        || window_process(uid, config.owner).is_ok_and(|process| process.birth == config.birth);
    if !owner_alive() {
        return Err(CANCELLED);
    }
    let mut env: Fields = std::env::vars().collect();
    let outer = env.get("DISPLAY").cloned().ok_or(START_FAILED)?;
    let cookie = PathBuf::from(env.get("XAUTHORITY").ok_or(START_FAILED)?);
    let bus_socket = root.join("runtime/session-bus");
    let bus_address = format!("unix:path={}", text(&bus_socket)?);
    let mut bus = child(
        "/usr/bin/dbus-daemon",
        &["--session", "--nofork", &format!("--address={bus_address}")],
        &env,
        root,
    )?;
    let deadline = Instant::now() + Duration::from_secs(3);
    while socket_edge(&bus_socket, uid).is_err() {
        if !launched(&mut bus) || !owner_alive() || Instant::now() >= deadline {
            return Err(START_FAILED);
        }
        std::thread::sleep(Duration::from_millis(40));
    }
    env.insert("DBUS_SESSION_BUS_ADDRESS".into(), bus_address);
    let desktop = config.desktop;
    if matches!(desktop, Desktop::GnomeX11 | Desktop::GnomeWayland) {
        let mode = root.join("extra/gnome-shell/modes");
        fs::create_dir_all(&mode).map_err(|_| START_FAILED)?;
        new_json(
            &mode.join("coffee.json"),
            &serde_json::json!({
                "parentMode":"user","hasOverview":false,"showWelcomeDialog":false
            }),
        )?;
        env.insert(
            "XDG_DATA_DIRS".into(),
            format!("{}/extra:/usr/local/share:/usr/share", text(root)?),
        );
    }
    let mut wm = match desktop {
        Desktop::Xfce => child(compositor(desktop), &["--disable-tcp"], &env, root)?,
        Desktop::GnomeX11 => child(
            compositor(desktop),
            &["--sm-disable", "--mode=coffee", "--x11"],
            &env,
            root,
        )?,
        Desktop::KdeX11 => child(compositor(desktop), &[], &env, root)?,
        Desktop::GnomeWayland => child(
            compositor(desktop),
            &[
                "--nested",
                "--mode=coffee",
                "--wayland",
                "--no-x11",
                "--wayland-display=wayland-coffee",
                "--sm-disable",
            ],
            &env,
            root,
        )?,
        Desktop::KdeWayland => {
            let mut isolated = env.clone();
            isolated.insert(
                "DBUS_SYSTEM_BUS_ADDRESS".into(),
                format!("unix:path={}/private-system-bus", text(root)?),
            );
            child(
                "/usr/bin/setpriv",
                &[
                    "--no-new-privs",
                    compositor(desktop),
                    "--x11-display",
                    &outer,
                    "--width=1280",
                    "--height=760",
                    "--socket",
                    "wayland-coffee",
                ],
                &isolated,
                root,
            )?
        }
    };
    let mut apps = Vec::new();
    if desktop.wayland() {
        env.remove("QT_PLUGIN_PATH");
        env.remove("PI_COFFEE_PRIVATE_CONTROLLER");
        env.remove("PI_COFFEE_PRIVATE_CONTROLLER_BIRTH");
        if Path::new("/usr/bin/xfwm4").is_file() {
            apps.push(child(
                "/usr/bin/xfwm4",
                &["--compositor=off", "--sm-client-disable"],
                &env,
                root,
            )?);
        }
        let deadline = Instant::now() + Duration::from_secs(12);
        while socket_edge(&root.join("runtime/wayland-coffee"), uid).is_err() {
            if Instant::now() >= deadline || !launched(&mut wm) || !owner_alive() {
                return Err(START_FAILED);
            }
            std::thread::sleep(Duration::from_millis(120));
        }
        for (key, val) in [
            ("WAYLAND_DISPLAY", "wayland-coffee"),
            ("GDK_BACKEND", "wayland"),
            ("QT_QPA_PLATFORM", "wayland"),
            ("XDG_SESSION_TYPE", "wayland"),
            ("CUA_DRIVER_RS_ENABLE_WAYLAND", "1"),
        ] {
            env.insert(key.into(), val.into());
        }
        env.remove("DISPLAY");
    }
    if matches!(desktop, Desktop::KdeX11 | Desktop::KdeWayland) {
        std::thread::sleep(Duration::from_secs(1));
        apps.push(child(
            "/usr/bin/plasmashell",
            &["--no-respawn"],
            &env,
            root,
        )?);
    }
    std::thread::sleep(Duration::from_millis(3500));
    if !launched(&mut wm) || !owner_alive() {
        return Err(START_FAILED);
    }
    let mut startup = Vec::new();
    for program in config.startup {
        if !owner_alive() || !program.executable.is_absolute() {
            return Err(CANCELLED);
        }
        let Ok(state) = crate::posix_writer::state_directory() else {
            break;
        };
        let Some(app) = startup_child(&program, &env, root, &state)? else {
            break;
        };
        if let Some(process) = crate::posix_processes::Started::identify(app.id()) {
            startup.push(process);
        }
        apps.push(app);
    }
    let ready = Ready {
        compositor: wm.id(),
        environment: env,
        outer_display: outer,
        xauthority: cookie,
        startup,
    };
    let listener = launcher::listen(root, &config.apps)?;
    new_json(&root.join("ready.tmp"), &ready)?;
    fs::rename(root.join("ready.tmp"), root.join("ready")).map_err(|_| START_FAILED)?;
    while launched(&mut wm) && launched(&mut bus) && owner_alive() {
        if let Some(listener) = &listener {
            if let Some(child) = launcher::accept(
                listener,
                (uid, config.owner),
                &config.apps,
                &ready.environment,
                &owner_alive,
            ) {
                apps.push(child);
            }
        }
        apps.retain_mut(launched);
        std::thread::sleep(Duration::from_millis(180));
    }
    Ok(())
}

fn startup_child(
    program: &Startup,
    env: &Fields,
    root: &Path,
    state: &Path,
) -> Result<Option<Child>, &'static str> {
    let Ok(_writer) = crate::posix_writer::acquire(state) else {
        return Ok(None);
    };
    if cu_core::device_log::DeviceJournal::ensure_idle(state).is_err() {
        return Ok(None);
    }
    let args: Vec<_> = program.args.iter().map(String::as_str).collect();
    child(text(&program.executable)?, &args, env, root).map(Some)
}

#[test]
fn virtual_startup_respects_the_device_writer_across_bindings() {
    use cu_core::device_log::DeviceJournal;
    let root = tempfile::tempdir().unwrap();
    let state = root.path().join("ledger");
    let start = || {
        startup_child(
            &Startup {
                executable: "/bin/true".into(),
                args: vec![],
            },
            &Fields::new(),
            root.path(),
            &state,
        )
        .unwrap()
    };
    assert!(start().unwrap().wait().unwrap().success());
    let binding=serde_json::from_value(serde_json::json!({"scope":"isolated","task":"pending","generation":1,"target":{"purpose":"testing","revision":"test"}})).unwrap();
    let journal = DeviceJournal::new(&state, &binding, &"b".repeat(64)).unwrap();
    let _pending = journal
        .reserve("old", &serde_json::json!({"op":"set"}))
        .unwrap();
    if let Some(mut child) = start() {
        child.wait().unwrap();
        panic!("unexpected application launch with a pending device operation");
    }
}
