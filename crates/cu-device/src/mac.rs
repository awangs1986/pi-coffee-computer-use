//! Console login probe for the macOS assistant. This uses the same system
//! evidence as R13.2 and can run before opening the Cua Driver application.
use crate::platform::WindowIdentity;
use crate::system_command;
use cu_core::journal::digest;
use serde_json::{json, Value};
use std::fs;
use std::os::unix::fs::MetadataExt;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};

const LIMIT: usize = 2 * 1024 * 1024;

fn extract(key: &str, format: &str, input: &[u8]) -> Result<Vec<u8>, &'static str> {
    system_command::run(
        "/usr/bin/plutil",
        &["-extract", key, format, "-o", "-", "-"],
        None,
        Some(input.into()),
        LIMIT,
    )
    .map_err(|_| "desktop_session_unknown")
}

struct Console {
    uid: u32,
    id: u64,
    instance: String,
    locked: bool,
}

fn console() -> Result<Console, &'static str> {
    let uid = unsafe { libc::getuid() };
    if uid == 0 || unsafe { libc::geteuid() } != uid {
        return Err("desktop_identity_changed");
    }
    let xml = system_command::run(
        "/usr/sbin/ioreg",
        &["-a", "-n", "Root", "-d", "1"],
        None,
        None,
        LIMIT,
    )
    .map_err(|_| "desktop_session_unknown")?;
    let (users, prefix) = match extract("0.IOConsoleUsers", "json", &xml) {
        Ok(users) => (users, "0."),
        Err(_) => (extract("IOConsoleUsers", "json", &xml)?, ""),
    };
    let users: Vec<Value> =
        serde_json::from_slice(&users).map_err(|_| "desktop_session_unknown")?;
    let mut consoles = users
        .iter()
        .filter(|row| row["kCGSSessionOnConsoleKey"] == true);
    let console = consoles.next().ok_or("desktop_login_required")?;
    if consoles.next().is_some()
        || console["kCGSSessionUserIDKey"] != uid
        || !console
            .get("kCGSessionLoginDoneKey")
            .or_else(|| console.get("kCGSSessionLoginDoneKey"))
            .is_some_and(|value| *value == true)
    {
        return Err("desktop_login_required");
    }
    let id = console
        .get("kCGSSessionIDKey")
        .or_else(|| console.get("kSCSecuritySessionID"))
        .and_then(Value::as_u64)
        .filter(|id| *id > 0)
        .ok_or("desktop_session_unknown")?;
    let generation = [
        "CGSSessionUniqueSessionUUID",
        "kSCSecuritySessionID",
        "kCGSSessionAuditIDKey",
    ]
    .into_iter()
    .filter_map(|key| console.get(key))
    .find(|value| value.is_number() || value.as_str().is_some_and(|id| !id.is_empty()))
    .ok_or("desktop_session_unknown")?;
    let owner = fs::metadata("/dev/console")
        .map_err(|_| "desktop_session_unknown")?
        .uid();
    if owner != uid {
        return Err("desktop_session_changed");
    }
    let user_locked = ["CGSSessionScreenIsLocked", "kCGSSessionScreenIsLockedKey"]
        .into_iter()
        .any(|key| console.get(key).is_some_and(|value| *value != false));
    let root_locked = match extract(&format!("{prefix}IOConsoleLocked"), "raw", &xml) {
        Ok(raw) => {
            let raw = String::from_utf8(raw).map_err(|_| "desktop_session_unknown")?;
            !matches!(
                raw.trim().to_ascii_lowercase().as_str(),
                "false" | "0" | "no"
            )
        }
        Err(_)
            if xml
                .windows(b"<key>IOConsoleLocked</key>".len())
                .any(|window| window == b"<key>IOConsoleLocked</key>") =>
        {
            return Err("desktop_session_unknown");
        }
        Err(_) => false,
    };
    Ok(Console {
        uid,
        id,
        instance: digest(json!([uid, id, generation]).to_string().as_bytes()),
        locked: user_locked || root_locked,
    })
}

pub fn seat_status() -> Value {
    match console() {
        Ok(seat) if seat.locked => {
            json!({"state":"locked","instance":seat.instance,"reason":"desktop_locked"})
        }
        Ok(seat) => json!({"state":"active","instance":seat.instance}),
        Err(reason) => json!({"state":"unavailable","reason":reason}),
    }
}

pub struct Seat(Console, std::cell::Cell<bool>);

impl Seat {
    pub fn wait_for_unlock(
        alive: &AtomicBool,
        expected: Option<&str>,
    ) -> Result<Self, &'static str> {
        Self::wait_for_login(alive, expected, None, Some(12000))
    }

    pub fn wait_for_login(
        alive: &AtomicBool,
        expected: Option<&str>,
        session_id: Option<&str>,
        resume_ms: Option<u64>,
    ) -> Result<Self, &'static str> {
        let first = console()?;
        if expected.is_some_and(|value| value != first.instance)
            || session_id.is_some_and(|id| id != first.id.to_string())
        {
            return Err("desktop_session_changed");
        }
        if first.locked && resume_ms.is_none() {
            return Err("desktop_session_locked");
        }
        let limit = resume_ms.unwrap_or(12000);
        if !(1..=30000).contains(&limit) {
            return Err("desktop_resume_timeout");
        }
        let deadline = Instant::now() + Duration::from_millis(limit);
        let mut latest = first;
        while latest.locked {
            if !alive.load(Ordering::Acquire) {
                return Err("binding_changed");
            }
            if Instant::now() >= deadline {
                return Err("desktop_resume_timeout");
            }
            std::thread::sleep(
                Duration::from_millis(500).min(deadline.saturating_duration_since(Instant::now())),
            );
            let after = console()?;
            if after.instance != latest.instance {
                return Err("desktop_session_changed");
            }
            latest = after;
        }
        if !alive.load(Ordering::Acquire) {
            return Err("binding_changed");
        }
        Ok(Self(latest, std::cell::Cell::new(false)))
    }

    // A resume probe can see the lock before current() does. Once observed,
    // the old seat stays invalid even if the owner unlocks after a timeout.
    fn interrupted(&self) -> Option<bool> {
        let seat = console().ok()?;
        if seat.instance != self.0.instance {
            return None;
        }
        if seat.locked {
            self.1.set(true);
        }
        Some(self.1.get())
    }

    pub fn current(&self) -> bool {
        self.interrupted() == Some(false)
    }

    pub fn interrupted_by_lock(&self) -> bool {
        self.interrupted() == Some(true)
    }

    pub fn instance(&self) -> &str {
        &self.0.instance
    }

    pub fn window(&self, pid: u32, id: u64) -> Result<WindowIdentity, &'static str> {
        if pid == 0 || id == 0 || !self.current() {
            return Err("desktop_session_changed");
        }
        Ok(WindowIdentity {
            birth: process_birth(pid, self.0.uid)?,
            thread: pid,
            owner: 0,
            rectangle: [0; 4],
            dpi: 0,
            focused: false,
        })
    }
}

pub fn process_birth(pid: u32, uid: u32) -> Result<u64, &'static str> {
    let line = process_row(pid, uid)?;
    u64::from_str_radix(&digest(line.as_bytes())[..16], 16).map_err(|_| "mac_process_changed")
}

pub fn process_row(pid: u32, uid: u32) -> Result<String, &'static str> {
    let output = system_command::run(
        "/bin/ps",
        &[
            "-p",
            &pid.to_string(),
            "-o",
            "uid=",
            "-o",
            "lstart=",
            "-o",
            "comm=",
        ],
        None,
        None,
        8192,
    )
    .map_err(|_| "mac_process_changed")?;
    let line = std::str::from_utf8(&output)
        .map_err(|_| "mac_process_changed")?
        .trim();
    if line.contains('\n')
        || line
            .split_ascii_whitespace()
            .next()
            .and_then(|value| value.parse::<u32>().ok())
            != Some(uid)
    {
        return Err("mac_process_changed");
    }
    Ok(line.to_owned())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    #[ignore = "run on the authorized Mac only while its original login is locked"]
    fn cancelling_a_wait_leaves_the_same_mac_login_locked() {
        let before = seat_status();
        assert_eq!(before["state"], "locked");
        let original = before["instance"].as_str().unwrap();
        let running = AtomicBool::new(true);
        assert!(matches!(
            Seat::wait_for_unlock(&running, Some("another-login")),
            Err("desktop_session_changed")
        ));
        std::thread::scope(|scope| {
            scope.spawn(|| {
                std::thread::sleep(Duration::from_millis(700));
                running.store(false, Ordering::Release);
            });
            assert!(matches!(
                Seat::wait_for_unlock(&running, Some(original)),
                Err("binding_changed")
            ));
        });
        assert_eq!(seat_status(), before);
    }
}
