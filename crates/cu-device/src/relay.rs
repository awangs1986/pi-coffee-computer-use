//! An SSH console only starts and relays to the already logged-in owner's
//! desktop process. Either process can close the private pipe to stop work.
use crate::desktop::nonce;
use crate::platform::{display_state, interactive_seat, process_session, sid_text, Seat};
use cu_core::frame::{read_frame, write_frame, REQUEST_LIMIT, RESPONSE_LIMIT};
use cu_core::protocol::{Reply, Request};
use std::fs::{File, OpenOptions};
use std::io::{self, BufReader, Write};
use std::os::windows::fs::OpenOptionsExt;
use std::os::windows::io::{AsRawHandle, FromRawHandle};
use std::os::windows::process::CommandExt;
use std::path::PathBuf;
use std::process::{Command, Stdio};
use std::ptr;
use std::thread;
use std::time::{Duration, Instant};
use windows_sys::Win32::Foundation::{
    CloseHandle, LocalFree, ERROR_BROKEN_PIPE, ERROR_NO_DATA, ERROR_PIPE_CONNECTED,
    ERROR_PIPE_LISTENING, ERROR_SUCCESS, INVALID_HANDLE_VALUE,
};
use windows_sys::Win32::Security::Authorization::{
    ConvertStringSecurityDescriptorToSecurityDescriptorW, ConvertStringSidToSidW, GetSecurityInfo,
    SetEntriesInAclW, SetSecurityInfo, EXPLICIT_ACCESS_W, GRANT_ACCESS, SE_KERNEL_OBJECT,
    TRUSTEE_IS_SID, TRUSTEE_IS_USER,
};
use windows_sys::Win32::Security::{
    EqualSid, DACL_SECURITY_INFORMATION, OWNER_SECURITY_INFORMATION, SECURITY_ATTRIBUTES,
};
use windows_sys::Win32::Storage::FileSystem::{
    FILE_FLAG_FIRST_PIPE_INSTANCE, PIPE_ACCESS_DUPLEX, SECURITY_IDENTIFICATION,
};
use windows_sys::Win32::System::Pipes::{
    ConnectNamedPipe, CreateNamedPipeW, GetNamedPipeClientProcessId, GetNamedPipeServerProcessId,
    SetNamedPipeHandleState, PIPE_NOWAIT, PIPE_REJECT_REMOTE_CLIENTS, PIPE_WAIT,
};
use windows_sys::Win32::System::Threading::{
    GetCurrentProcess, OpenProcess, QueryFullProcessImageNameW, PROCESS_QUERY_LIMITED_INFORMATION,
};

#[path = "windows_once.rs"]
mod once;

const PIPE_START: Duration = Duration::from_secs(22);

fn wide(text: &str) -> Vec<u16> {
    text.encode_utf16().chain([0]).collect()
}

fn pipe_path(route: &str, direction: &str) -> String {
    format!(r"\\.\pipe\coffee-rust-{route}-{direction}")
}

pub(crate) fn create_private_pipe(path: &str, sid: &str) -> io::Result<File> {
    let mut descriptor = ptr::null_mut();
    if unsafe {
        ConvertStringSecurityDescriptorToSecurityDescriptorW(
            wide(&format!("O:{sid}D:P(A;;GA;;;{sid})")).as_ptr(),
            1,
            &mut descriptor,
            ptr::null_mut(),
        )
    } == 0
    {
        return Err(io::Error::last_os_error());
    }
    let attributes = SECURITY_ATTRIBUTES {
        nLength: std::mem::size_of::<SECURITY_ATTRIBUTES>() as u32,
        lpSecurityDescriptor: descriptor,
        bInheritHandle: 0,
    };
    let raw = unsafe {
        CreateNamedPipeW(
            wide(path).as_ptr(),
            PIPE_ACCESS_DUPLEX | FILE_FLAG_FIRST_PIPE_INSTANCE,
            PIPE_REJECT_REMOTE_CLIENTS | PIPE_NOWAIT,
            1,
            32768,
            32768,
            0,
            &attributes,
        )
    };
    let invalid = raw == INVALID_HANDLE_VALUE;
    let error = invalid.then(io::Error::last_os_error);
    unsafe { LocalFree(descriptor.cast()) };
    match error {
        Some(error) => Err(error),
        None => Ok(unsafe { File::from_raw_handle(raw) }),
    }
}

fn pipe_owned_by(pipe: &File, sid: &str) -> io::Result<bool> {
    let mut expected = ptr::null_mut();
    if unsafe { ConvertStringSidToSidW(wide(sid).as_ptr(), &mut expected) } == 0 {
        return Err(io::Error::last_os_error());
    }
    let mut owner = ptr::null_mut();
    let mut descriptor = ptr::null_mut();
    let status = unsafe {
        GetSecurityInfo(
            pipe.as_raw_handle(),
            SE_KERNEL_OBJECT,
            OWNER_SECURITY_INFORMATION,
            &mut owner,
            ptr::null_mut(),
            ptr::null_mut(),
            ptr::null_mut(),
            &mut descriptor,
        )
    };
    let matches =
        status == ERROR_SUCCESS && !owner.is_null() && unsafe { EqualSid(owner, expected) } != 0;
    unsafe {
        LocalFree(descriptor.cast());
        LocalFree(expected.cast());
    }
    if status != ERROR_SUCCESS {
        return Err(io::Error::from_raw_os_error(status as i32));
    }
    Ok(matches)
}

fn allow_worker_image_query(sid: &str) -> io::Result<()> {
    let process = unsafe { GetCurrentProcess() };
    let mut descriptor = ptr::null_mut();
    let mut original = ptr::null_mut();
    let status = unsafe {
        GetSecurityInfo(
            process,
            SE_KERNEL_OBJECT,
            DACL_SECURITY_INFORMATION,
            ptr::null_mut(),
            ptr::null_mut(),
            &mut original,
            ptr::null_mut(),
            &mut descriptor,
        )
    };
    if status != ERROR_SUCCESS {
        return Err(io::Error::from_raw_os_error(status as i32));
    }
    if original.is_null() {
        unsafe { LocalFree(descriptor.cast()) };
        return Ok(());
    }
    let result = (|| {
        let mut user = ptr::null_mut();
        if unsafe { ConvertStringSidToSidW(wide(sid).as_ptr(), &mut user) } == 0 {
            return Err(io::Error::last_os_error());
        }
        let mut entry = EXPLICIT_ACCESS_W {
            grfAccessPermissions: PROCESS_QUERY_LIMITED_INFORMATION,
            grfAccessMode: GRANT_ACCESS,
            ..Default::default()
        };
        entry.Trustee.TrusteeForm = TRUSTEE_IS_SID;
        entry.Trustee.TrusteeType = TRUSTEE_IS_USER;
        entry.Trustee.ptstrName = user.cast();
        let mut updated = ptr::null_mut();
        let status = unsafe { SetEntriesInAclW(1, &entry, original, &mut updated) };
        unsafe { LocalFree(user.cast()) };
        if status != ERROR_SUCCESS {
            return Err(io::Error::from_raw_os_error(status as i32));
        }
        if updated.is_null() {
            return Err(io::Error::other("desktop_relay_acl_unavailable"));
        }
        // Grant access to limited process metadata on this relay to its user.
        // The worker can authenticate the relay without an elevated token.
        let status = unsafe {
            SetSecurityInfo(
                process,
                SE_KERNEL_OBJECT,
                DACL_SECURITY_INFORMATION,
                ptr::null_mut(),
                ptr::null_mut(),
                updated,
                ptr::null_mut(),
            )
        };
        unsafe { LocalFree(updated.cast()) };
        if status != ERROR_SUCCESS {
            return Err(io::Error::from_raw_os_error(status as i32));
        }
        Ok(())
    })();
    unsafe { LocalFree(descriptor.cast()) };
    result
}

fn connect(pipe: &File, seat: Seat, sid: &str, deadline: Instant) -> io::Result<u32> {
    let handle = pipe.as_raw_handle();
    loop {
        if !seat.current() || Instant::now() >= deadline {
            return Err(io::Error::other("desktop_session_changed"));
        }
        if unsafe { ConnectNamedPipe(handle, ptr::null_mut()) } != 0 {
            break;
        }
        let error = io::Error::last_os_error();
        match error.raw_os_error().map(|n| n as u32) {
            Some(ERROR_PIPE_CONNECTED) => break,
            Some(ERROR_PIPE_LISTENING) => thread::sleep(Duration::from_millis(25)),
            _ => return Err(error),
        }
    }
    let mut peer = 0;
    if unsafe { GetNamedPipeClientProcessId(handle, &mut peer) } == 0
        || process_session(peer) != Some(seat.session())
        || sid_text(peer)? != sid
        || image_path(peer)? != std::env::current_exe()?
        || !seat.current()
    {
        return Err(io::Error::other("desktop_peer_changed"));
    }
    if unsafe { SetNamedPipeHandleState(handle, &PIPE_WAIT, ptr::null(), ptr::null()) } == 0 {
        return Err(io::Error::last_os_error());
    }
    Ok(peer)
}

fn relay_pipe(path: &str, parent: u32, sid: &str) -> io::Result<File> {
    let pipe = OpenOptions::new()
        .read(true)
        .write(true)
        .security_qos_flags(SECURITY_IDENTIFICATION)
        .open(path)?;
    let mut peer = 0;
    // The pipe owner can be checked across Windows integrity levels.
    if unsafe { GetNamedPipeServerProcessId(pipe.as_raw_handle(), &mut peer) } == 0
        || peer != parent
        || !pipe_owned_by(&pipe, sid)?
    {
        return Err(io::Error::other("desktop_peer_changed"));
    }
    Ok(pipe)
}

fn image_path(pid: u32) -> io::Result<PathBuf> {
    use std::os::windows::ffi::OsStringExt;
    let process = unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid) };
    if process.is_null() {
        return Err(io::Error::last_os_error());
    }
    let mut buffer = vec![0u16; 32768];
    let mut size = buffer.len() as u32;
    let ok = unsafe { QueryFullProcessImageNameW(process, 0, buffer.as_mut_ptr(), &mut size) };
    let error = (ok == 0).then(io::Error::last_os_error);
    unsafe { CloseHandle(process) };
    match error {
        Some(error) => Err(error),
        None => Ok(std::ffi::OsString::from_wide(&buffer[..size as usize]).into()),
    }
}

struct Task {
    shell: PathBuf,
    name: String,
}

impl Task {
    fn shell(relay_shell: &str) -> io::Result<PathBuf> {
        if !matches!(relay_shell, "powershell.exe" | "pwsh.exe") {
            return Err(io::Error::other("invalid_launch_shell"));
        }
        let (root, tail) = if relay_shell == "powershell.exe" {
            (
                "SystemRoot",
                r"System32\WindowsPowerShell\v1.0\powershell.exe",
            )
        } else {
            ("ProgramFiles", r"PowerShell\7\pwsh.exe")
        };
        Ok(PathBuf::from(
            std::env::var_os(root).ok_or_else(|| io::Error::other("launch_shell_unavailable"))?,
        )
        .join(tail))
    }

    fn new(route: &str, sid: &str, args: &str, shell: &str) -> io::Result<Self> {
        let exe = std::env::current_exe()?;
        let exe = exe
            .to_str()
            .ok_or_else(|| io::Error::other("invalid_device_path"))?;
        let task = Self {
            shell: Self::shell(shell)?,
            name: format!("Computer Use Rust {route}"),
        };
        let path = exe.replace('\'', "''");
        // Invoke only system task management. The interactive Rust worker
        // checks the exact WTS logon again before accepting any input.
        task.invoke(&format!(
            "$action=New-ScheduledTaskAction -Execute '{path}' -Argument '{args}';\
             $principal=New-ScheduledTaskPrincipal -UserId '{sid}' -LogonType Interactive -RunLevel Limited;\
             $trigger=New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(1);\
             $trigger.Enabled=$false; $trigger.EndBoundary=(Get-Date).AddHours(2).ToString('s');\
             $settings=New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries \
             -ExecutionTimeLimit (New-TimeSpan -Hours 2) -DeleteExpiredTaskAfter (New-TimeSpan -Minutes 1);\
             Register-ScheduledTask -TaskName '{name}' -Action $action -Principal $principal \
             -Trigger $trigger -Settings $settings | Out-Null;\
             Start-ScheduledTask -TaskName '{name}'",
            name = task.name
        ))?;
        Ok(task)
    }

    fn invoke(&self, source: &str) -> io::Result<()> {
        let mut child = Command::new(&self.shell)
            .args(["-NoLogo", "-NoProfile", "-NonInteractive", "-Command"])
            .arg(format!("$ErrorActionPreference='Stop'; {source}"))
            .creation_flags(0x08000000)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()?;
        let deadline = Instant::now() + PIPE_START;
        while Instant::now() < deadline {
            if let Some(status) = child.try_wait()? {
                return if status.success() {
                    Ok(())
                } else {
                    Err(io::Error::other("desktop_task_failed"))
                };
            }
            thread::sleep(Duration::from_millis(25));
        }
        let _ = child.kill();
        let _ = child.wait();
        Err(io::Error::other("desktop_task_timeout"))
    }

    fn unregister(&mut self) -> io::Result<()> {
        if self.name.is_empty() {
            return Ok(());
        }
        self.invoke(&format!(
            "Unregister-ScheduledTask -TaskName '{}' -Confirm:$false",
            self.name
        ))?;
        self.name.clear();
        Ok(())
    }
}

impl Drop for Task {
    fn drop(&mut self) {
        let _ = self.unregister();
    }
}

fn relay(build: &str, shell: &str) -> io::Result<()> {
    verify_release(build)?;
    let seat = match interactive_seat() {
        Ok(seat) => seat,
        Err(reason) => {
            let (sender, receiver) = std::sync::mpsc::sync_channel(1);
            thread::spawn(move || {
                let mut input = BufReader::new(io::stdin().lock());
                let mut line = Vec::new();
                if matches!(read_frame(&mut input, &mut line, REQUEST_LIMIT), Ok(true)) {
                    if let Ok(message) = serde_json::from_slice::<Request>(&line) {
                        let _ = sender.send(message);
                    }
                }
            });
            let request = receiver
                .recv_timeout(PIPE_START)
                .map_err(io::Error::other)?;
            if !request.valid() || request.name != "open" || request.id != Some(1) {
                return Err(io::Error::other("invalid_open"));
            }
            write_frame(
                &mut io::stdout().lock(),
                &Reply::Error {
                    id: 1,
                    error: reason.into(),
                    worker_started: Some(false),
                },
                RESPONSE_LIMIT,
            )?;
            return Ok(());
        }
    };
    let sid = sid_text(std::process::id())?;
    allow_worker_image_query(&sid)?;
    let route = nonce("").map_err(io::Error::other)?;
    // Use independent pipe instances so a pending synchronous read cannot
    // block writes through a duplicate of the same Windows pipe handle.
    let mut requests = create_private_pipe(&pipe_path(&route, "requests"), &sid)?;
    let mut replies = create_private_pipe(&pipe_path(&route, "replies"), &sid)?;
    let args = format!(
        "--worker {route} {} {} {} {build}",
        std::process::id(),
        seat.session(),
        seat.logon_time()
    );
    let mut task = Task::new(&route, &sid, &args, shell)?;
    let deadline = Instant::now() + PIPE_START;
    let worker = connect(&requests, seat, &sid, deadline)?;
    if connect(&replies, seat, &sid, deadline)? != worker {
        return Err(io::Error::other("desktop_peer_changed"));
    }
    task.unregister()?;
    thread::spawn(move || {
        let _ = io::copy(&mut io::stdin().lock(), &mut requests);
    });
    let mut stdout = io::stdout().lock();
    match io::copy(&mut replies, &mut stdout) {
        Err(error)
            if !matches!(
                error.raw_os_error().map(|n| n as u32),
                Some(ERROR_BROKEN_PIPE | ERROR_NO_DATA)
            ) =>
        {
            Err(error)
        }
        _ => stdout.flush(),
    }
}

fn worker(route: &str, parent: u32, session: u32, logon: i64, build: &str) -> io::Result<()> {
    verify_release(build)?;
    let seat = Seat::open().map_err(io::Error::other)?;
    let sid = sid_text(std::process::id())?;
    if seat.session() != session || seat.logon_time() != logon {
        return Err(io::Error::other("desktop_session_changed"));
    }
    let requests = relay_pipe(&pipe_path(route, "requests"), parent, &sid)?;
    let replies = relay_pipe(&pipe_path(route, "replies"), parent, &sid)?;
    if image_path(parent)? != std::env::current_exe()? || !seat.current() {
        return Err(io::Error::other("desktop_peer_changed"));
    }
    let instance = seat.instance(&sid);
    crate::serve(requests, replies, &instance, build, crate::PROFILE)
}

fn probe(build: &str) -> io::Result<()> {
    verify_release(build)?;
    let state = display_state()
        .unwrap_or_else(|reason| serde_json::json!({"state":"unavailable","reason":reason}));
    write_frame(&mut io::stdout().lock(), &state, REQUEST_LIMIT)
}

fn verify_release(build: &str) -> io::Result<()> {
    use std::io::Read;
    let release = std::env::current_exe()?.with_file_name("release.json");
    let mut bytes = Vec::new();
    File::open(release)?
        .take(16 * 1024)
        .read_to_end(&mut bytes)?;
    let pins: serde_json::Value = serde_json::from_slice(&bytes)?;
    if pins["buildId"] != build
        || pins["assistant"] != cu_core::protocol::ASSISTANT_VERSION
        || pins["driver"] != cu_core::protocol::CUA_VERSION
        || pins["protocol"] != cu_core::protocol::PROTOCOL_VERSION
        || pins["profile"] != crate::PROFILE
    {
        return Err(io::Error::other("release_mismatch"));
    }
    Ok(())
}

pub fn run(args: &[String]) -> io::Result<()> {
    match args {
        [mode, build] if mode == "--display-state" && crate::is_hash(build) => probe(build),
        [mode, build, shell] if mode == "--relay" && crate::is_hash(build) => relay(build, shell),
        [mode, build, shell] if mode == "--once" && crate::is_hash(build) => {
            once::relay(build, shell)
        }
        [mode, endpoint, pid, session, logon, build]
            if mode == "--command-worker" && crate::is_hash(endpoint) && crate::is_hash(build) =>
        {
            once::worker(
                endpoint,
                pid.parse().map_err(io::Error::other)?,
                session.parse().map_err(io::Error::other)?,
                logon.parse().map_err(io::Error::other)?,
                build,
            )
        }
        [mode, route, pid, session, logon, build]
            if mode == "--worker"
                && route.len() == 24
                && route.bytes().all(|byte| byte.is_ascii_hexdigit())
                && crate::is_hash(build) =>
        {
            worker(
                route,
                pid.parse().map_err(io::Error::other)?,
                session.parse().map_err(io::Error::other)?,
                logon.parse().map_err(io::Error::other)?,
                build,
            )
        }
        _ => Err(io::Error::other("invalid_device_arguments")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn private_pipe_reports_the_creating_user_as_owner() -> io::Result<()> {
        let sid = sid_text(std::process::id())?;
        let route = nonce("").map_err(io::Error::other)?;
        let path = pipe_path(&route, "owner-test");
        let _server = create_private_pipe(&path, &sid)?;
        let client = OpenOptions::new()
            .read(true)
            .write(true)
            .security_qos_flags(SECURITY_IDENTIFICATION)
            .open(path)?;

        assert!(pipe_owned_by(&client, &sid)?);
        assert!(!pipe_owned_by(&client, "S-1-0-0")?);
        Ok(())
    }
}
