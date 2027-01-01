//! The original R13 seat lease. An administrator's local socket and the
//! ordinary user's private socket pair share the exact-login checks.
use crate::linux::RecoveryTarget;
use serde_json::{json, Value};
use std::ffi::CString;
use std::fs;
use std::io::{self, Read, Write};
use std::os::fd::{AsFd, AsRawFd, OwnedFd};
use std::os::unix::ffi::OsStrExt;
use std::os::unix::fs::{DirBuilderExt, FileTypeExt, MetadataExt, PermissionsExt};
use std::os::unix::net::{UnixListener, UnixStream};
use std::os::unix::process::CommandExt;
use std::path::PathBuf;
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};

const UNAVAILABLE: &str = "desktop_service_unavailable";
static STOP: AtomicBool = AtomicBool::new(false);
static TAKEOVER: AtomicBool = AtomicBool::new(false);

pub struct ManagedSeat {
    socket: UnixStream,
}

impl ManagedSeat {
    #[cfg(test)]
    pub fn fixture(socket: UnixStream) -> Self {
        Self { socket }
    }

    pub fn resume(
        uid: u32,
        login: &[String; 7],
        instance: &str,
        alive: &AtomicBool,
        managed: bool,
    ) -> Result<Self, &'static str> {
        let mut socket = if managed {
            Self::administrator(uid)?
        } else {
            ordinary_guard(&login[2], &login[3])?
        };
        if !alive.load(Ordering::Acquire) {
            return Err("desktop_session_cancelled");
        }
        let result = exchange(
            &mut socket,
            json!({
                "v":1,"op":"resume","uid":uid,"id":login[2],"seat":login[3],
                "type":login[4],"leader":login[5],"timestamp":login[6],"instance":instance
            }),
            Some(alive),
        )
        .map_err(|_| "desktop_resume_unconfirmed")?;
        if !managed && result["state"] == "denied" {
            return Err("desktop_authentication_required");
        }
        if result["state"] != "ready" || result["id"] != login[2] || result["instance"] != instance
        {
            return Err("desktop_resume_unconfirmed");
        }
        Ok(Self { socket })
    }

    fn administrator(uid: u32) -> Result<UnixStream, &'static str> {
        #[cfg(test)]
        if let Some(root) = crate::linux::recovery_fixture::root() {
            crate::linux::recovery_fixture::record(&root, "managed");
            return Err(UNAVAILABLE);
        }
        let dir = PathBuf::from(format!("/run/pi-coffee-seat-{uid}"));
        let endpoint = dir.join("lease.sock");
        let parent = fs::symlink_metadata(&dir).map_err(|_| UNAVAILABLE)?;
        let socket = fs::symlink_metadata(&endpoint).map_err(|_| UNAVAILABLE)?;
        if !parent.is_dir()
            || parent.uid() != 0
            || parent.mode() & 0o022 != 0
            || !socket.file_type().is_socket()
            || socket.uid() != uid
            || socket.mode() & 0o077 != 0
        {
            return Err(UNAVAILABLE);
        }
        let socket = UnixStream::connect(endpoint).map_err(|_| UNAVAILABLE)?;
        if peer(&socket) != Some(0) {
            return Err(UNAVAILABLE);
        }
        Ok(socket)
    }

    // Only the worker owns return. The desktop peeks the same socket at
    // the last dispatch boundary, including after a slow Cua observation.
    pub fn monitor(&self) -> Result<Self, &'static str> {
        Ok(Self {
            socket: self.socket.try_clone().map_err(|_| UNAVAILABLE)?,
        })
    }

    pub fn active(&self) -> bool {
        self.check().is_ok()
    }

    pub fn check(&self) -> Result<(), &'static str> {
        Self::check_socket(&self.socket)
    }

    fn check_socket(socket: &UnixStream) -> Result<(), &'static str> {
        let mut bytes = [0_u8; 1024];
        let result = unsafe {
            libc::recv(
                socket.as_raw_fd(),
                bytes.as_mut_ptr().cast(),
                bytes.len(),
                libc::MSG_PEEK | libc::MSG_DONTWAIT,
            )
        };
        // An unsolicited message or EOF means the guardian is returning or
        // has returned the display. Never use it again.
        if result < 0 && io::Error::last_os_error().kind() == io::ErrorKind::WouldBlock {
            Ok(())
        } else if result > 0
            && serde_json::from_slice::<Value>(&bytes[..result as usize])
                .is_ok_and(|notice| notice["v"] == 1 && notice["state"] == "released")
        {
            Err("desktop_taken_over")
        } else {
            Err("desktop_session_changed")
        }
    }

    pub fn release(mut self) -> bool {
        self.active()
            && exchange(&mut self.socket, json!({"v":1,"op":"return"}), None)
                .is_ok_and(|result| result["state"] == "locked")
    }
}

// Keep the original user's return independent of the driver and worker.
// This is an inherited socket pair, with no listener or credential changes.
fn ordinary_guard(id: &str, seat: &str) -> Result<UnixStream, &'static str> {
    let (client, child) = UnixStream::pair().map_err(|_| UNAVAILABLE)?;
    let mut command = Command::new(std::env::current_exe().map_err(|_| UNAVAILABLE)?);
    command
        .env_clear()
        .process_group(0)
        .stdin(Stdio::from(OwnedFd::from(child)))
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    #[cfg(not(test))]
    command.args(["--serve-linux-seat", id, seat]);
    #[cfg(test)]
    crate::linux::recovery_fixture::child(&mut command, id, seat);
    let mut process = command.spawn().map_err(|_| UNAVAILABLE)?;
    std::thread::spawn(move || {
        let _ = process.wait();
    });
    Ok(client)
}

pub fn serve_original(id: &str, seat: &str) -> Result<(), &'static str> {
    let uid = crate::linux::caller_uid()?;
    let socket = UnixStream::from(
        io::stdin()
            .as_fd()
            .try_clone_to_owned()
            .map_err(|_| UNAVAILABLE)?,
    );
    if uid == 0 || peer(&socket) != Some(uid) {
        return Err("desktop_service_denied");
    }
    signals()?;
    let target = RecoveryTarget::bind(uid, id, seat)?;
    handle_lease(socket, target, id, None)
        .then_some(())
        .ok_or("display_return_unconfirmed")
}

fn peer(socket: &UnixStream) -> Option<u32> {
    peer_identity(socket).map(|(uid, _)| uid)
}

pub(crate) fn peer_identity(socket: &UnixStream) -> Option<(u32, u32)> {
    let mut credential = libc::ucred {
        pid: 0,
        uid: 0,
        gid: 0,
    };
    let mut length = std::mem::size_of_val(&credential) as libc::socklen_t;
    let result = unsafe {
        libc::getsockopt(
            socket.as_raw_fd(),
            libc::SOL_SOCKET,
            libc::SO_PEERCRED,
            (&mut credential as *mut libc::ucred).cast(),
            &mut length,
        )
    };
    (result == 0 && length as usize == std::mem::size_of_val(&credential) && credential.pid > 0)
        .then_some((credential.uid, credential.pid as u32))
}

fn exchange(
    stream: &mut UnixStream,
    request: Value,
    alive: Option<&AtomicBool>,
) -> Result<Value, &'static str> {
    stream
        .set_write_timeout(Some(Duration::from_secs(1)))
        .map_err(|_| UNAVAILABLE)?;
    stream
        .set_read_timeout(Some(Duration::from_millis(150)))
        .map_err(|_| UNAVAILABLE)?;
    cu_core::frame::write_frame(stream, &request, 1024).map_err(|_| UNAVAILABLE)?;
    read_record(
        stream,
        Some(Instant::now() + Duration::from_secs(8)),
        || {
            if alive.is_some_and(|state| !state.load(Ordering::Acquire)) {
                Err("desktop_session_cancelled")
            } else {
                Ok(())
            }
        },
    )
}

fn read_record(
    stream: &mut UnixStream,
    until: Option<Instant>,
    mut check: impl FnMut() -> Result<(), &'static str>,
) -> Result<Value, &'static str> {
    let mut frame = Vec::new();
    'reply: while until.is_none_or(|end| Instant::now() < end) {
        check()?;
        // Retain partial records across short reads so cancellation can
        // interrupt a wait without accepting a truncated return.
        let mut buffer = [0_u8; 1024];
        match stream.read(&mut buffer) {
            Ok(0) => break,
            Ok(size) => {
                if frame.len() + size > 1024 {
                    break;
                }
                frame.extend_from_slice(&buffer[..size]);
                if let Some(end) = frame.iter().position(|&byte| byte == b'\n') {
                    if end + 1 != frame.len() {
                        break 'reply;
                    }
                    let reply: Value =
                        serde_json::from_slice(&frame[..end]).map_err(|_| UNAVAILABLE)?;
                    return (reply["v"] == 1).then_some(reply).ok_or(UNAVAILABLE);
                }
            }
            Err(error)
                if matches!(
                    error.kind(),
                    io::ErrorKind::Interrupted
                        | io::ErrorKind::WouldBlock
                        | io::ErrorKind::TimedOut
                ) => {}
            Err(_) => break,
        }
    }
    Err(UNAVAILABLE)
}

struct SeatSocket(PathBuf);

impl Drop for SeatSocket {
    fn drop(&mut self) {
        let _ = fs::remove_file(self.0.join("lease.sock"));
        let _ = fs::remove_dir(&self.0);
    }
}

extern "C" fn stop(signal: libc::c_int) {
    if signal == libc::SIGUSR2 {
        TAKEOVER.store(true, Ordering::Release);
    }
    STOP.store(true, Ordering::Release);
}

fn signals() -> Result<(), &'static str> {
    for signal in [libc::SIGHUP, libc::SIGTERM, libc::SIGINT, libc::SIGUSR2] {
        let handler = stop as *const () as libc::sighandler_t;
        if unsafe { libc::signal(signal, handler) } == libc::SIG_ERR {
            return Err(UNAVAILABLE);
        }
    }
    Ok(())
}

pub fn serve(user: &str, id: &str, seat: &str, seconds: &str) -> Result<(), &'static str> {
    if unsafe { libc::getuid() } != 0 || unsafe { libc::geteuid() } != 0 {
        return Err("desktop_service_denied");
    }
    let uid = user
        .parse::<u32>()
        .ok()
        .filter(|&uid| uid > 0)
        .ok_or("desktop_service_denied")?;
    let seconds = seconds
        .parse::<u64>()
        .ok()
        .filter(|seconds| (10..=300).contains(seconds))
        .ok_or("desktop_service_denied")?;
    let target = RecoveryTarget::bind(uid, id, seat)?;
    let runtime = fs::symlink_metadata("/run").map_err(|_| UNAVAILABLE)?;
    if !runtime.is_dir() || runtime.uid() != 0 || runtime.mode() & 0o022 != 0 {
        return Err(UNAVAILABLE);
    }
    signals()?;
    let dir = PathBuf::from(format!("/run/pi-coffee-seat-{uid}"));
    fs::DirBuilder::new()
        .mode(0o700)
        .create(&dir)
        .map_err(|_| UNAVAILABLE)?;
    let owned = SeatSocket(dir);
    let path = owned.0.join("lease.sock");
    let listener = UnixListener::bind(&path).map_err(|_| UNAVAILABLE)?;
    listener.set_nonblocking(true).map_err(|_| UNAVAILABLE)?;
    fs::set_permissions(&path, fs::Permissions::from_mode(0o600)).map_err(|_| UNAVAILABLE)?;
    let name = CString::new(path.as_os_str().as_bytes()).map_err(|_| UNAVAILABLE)?;
    if unsafe { libc::chown(name.as_ptr(), uid, u32::MAX) } != 0 {
        return Err(UNAVAILABLE);
    }
    fs::set_permissions(&owned.0, fs::Permissions::from_mode(0o711)).map_err(|_| UNAVAILABLE)?;
    println!("seat_service_ready");
    io::stdout().flush().map_err(|_| UNAVAILABLE)?;
    let deadline = Instant::now() + Duration::from_secs(seconds);
    let client = loop {
        if STOP.load(Ordering::Acquire) || Instant::now() >= deadline {
            println!("seat_service_closed");
            return Ok(());
        }
        match listener.accept() {
            Ok((client, _)) if peer(&client) == Some(uid) => break client,
            Ok(_) => {}
            Err(error) if error.kind() == io::ErrorKind::WouldBlock => {
                std::thread::sleep(Duration::from_millis(50));
            }
            Err(_) => return Err(UNAVAILABLE),
        }
    };
    drop(listener);
    let returned = handle_lease(client, target, id, Some(deadline));
    println!(
        "{}",
        if returned {
            "seat_service_closed"
        } else {
            "seat_service_return_unconfirmed"
        }
    );
    returned.then_some(()).ok_or("display_return_unconfirmed")
}

fn stop_check() -> Result<(), &'static str> {
    if STOP.load(Ordering::Acquire) {
        Err("desktop_session_cancelled")
    } else {
        Ok(())
    }
}

fn wait_locked(
    target: &RecoveryTarget,
    locked: bool,
    deadline: Instant,
    check: impl Fn() -> Result<(), &'static str>,
) -> Result<(), &'static str> {
    while Instant::now() < deadline {
        check()?;
        if target.locked()? == locked {
            return Ok(());
        }
        std::thread::sleep(Duration::from_millis(100));
    }
    Err("desktop_resume_unconfirmed")
}

fn handle_lease(
    mut socket: UnixStream,
    target: RecoveryTarget,
    id: &str,
    deadline: Option<Instant>,
) -> bool {
    let before_send = || {
        let limit = Instant::now() + Duration::from_secs(6);
        deadline.map_or(limit, |end| end.min(limit))
    };
    if socket
        .set_read_timeout(Some(Duration::from_millis(150)))
        .is_err()
        || socket
            .set_write_timeout(Some(Duration::from_secs(1)))
            .is_err()
        || read_record(&mut socket, Some(before_send()), stop_check).ok()
            != Some(target.resume_request())
        || target.locked() != Ok(true)
        || ManagedSeat::check_socket(&socket).is_err()
        || stop_check().is_err()
        || deadline.is_some_and(|end| Instant::now() >= end)
    {
        return true;
    }
    let changed = target.change(false);
    if deadline.is_none()
        && changed == Err("desktop_authentication_required")
        && target.locked() == Ok(true)
    {
        let _ = cu_core::frame::write_frame(&mut socket, &json!({"v":1,"state":"denied"}), 1024);
        return true;
    }
    let ready = changed
        .and_then(|()| wait_locked(&target, false, before_send(), stop_check))
        .is_ok();
    let mut observed_locked = false;
    let mut next_check = Instant::now();
    if ready
        && cu_core::frame::write_frame(
            &mut socket,
            &json!({
                "v":1,"state":"ready","id":id,"instance":target.instance
            }),
            1024,
        )
        .is_ok()
    {
        let requested = read_record(&mut socket, deadline, || {
            stop_check()?;
            if Instant::now() >= next_check {
                observed_locked = target.locked()?;
                if observed_locked {
                    return Err("desktop_already_locked");
                }
                next_check = Instant::now() + Duration::from_millis(300);
            }
            Ok(())
        });
        if requested.ok().as_ref() == Some(&json!({"v":1,"op":"takeover"})) {
            TAKEOVER.store(true, Ordering::Release);
        }
    }
    let taken = TAKEOVER.load(Ordering::Acquire);
    let returned = if taken {
        false
    } else if observed_locked {
        true
    } else {
        // If unlock had no acknowledgement, explicitly restore the original
        // protection on the same login before reporting a completed return.
        match target.locked() {
            Ok(true) if ready => true,
            Ok(_) => target
                .change(true)
                .and_then(|()| {
                    wait_locked(
                        &target,
                        true,
                        Instant::now() + Duration::from_secs(6),
                        || {
                            if TAKEOVER.load(Ordering::Acquire) {
                                Err("desktop_taken_over")
                            } else {
                                Ok(())
                            }
                        },
                    )
                })
                .is_ok(),
            Err(_) => false,
        }
    };
    let state = if taken {
        "released"
    } else if returned {
        "locked"
    } else {
        "unknown"
    };
    let _ = cu_core::frame::write_frame(&mut socket, &json!({"v":1,"state":state}), 1024);
    returned
}
