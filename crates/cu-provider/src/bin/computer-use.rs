//! The existing host-side command interface. The bound Provider holds the
//! authorization, operation identifiers and desktop transport.
use cu_core::frame::{read_frame, write_frame, REQUEST_LIMIT, RESPONSE_LIMIT};
use serde_json::{json, Value};
use std::io::{self, BufReader, IsTerminal, Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{mpsc, Arc};
use std::time::Duration;

const DEADLINE: Duration = Duration::from_secs(120);

fn problem(reason: &str, sent: bool) -> Value {
    let status = if sent { "effect_unknown" } else { "refused" };
    let dispatch = if sent { "unknown" } else { "not_sent" };
    json!({"status":status,"reason":reason,"phase":"cli",
        "result":{"status":status,"reason":reason,"dispatch":dispatch,"canReplay":false}})
}

fn endpoint() -> Option<(PathBuf, String)> {
    let path = PathBuf::from(std::env::var_os("CU_CLI_PATH")?);
    let name = path.file_name()?.to_str()?;
    let address = name.strip_prefix("cu-")?;
    if !path.is_absolute()
        || address.len() != 32
        || !address
            .bytes()
            .all(|byte| byte.is_ascii_hexdigit() && !byte.is_ascii_uppercase())
    {
        return None;
    }
    #[cfg(windows)]
    if path.to_str()? != format!(r"\\.\pipe\{name}") {
        return None;
    }
    let token = std::env::var("CU_CLI_TOKEN").ok()?;
    if token.len() != 64 || !token.bytes().all(|byte| byte.is_ascii_hexdigit()) {
        return None;
    }
    Some((path, token))
}

fn arguments() -> Option<Value> {
    let mut data = String::new();
    let input = io::stdin();
    if !input.is_terminal() {
        input
            .take((REQUEST_LIMIT + 1) as u64)
            .read_to_string(&mut data)
            .ok()?;
    }
    if data.len() > REQUEST_LIMIT {
        return None;
    }
    if data.trim().is_empty() {
        Some(json!({}))
    } else {
        let args: Value = serde_json::from_str(&data).ok()?;
        args.is_object().then_some(args)
    }
}

#[cfg(unix)]
fn open(path: &Path) -> io::Result<impl Read + Write> {
    let socket = std::os::unix::net::UnixStream::connect(path)?;
    socket.set_read_timeout(Some(DEADLINE))?;
    socket.set_write_timeout(Some(DEADLINE))?;
    Ok(socket)
}

#[cfg(windows)]
fn open(path: &Path) -> io::Result<impl Read + Write> {
    std::fs::OpenOptions::new()
        .read(true)
        .write(true)
        .open(path)
}

fn exchange(path: &Path, request: &[u8], sent: &AtomicBool) -> io::Result<Value> {
    let mut socket = open(path)?;
    // Once any part of the request might have reached the bound Provider,
    // interruption cannot justify automatically trying the operation again.
    sent.store(true, Ordering::Release);
    socket.write_all(request)?;
    socket.flush()?;
    let mut stdout = BufReader::new(socket);
    let mut data = Vec::new();
    if !read_frame(&mut stdout, &mut data, RESPONSE_LIMIT)? {
        return Err(io::Error::other("cli_unavailable"));
    }
    let reply: Value = serde_json::from_slice(&data)?;
    if !reply["status"].is_string() || !reply["result"].is_object() {
        return Err(io::Error::other("invalid_cli_reply"));
    }
    Ok(reply)
}

fn request(command: Option<String>) -> Value {
    let Some(command) = command else {
        return problem("invalid_arguments", false);
    };
    if !matches!(
        command.as_str(),
        "status" | "inspect" | "run" | "receipt" | "reconcile" | "stop"
    ) {
        return problem("unsupported_tool", false);
    }
    let Some((path, token)) = endpoint() else {
        return problem("cli_unavailable", false);
    };
    let Some(args) = arguments() else {
        return problem("invalid_arguments", false);
    };
    let may_change = matches!(command.as_str(), "run" | "stop" | "reconcile");
    let mut frame = Vec::new();
    if write_frame(
        &mut frame,
        &json!({"token":token,"name":command,"args":args}),
        REQUEST_LIMIT,
    )
    .is_err()
    {
        return problem("invalid_arguments", false);
    }
    let sent = Arc::new(AtomicBool::new(false));
    let (send, receive) = mpsc::sync_channel(1);
    let writing = sent.clone();
    std::thread::spawn(move || {
        let _ = send.send(exchange(&path, &frame, &writing));
    });
    match receive.recv_timeout(DEADLINE) {
        Ok(Ok(reply)) => reply,
        _ => problem(
            "cli_unavailable",
            may_change && sent.load(Ordering::Acquire),
        ),
    }
}

fn main() {
    let mut args = std::env::args().skip(1);
    let name = args.next();
    let reply = request(if args.next().is_none() { name } else { None });
    if write_frame(&mut io::stdout().lock(), &reply, RESPONSE_LIMIT).is_err()
        || reply["status"] != "ok"
    {
        std::process::exit(1);
    }
}
