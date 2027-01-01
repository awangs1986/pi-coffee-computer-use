use crate::{linux::Fields, linux_seat::peer_identity, posix_launch, posix_processes::Started};
use cu_core::{
    frame::{read_frame, write_frame},
    posix_apps::Apps,
};
use serde::{Deserialize, Serialize};
use std::{
    fs,
    io::BufReader,
    os::unix::fs::PermissionsExt,
    os::unix::net::{UnixListener, UnixStream},
    path::Path,
    process::Child,
    time::Duration,
};

const LIMIT: usize = 2048;

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Request {
    app: String,
}

#[derive(Deserialize, Serialize)]
#[serde(tag = "state", rename_all = "snake_case")]
enum Reply {
    Started { process: Started },
    Refused,
    Unknown,
}

pub(super) fn listen(root: &Path, apps: &Apps) -> Result<Option<UnixListener>, &'static str> {
    if apps.is_empty() {
        return Ok(None);
    }
    cu_core::posix_apps::validate(apps)?;
    let path = root.join("launch.sock");
    let listener = UnixListener::bind(&path).map_err(|_| "virtual_start_failed")?;
    fs::set_permissions(path, fs::Permissions::from_mode(0o600))
        .map_err(|_| "virtual_start_failed")?;
    listener
        .set_nonblocking(true)
        .map_err(|_| "virtual_start_failed")?;
    Ok(Some(listener))
}

pub(super) fn accept(
    listener: &UnixListener,
    owner: (u32, u32),
    apps: &Apps,
    env: &Fields,
    current: &impl Fn() -> bool,
) -> Option<Child> {
    let (mut stream, _) = listener.accept().ok()?;
    if peer_identity(&stream) != Some(owner) || !current() {
        return None;
    }
    timeouts(&stream).ok()?;
    let request: Request = read(&stream)?;
    let mut child = apps
        .get(&request.app)
        .filter(|_| current())
        .and_then(|program| posix_launch::start(program, Some(env), current).ok());
    let reply = match child.as_mut() {
        Some(child) => match Started::identify(child.id()) {
            Some(process) => Reply::Started { process },
            None => Reply::Unknown,
        },
        None => Reply::Refused,
    };
    let _ = write_frame(&mut stream, &reply, LIMIT);
    child
}

pub(super) fn send(
    path: &Path,
    app: &str,
    peer: impl FnOnce(u32, u32) -> bool,
) -> Result<Option<Started>, &'static str> {
    let unavailable = "virtual_launch_unavailable";
    let mut stream = UnixStream::connect(path).map_err(|_| unavailable)?;
    if !peer_identity(&stream).is_some_and(|(uid, pid)| peer(uid, pid)) {
        return Err(unavailable);
    }
    timeouts(&stream).map_err(|_| unavailable)?;
    // Once bytes may have been sent, even EOF is an unconfirmed dispatch.
    if write_frame(&mut stream, &Request { app: app.into() }, LIMIT).is_err() {
        return Ok(None);
    }
    match read(&stream) {
        Some(Reply::Started { process }) => Ok(Some(process)),
        Some(Reply::Refused) => Err("launch_unavailable"),
        Some(Reply::Unknown) | None => Ok(None),
    }
}

fn read<T: serde::de::DeserializeOwned>(stream: &UnixStream) -> Option<T> {
    let mut bytes = Vec::new();
    read_frame(&mut BufReader::new(stream), &mut bytes, LIMIT)
        .ok()?
        .then(|| serde_json::from_slice(&bytes).ok())
        .flatten()
}

fn timeouts(stream: &UnixStream) -> std::io::Result<()> {
    stream.set_read_timeout(Some(Duration::from_secs(2)))?;
    stream.set_write_timeout(Some(Duration::from_secs(2)))
}

#[cfg(test)]
mod tests {
    use super::*;
    use cu_core::posix_apps::Program;

    #[test]
    fn supervisor_launches_an_approved_name_and_does_not_accept_a_path() {
        let root = tempfile::tempdir().unwrap();
        let apps = Apps::from([(
            "Wait".to_owned(),
            Program {
                executable: "/bin/sleep".into(),
                args: vec!["2".into()],
                cwd: Some(root.path().into()),
            },
        )]);
        let listener = listen(root.path(), &apps).unwrap().unwrap();
        listener.set_nonblocking(false).unwrap();
        let owner = (unsafe { libc::geteuid() }, std::process::id());
        std::thread::scope(|scope| {
            let server = scope.spawn(|| {
                let env = Fields::new();
                let denied = accept(&listener, owner, &apps, &env, &|| true);
                assert!(denied.is_none());
                let mut child = accept(&listener, owner, &apps, &env, &|| true).unwrap();
                let pid = child.id();
                child.kill().unwrap();
                child.wait().unwrap();
                pid
            });
            let socket = root.path().join("launch.sock");
            let same = |uid, pid| (uid, pid) == owner;
            assert_eq!(
                send(&socket, "/bin/sleep", same).err(),
                Some("launch_unavailable")
            );
            let receipt = send(&socket, "Wait", same).unwrap().unwrap();
            assert_eq!(receipt.pid, server.join().unwrap());
        });
    }
}
