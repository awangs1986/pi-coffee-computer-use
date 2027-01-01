use std::collections::BTreeMap;
use std::io::{self, Read, Write};
use std::process::{Command, Stdio};
use std::sync::mpsc;
use std::time::{Duration, Instant};

pub fn run(
    path: &str,
    args: &[&str],
    environment: Option<&BTreeMap<String, String>>,
    input: Option<Vec<u8>>,
    limit: usize,
) -> io::Result<Vec<u8>> {
    run_timeout(
        path,
        args,
        environment,
        input,
        limit,
        Duration::from_secs(4),
    )
}

pub fn run_timeout(
    path: &str,
    args: &[&str],
    environment: Option<&BTreeMap<String, String>>,
    input: Option<Vec<u8>>,
    limit: usize,
    timeout: Duration,
) -> io::Result<Vec<u8>> {
    let mut command = Command::new(path);
    command.env_clear();
    if let Some(environment) = environment {
        command.envs(environment);
    }
    // Only distinguish an explicit logind permission refusal. Never pass
    // diagnostic text (which can identify the session) to the caller.
    let unlock = matches!(
        (path, args),
        (
            "/usr/bin/loginctl",
            ["--no-ask-password", "unlock-session", _]
        )
    );
    let mut child = command
        .args(args)
        .env("PATH", "/usr/bin:/bin:/usr/sbin:/sbin")
        .env("LC_ALL", "C")
        .env("SYSTEMD_COLORS", "0")
        .stdin(if input.is_some() {
            Stdio::piped()
        } else {
            Stdio::null()
        })
        .stdout(if unlock {
            Stdio::null()
        } else {
            Stdio::piped()
        })
        .stderr(if unlock {
            Stdio::piped()
        } else {
            Stdio::null()
        })
        .spawn()?;
    if let (Some(mut pipe), Some(input)) = (child.stdin.take(), input) {
        std::thread::spawn(move || {
            let _ = pipe.write_all(&input);
        });
    }
    let pipe = if unlock {
        child.stderr.take().map(std::os::fd::OwnedFd::from)
    } else {
        child.stdout.take().map(std::os::fd::OwnedFd::from)
    };
    let Some(pipe) = pipe else {
        let _ = child.kill();
        let _ = child.wait();
        return Err(io::Error::other("missing_system_output"));
    };
    let (send, receive) = mpsc::sync_channel(1);
    std::thread::spawn(move || {
        let mut output = Vec::new();
        if std::fs::File::from(pipe)
            .take((limit + 1) as u64)
            .read_to_end(&mut output)
            .is_ok()
            && output.len() <= limit
        {
            let _ = send.send(output);
        }
    });
    let end = Instant::now() + timeout;
    if let Ok(output) = receive.recv_timeout(end.saturating_duration_since(Instant::now())) {
        while Instant::now() < end {
            match child.try_wait() {
                Ok(Some(status)) if status.success() => {
                    return Ok(if unlock { Vec::new() } else { output })
                }
                Ok(Some(_)) if unlock => {
                    let error = String::from_utf8_lossy(&output).to_ascii_lowercase();
                    if [
                        "access denied",
                        "not authorized",
                        "permission denied",
                        "authentication required",
                        "authentication is required",
                        "not permitted",
                    ]
                    .iter()
                    .any(|reason| error.contains(reason))
                    {
                        return Err(io::ErrorKind::PermissionDenied.into());
                    }
                    break;
                }
                Ok(Some(_)) | Err(_) => break,
                Ok(None) => std::thread::sleep(Duration::from_millis(10)),
            }
        }
    }
    let _ = child.kill();
    let _ = child.wait();
    Err(io::Error::other("system_probe_failed"))
}
