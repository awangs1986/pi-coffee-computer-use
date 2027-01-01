//! Own the signed Cua application for one Mac desktop lease.
use crate::{mac, system_command};
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::fs::{self, File};
use std::io::{self, BufReader};
use std::os::unix::fs::{FileTypeExt, MetadataExt};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};

const APP_HASH: &str = "4516dc05bcb41d999c49674434bac46a527c7542466461c9394a3850fcf99b77";
const CLI_HASH: &str = "000aa657665192698111adec176cd84f22cc46c29cf0feedab797609cd4756bf";
const R13_DRIVER: &str = "driver-bd5d1750cb4e175400a600a9c80ec45e8472e839785a64535923d9fea61f9db1";

fn hash_matches(file: &Path, expected: &str) -> bool {
    let Ok(file) = File::open(file) else {
        return false;
    };
    let mut hash = Sha256::new();
    io::copy(&mut BufReader::new(file), &mut hash).is_ok()
        && format!("{:x}", hash.finalize()) == expected
}

pub struct Lease {
    cli: PathBuf,
    dir: Option<tempfile::TempDir>,
    socket: PathBuf,
    uid: u32,
    owner: Option<(u32, u64)>,
}

pub struct Application {
    pub bundle: PathBuf,
    cli: PathBuf,
}

#[derive(Clone, Copy)]
pub struct Permissions {
    pub accessibility: bool,
    pub screen_recording: bool,
}

impl Application {
    pub fn checked(cli: &Path) -> Result<Self, &'static str> {
        let version =
            system_command::run("/usr/bin/sw_vers", &["-productVersion"], None, None, 256)
                .map_err(|_| "mac_version_unsupported")?;
        if !std::str::from_utf8(&version)
            .ok()
            .and_then(|v| v.trim().split('.').next()?.parse::<u32>().ok())
            .is_some_and(|major| major >= 14)
        {
            return Err("mac_version_unsupported");
        }
        let bundle = if cli.ends_with("CuaDriver.app/Contents/MacOS/cua-driver") {
            cli.ancestors()
                .nth(3)
                .ok_or("mac_app_missing")?
                .to_path_buf()
        } else {
            cli.parent().ok_or("mac_app_missing")?.join("CuaDriver.app")
        };
        let app = fs::canonicalize(bundle).map_err(|_| "mac_app_missing")?;
        let exe = app.join("Contents/MacOS/cua-driver");
        if fs::canonicalize(&exe).ok().as_deref() != Some(exe.as_path())
            || !hash_matches(&exe, APP_HASH)
        {
            return Err("mac_driver_mismatch");
        }
        let cli = fs::canonicalize(cli).map_err(|_| "mac_app_missing")?;
        if cli != exe && !hash_matches(&cli, CLI_HASH) {
            return Err("mac_driver_mismatch");
        }
        system_command::run(
            "/usr/bin/codesign",
            &["--verify", "--strict", "--deep", path(&app)?],
            None,
            None,
            65536,
        )
        .map_err(|_| "mac_app_signature_invalid")?;
        Ok(Self { bundle: app, cli })
    }
}

/// Reuse an exact, signed installation already authorized for this login.
/// The fallback is the signed driver in the candidate package.
pub fn preferred_driver(bundled: PathBuf) -> PathBuf {
    let prior = std::env::home_dir().map(|home| {
        home.join(".pi-coffee-desktop-r13")
            .join(R13_DRIVER)
            .join("cua-macos")
            .join(cu_core::protocol::CUA_VERSION)
            .join("cua-driver")
    });
    prior
        .into_iter()
        .chain([PathBuf::from(
            "/Applications/CuaDriver.app/Contents/MacOS/cua-driver",
        )])
        .find(|path| path.is_absolute() && path.is_file() && Application::checked(path).is_ok())
        .unwrap_or(bundled)
}

impl Lease {
    pub fn start(cli: &Path, seat: &mac::Seat, alive: &AtomicBool) -> Result<Self, &'static str> {
        let Application { bundle, cli } = Application::checked(cli)?;
        if !seat.current() || !alive.load(Ordering::Acquire) {
            return Err("desktop_session_changed");
        }
        let dir = tempfile::Builder::new()
            .prefix("cu-rust-")
            .tempdir_in("/private/tmp")
            .map_err(|_| "mac_storage_unavailable")?;
        let socket = dir.path().join("driver.sock");
        let pid_file = dir.path().join("pid");
        let mut lease = Self {
            cli,
            dir: Some(dir),
            socket,
            uid: unsafe { libc::getuid() },
            owner: None,
        };
        let launched = system_command::run(
            "/usr/bin/open",
            &[
                "-n",
                "-g",
                path(&bundle)?,
                "--args",
                "serve",
                "--socket",
                path(&lease.socket)?,
                "--pid-file",
                path(&pid_file)?,
                "--no-permissions-gate",
                "--no-automation-prompts",
            ],
            None,
            None,
            65536,
        )
        .is_ok();
        let deadline = Instant::now() + Duration::from_secs(if launched { 10 } else { 4 });
        while Instant::now() < deadline {
            if let Ok(pid) = owner_pid(&pid_file, lease.uid) {
                if let Ok(birth) = mac::process_birth(pid, lease.uid) {
                    lease.owner = Some((pid, birth));
                    if lease.current() {
                        if launched && seat.current() && alive.load(Ordering::Acquire) {
                            return Ok(lease);
                        }
                        return Err("binding_changed");
                    }
                }
            }
            std::thread::sleep(Duration::from_millis(100));
        }
        Err("mac_daemon_unavailable")
    }

    pub fn cli(&self) -> &Path {
        &self.cli
    }

    pub fn socket(&self) -> Result<&str, &'static str> {
        path(&self.socket)
    }

    fn current(&self) -> bool {
        let Some((pid, birth)) = self.owner else {
            return false;
        };
        let Some(dir) = &self.dir else { return false };
        owner_pid(&dir.path().join("pid"), self.uid) == Ok(pid)
            && fs::symlink_metadata(&self.socket)
                .is_ok_and(|meta| meta.uid() == self.uid && meta.file_type().is_socket())
            && mac::process_birth(pid, self.uid) == Ok(birth)
    }

    pub fn permissions(&self) -> Result<bool, &'static str> {
        let status = self.permission_status()?;
        if !status.accessibility {
            return Err("mac_accessibility_required");
        }
        Ok(status.screen_recording)
    }

    pub fn permission_status(&self) -> Result<Permissions, &'static str> {
        if !self.current() {
            return Err("mac_daemon_unavailable");
        }
        let bytes = system_command::run(
            path(&self.cli)?,
            &[
                "call",
                "check_permissions",
                r#"{"prompt":false}"#,
                "--socket",
                self.socket()?,
            ],
            None,
            None,
            65536,
        )
        .map_err(|_| "mac_permission_unavailable")?;
        let reply: Value =
            serde_json::from_slice(&bytes).map_err(|_| "mac_permission_unavailable")?;
        let row = reply.get("structuredContent").unwrap_or(&reply);
        if row["source"]["attribution"] != "driver-daemon"
            || row["source"]["pid"].as_u64() != self.owner.map(|(pid, _)| u64::from(pid))
            || row["source"]["bundle_id"] != "com.trycua.driver"
            || !self.current()
        {
            return Err("mac_permission_identity");
        }
        Ok(Permissions {
            accessibility: row["accessibility"]
                .as_bool()
                .ok_or("mac_permission_unavailable")?,
            screen_recording: row["screen_recording"]
                .as_bool()
                .ok_or("mac_permission_unavailable")?,
        })
    }

    pub fn close(&mut self) -> bool {
        let Some(dir) = &self.dir else { return true };
        let Some((pid, birth)) = self.owner else {
            // A process can appear after LaunchServices returns. Keep the
            // evidence when it never gave us a verifiable identity.
            return false;
        };
        if self.current() {
            let (Ok(cli), Ok(socket)) = (path(&self.cli), self.socket()) else {
                return false;
            };
            let _ = system_command::run(
                cli,
                &[
                    "stop",
                    "--socket",
                    socket,
                    "--expected-pid",
                    &pid.to_string(),
                ],
                None,
                None,
                65536,
            );
        }
        let deadline = Instant::now() + Duration::from_secs(4);
        while Instant::now() < deadline {
            if fs::symlink_metadata(&self.socket)
                .is_err_and(|error| error.kind() == io::ErrorKind::NotFound)
                && process_gone(pid, birth, self.uid)
                && dir.path().is_dir()
            {
                return self.dir.take().is_some_and(|dir| dir.close().is_ok());
            }
            std::thread::sleep(Duration::from_millis(100));
        }
        false
    }
}

impl Drop for Lease {
    fn drop(&mut self) {
        if !self.close() {
            if let Some(dir) = self.dir.take() {
                let _ = dir.keep();
            }
        }
    }
}

fn process_gone(pid: u32, birth: u64, uid: u32) -> bool {
    match mac::process_birth(pid, uid) {
        Ok(current) => current != birth,
        Err(_) => {
            (unsafe { libc::kill(pid as i32, 0) }) == -1
                && io::Error::last_os_error().raw_os_error() == Some(libc::ESRCH)
        }
    }
}

fn path(value: &Path) -> Result<&str, &'static str> {
    value.to_str().ok_or("mac_storage_unavailable")
}

fn owner_pid(file: &Path, uid: u32) -> Result<u32, &'static str> {
    let meta = fs::symlink_metadata(file).map_err(|_| "mac_daemon_unavailable")?;
    if !meta.is_file() || meta.uid() != uid || meta.len() > 16 || meta.nlink() != 1 {
        return Err("mac_daemon_unavailable");
    }
    fs::read_to_string(file)
        .ok()
        .and_then(|value| value.trim().parse::<u32>().ok())
        .filter(|pid| *pid > 1)
        .ok_or("mac_daemon_unavailable")
}
