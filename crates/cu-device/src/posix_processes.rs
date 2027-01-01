use serde_json::{json, Value};
use std::io;

pub fn gone(pid: u32) -> bool {
    if pid <= 1 || pid > i32::MAX as u32 {
        return false;
    }
    // Signal zero queries existence without delivering a signal.
    (unsafe { libc::kill(pid as i32, 0) < 0 })
        && io::Error::last_os_error().raw_os_error() == Some(libc::ESRCH)
}

pub fn birth(pid: u32) -> Option<u64> {
    let uid = unsafe { libc::geteuid() };
    #[cfg(target_os = "linux")]
    return crate::linux::window_process(uid, pid)
        .ok()
        .map(|info| info.birth);
    #[cfg(target_os = "macos")]
    return crate::mac::process_birth(pid, uid).ok();
}

#[derive(Clone, Copy, serde::Deserialize, serde::Serialize)]
pub struct Started {
    pub pid: u32,
    pub birth: u64,
}

impl Started {
    pub fn identify(pid: u32) -> Option<Self> {
        Some(Self {
            pid,
            birth: birth(pid)?,
        })
    }

    pub fn receipt(self, instance: &str, launch: &str, label: &str) -> Option<Value> {
        let session = session_number(instance).ok()?;
        let label = if (1..=48).contains(&label.chars().count())
            && label
                .chars()
                .all(|c| c.is_alphanumeric() || "-_. ()".contains(c))
        {
            label
        } else {
            "Application"
        };
        Some(json!({"source":"runner","launchId":launch,"label":label,
            "pid":self.pid,"sessionId":session,"createdAt":format!("posix:{:016x}",self.birth)}))
    }
}

fn session_number(instance: &str) -> Result<u64, &'static str> {
    instance
        .get(..12)
        .and_then(|id| u64::from_str_radix(id, 16).ok())
        .ok_or("probe_unavailable")
}

#[cfg(target_os = "linux")]
fn kib_field(body: &str, key: &str) -> Option<u64> {
    let row = body.lines().find_map(|line| line.strip_prefix(key))?;
    let mut fields = row.split_ascii_whitespace();
    let amount = fields.next()?.parse().ok()?;
    (fields.next() == Some("kB")).then_some(amount)
}

fn rss(pid: u32) -> Option<u64> {
    #[cfg(target_os = "linux")]
    let kib = {
        let text = std::fs::read_to_string(format!("/proc/{pid}/status")).ok()?;
        kib_field(&text, "VmRSS:")?
    };
    #[cfg(target_os = "macos")]
    let kib: u64 = {
        let output = crate::system_command::run(
            "/bin/ps",
            &["-p", &pid.to_string(), "-o", "rss="],
            None,
            None,
            4096,
        )
        .ok()?;
        std::str::from_utf8(&output).ok()?.trim().parse().ok()?
    };
    Some(kib.div_ceil(1024))
}

#[cfg(target_os = "linux")]
fn legacy_birth(pid: u32) -> Option<String> {
    use std::os::unix::fs::MetadataExt;
    let dir = format!("/proc/{pid}");
    let ino = std::fs::metadata(&dir).ok()?.ino();
    let stat = std::fs::read_to_string(format!("{dir}/stat")).ok()?;
    let ticks = stat
        .rsplit_once(')')?
        .1
        .split_whitespace()
        .nth(19)?
        .parse::<u64>()
        .ok()?;
    Some(format!("{pid}/{ticks}/{ino}"))
}
#[cfg(target_os = "macos")]
fn legacy_birth(pid: u32) -> Option<String> {
    let row = crate::mac::process_row(pid, unsafe { libc::geteuid() }).ok()?;
    Some(cu_core::journal::digest(format!("{pid}/{row}").as_bytes()))
}
#[cfg(any(target_os = "macos", test))]
fn available_pages(stats: &str) -> Option<u64> {
    let size = stats
        .lines()
        .next()?
        .split_once("page size of ")?
        .1
        .split_whitespace()
        .next()?
        .parse::<u64>()
        .ok()?;
    if !matches!(size, 4096 | 16384 | 65536) {
        return None;
    }
    let pages = |prefix: &str| {
        stats
            .lines()
            .find_map(|l| l.strip_prefix(prefix))?
            .trim()
            .trim_end_matches('.')
            .parse::<u64>()
            .ok()
    };
    pages("Pages free:")?
        .checked_add(pages("Pages inactive:")?)?
        .checked_add(pages("Pages speculative:")?)?
        .checked_mul(size)
}
#[cfg(target_os = "macos")]
fn mac_memory() -> Option<(u64, u64)> {
    let run = |cmd: &str, args: &[&str]| {
        String::from_utf8(crate::system_command::run(cmd, args, None, None, 16384).ok()?).ok()
    };
    let total = run("/usr/sbin/sysctl", &["-n", "hw.memsize"])?
        .trim()
        .parse()
        .ok()?;
    let available = available_pages(&run("/usr/bin/vm_stat", &[])?)?;
    (total > 0 && available <= total).then_some((available, total))
}

pub fn snapshot(instance: &str, ids: &Value) -> Result<Value, &'static str> {
    let session = session_number(instance)?;
    let ids = ids
        .as_array()
        .filter(|ids| ids.len() <= 128)
        .ok_or("invalid_process")?;
    let mut processes = Vec::new();
    for id in ids {
        let pid = id
            .as_u64()
            .filter(|&id| id > 1 && id <= i32::MAX as u64)
            .ok_or("invalid_process")? as u32;
        let running = birth(pid).and_then(|from| {
            let size = rss(pid)?;
            let legacy = legacy_birth(pid);
            (birth(pid) == Some(from)).then_some(json!({"legacyBirth":legacy,
                "pid":pid,"sessionId":session,"createdAt":format!("posix:{from:016x}"),
                "workingSetMB":size
            }))
        });
        if let Some(running) = running {
            processes.push(running);
        } else if !gone(pid) {
            processes.push(json!({"pid":pid,"error":"unreadable"}));
        }
    }
    let result = json!({"complete":true,"queried":ids,"processes":processes});
    #[cfg(target_os = "linux")]
    let result = {
        let mut result = result;
        if let Ok(text) = std::fs::read_to_string("/proc/meminfo") {
            if let Some((available, total)) = kib_field(&text, "MemAvailable:")
                .zip(kib_field(&text, "MemTotal:"))
                .filter(|(free, total)| free <= total && *total > 0)
            {
                result["availableMB"] = json!(available / 1024);
                result["totalMB"] = json!(total / 1024);
            }
        }
        result
    };
    #[cfg(target_os = "macos")]
    let result = {
        let mut result = result;
        if let Some((available, total)) = mac_memory() {
            result["availableMB"] = json!(available / 1048576);
            result["totalMB"] = json!(total / 1048576);
        }
        result
    };
    Ok(result)
}

#[test]
fn mac_page_pressure_parse_uses_native_page_size() {
    assert_eq!(available_pages("Mach Virtual Memory Statistics: (page size of 16384 bytes)\nPages free:  1.\nPages inactive: 3.\nPages speculative: 2."),Some(98304));
    assert_eq!(available_pages("unknown"), None);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn posix_probe_accounts_for_only_the_requested_processes() {
        let active = std::process::id();
        let mut child = std::process::Command::new("/usr/bin/true").spawn().unwrap();
        let exited = child.id();
        assert!(child.wait().unwrap().success());
        let instance = "a".repeat(64);
        let snapshot = snapshot(&instance, &json!([active, exited])).unwrap();
        assert_eq!(snapshot["queried"], json!([active, exited]));
        let processes = snapshot["processes"].as_array().unwrap();
        assert_eq!(processes.len(), 1);
        assert_eq!(processes[0]["pid"], active);
        assert!(processes[0]["createdAt"]
            .as_str()
            .unwrap()
            .starts_with("posix:"));
        assert!(processes[0]["workingSetMB"].as_u64().unwrap() > 0);
    }
}
