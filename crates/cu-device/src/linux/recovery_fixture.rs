//! Replace only the external login metadata, system requests and unavailable
//! administrator endpoint. The device must take and return the original seat.
use super::*;
use std::cell::RefCell;
use std::io::Write;

thread_local! {
    static ROOT: RefCell<Option<PathBuf>> = const { RefCell::new(None) };
}

pub fn root() -> Option<PathBuf> {
    ROOT.with(|root| root.borrow().clone())
}

pub fn child(command: &mut std::process::Command, id: &str, seat: &str) {
    command.args(["--exact", "linux::recovery_fixture::r13_only_the_selected_recovery_path_may_change_the_original_login"])
      .env("CU_TEST_GUARD_ROOT",root().unwrap()).env("CU_TEST_GUARD_ID",id).env("CU_TEST_GUARD_SEAT",seat);
}

pub fn record(root: &Path, event: &str) {
    let mut log = fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(root.join("calls"))
        .unwrap();
    writeln!(log, "{event}").unwrap();
}

pub fn run(root: &Path, path: &str, args: &[&str]) -> Result<String, &'static str> {
    let uid = caller_uid().unwrap();
    let active = root.join("unlocked");
    match (path, args) {
        ("/usr/bin/getent", _) => Ok(format!("fixture:x:{uid}:1::/home/fixture:/bin/sh")),
        (LOGINCTL, ["list-sessions", ..]) => Ok(format!("7 {uid} fixture seat0")),
        (LOGINCTL, ["show-session", "7", ..]) => {
            let locked = if active.exists() { "no" } else { "yes" };
            Ok(format!("Id=7\nUser={uid}\nName=fixture\nClass=user\nRemote=no\nSeat=seat0\nType=x11\nLeader=9\nTimestampMonotonic=10\nActive=yes\nState=active\nLockedHint={locked}"))
        }
        (LOGINCTL, ["--no-ask-password", action, "7"]) => {
            record(root, action);
            match *action {
                "unlock-session" if root.join("denied").exists() => {
                    return Err("desktop_authentication_required")
                }
                "unlock-session" => fs::write(active, "").unwrap(),
                "lock-session" => fs::remove_file(active).unwrap(),
                _ => panic!("unexpected login request"),
            }
            Ok(String::new())
        }
        _ => panic!("unexpected command {path} {args:?}"),
    }
}

#[test]
fn r13_only_the_selected_recovery_path_may_change_the_original_login() {
    if let Some(root) = std::env::var_os("CU_TEST_GUARD_ROOT") {
        ROOT.with(|f| f.replace(Some(root.into())));
        crate::linux_seat::serve_original(
            &std::env::var("CU_TEST_GUARD_ID").unwrap(),
            &std::env::var("CU_TEST_GUARD_SEAT").unwrap(),
        )
        .unwrap();
        return;
    }
    let temp = tempfile::tempdir().unwrap();
    let root = temp.path();
    ROOT.with(|f| f.replace(Some(root.into())));
    let acquire = |allow, managed| {
        Seat::prepare(
            allow,
            None,
            &cu_core::posix_apps::LoginConstraint {
                seat_service: managed,
                ..Default::default()
            },
            &AtomicBool::new(true),
        )
    };
    assert!(matches!(
        acquire(false, Some(false)),
        Err("desktop_session_locked")
    ));
    fs::write(root.join("unlocked"), "").unwrap();
    assert!(acquire(true, Some(false)).unwrap().1.is_none());
    fs::remove_file(root.join("unlocked")).unwrap();
    assert!(!root.join("calls").exists());
    for service in [Some(true), None] {
        assert!(matches!(
            acquire(true, service),
            Err("desktop_service_unavailable")
        ));
    }
    let (seat, service) = acquire(true, Some(false)).unwrap();
    let lease = service.unwrap();
    assert!(seat.current() && lease.active());
    assert!(lease.release() && seat.released());
    let (seat, service) = acquire(true, Some(false)).unwrap();
    drop(service);
    let end = std::time::Instant::now() + Duration::from_secs(2);
    while !seat.released() && std::time::Instant::now() < end {
        std::thread::sleep(Duration::from_millis(10));
    }
    assert!(seat.released(), "worker EOF must return the original seat");
    fs::write(root.join("denied"), "").unwrap();
    assert!(matches!(
        acquire(true, Some(false)),
        Err("desktop_authentication_required")
    ));
    assert_eq!(fs::read_to_string(root.join("calls")).unwrap(),"managed\nmanaged\nunlock-session\nlock-session\nunlock-session\nlock-session\nunlock-session\n");
}
