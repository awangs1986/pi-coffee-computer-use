//! Resolve the SSH account's existing graphical login using the same logind
//! evidence as R13.2. The driver gets only the verified desktop environment.
use crate::platform::WindowIdentity;
use serde_json::{json, Value};
use std::collections::BTreeMap;
use std::fs;
use std::os::unix::fs::{FileTypeExt, MetadataExt};
use std::path::{Component, Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

#[cfg(test)]
pub(crate) mod recovery_fixture;

pub type Fields = BTreeMap<String, String>;
const LIMIT: usize = 256 * 1024;
const LOGINCTL: &str = "/usr/bin/loginctl";

#[derive(Clone, PartialEq, Eq)]
pub struct Seat {
    uid: u32,
    login: [String; 7],
    graphical: Fields,
    sockets: Vec<(u64, u64)>,
    #[cfg(test)]
    fixture: Option<WindowIdentity>,
}

fn command(
    path: &str,
    args: &[&str],
    environment: Option<&Fields>,
) -> Result<String, &'static str> {
    #[cfg(test)]
    if let Some(root) = recovery_fixture::root() {
        return recovery_fixture::run(&root, path, args);
    }
    let output =
        crate::system_command::run(path, args, environment, None, LIMIT).map_err(|error| {
            if error.kind() == std::io::ErrorKind::PermissionDenied
                && args.get(1) == Some(&"unlock-session")
            {
                "desktop_authentication_required"
            } else {
                "desktop_session_unavailable"
            }
        })?;
    String::from_utf8(output).map_err(|_| "desktop_session_unknown")
}

fn fields(raw: &str) -> Fields {
    raw.lines()
        .filter_map(|line| line.split_once('='))
        .map(|(field, value)| (field.into(), value.into()))
        .collect()
}

fn name(input: &str) -> bool {
    !input.is_empty()
        && input.len() <= 128
        && input.as_bytes()[0].is_ascii_alphanumeric()
        && input
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || b"_.-".contains(&c))
}

fn value<'a>(fields: &'a Fields, key: &str) -> &'a str {
    fields.get(key).map(String::as_str).unwrap_or_default()
}

fn identify(uid: u32, user: &str) -> Result<Fields, &'static str> {
    let list = command(
        LOGINCTL,
        &["list-sessions", "--no-legend", "--no-pager"],
        None,
    )?;
    let uid = uid.to_string();
    let mut graphical = None;
    for line in list.lines() {
        let mut row = line.split_whitespace();
        let Some(id) = row.next() else { continue };
        if row.next() != Some(uid.as_str()) {
            continue;
        }
        if !name(id) {
            return Err("desktop_session_unknown");
        }
        let info = fields(&command(
            LOGINCTL,
            &[
                "show-session",
                id,
                "--no-pager",
                "--all",
                "--property=Id",
                "--property=User",
                "--property=Name",
                "--property=Class",
                "--property=State",
                "--property=Remote",
                "--property=Type",
                "--property=Active",
                "--property=LockedHint",
                "--property=Seat",
                "--property=Desktop",
                "--property=TimestampMonotonic",
                "--property=Leader",
                "--property=Display",
            ],
            None,
        )?);
        if value(&info, "Id") != id || value(&info, "User") != uid || value(&info, "Name") != user {
            return Err("desktop_identity_changed");
        }
        if value(&info, "Class") == "user" && matches!(value(&info, "Type"), "wayland" | "x11") {
            if graphical.replace(info).is_some() {
                return Err("desktop_session_ambiguous");
            }
        }
    }
    let row = graphical.ok_or("desktop_login_required")?;
    if value(&row, "Active") != "yes"
        || value(&row, "State") != "active"
        || value(&row, "Remote") != "no"
        || !name(value(&row, "Seat"))
    {
        return Err("desktop_session_inactive");
    }
    match value(&row, "LockedHint") {
        "yes" | "no" => {}
        _ => return Err("desktop_session_unknown"),
    }
    if !["Leader", "TimestampMonotonic"].into_iter().all(|key| {
        value(&row, key)
            .parse::<u64>()
            .is_ok_and(|number| number > 0)
    }) {
        return Err("desktop_session_unknown");
    }
    Ok(row)
}

fn socket(path: &Path, uid: u32, root_allowed: bool) -> Result<(u64, u64), &'static str> {
    let info = fs::symlink_metadata(path).map_err(|_| "desktop_runtime_untrusted")?;
    if !info.file_type().is_socket() || !(info.uid() == uid || root_allowed && info.uid() == 0) {
        return Err("desktop_runtime_untrusted");
    }
    Ok((info.dev(), info.ino()))
}

pub fn credentials(uid: u32) -> Result<(String, PathBuf), &'static str> {
    if uid == 0 {
        return Err("desktop_identity_changed");
    }
    let number = uid.to_string();
    let raw = command("/usr/bin/getent", &["passwd", &number], None)?;
    let entry: Vec<_> = raw.trim_end().split(':').collect();
    if entry.len() != 7
        || entry[2] != number
        || entry[0].is_empty()
        || !Path::new(entry[5]).is_absolute()
    {
        return Err("desktop_identity_changed");
    }
    Ok((entry[0].into(), PathBuf::from(entry[5])))
}

pub fn caller_uid() -> Result<u32, &'static str> {
    let uid = unsafe { libc::getuid() };
    if unsafe { libc::geteuid() } != uid {
        return Err("desktop_identity_changed");
    }
    Ok(uid)
}

fn login_key(uid: u32, row: &Fields) -> Result<[String; 7], &'static str> {
    let boot = fs::read_to_string("/proc/sys/kernel/random/boot_id")
        .map_err(|_| "desktop_session_unknown")?;
    let boot = boot.trim();
    if boot.len() != 36 || !boot.bytes().all(|c| c.is_ascii_hexdigit() || c == b'-') {
        return Err("desktop_session_unknown");
    }
    Ok([
        boot.into(),
        uid.to_string(),
        value(row, "Id").into(),
        value(row, "Seat").into(),
        value(row, "Type").into(),
        value(row, "Leader").into(),
        value(row, "TimestampMonotonic").into(),
    ])
}

fn instance(login: &[String; 7]) -> Result<String, &'static str> {
    // R13's seat service hashes the UID as a JSON number.
    let uid: u32 = login[1].parse().map_err(|_| "desktop_session_unknown")?;
    let encoded =
        json!([login[0], uid, login[2], login[3], login[4], login[5], login[6]]).to_string();
    Ok(cu_core::journal::digest(encoded.as_bytes()))
}

pub struct RecoveryTarget {
    uid: u32,
    user: String,
    login: [String; 7],
    pub instance: String,
}

impl RecoveryTarget {
    pub fn bind(uid: u32, session: &str, seat: &str) -> Result<Self, &'static str> {
        let (user, _) = credentials(uid)?;
        let current = identify(uid, &user)?;
        if !name(session)
            || !name(seat)
            || value(&current, "Id") != session
            || value(&current, "Seat") != seat
            || value(&current, "LockedHint") != "yes"
        {
            return Err("desktop_service_denied");
        }
        let login = login_key(uid, &current)?;
        let instance = instance(&login)?;
        Ok(Self {
            uid,
            user,
            login,
            instance,
        })
    }

    pub fn resume_request(&self) -> Value {
        json!({"v":1,"op":"resume","id":self.login[2],"uid":self.uid,"seat":self.login[3],
            "type":self.login[4],"leader":self.login[5],"timestamp":self.login[6],
            "instance":self.instance})
    }

    pub fn locked(&self) -> Result<bool, &'static str> {
        let row = identify(self.uid, &self.user)?;
        if login_key(self.uid, &row)? != self.login {
            return Err("desktop_session_changed");
        }
        Ok(value(&row, "LockedHint") == "yes")
    }

    pub fn change(&self, locked: bool) -> Result<(), &'static str> {
        let action = if locked {
            "lock-session"
        } else {
            "unlock-session"
        };
        command(
            LOGINCTL,
            &["--no-ask-password", action, &self.login[2]],
            None,
        )
        .map(|_| ())
    }
}

pub fn seat_status() -> Value {
    let state = (|| {
        let uid = caller_uid()?;
        let (user, home) = credentials(uid)?;
        let row = identify(uid, &user)?;
        let identity = instance(&login_key(uid, &row)?)?;
        if value(&row, "LockedHint") == "yes" {
            return Ok(
                json!({"state":"locked","instance":identity,"reason":"desktop_session_locked"}),
            );
        }
        let seat = Seat::from_login(uid, user, home, row)?;
        if !seat.current() || seat.instance()? != identity {
            return Err("desktop_session_changed");
        }
        Ok(json!({"state":"active","instance":identity}))
    })();
    state.unwrap_or_else(|reason| json!({"state":"unavailable","reason":reason}))
}

impl Seat {
    pub fn open() -> Result<Self, &'static str> {
        let uid = caller_uid()?;
        let (user, home) = credentials(uid)?;
        let row = identify(uid, &user)?;
        if value(&row, "LockedHint") != "no" {
            return Err("desktop_session_locked");
        }
        Self::from_login(uid, user, home, row)
    }

    pub fn prepare(
        allow_reconnect: bool,
        expected: Option<&str>,
        policy: &cu_core::posix_apps::LoginConstraint,
        alive: &AtomicBool,
    ) -> Result<(Self, Option<crate::linux_seat::ManagedSeat>), &'static str> {
        let uid = caller_uid()?;
        let (user, home) = credentials(uid)?;
        let row = identify(uid, &user)?;
        if policy
            .seat
            .as_deref()
            .is_some_and(|seat| value(&row, "Seat") != seat)
            || policy
                .session_id
                .as_deref()
                .is_some_and(|id| value(&row, "Id") != id)
        {
            return Err("desktop_session_changed");
        }
        let locked = value(&row, "LockedHint") == "yes";
        if !alive.load(Ordering::Acquire) {
            return Err("desktop_session_cancelled");
        }
        let original = instance(&login_key(uid, &row)?)?;
        if expected.is_some_and(|instance| instance != original) {
            return Err("desktop_session_changed");
        }
        if !locked {
            return Self::from_login(uid, user, home, row).map(|seat| (seat, None));
        }
        if !allow_reconnect {
            return Err("desktop_session_locked");
        }
        let seat = Self::from_login(uid, user.clone(), home, row)?;
        if !seat.original_locked(&user) {
            return Err("desktop_session_changed");
        }
        let service = crate::linux_seat::ManagedSeat::resume(
            uid,
            &seat.login,
            &original,
            alive,
            policy.seat_service.unwrap_or(true),
        )?;
        if !alive.load(Ordering::Acquire) || !seat.current() || !service.active() {
            let _ = service.release();
            return Err(if seat.released() {
                "desktop_session_changed"
            } else {
                "display_return_unconfirmed"
            });
        }
        Ok((seat, Some(service)))
    }

    fn original_locked(&self, user: &str) -> bool {
        identify(self.uid, user).is_ok_and(|row| {
            value(&row, "LockedHint") == "yes"
                && login_key(self.uid, &row).is_ok_and(|login| login == self.login)
        })
    }

    pub fn released(&self) -> bool {
        self.graphical
            .get("USER")
            .is_some_and(|user| self.original_locked(user))
    }

    fn from_login(
        uid: u32,
        user: String,
        home: PathBuf,
        row: Fields,
    ) -> Result<Self, &'static str> {
        #[cfg(test)]
        if recovery_fixture::root().is_some() {
            return Ok(Self {
                uid,
                login: login_key(uid, &row)?,
                graphical: Fields::from([("USER".into(), user)]),
                sockets: Vec::new(),
                fixture: None,
            });
        }
        let runtime = PathBuf::from(format!("/run/user/{uid}"));
        let info = fs::symlink_metadata(&runtime).map_err(|_| "desktop_runtime_untrusted")?;
        if info.uid() != uid || !info.is_dir() || info.mode() & 0o077 != 0 {
            return Err("desktop_runtime_untrusted");
        }
        let mut sockets = vec![socket(&runtime.join("bus"), uid, false)?];
        let home_text = home.to_str().ok_or("desktop_runtime_untrusted")?;
        let runtime_text = runtime.to_str().ok_or("desktop_runtime_untrusted")?;
        let mut environment = Fields::from([
            ("PATH".into(), "/usr/bin:/bin".into()),
            ("LANG".into(), "C.UTF-8".into()),
            ("HOME".into(), home_text.into()),
            ("USER".into(), user.clone()),
            ("LOGNAME".into(), user),
            ("XDG_RUNTIME_DIR".into(), runtime_text.into()),
            (
                "DBUS_SESSION_BUS_ADDRESS".into(),
                format!("unix:path={runtime_text}/bus"),
            ),
            ("XDG_SESSION_ID".into(), value(&row, "Id").into()),
            ("XDG_SESSION_TYPE".into(), value(&row, "Type").into()),
            ("XDG_SEAT".into(), value(&row, "Seat").into()),
        ]);
        let exported = fields(&command(
            "/usr/bin/systemctl",
            &["--user", "--no-pager", "show-environment"],
            Some(&environment),
        )?);
        for (key, source) in [("XDG_SESSION_ID", "Id"), ("XDG_SESSION_TYPE", "Type")] {
            if exported
                .get(key)
                .is_some_and(|item| !item.is_empty() && item != value(&row, source))
            {
                return Err("desktop_session_changed");
            }
        }
        let desktop = exported
            .get("XDG_CURRENT_DESKTOP")
            .filter(|item| !item.is_empty())
            .map_or_else(|| value(&row, "Desktop"), String::as_str);
        if desktop.len() <= 128
            && !desktop.is_empty()
            && desktop
                .bytes()
                .all(|c| c.is_ascii_alphanumeric() || b"_.:-".contains(&c))
        {
            environment.insert("XDG_CURRENT_DESKTOP".into(), desktop.into());
        }
        if value(&row, "Type") == "x11" {
            let display = exported
                .get("DISPLAY")
                .map_or_else(|| value(&row, "Display"), String::as_str);
            let number = display_number(display).ok_or("desktop_session_changed")?;
            if !value(&row, "Display").is_empty()
                && display_number(value(&row, "Display")) != Some(number)
            {
                return Err("desktop_session_changed");
            }
            sockets.push(socket(
                &PathBuf::from(format!("/tmp/.X11-unix/X{number}")),
                uid,
                true,
            )?);
            let auth = exported
                .get("XAUTHORITY")
                .map_or_else(|| home.join(".Xauthority"), PathBuf::from);
            let private_tmp = auth
                .strip_prefix("/tmp")
                .ok()
                .and_then(Path::to_str)
                .and_then(|name| name.strip_prefix("xauth_"))
                .is_some_and(|suffix| {
                    !suffix.is_empty() && suffix.bytes().all(|c| c.is_ascii_alphanumeric())
                });
            if auth.components().any(|item| item == Component::ParentDir)
                || !(auth.starts_with(&home) || auth.starts_with(&runtime) || private_tmp)
            {
                return Err("desktop_runtime_untrusted");
            }
            let file = fs::symlink_metadata(&auth).map_err(|_| "desktop_runtime_untrusted")?;
            if file.uid() != uid || !file.is_file() || file.mode() & 0o077 != 0 {
                return Err("desktop_runtime_untrusted");
            }
            sockets.push((file.dev(), file.ino()));
            environment.insert("DISPLAY".into(), display.into());
            environment.insert(
                "XAUTHORITY".into(),
                auth.to_str().ok_or("desktop_runtime_untrusted")?.into(),
            );
        } else {
            let display = value(&exported, "WAYLAND_DISPLAY");
            if !display.starts_with("wayland-") || !name(display) {
                return Err("display_unavailable");
            }
            sockets.push(socket(&runtime.join(display), uid, false)?);
            environment.insert("WAYLAND_DISPLAY".into(), display.into());
            environment.insert("CUA_DRIVER_RS_ENABLE_WAYLAND".into(), "1".into());
        }
        Ok(Self {
            uid,
            login: login_key(uid, &row)?,
            graphical: environment,
            sockets,
            #[cfg(test)]
            fixture: None,
        })
    }

    #[cfg(test)]
    pub fn unlocked_fixture(focused: bool) -> Self {
        Self {
            uid: 1,
            login: Default::default(),
            graphical: Fields::from([("XDG_SESSION_TYPE".into(), "x11".into())]),
            sockets: vec![],
            fixture: Some(WindowIdentity {
                birth: 12,
                thread: 1,
                owner: 0,
                rectangle: [0, 0, 2, 2],
                dpi: 96,
                focused,
            }),
        }
    }

    pub fn current(&self) -> bool {
        #[cfg(test)]
        if self.fixture.is_some() {
            return true;
        }
        Self::open().is_ok_and(|current| current == *self)
    }

    pub fn instance(&self) -> Result<String, &'static str> {
        instance(&self.login)
    }

    pub fn driver_environment(&self) -> Option<&Fields> {
        Some(&self.graphical)
    }

    pub fn window(&self, pid: u32, id: u64) -> Result<WindowIdentity, &'static str> {
        if pid == 0 || id == 0 || !self.current() {
            return Err("desktop_session_changed");
        }
        #[cfg(test)]
        if let Some(window) = self.fixture {
            return Ok(window);
        }
        let mut window = window_process(self.uid, pid)?;
        if self
            .graphical
            .get("XDG_SESSION_TYPE")
            .is_some_and(|kind| kind == "x11")
        {
            window.focused = x11_focused(&self.graphical, pid, id);
        }
        self.current()
            .then_some(window)
            .ok_or("desktop_session_changed")
    }
}

pub fn x11_focused(env: &Fields, pid: u32, id: u64) -> bool {
    let query = |args: &[&str], property: &str| {
        std::str::from_utf8(
            &crate::system_command::run_timeout(
                "/usr/bin/xprop",
                args,
                Some(env),
                None,
                4096,
                Duration::from_millis(1200),
            )
            .ok()?,
        )
        .ok()?
        .lines()
        .find_map(|line| {
            let line = line.strip_prefix(property)?;
            let separator = line.find(['=', '#'])?;
            Some(line[separator + 1..].trim().to_owned())
        })
    };
    let active = || {
        query(&["-root", "_NET_ACTIVE_WINDOW"], "_NET_ACTIVE_WINDOW")
            .and_then(|value| u64::from_str_radix(value.strip_prefix("0x")?, 16).ok())
    };
    if active() != Some(id) {
        return false;
    }
    let window = format!("0x{id:x}");
    query(&["-id", &window, "_NET_WM_PID"], "_NET_WM_PID")
        .and_then(|value| value.parse::<u32>().ok())
        == Some(pid)
        && active() == Some(id)
}

pub fn window_process(uid: u32, pid: u32) -> Result<WindowIdentity, &'static str> {
    let path = PathBuf::from(format!("/proc/{pid}"));
    let info = fs::symlink_metadata(&path).map_err(|_| "window_changed")?;
    if info.uid() != uid || !info.is_dir() {
        return Err("window_changed");
    }
    let stat = fs::read_to_string(path.join("stat")).map_err(|_| "window_changed")?;
    let (_, data) = stat.rsplit_once(") ").ok_or("window_changed")?;
    let birth = data
        .split_ascii_whitespace()
        .nth(19)
        .and_then(|n| n.parse().ok())
        .filter(|birth| *birth > 0)
        .ok_or("window_changed")?;
    // Linux Cua selects the window and proves its capture identity. This
    // read-only adapter makes no coordinate or focus claims.
    Ok(WindowIdentity {
        birth,
        thread: pid,
        owner: 0,
        rectangle: [0; 4],
        dpi: 0,
        focused: false,
    })
}

fn display_number(display: &str) -> Option<&str> {
    let local = display.strip_prefix(':')?;
    let (number, screen) = local.split_once('.').unwrap_or((local, "0"));
    if number.is_empty()
        || number.len() > 5
        || !number.bytes().all(|c| c.is_ascii_digit())
        || screen.is_empty()
        || screen.len() > 5
        || !screen.bytes().all(|c| c.is_ascii_digit())
    {
        return None;
    }
    Some(number)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    #[ignore = "requires the authorized one-shot administrator guardian on the test VM"]
    fn authorized_guardian_restores_an_original_locked_login() {
        let alive = AtomicBool::new(true);
        let before = seat_status();
        assert_eq!(before["state"], "locked");
        let original = before["instance"].as_str().unwrap();
        assert!(matches!(
            Seat::prepare(false, Some(original), &Default::default(), &alive),
            Err("desktop_session_locked")
        ));
        assert!(matches!(
            Seat::prepare(true, Some("another-login"), &Default::default(), &alive),
            Err("desktop_session_changed")
        ));
        assert_eq!(seat_status()["state"], "locked");

        let (seat, lease) =
            Seat::prepare(true, Some(original), &Default::default(), &alive).unwrap();
        let lease = lease.unwrap();
        assert!(lease.active());
        assert_eq!(seat_status(), json!({"state":"active","instance":original}));
        assert!(lease.release());
        assert!(seat.released());
        assert_eq!(seat_status(), before);
    }

    #[test]
    #[ignore = "run this test alone against the authorized guardian and expect exit 41"]
    fn authorized_guardian_restores_after_worker_exit_without_return() {
        let alive = AtomicBool::new(true);
        let before = seat_status();
        assert_eq!(before["state"], "locked");
        let original = before["instance"].as_str().unwrap();
        let (_, lease) = Seat::prepare(true, Some(original), &Default::default(), &alive).unwrap();
        assert!(lease.as_ref().is_some_and(|lease| lease.active()));
        assert_eq!(seat_status(), json!({"state":"active","instance":original}));
        std::process::exit(41);
    }
}
