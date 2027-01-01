//! Owns only the local FreeRDP client and its private X server. The Provider
//! still uses the remote Windows session probe to confirm login and return.
use cu_core::frame::{read_frame, write_frame};
use serde::Deserialize;
use serde_json::json;
use sha2::{Digest, Sha256};
use std::fs::{self, OpenOptions};
use std::io::{self, BufRead, BufReader, Read, Write};
use std::net::Ipv4Addr;
use std::os::fd::AsRawFd;
use std::os::unix::fs::{MetadataExt, OpenOptionsExt};
use std::os::unix::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{mpsc, Arc};
use std::time::{Duration, Instant};

const FRAME_LIMIT: usize = 32768;
const POLL: Duration = Duration::from_millis(50);
const LIBRARIES: &str = "usr/lib/x86_64-linux-gnu";
const CLIENT: &str = "usr/bin/xfreerdp3";
// Keep the same verified runtime as the existing managed display service.
const RUNTIME_FILES: [(&str, &str); 4] = [
    (
        CLIENT,
        "f111a291be5177344a4a20182c7865fca7c142537acc021168b4c40a3c4c8b2b",
    ),
    (
        "libfreerdp-client3.so.3.15.0",
        "4eaebfaf132af84c9522094c6a11511e291c74dd922407b03e0b29bc168fdfcc",
    ),
    (
        "libfreerdp3.so.3.15.0",
        "95348a7a5f7b77408235d4142703e5d4ee36b17ee2491359ff09f1596769269d",
    ),
    (
        "libwinpr3.so.3.15.0",
        "b15dc7a80c66c335e7fdecfea5225b7b4ffda457adad30b8863ff12fe198f9bf",
    ),
];

#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct Configuration {
    host: Ipv4Addr,
    user: String,
    domain: String,
    fingerprint: String,
    client: String,
    password: String,
    runtime_root: Option<String>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Start {
    id: u64,
    name: String,
    args: Configuration,
}

impl Configuration {
    fn validate(&self) -> io::Result<()> {
        let name = |value: &str| {
            (1..=64).contains(&value.len())
                && value
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b"-._".contains(&b))
        };
        if !name(&self.user)
            || !name(&self.domain)
            || self.fingerprint.len() != 64
            || !self.fingerprint.bytes().all(|b| b.is_ascii_hexdigit())
            || !self.client.strip_prefix("PC").is_some_and(|hex| {
                hex.len() == 12
                    && hex
                        .bytes()
                        .all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase())
            })
            || self.password.is_empty()
            || self.password.encode_utf16().count() > 4096
            || self.password.contains(['\r', '\n', '\0'])
        {
            return Err(unavailable());
        }
        Ok(())
    }

    fn arguments(&self) -> Vec<String> {
        [
            format!("/v:{}", self.host),
            format!("/u:{}", self.user),
            format!("/d:{}", self.domain),
            format!("/client-hostname:{}", self.client),
            format!("/cert:fingerprint:sha256:{}", self.fingerprint),
        ]
        .into_iter()
        .chain(
            [
                "/from-stdin:force",
                "/sec:nla",
                "/size:1600x960",
                "-clipboard",
                "-grab-keyboard",
                "-mouse-motion",
                "-auto-reconnect",
                "/audio-mode:2",
                "/log-level:ERROR",
            ]
            .into_iter()
            .map(str::to_owned),
        )
        .collect()
    }
}

fn unavailable() -> io::Error {
    io::Error::other("display_unavailable")
}

struct Runtime {
    binary: PathBuf,
    libraries: Option<PathBuf>,
}

impl Runtime {
    fn load(root: Option<&str>) -> io::Result<Self> {
        let Some(root) = root else {
            let binary = PathBuf::from("/usr/bin/xfreerdp3");
            if !binary.is_file() {
                return Err(unavailable());
            }
            return Ok(Self {
                binary,
                libraries: None,
            });
        };
        let path = Path::new(root);
        if !cfg!(target_arch = "x86_64")
            || !path.is_absolute()
            || root.contains(':')
            || root.chars().any(char::is_whitespace)
        {
            return Err(unavailable());
        }
        let libs = path.join(LIBRARIES);
        for dir in [
            path.to_path_buf(),
            path.join("usr"),
            path.join("usr/bin"),
            path.join("usr/lib"),
            libs.clone(),
        ] {
            checked(&dir, true)?;
        }
        let mut allowed = Vec::new();
        for (name, expected) in RUNTIME_FILES {
            if name == CLIENT {
                verify(path.join(name), expected)?;
            } else {
                verify(libs.join(name), expected)?;
                let link = name.strip_suffix(".15.0").ok_or_else(unavailable)?;
                if fs::read_link(libs.join(link))? != Path::new(name) {
                    return Err(unavailable());
                }
                allowed.extend([name, link]);
            }
        }
        for entry in fs::read_dir(&libs)? {
            if !entry?
                .file_name()
                .to_str()
                .is_some_and(|name| allowed.contains(&name))
            {
                return Err(unavailable());
            }
        }
        Ok(Self {
            binary: path.join(CLIENT),
            libraries: Some(libs),
        })
    }
}

fn checked(path: &Path, directory: bool) -> io::Result<()> {
    let status = fs::symlink_metadata(path)?;
    if !(if directory {
        status.is_dir()
    } else {
        status.is_file()
    }) || status.mode() & 0o022 != 0
        || status.uid() != 0 && status.uid() != unsafe { libc::getuid() }
        || fs::canonicalize(path)? != path
    {
        return Err(unavailable());
    }
    Ok(())
}

fn verify(path: PathBuf, expected: &str) -> io::Result<()> {
    checked(&path, false)?;
    let mut input = OpenOptions::new()
        .read(true)
        .custom_flags(libc::O_NOFOLLOW)
        .open(path)?;
    let mut digest = Sha256::new();
    let mut buffer = [0; 8192];
    loop {
        let read = input.read(&mut buffer)?;
        if read == 0 {
            break;
        }
        digest.update(&buffer[..read]);
    }
    if format!("{:x}", digest.finalize()) != expected {
        return Err(unavailable());
    }
    Ok(())
}

struct Display {
    directory: tempfile::TempDir,
    x: Option<Child>,
    client: Option<Child>,
}

impl Display {
    fn start(config: Configuration, cancelled: &AtomicBool) -> io::Result<Self> {
        config.validate()?;
        let runtime = Runtime::load(config.runtime_root.as_deref())?;
        let directory = tempfile::Builder::new()
            .prefix("coffee-display-")
            .tempdir()?;
        let authority = directory.path().join("authority");
        let mut random = [0_u8; 16];
        getrandom::fill(&mut random).map_err(|_| unavailable())?;
        let number = 2000 + u16::from_le_bytes([random[0], random[1]]) % 35000;
        let display = format!(":{number}");
        getrandom::fill(&mut random).map_err(|_| unavailable())?;
        let cookie: String = random.iter().map(|byte| format!("{byte:02x}")).collect();
        let mut lease = Self {
            directory,
            x: None,
            client: None,
        };
        OpenOptions::new()
            .write(true)
            .create_new(true)
            .mode(0o600)
            .open(&authority)?;

        let child = |program: &Path| {
            let mut command = Command::new(program);
            command
                .env_clear()
                .env("PATH", "/usr/bin:/bin")
                .env("DISPLAY", &display)
                .env("HOME", lease.directory.path())
                .env("XAUTHORITY", &authority)
                .env("LANG", "C.UTF-8")
                .stdin(Stdio::piped())
                .stdout(Stdio::null())
                .stderr(Stdio::null());
            let parent = unsafe { libc::getpid() };
            unsafe {
                command.pre_exec(move || {
                    // The helper normally reaps its children. If it is killed,
                    // do not leave an authenticated client or X server running.
                    if libc::prctl(
                        libc::PR_SET_PDEATHSIG,
                        libc::SIGKILL as libc::c_ulong,
                        0,
                        0,
                        0,
                    ) != 0
                        || libc::getppid() != parent
                    {
                        return Err(io::Error::from_raw_os_error(libc::EINTR));
                    }
                    Ok(())
                });
            }
            command
        };
        if cancelled.load(Ordering::Acquire) {
            return Err(unavailable());
        }
        let mut auth = child(Path::new("/usr/bin/xauth")).arg("-q").spawn()?;
        let written = write_input(
            &mut auth,
            format!("add {display} . {cookie}").as_bytes(),
            cancelled,
        );
        if written.is_err() || !wait_success(&mut auth, cancelled) {
            let _ = stop(&mut auth);
            return Err(unavailable());
        }
        lease.x = Some(
            child(Path::new("/usr/bin/Xvfb"))
                .args([
                    &display,
                    "-screen",
                    "0",
                    "1600x960x24",
                    "-nolisten",
                    "tcp",
                    "-auth",
                ])
                .arg(&authority)
                .stdin(Stdio::null())
                .spawn()?,
        );
        let deadline = Instant::now() + Duration::from_millis(750);
        while Instant::now() < deadline {
            if cancelled.load(Ordering::Acquire) || !lease.x.as_mut().is_some_and(running) {
                return Err(unavailable());
            }
            std::thread::sleep(POLL);
        }
        if cancelled.load(Ordering::Acquire) {
            return Err(unavailable());
        }
        let mut rdp = child(&runtime.binary);
        if let Some(libs) = runtime.libraries {
            rdp.env("LD_LIBRARY_PATH", libs);
        }
        let client = lease.client.insert(rdp.args(config.arguments()).spawn()?);
        write_input(client, config.password.as_bytes(), cancelled)?;
        if !lease.active() || cancelled.load(Ordering::Acquire) {
            return Err(unavailable());
        }
        Ok(lease)
    }

    fn active(&mut self) -> bool {
        self.x.as_mut().is_some_and(running) && self.client.as_mut().is_some_and(running)
    }

    fn release(mut self) -> io::Result<()> {
        let confirmed = self.stop();
        if !confirmed {
            return Err(io::Error::other("display_return_unconfirmed"));
        }
        // Explicitly check cleanup before the process reports a successful exit.
        fs::remove_dir_all(self.directory.path())
    }

    fn stop(&mut self) -> bool {
        let client = self.client.as_mut().is_none_or(stop);
        let x = self.x.as_mut().is_none_or(stop);
        client && x
    }
}

impl Drop for Display {
    fn drop(&mut self) {
        self.stop();
    }
}

fn write_input(child: &mut Child, data: &[u8], cancelled: &AtomicBool) -> io::Result<()> {
    let mut input = child.stdin.take().ok_or_else(unavailable)?;
    let fd = input.as_raw_fd();
    let flags = unsafe { libc::fcntl(fd, libc::F_GETFL) };
    if flags < 0 || unsafe { libc::fcntl(fd, libc::F_SETFL, flags | libc::O_NONBLOCK) } < 0 {
        return Err(io::Error::last_os_error());
    }
    let deadline = Instant::now() + Duration::from_secs(2);
    for mut rest in [data, b"\n"] {
        while !rest.is_empty() {
            if cancelled.load(Ordering::Acquire) || Instant::now() >= deadline {
                return Err(unavailable());
            }
            match input.write(rest) {
                Ok(0) => return Err(unavailable()),
                Ok(written) => rest = &rest[written..],
                Err(error) if error.kind() == io::ErrorKind::WouldBlock => std::thread::sleep(POLL),
                Err(error) if error.kind() == io::ErrorKind::Interrupted => continue,
                Err(error) => return Err(error),
            }
        }
    }
    Ok(())
}

fn running(child: &mut Child) -> bool {
    matches!(child.try_wait(), Ok(None))
}

fn wait_success(child: &mut Child, cancelled: &AtomicBool) -> bool {
    let deadline = Instant::now() + Duration::from_secs(2);
    while !cancelled.load(Ordering::Acquire) && Instant::now() < deadline {
        match child.try_wait() {
            Ok(Some(status)) => return status.success(),
            Ok(None) => std::thread::sleep(POLL),
            Err(_) => return false,
        }
    }
    false
}

fn stop(child: &mut Child) -> bool {
    if matches!(child.try_wait(), Ok(None)) {
        unsafe { libc::kill(child.id() as i32, libc::SIGTERM) };
        let deadline = Instant::now() + Duration::from_secs(2);
        while Instant::now() < deadline {
            if child.try_wait().is_ok_and(|status| status.is_some()) {
                return true;
            }
            std::thread::sleep(POLL);
        }
        let _ = child.kill();
    }
    child.wait().is_ok()
}

pub fn run() -> io::Result<()> {
    let (send, receive) = mpsc::sync_channel(1);
    let cancelled = Arc::new(AtomicBool::new(false));
    let closing = Arc::clone(&cancelled);
    std::thread::spawn(move || {
        let mut input = BufReader::new(io::stdin().lock());
        let mut bytes = Vec::new();
        let config = match read_frame(&mut input, &mut bytes, FRAME_LIMIT) {
            Ok(true) => serde_json::from_slice::<Start>(&bytes)
                .ok()
                .filter(|start| start.id == 1 && start.name == "open")
                .map(|start| start.args),
            _ => None,
        };
        bytes.fill(0);
        if let Some(config) = config {
            if send.send(config).is_ok() {
                let _ = input.fill_buf();
            }
        }
        closing.store(true, Ordering::Release);
    });
    let config = receive
        .recv_timeout(Duration::from_secs(5))
        .map_err(|_| unavailable())?;
    let mut lease = Display::start(config, &cancelled)?;
    write_frame(
        &mut io::stdout().lock(),
        &json!({"id":1,"result":true}),
        FRAME_LIMIT,
    )?;
    while !cancelled.load(Ordering::Acquire) && lease.active() {
        std::thread::sleep(POLL);
    }
    lease.release()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn free_rdp_arguments_keep_the_pinned_endpoint_and_password_transport() {
        let mut config = Configuration {
            host: "192.0.2.1".parse().unwrap(),
            user: "fixture".into(),
            domain: "desktop".into(),
            fingerprint: "a".repeat(64),
            client: "PC012345abcdef".into(),
            password: "private test secret".into(),
            runtime_root: None,
        };
        assert!(config.validate().is_ok());
        let args = config.arguments();
        assert!(args.contains(&"/v:192.0.2.1".to_owned()));
        assert!(args.contains(&format!("/cert:fingerprint:sha256:{}", config.fingerprint)));
        assert!(args.contains(&"/from-stdin:force".to_owned()));
        assert!(!args.iter().any(|arg| arg.contains(&config.password)));
        config.user = "bad/name".into();
        assert!(config.validate().is_err());
        assert!(Runtime::load(Some("relative/runtime")).is_err());
    }

    #[test]
    fn local_release_reaps_only_its_own_children_and_removes_private_files() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().to_path_buf();
        fs::File::create(path.join("authority")).unwrap();
        let start = || Command::new("/bin/sleep").arg("60").spawn().unwrap();
        let x = start();
        let client = start();
        let x_pid = x.id();
        let client_pid = client.id();
        let mut other = start();
        Display {
            directory,
            x: Some(x),
            client: Some(client),
        }
        .release()
        .unwrap();
        assert!(!path.exists());
        assert!(!Path::new("/proc").join(x_pid.to_string()).exists());
        assert!(!Path::new("/proc").join(client_pid.to_string()).exists());
        assert!(running(&mut other));
        assert!(stop(&mut other));
    }

    #[test]
    #[ignore = "needs the existing private FreeRDP runtime"]
    fn accepts_the_prepared_pinned_runtime_without_opening_a_display() {
        let root = std::env::var("CU_TEST_RDP_RUNTIME").unwrap();
        let runtime = Runtime::load(Some(&root)).unwrap();
        assert_eq!(runtime.binary, Path::new(&root).join(CLIENT));
        assert_eq!(runtime.libraries, Some(Path::new(&root).join(LIBRARIES)));
    }
}
