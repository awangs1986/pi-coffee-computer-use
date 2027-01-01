//! Wayland compositor preparation and private window proofs.
use crate::driver::{Delivery, Driver};
use crate::linux::Fields;
use crate::linux_virtual::Session;
use crate::picture::{nested_click_point, validate_window_png, StagePlacement};
use crate::system_command::run_timeout;
use cu_core::journal::digest;
use cu_core::linux_policy::{Desktop, VirtualPolicy};
use serde::de::DeserializeOwned;
use serde::Deserialize;
use serde_json::{json, Value};
use std::ffi::CString;
use std::fs::{self, File, OpenOptions};
use std::io::{Read, Write};
use std::os::unix::ffi::OsStrExt;
use std::os::unix::fs::{DirBuilderExt, MetadataExt, OpenOptionsExt};
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;
use std::time::Instant;

const ASSETS: [(&str, &str); 2] = [
    (
        "metadata.json",
        "6714ce491a37d8762511ff2c56fb21ec3948b83a03f211e5356574c85aacbfde",
    ),
    (
        "extension.js",
        "c4d8fd0abbbf9590b8407c5e9269cdac39e73c4dd1d26860e60e79947bfdc78c",
    ),
];
const WINRECTS: &str = "winrects@cua";
const WINRECTS_NAME: &str = "org.cua.WinRects";
const WINRECTS_PATH: &str = "/org/cua/WinRects";

pub struct OriginalGnome {
    owner: String,
}

pub fn stage(
    root: &Path,
    driver: &Path,
    policy: &VirtualPolicy,
    env: &mut Fields,
) -> Result<(), &'static str> {
    match policy.desktop {
        Desktop::GnomeWayland => gnome(root, driver, env),
        Desktop::KdeWayland if policy.allow_kwin_capture => kde(root, driver, policy, env),
        _ => Ok(()),
    }
}

fn path(path: &Path) -> Result<&str, &'static str> {
    path.to_str().ok_or("invalid_virtual_path")
}

fn checked_file(file: &Path, hash: &str) -> Result<Vec<u8>, &'static str> {
    let file = OpenOptions::new()
        .read(true)
        .custom_flags(libc::O_NOFOLLOW)
        .open(file)
        .map_err(|_| "desktop_helper_digest")?;
    let info = file.metadata().map_err(|_| "desktop_helper_digest")?;
    if !info.is_file() {
        return Err("desktop_helper_digest");
    }
    let mut bytes = Vec::new();
    file.take(4 * 1024 * 1024 + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| "desktop_helper_digest")?;
    if bytes.len() > 4 * 1024 * 1024 || digest(&bytes) != hash {
        return Err("desktop_helper_digest");
    }
    Ok(bytes)
}

fn write_private(file: &Path, bytes: &[u8], mode: u32) -> Result<(), &'static str> {
    OpenOptions::new()
        .create_new(true)
        .write(true)
        .mode(mode)
        .open(file)
        .and_then(|mut file: File| file.write_all(bytes))
        .map_err(|_| "desktop_helper_stage")
}

fn compatible_gnome(env: &Fields) -> Result<(), &'static str> {
    let bytes = run_timeout(
        "/usr/bin/gnome-shell",
        &["--version"],
        Some(env),
        None,
        4096,
        Duration::from_secs(6),
    )
    .map_err(|_| "winrects_incompatible")?;
    let version = String::from_utf8(bytes).map_err(|_| "winrects_incompatible")?;
    let major = version
        .trim()
        .strip_prefix("GNOME Shell ")
        .and_then(|version| version.split('.').next())
        .and_then(|major| major.parse::<u32>().ok())
        .ok_or("winrects_incompatible")?;
    (45..=49)
        .contains(&major)
        .then_some(())
        .ok_or("winrects_incompatible")
}

fn write_winrects(driver: &Path, destination: &Path) -> Result<(), &'static str> {
    let parent = driver.parent().ok_or("desktop_helper_stage")?;
    let asset = parent.join("wayland-helper").join(WINRECTS);
    for (file, hash) in ASSETS {
        let bytes = checked_file(&asset.join(file), hash)?;
        write_private(&destination.join(file), &bytes, 0o600)?;
    }
    Ok(())
}

fn gnome(root: &Path, driver: &Path, env: &mut Fields) -> Result<(), &'static str> {
    compatible_gnome(env)?;
    let extension = root.join("data/gnome-shell/extensions").join(WINRECTS);
    fs::create_dir_all(&extension).map_err(|_| "desktop_helper_stage")?;
    write_winrects(driver, &extension)?;
    let schemas = root.join("gnome-schemas");
    fs::create_dir(&schemas).map_err(|_| "desktop_helper_stage")?;
    for entry in fs::read_dir("/usr/share/glib-2.0/schemas").map_err(|_| "desktop_helper_stage")? {
        let entry = entry.map_err(|_| "desktop_helper_stage")?;
        if entry.path().extension().and_then(|name| name.to_str()) == Some("xml") {
            fs::copy(entry.path(), schemas.join(entry.file_name()))
                .map_err(|_| "desktop_helper_stage")?;
        }
    }
    write_private(
        &schemas.join("99-coffee.gschema.override"),
        b"[org.gnome.shell]\nenabled-extensions=['winrects@cua']\n",
        0o600,
    )?;
    run_timeout(
        "/usr/bin/glib-compile-schemas",
        &[path(&schemas)?],
        Some(env),
        None,
        4096,
        Duration::from_secs(6),
    )
    .map_err(|_| "desktop_helper_stage")?;
    env.insert("GSETTINGS_SCHEMA_DIR".into(), path(&schemas)?.into());
    Ok(())
}

pub fn prepare_original_gnome(
    seat: &crate::linux::Seat,
    driver: &Path,
    authorized: bool,
    alive: &AtomicBool,
) -> (Option<&'static str>, Option<OriginalGnome>) {
    let Some(env) = seat.driver_environment().filter(|env| {
        env.get("XDG_SESSION_TYPE")
            .is_some_and(|kind| kind == "wayland")
            && env.get("XDG_CURRENT_DESKTOP").is_some_and(|desktop| {
                desktop
                    .split(':')
                    .any(|part| part.eq_ignore_ascii_case("gnome"))
            })
    }) else {
        return (None, None);
    };
    match original_winrects(seat, driver, env, authorized, alive) {
        Ok(helper) => (Some("winrects_ready"), Some(helper)),
        Err(reason) => (Some(reason), None),
    }
}

fn original_winrects(
    seat: &crate::linux::Seat,
    driver: &Path,
    env: &Fields,
    authorized: bool,
    alive: &AtomicBool,
) -> Result<OriginalGnome, &'static str> {
    let current = || alive.load(Ordering::Acquire) && seat.current();
    let uid = crate::linux::caller_uid()?;
    let owner = |name| {
        dbus_value::<String>(
            env,
            DBUS,
            DBUS_PATH,
            DBUS,
            "GetNameOwner",
            &["s", name],
            4096,
        )
    };
    let shell = owner("org.gnome.Shell")?;
    let pid: u32 = dbus_value(
        env,
        DBUS,
        DBUS_PATH,
        DBUS,
        "GetConnectionUnixProcessID",
        &["s", &shell],
        4096,
    )?;
    let shell_uid: u32 = dbus_value(
        env,
        DBUS,
        DBUS_PATH,
        DBUS,
        "GetConnectionUnixUser",
        &["s", &shell],
        4096,
    )?;
    let process = format!("/proc/{pid}");
    let pinned_exe = fs::canonicalize("/usr/bin/gnome-shell").map_err(|_| HELPER)?;
    if shell_uid != uid
        || !fs::canonicalize(format!("{process}/exe")).is_ok_and(|exe| exe == pinned_exe)
    {
        return Err(HELPER);
    }
    let bound = || current() && owner("org.gnome.Shell").is_ok_and(|value| value == shell);
    let helper_state = || {
        if let Ok(value) = owner(WINRECTS_NAME) {
            if value != shell {
                return Err("winrects_conflict");
            }
            let version = dbus_value::<u32>(
                env,
                &shell,
                WINRECTS_PATH,
                WINRECTS_NAME,
                "GetVersion",
                &[],
                4096,
            )?;
            if !(9..=13).contains(&version)
                || !bound()
                || !owner(WINRECTS_NAME).is_ok_and(|value| value == shell)
            {
                return Err("winrects_incompatible");
            }
            Ok(true)
        } else {
            Ok(false)
        }
    };
    if helper_state()? {
        return Ok(OriginalGnome { owner: shell });
    }
    if !authorized {
        return Err("winrects_unavailable");
    }
    compatible_gnome(env)?;
    // GNOME reads these settings from the compositor's profile. Copy only
    // profile selection from that process, never the SSH environment.
    let mut profile = env.clone();
    let mut settings_env = Vec::new();
    File::open(format!("{process}/environ"))
        .map_err(|_| HELPER)?
        .take(128 * 1024 + 1)
        .read_to_end(&mut settings_env)
        .map_err(|_| HELPER)?;
    if settings_env.len() > 128 * 1024 {
        return Err(HELPER);
    }
    for entry in settings_env.split(|byte| *byte == 0) {
        let Some(split) = entry.iter().position(|byte| *byte == b'=') else {
            continue;
        };
        let Ok(key) = std::str::from_utf8(&entry[..split]) else {
            continue;
        };
        if matches!(
            key,
            "XDG_CONFIG_HOME"
                | "XDG_DATA_HOME"
                | "DCONF_PROFILE"
                | "GSETTINGS_BACKEND"
                | "GSETTINGS_SCHEMA_DIR"
        ) {
            let value = std::str::from_utf8(&entry[split + 1..]).map_err(|_| HELPER)?;
            profile.insert(key.to_owned(), value.to_owned());
        }
    }
    let settings = |key| {
        run_timeout(
            "/usr/bin/gsettings",
            &["get", "org.gnome.shell", key],
            Some(&profile),
            None,
            64 * 1024,
            Duration::from_secs(3),
        )
        .map_err(|_| HELPER)
    };
    let enabled = || -> Result<bool, &'static str> {
        Ok(settings("disable-user-extensions")? == b"false\n"
            && !settings("disabled-extensions")?
                .windows(WINRECTS.len() + 2)
                .any(|token| token == b"'winrects@cua'"))
    };
    if !enabled()? {
        return Err("winrects_disabled");
    }
    if !bound() {
        return Err(HELPER);
    }
    let home = Path::new(env.get("HOME").ok_or(HELPER)?);
    let data = profile
        .get("XDG_DATA_HOME")
        .filter(|value| !value.is_empty())
        .map_or_else(
            || home.join(".local/share"),
            |value| std::path::PathBuf::from(value),
        );
    let extensions = data.join("gnome-shell/extensions");
    stage_original_winrects(home, &extensions, driver, uid)?;
    if !enabled()? {
        return Err("winrects_disabled");
    }
    if !bound() {
        return Err(HELPER);
    }
    // Shell may discover a newly staged extension at the next login.
    // A successful CLI return alone never proves the helper is running.
    let _ = run_timeout(
        "/usr/bin/gnome-extensions",
        &["enable", WINRECTS],
        Some(&profile),
        None,
        4096,
        Duration::from_secs(4),
    );
    if helper_state()? {
        Ok(OriginalGnome { owner: shell })
    } else {
        Err("winrects_login_required")
    }
}

fn stage_original_winrects(
    home: &Path,
    extensions: &Path,
    driver: &Path,
    uid: u32,
) -> Result<(), &'static str> {
    const CONFLICT: &str = "winrects_conflict";
    // Set up only the account's own XDG data tree. Refuse symlinked
    // components and pre-existing files that are not this exact release.
    let relative = extensions.strip_prefix(home).map_err(|_| CONFLICT)?;
    if !home.is_absolute() || fs::canonicalize(home).ok().as_deref() != Some(home) {
        return Err(CONFLICT);
    }
    let mut directory = home.to_path_buf();
    for part in relative.components() {
        let std::path::Component::Normal(part) = part else {
            return Err(CONFLICT);
        };
        directory.push(part);
        match fs::DirBuilder::new().mode(0o700).create(&directory) {
            Ok(()) => {}
            Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => {}
            Err(_) => return Err(CONFLICT),
        }
        let info = fs::symlink_metadata(&directory).map_err(|_| CONFLICT)?;
        if !info.is_dir() || info.uid() != uid || info.mode() & 0o022 != 0 {
            return Err(CONFLICT);
        }
    }
    let installed = extensions.join(WINRECTS);
    let check_installed = || {
        let info = fs::symlink_metadata(&installed).map_err(|_| CONFLICT)?;
        if !info.is_dir() || info.uid() != uid || info.mode() & 0o022 != 0 {
            return Err(CONFLICT);
        }
        for (file, hash) in ASSETS {
            checked_file(&installed.join(file), hash).map_err(|_| CONFLICT)?;
        }
        Ok(())
    };
    match fs::symlink_metadata(&installed) {
        Ok(_) => return check_installed(),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
        Err(_) => return Err(CONFLICT),
    }
    let staging = tempfile::Builder::new()
        .prefix(".coffee-winrects-")
        .tempdir_in(extensions)
        .map_err(|_| CONFLICT)?;
    write_winrects(driver, staging.path())?;
    let src = CString::new(staging.path().as_os_str().as_bytes()).map_err(|_| CONFLICT)?;
    let dst = CString::new(installed.as_os_str().as_bytes()).map_err(|_| CONFLICT)?;
    if unsafe {
        libc::renameat2(
            libc::AT_FDCWD,
            src.as_ptr(),
            libc::AT_FDCWD,
            dst.as_ptr(),
            libc::RENAME_NOREPLACE,
        )
    } == 0
    {
        return Ok(());
    }
    // Another preparation may have published the same files.
    check_installed()
}

#[cfg(test)]
#[test]
fn original_winrects_keeps_conflicting_extensions_and_discards_partial_staging() {
    let home = tempfile::tempdir().unwrap();
    let extensions = home.path().join(".local/share/gnome-shell/extensions");
    let driver = home.path().join("cua/cua-driver");
    let uid = crate::linux::caller_uid().unwrap();
    assert_eq!(
        stage_original_winrects(home.path(), &extensions, &driver, uid),
        Err("desktop_helper_digest")
    );
    assert!(fs::read_dir(&extensions).unwrap().next().is_none());

    let installed = extensions.join(WINRECTS);
    fs::create_dir(&installed).unwrap();
    let metadata = installed.join("metadata.json");
    fs::write(&metadata, b"existing extension").unwrap();
    assert_eq!(
        stage_original_winrects(home.path(), &extensions, &driver, uid),
        Err("winrects_conflict")
    );
    assert_eq!(fs::read(&metadata).unwrap(), b"existing extension");
}

fn kde(
    root: &Path,
    driver: &Path,
    policy: &VirtualPolicy,
    env: &mut Fields,
) -> Result<(), &'static str> {
    let menus = root.join("plasma-menus/menus");
    fs::create_dir_all(&menus).map_err(|_| "desktop_helper_stage")?;
    fs::copy(
        "/etc/xdg/menus/plasma-applications.menu",
        menus.join("plasma-applications.menu"),
    )
    .map_err(|_| "desktop_helper_stage")?;
    env.insert("XDG_CURRENT_DESKTOP".into(), "KDE".into());
    env.insert("XDG_SESSION_DESKTOP".into(), "plasma".into());
    env.insert("XDG_MENU_PREFIX".into(), "plasma-".into());
    env.insert(
        "XDG_CONFIG_DIRS".into(),
        path(menus.parent().ok_or("desktop_helper_stage")?)?.into(),
    );
    if let Some(helper) = &policy.kwin_helper {
        check_abi(env)?;
        let bytes = checked_file(&helper.path, &helper.sha256)?;
        let plugins = root.join("kwin-plugins");
        let effects = plugins.join("kwin/effects/plugins");
        fs::create_dir_all(&effects).map_err(|_| "desktop_helper_stage")?;
        write_private(&effects.join("cua_kwin_target_helper.so"), &bytes, 0o500)?;
        write_private(
            &root.join("config/kwinrc"),
            b"[Plugins]\ncua_kwin_target_helperEnabled=true\n",
            0o600,
        )?;
        env.insert("QT_PLUGIN_PATH".into(), path(&plugins)?.into());
        env.insert(
            "PI_COFFEE_PRIVATE_CONTROLLER".into(),
            std::process::id().to_string(),
        );
        let birth =
            crate::linux::window_process(crate::linux::caller_uid()?, std::process::id())?.birth;
        env.insert(
            "PI_COFFEE_PRIVATE_CONTROLLER_BIRTH".into(),
            birth.to_string(),
        );
    }
    let mut isolated = env.clone();
    isolated.remove("QT_PLUGIN_PATH");
    isolated.remove("PI_COFFEE_PRIVATE_CONTROLLER");
    isolated.remove("PI_COFFEE_PRIVATE_CONTROLLER_BIRTH");
    isolated.insert("QT_QPA_PLATFORM".into(), "offscreen".into());
    // Cua's documented permission switch applies to the private profile.
    // It must never connect to the physical login's session bus.
    isolated.insert(
        "DBUS_SESSION_BUS_ADDRESS".into(),
        format!("unix:path={}/unconnected-bus", path(root)?),
    );
    run_timeout(
        path(driver)?,
        &["kwin-capture", "on"],
        Some(&isolated),
        None,
        64 * 1024,
        Duration::from_secs(14),
    )
    .map_err(|_| "desktop_helper_stage")?;
    Ok(())
}

fn check_abi(env: &Fields) -> Result<(), &'static str> {
    for row in include_str!("../../../tools/r13/kwin/abi.lock").lines() {
        let (package, expected) = row.split_once(' ').ok_or("kwin_abi_mismatch")?;
        let version = run_timeout(
            "/usr/bin/dpkg-query",
            &["-W", "-f=${Version}", package],
            Some(env),
            None,
            4096,
            Duration::from_secs(3),
        )
        .map_err(|_| "kwin_abi_mismatch")?;
        if version != expected.as_bytes() {
            return Err("kwin_abi_mismatch");
        }
    }
    Ok(())
}

const HELPER: &str = "desktop_helper_unavailable";
const CHANGED: &str = "nested_target_changed";
const DBUS: &str = "org.freedesktop.DBus";
const DBUS_PATH: &str = "/org/freedesktop/DBus";

fn dbus_value<T: DeserializeOwned>(
    env: &Fields,
    name: &str,
    object: &str,
    interface: &str,
    method: &str,
    args: &[&str],
    limit: usize,
) -> Result<T, &'static str> {
    let address = env.get("DBUS_SESSION_BUS_ADDRESS").ok_or(HELPER)?;
    let address = format!("--address={address}");
    let mut command = vec![
        address.as_str(),
        "--json=short",
        "--timeout=2s",
        "call",
        name,
        object,
        interface,
        method,
    ];
    command.extend_from_slice(args);
    let bytes = run_timeout(
        "/usr/bin/busctl",
        &command,
        Some(env),
        None,
        limit,
        Duration::from_millis(2900),
    )
    .map_err(|_| HELPER)?;
    #[derive(Deserialize)]
    struct Reply<T> {
        data: [T; 1],
    }
    let Reply { data: [reply] } = serde_json::from_slice(&bytes).map_err(|_| HELPER)?;
    Ok(reply)
}

#[derive(Deserialize)]
struct Target {
    #[serde(flatten)]
    placement: CompositorPlacement,
    uuid: Option<String>,
    #[serde(default)]
    id: u64,
    token: Option<u64>,
    pid: i64,
    #[serde(default)]
    focused: bool,
    #[serde(default)]
    active: bool,
    visible: Option<bool>,
    #[serde(default)]
    minimized: bool,
}

impl OriginalGnome {
    pub fn focused(
        &self,
        seat: &crate::linux::Seat,
        pid: u32,
        window: u64,
    ) -> Result<bool, &'static str> {
        let env = seat.driver_environment().ok_or(HELPER)?;
        let bound = || {
            seat.current()
                && dbus_value::<String>(
                    env,
                    DBUS,
                    DBUS_PATH,
                    DBUS,
                    "GetNameOwner",
                    &["s", WINRECTS_NAME],
                    4096,
                )
                .is_ok_and(|owner| owner == self.owner)
        };
        if !bound() {
            return Err(HELPER);
        }
        let content: String = dbus_value(
            env,
            &self.owner,
            WINRECTS_PATH,
            WINRECTS_NAME,
            "GetRects",
            &[],
            1024 * 1024,
        )?;
        let rows: Vec<Target> = serde_json::from_str(&content).map_err(|_| HELPER)?;
        let mut matching = rows
            .iter()
            .filter(|row| row.pid == i64::from(pid) && row.id.max(1) == window);
        let result = matching.next().is_some_and(|row| {
            row.focused
                && !row.minimized
                && row.visible != Some(false)
                && row.placement.w > 0.0
                && row.placement.h > 0.0
        }) && matching.next().is_none();
        if !bound() {
            return Err(HELPER);
        }
        Ok(result)
    }
}

// GetRects and GetWindows use w/h instead of width/height.
#[derive(Clone, Copy, Deserialize, PartialEq)]
struct CompositorPlacement {
    x: f64,
    y: f64,
    w: f64,
    h: f64,
}

impl CompositorPlacement {
    fn stage(self) -> Option<StagePlacement> {
        Some(StagePlacement {
            x: integer(self.x)?,
            y: integer(self.y)?,
            width: integer(self.w)?,
            height: integer(self.h)?,
        })
    }
}

#[derive(Deserialize, PartialEq, Eq)]
struct Stage {
    pid: u32,
    window_id: u64,
    bounds: StagePlacement,
    is_on_screen: bool,
}

pub struct Nested {
    session: Session,
    name: &'static str,
    object: &'static str,
    owner: String,
    version: u32,
    outer: Option<Driver>,
}

impl Nested {
    pub fn bind(session: &Session) -> Result<Self, &'static str> {
        let (name, object) = match session.desktop() {
            Desktop::GnomeWayland => (WINRECTS_NAME, WINRECTS_PATH),
            Desktop::KdeWayland if session.kwin_capture() => {
                ("org.cua.KWinTarget", "/org/cua/KWinTarget")
            }
            _ => return Err(HELPER),
        };
        let mut helper = Self {
            session: session.clone(),
            name,
            object,
            owner: String::new(),
            version: 0,
            outer: None,
        };
        helper.owner = helper.broker("GetNameOwner", name)?;
        let valid_owner = helper
            .owner
            .strip_prefix(':')
            .and_then(|id| id.split_once('.'))
            .is_some_and(|(a, b)| {
                [a, b]
                    .into_iter()
                    .all(|part| !part.is_empty() && part.bytes().all(|b| b.is_ascii_digit()))
            });
        if !session.current()
            || !valid_owner
            || helper.broker::<u32>("GetConnectionUnixUser", &helper.owner)? != session.uid()
            || helper.broker::<u32>("GetConnectionUnixProcessID", &helper.owner)?
                != session.compositor()
            || helper.kde()
                && helper.broker::<String>("GetNameOwner", "org.kde.KWin")? != helper.owner
        {
            return Err(HELPER);
        }
        helper.version = helper.call("GetVersion", &[], 4096)?;
        let valid_version = if helper.kde() {
            matches!(helper.version, 1 | 2) && helper.kwin_enabled()
        } else {
            (9..=13).contains(&helper.version)
        };
        if !valid_version || !helper.current() {
            return Err(HELPER);
        }
        Ok(helper)
    }

    fn kde(&self) -> bool {
        self.session.desktop() == Desktop::KdeWayland
    }

    fn broker<T: DeserializeOwned>(&self, method: &str, value: &str) -> Result<T, &'static str> {
        self.bus(DBUS, DBUS_PATH, DBUS, method, &["s", value], 4096)
    }

    fn call<T: DeserializeOwned>(
        &self,
        method: &str,
        args: &[&str],
        limit: usize,
    ) -> Result<T, &'static str> {
        self.bus(&self.owner, self.object, self.name, method, args, limit)
    }

    fn bus<T: DeserializeOwned>(
        &self,
        name: &str,
        object: &str,
        interface: &str,
        method: &str,
        args: &[&str],
        limit: usize,
    ) -> Result<T, &'static str> {
        dbus_value(
            self.session.driver_environment(),
            name,
            object,
            interface,
            method,
            args,
            limit,
        )
    }

    fn current(&self) -> bool {
        self.session.current()
            && self
                .broker::<String>("GetNameOwner", self.name)
                .is_ok_and(|owner| owner == self.owner)
            && self.session.current()
    }

    fn kwin_enabled(&self) -> bool {
        self.session.kwin_capture()
            && text_output(self.session.driver(), self.session.driver_environment()).is_ok_and(
                |status| {
                    status.lines().any(|line| line == "kwin window capture: on")
                        && !status.lines().any(|line| line.starts_with("kept off:"))
                        && status.lines().any(|line| {
                            line.starts_with("desktop entry: /")
                                && line.ends_with("/ai.cua.driver.desktop")
                        })
                },
            )
    }

    pub fn can_click(&self, window: u64) -> bool {
        !self.kde() || self.version == 2 && plasma_window(window)
    }

    fn target(&self, driver: &mut Driver, pid: u32, window: u64) -> Result<Target, &'static str> {
        if !self.current() || self.session.window(pid, window).is_err() {
            return Err(CHANGED);
        }
        let method = if self.kde() { "GetWindows" } else { "GetRects" };
        let content: String = self.call(method, &[], 1024 * 1024)?;
        let rows: Vec<Target> = serde_json::from_str(&content).map_err(|_| HELPER)?;
        let choices = rows.into_iter().filter(|r| r.pid == i64::from(pid));
        let placement = if self.kde() && plasma_window(window) {
            Some(plasma_placement(driver, pid, window)?)
        } else {
            None
        };
        let mut choices = choices.filter(|row| match placement {
            Some(placement) => row.placement.stage() == Some(placement),
            None if self.kde() => row.token == Some(window),
            None => row.id.max(1) == window,
        });
        let row = choices.next().ok_or(CHANGED)?;
        if choices.next().is_some()
            || row.minimized
            || row.visible == Some(false)
            || row.placement.w <= 0.0
            || row.placement.h <= 0.0
            || self.kde() && !row.uuid.as_deref().is_some_and(uuid)
            || !self.current()
            || self.session.window(pid, window).is_err()
        {
            return Err(CHANGED);
        }
        Ok(row)
    }

    fn is_focused(&self, target: &Target, window: u64) -> Result<bool, &'static str> {
        if !self.kde() {
            return Ok(target.focused && self.current());
        }
        if !self.can_click(window) || !target.active {
            return Ok(false);
        }
        let id = target.uuid.as_deref().ok_or(CHANGED)?;
        let content: String = self.call("GetFocus", &["s", id], 8192)?;
        let focus: Value = serde_json::from_str(&content).map_err(|_| HELPER)?;
        Ok(focus["known"] == true
            && focus["active"] == true
            && focus["keyboard"] == true
            && self.current())
    }

    pub fn focused(
        &self,
        driver: &mut Driver,
        pid: u32,
        window: u64,
    ) -> Result<bool, &'static str> {
        self.is_focused(&self.target(driver, pid, window)?, window)
    }

    pub fn recover_frame(&self, driver: &mut Driver, capture: &mut Value, pid: u32, window: u64) {
        if !self.kde()
            || !self.can_click(window)
            || capture["pid"] != pid
            || capture["window_id"] != window
            || capture["screenshot_error"]["code"] != "surface_identity_unproven"
        {
            return;
        }
        if let Ok(frame) = self.software_frame(driver, pid, window) {
            if let Some(capture) = capture.as_object_mut() {
                capture.remove("screenshot_error");
                capture.remove("screenshot_blank");
                capture.extend(frame);
            }
        }
    }

    fn software_frame(
        &self,
        driver: &mut Driver,
        pid: u32,
        window: u64,
    ) -> Result<serde_json::Map<String, Value>, &'static str> {
        if !self.kwin_enabled() || self.call::<u32>("CoffeeRustPolicyVersion", &[], 4096)? != 1 {
            return Err(HELPER);
        }
        let first = self.target(driver, pid, window)?;
        let placement = first.placement.stage().ok_or(CHANGED)?;
        let uuid = first.uuid.as_deref().ok_or(CHANGED)?;
        let data: String =
            self.call("CoffeeWindowPng", &["su", uuid, &pid.to_string()], 12 << 20)?;
        if data.is_empty()
            || data.len() > 11 << 20
            || u64::from(placement.width) * u64::from(placement.height) > 6_000_000
        {
            return Err(HELPER);
        }
        let result = json!({
            "image":{"data":data,"mimeType":"image/png","source":"kwin_software_window"},
            "capture_id":crate::desktop::nonce("nested-kwin:")?,
            "coordinate_frame":"window","screenshot_frame_valid":true,"screenshot_scale":1,
            "screenshot_width":placement.width,"screenshot_height":placement.height
        });
        validate_window_png(&result)?;
        let last = self.target(driver, pid, window)?;
        if last.uuid != first.uuid
            || last.placement != first.placement
            || !self.kwin_enabled()
            || !self.current()
        {
            return Err(CHANGED);
        }
        match result {
            Value::Object(frame) => Ok(frame),
            _ => Err(HELPER),
        }
    }

    pub fn prepare_click(
        &mut self,
        driver: &mut Driver,
        frame: &Value,
        pid: u32,
        window: u64,
        point: (u32, u32),
    ) -> Result<Click, &'static str> {
        if !self.can_click(window)
            || !self.current()
            || frame["pid"] != pid
            || frame["window_id"] != window
            || frame["coordinate_frame"] != "window"
        {
            return Err(CHANGED);
        }
        let target = self.target(driver, pid, window)?;
        let placement = target.placement.stage().ok_or(CHANGED)?;
        if !self.is_focused(&target, window)? {
            return Err("focus_required");
        }
        if self.outer.is_none() {
            self.outer = Some(Driver::open(
                self.session.driver(),
                Some(&self.session.outer_environment()),
            )?);
        }
        let outer = self.outer.as_mut().ok_or(HELPER)?;
        let stage = read_stage(outer, self.session.compositor())?;
        let shot = outer.observe(
            "get_window_state",
            json!({
                "pid":stage.pid,"window_id":stage.window_id,"include_accessibility_tree":false,
                "include_screenshot":true,"max_image_dimension":0,"timeout_ms":3300
            }),
        )?;
        if shot["pid"] != stage.pid
            || shot["window_id"] != stage.window_id
            || shot["coordinate_frame"] != "window"
            || bounds(&shot["window_bounds"]) != Some(stage.bounds)
        {
            return Err(CHANGED);
        }
        let point = nested_click_point(frame, &shot, placement, stage.bounds, point)?;
        let capture = shot["capture_id"]
            .as_str()
            .filter(|id| !id.is_empty())
            .ok_or(HELPER)?
            .to_owned();
        if stage != read_stage(outer, self.session.compositor())? {
            return Err(CHANGED);
        }
        let latest = self.target(driver, pid, window)?;
        if latest.uuid != target.uuid
            || latest.placement != target.placement
            || !self.is_focused(&latest, window)?
        {
            return Err(CHANGED);
        }
        Ok(Click {
            stage,
            capture,
            point,
            created: Instant::now(),
        })
    }

    pub fn dispatch_click(&mut self, ready: Click, count: u8) -> Result<Delivery, &'static str> {
        if ready.created.elapsed() > Duration::from_secs(1) || !self.session.current() {
            return Err(CHANGED);
        }
        let outer = self.outer.as_mut().ok_or(HELPER)?;
        Ok(outer.click(
            ready.stage.pid,
            ready.stage.window_id,
            &ready.capture,
            ready.point,
            count,
        ))
    }

    pub fn close(&mut self) -> bool {
        self.outer.take().is_none_or(|mut driver| driver.close())
    }
}

pub struct Click {
    stage: Stage,
    capture: String,
    point: (u32, u32),
    created: Instant,
}

fn plasma_window(window: u64) -> bool {
    (0xe000_0000..0xf000_0000).contains(&window)
}

fn uuid(id: &str) -> bool {
    id.len() == 36
        && id.bytes().enumerate().all(|(index, byte)| match index {
            8 | 13 | 18 | 23 => byte == b'-',
            _ => byte.is_ascii_hexdigit(),
        })
}

fn integer(value: f64) -> Option<u32> {
    ((0.0..=f64::from(u32::MAX)).contains(&value) && value.fract() == 0.0).then_some(value as u32)
}

fn bounds(value: &Value) -> Option<StagePlacement> {
    serde_json::from_value(value.clone()).ok()
}

fn plasma_placement(
    driver: &mut Driver,
    pid: u32,
    window: u64,
) -> Result<StagePlacement, &'static str> {
    let roster = driver.observe("list_windows", json!({"pid":pid}))?;
    if roster["truncated"] == true {
        return Err(CHANGED);
    }
    let rows = roster["windows"].as_array().ok_or(CHANGED)?;
    let mut matches = rows
        .iter()
        .filter(|row| row["pid"] == pid && row["window_id"] == window);
    let row = matches.next().ok_or(CHANGED)?;
    if matches.next().is_some() || row["is_on_screen"] != true {
        return Err(CHANGED);
    }
    let placement = bounds(&row["bounds"]).ok_or(CHANGED)?;
    if rows
        .iter()
        .filter(|row| row["pid"] == pid && bounds(&row["bounds"]) == Some(placement))
        .count()
        != 1
    {
        return Err(CHANGED);
    }
    Ok(placement)
}

fn read_stage(driver: &mut Driver, compositor: u32) -> Result<Stage, &'static str> {
    let r = driver.observe("list_windows", json!({}))?;
    let [row] = r["windows"].as_array().ok_or(CHANGED)?.as_slice() else {
        return Err(CHANGED);
    };
    let row: Stage = serde_json::from_value(row.clone()).map_err(|_| CHANGED)?;
    if r["truncated"] == true || row.pid != compositor || row.window_id == 0 || !row.is_on_screen {
        return Err(CHANGED);
    }
    Ok(row)
}

fn text_output(driver: &Path, env: &Fields) -> Result<String, &'static str> {
    let bytes = run_timeout(
        path(driver)?,
        &["kwin-capture", "status"],
        Some(env),
        None,
        64 << 10,
        Duration::from_secs(6),
    )
    .map_err(|_| HELPER)?;
    String::from_utf8(bytes).map_err(|_| HELPER)
}
