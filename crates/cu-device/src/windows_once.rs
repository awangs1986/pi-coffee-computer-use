//! One SSH command per request, on the original interactive worker.
use super::{
    allow_worker_image_query, create_private_pipe, image_path, verify_release, Task, PIPE_START,
};
use crate::platform::{interactive_seat, pipe_client_sid, process_session, sid_text, Seat};
use cu_core::frame::{read_frame, write_frame, REQUEST_LIMIT, RESPONSE_LIMIT};
use cu_core::protocol::{CommandSession, Reply, SingleCommand};
use std::fs::{File, OpenOptions};
use std::io::{self, BufReader, Read, Write};
use std::os::windows::fs::OpenOptionsExt;
use std::os::windows::io::AsRawHandle;
use std::ptr;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{mpsc, Arc};
use std::thread;
use std::time::{Duration, Instant};
use windows_sys::Win32::Foundation::{
    ERROR_FILE_NOT_FOUND, ERROR_NO_DATA, ERROR_PIPE_BUSY, ERROR_PIPE_CONNECTED,
    ERROR_PIPE_LISTENING,
};
use windows_sys::Win32::Storage::FileSystem::SECURITY_IDENTIFICATION;
use windows_sys::Win32::System::Pipes::{
    ConnectNamedPipe, DisconnectNamedPipe, GetNamedPipeClientProcessId,
    GetNamedPipeServerProcessId, PeekNamedPipe, SetNamedPipeHandleState, PIPE_NOWAIT,
};

const IDLE: Duration = Duration::from_secs(30);
const IO_DEADLINE: Duration = Duration::from_secs(5);
const REPLY_DEADLINE: Duration = Duration::from_secs(55);
const POLL: Duration = Duration::from_millis(15);

fn pipe_path(endpoint: &str) -> String {
    format!(r"\\.\pipe\coffee-rust-once-{endpoint}")
}

fn win_error(error: &io::Error) -> Option<u32> {
    error.raw_os_error().map(|code| code as u32)
}

fn connected(pipe: &File) -> bool {
    (unsafe {
        PeekNamedPipe(
            pipe.as_raw_handle(),
            ptr::null_mut(),
            0,
            ptr::null_mut(),
            ptr::null_mut(),
            ptr::null_mut(),
        )
    }) != 0
}

fn peer_pid(pipe: &File, server: bool) -> io::Result<u32> {
    let mut pid = 0;
    let ok = unsafe {
        if server {
            GetNamedPipeClientProcessId(pipe.as_raw_handle(), &mut pid)
        } else {
            GetNamedPipeServerProcessId(pipe.as_raw_handle(), &mut pid)
        }
    };
    if ok == 0 || pid == 0 {
        return Err(io::Error::other("desktop_peer_changed"));
    }
    Ok(pid)
}

fn connect(endpoint: &str, deadline: Instant) -> io::Result<File> {
    let path = pipe_path(endpoint);
    loop {
        match OpenOptions::new()
            .read(true)
            .write(true)
            .security_qos_flags(SECURITY_IDENTIFICATION)
            .open(&path)
        {
            Ok(pipe) => {
                if unsafe {
                    SetNamedPipeHandleState(
                        pipe.as_raw_handle(),
                        &PIPE_NOWAIT,
                        ptr::null(),
                        ptr::null(),
                    )
                } == 0
                {
                    return Err(io::Error::last_os_error());
                }
                return Ok(pipe);
            }
            Err(error)
                if matches!(
                    win_error(&error),
                    Some(ERROR_FILE_NOT_FOUND | ERROR_PIPE_BUSY)
                ) && Instant::now() < deadline =>
            {
                thread::sleep(POLL)
            }
            Err(error) => return Err(error),
        }
    }
}

struct TimedPipe<'a> {
    file: &'a File,
    deadline: Instant,
}

impl<'a> TimedPipe<'a> {
    fn new(file: &'a File, duration: Duration) -> Self {
        Self {
            file,
            deadline: Instant::now() + duration,
        }
    }

    fn check_deadline(&self) -> io::Result<()> {
        if Instant::now() >= self.deadline {
            return Err(io::Error::new(
                io::ErrorKind::TimedOut,
                "command_pipe_timeout",
            ));
        }
        Ok(())
    }
}

impl Read for TimedPipe<'_> {
    fn read(&mut self, buffer: &mut [u8]) -> io::Result<usize> {
        if buffer.is_empty() {
            return Ok(0);
        }
        loop {
            self.check_deadline()?;
            match self.file.read(buffer) {
                // Rust's Windows file reader can report the nonblocking
                // empty-buffer result as zero. Only a disconnected pipe is EOF.
                Ok(0) if connected(self.file) => thread::sleep(Duration::from_millis(2)),
                Err(error) if win_error(&error) == Some(ERROR_NO_DATA) && connected(self.file) => {
                    thread::sleep(Duration::from_millis(2));
                }
                result => return result,
            }
        }
    }
}

impl Write for TimedPipe<'_> {
    fn write(&mut self, data: &[u8]) -> io::Result<usize> {
        if data.is_empty() {
            return Ok(0);
        }
        // A nonblocking write larger than the kernel pipe buffer can make no
        // progress. Keep each call within the 32 KiB pipe configured by relay.
        let data = &data[..data.len().min(16 * 1024)];
        loop {
            self.check_deadline()?;
            match self.file.write(data) {
                Ok(0) if connected(self.file) => thread::sleep(Duration::from_millis(2)),
                result => return result,
            }
        }
    }

    fn flush(&mut self) -> io::Result<()> {
        Ok(())
    }
}

fn encode_reply(pipe: &File, reply: &Reply) -> io::Result<()> {
    let mut transfer = TimedPipe::new(pipe, REPLY_DEADLINE);
    write_frame(&mut transfer, reply, RESPONSE_LIMIT)?;
    // DisconnectNamedPipe discards unread output. Wait for this particular
    // client to finish reading the complete reply before reusing the listener.
    let mut ack = [0];
    transfer.read_exact(&mut ack)?;
    if ack != [1] {
        return Err(io::Error::other("invalid_command_ack"));
    }
    Ok(())
}

fn exchange(pipe: &File, message: &SingleCommand) -> io::Result<Reply> {
    write_frame(
        &mut TimedPipe::new(pipe, IO_DEADLINE),
        message,
        REQUEST_LIMIT,
    )?;
    let mut bytes = Vec::new();
    let mut input = BufReader::new(TimedPipe::new(pipe, Duration::from_secs(65)));
    if !read_frame(&mut input, &mut bytes, RESPONSE_LIMIT)? {
        return Err(io::Error::other("command_reply_missing"));
    }
    let reply: Reply = serde_json::from_slice(&bytes)?;
    if Some(reply.id()) != message.request.id {
        return Err(io::Error::other("command_reply_mismatch"));
    }
    TimedPipe::new(pipe, IO_DEADLINE).write_all(&[1])?;
    Ok(reply)
}

fn stdin_command() -> io::Result<SingleCommand> {
    let (sender, receiver) = mpsc::sync_channel(1);
    thread::spawn(move || {
        let parsed = (|| {
            let mut bytes = Vec::new();
            let mut input = BufReader::new(io::stdin().lock());
            if !read_frame(&mut input, &mut bytes, REQUEST_LIMIT)? {
                return Err(io::Error::other("command_missing"));
            }
            Ok(serde_json::from_slice(&bytes)?)
        })();
        let _ = sender.send(parsed);
    });
    receiver
        .recv_timeout(IO_DEADLINE)
        .map_err(io::Error::other)?
}

pub(super) fn relay(build: &str, shell: &str) -> io::Result<()> {
    verify_release(build)?;
    let message = stdin_command()?;
    let endpoint = message.endpoint().map_err(io::Error::other)?;
    let sid = sid_text(std::process::id())?;
    allow_worker_image_query(&sid)?;
    let mut task = None;
    let mut expected = None;
    if message.request.name == "open" {
        let seat = match interactive_seat() {
            Ok(seat) => seat,
            Err(reason) => {
                return write_frame(
                    &mut io::stdout().lock(),
                    &Reply::Error {
                        id: 1,
                        error: reason.into(),
                        worker_started: Some(false),
                    },
                    RESPONSE_LIMIT,
                )
            }
        };
        let route = crate::desktop::nonce("").map_err(io::Error::other)?;
        let args = format!(
            "--command-worker {endpoint} {} {} {} {build}",
            std::process::id(),
            seat.session(),
            seat.logon_time()
        );
        task = Some(Task::new(&route, &sid, &args, shell)?);
        expected = Some(seat);
    }
    let pipe = connect(
        &endpoint,
        Instant::now()
            + if task.is_some() {
                PIPE_START
            } else {
                IO_DEADLINE
            },
    )?;
    let peer = peer_pid(&pipe, false)?;
    if sid_text(peer)? != sid || image_path(peer)? != std::env::current_exe()? {
        return Err(io::Error::other("desktop_peer_changed"));
    }
    if let Some(seat) = expected {
        if process_session(peer) != Some(seat.session()) || !seat.current() {
            return Err(io::Error::other("desktop_session_changed"));
        }
    }
    if let Some(mut registration) = task {
        registration.unregister()?;
    }
    let reply = exchange(&pipe, &message)?;
    write_frame(&mut io::stdout().lock(), &reply, RESPONSE_LIMIT)
}

fn accept(pipe: &File, idle: Instant) -> io::Result<bool> {
    while Instant::now() < idle {
        if unsafe { ConnectNamedPipe(pipe.as_raw_handle(), ptr::null_mut()) } != 0 {
            return Ok(true);
        }
        let error = io::Error::last_os_error();
        match win_error(&error) {
            Some(ERROR_PIPE_CONNECTED) => return Ok(true),
            Some(ERROR_PIPE_LISTENING) => thread::sleep(POLL),
            _ => return Err(error),
        }
    }
    Ok(false)
}

fn watch_caller(pipe: File, alive: Arc<AtomicBool>, done: mpsc::Receiver<()>) {
    while done.recv_timeout(POLL) == Err(mpsc::RecvTimeoutError::Timeout) {
        if !connected(&pipe) {
            alive.store(false, Ordering::Release);
            return;
        }
    }
}

pub(super) fn worker(
    endpoint: &str,
    parent: u32,
    session: u32,
    logon: i64,
    build: &str,
) -> io::Result<()> {
    verify_release(build)?;
    let seat = Seat::open().map_err(io::Error::other)?;
    if seat.session() != session || seat.logon_time() != logon {
        return Err(io::Error::other("desktop_session_changed"));
    }
    let sid = sid_text(std::process::id())?;
    let instance = seat.instance(&sid);
    let alive = Arc::new(AtomicBool::new(true));
    let mut worker = crate::Worker::new(&instance, build, crate::PROFILE, alive.clone());
    let pipe = create_private_pipe(&pipe_path(endpoint), &sid)?;
    let mut order = CommandSession::new(endpoint.into());
    let mut first = true;
    while accept(&pipe, Instant::now() + IDLE)? {
        let peer = peer_pid(&pipe, true)?;
        if (first && peer != parent) || image_path(peer)? != std::env::current_exe()? {
            return Err(io::Error::other("desktop_peer_changed"));
        }
        let mut bytes = Vec::new();
        let mut input = BufReader::new(TimedPipe::new(&pipe, IO_DEADLINE));
        if !read_frame(&mut input, &mut bytes, REQUEST_LIMIT)? {
            break;
        }
        if pipe_client_sid(&pipe)? != sid || peer_pid(&pipe, true)? != peer {
            return Err(io::Error::other("desktop_peer_changed"));
        }
        let message: SingleCommand = serde_json::from_slice(&bytes)?;
        let id = message
            .request
            .id
            .ok_or_else(|| io::Error::other("invalid_command"))?;
        let request = match order.accept(message) {
            Ok(request) => request,
            Err(reason) => {
                encode_reply(&pipe, &Reply::error(id, reason))?;
                unsafe {
                    DisconnectNamedPipe(pipe.as_raw_handle());
                }
                continue;
            }
        };
        let closing = request.name == "close";
        if !closing && !seat.current() {
            return Err(io::Error::other("desktop_session_changed"));
        }
        let (done, receiver) = mpsc::channel();
        let monitor = pipe.try_clone()?;
        let life = alive.clone();
        let watchdog = thread::spawn(move || watch_caller(monitor, life, receiver));
        let reply = worker.dispatch(id, request);
        let _ = done.send(());
        let _ = watchdog.join();
        encode_reply(&pipe, &reply)?;
        if closing
            || !alive.load(Ordering::Acquire)
            || (first && matches!(reply, Reply::Error { .. }))
        {
            break;
        }
        first = false;
        if unsafe { DisconnectNamedPipe(pipe.as_raw_handle()) } == 0 {
            return Err(io::Error::last_os_error());
        }
    }
    if worker.stop() {
        Ok(())
    } else {
        Err(io::Error::other("stop_unknown"))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use cu_core::protocol::Request;
    use serde_json::json;

    #[test]
    fn windows_single_command_roundtrips_a_large_reply_before_disconnecting() {
        let token = crate::desktop::nonce("").unwrap().repeat(3)[..64].to_owned();
        let request = SingleCommand::new(
            token,
            Request {
                id: Some(1),
                name: "open".into(),
                args: json!({}),
            },
        );
        let endpoint = request.endpoint().unwrap();
        let sid = sid_text(std::process::id()).unwrap();
        let server = create_private_pipe(&pipe_path(&endpoint), &sid).unwrap();
        let client_sid = sid.clone();
        let payload = "窗".repeat(65536);
        let expected = payload.clone();
        let listener = thread::spawn(move || {
            assert!(accept(&server, Instant::now() + IO_DEADLINE).unwrap());
            let mut bytes = Vec::new();
            assert!(read_frame(
                &mut BufReader::new(TimedPipe::new(&server, IO_DEADLINE)),
                &mut bytes,
                REQUEST_LIMIT
            )
            .unwrap());
            assert_eq!(pipe_client_sid(&server).unwrap(), client_sid);
            let incoming: SingleCommand = serde_json::from_slice(&bytes).unwrap();
            assert_eq!(incoming.request.name, "open");
            encode_reply(&server, &Reply::success(1, json!({"contents":payload}))).unwrap();
            assert_ne!(unsafe { DisconnectNamedPipe(server.as_raw_handle()) }, 0);
        });
        let pipe = connect(&endpoint, Instant::now() + IO_DEADLINE).unwrap();
        assert_eq!(peer_pid(&pipe, false).unwrap(), std::process::id());
        let reply = exchange(&pipe, &request).unwrap();
        let Reply::Result { result, .. } = reply else {
            panic!("expected reply");
        };
        assert_eq!(result["contents"], expected);
        listener.join().unwrap();
    }
}
