use std::ffi::CStr;
use std::fs::{self, File, OpenOptions};
use std::io;
use std::mem::MaybeUninit;
use std::os::fd::AsRawFd;
use std::os::unix::ffi::OsStrExt;
use std::os::unix::fs::{DirBuilderExt, MetadataExt, OpenOptionsExt};
use std::path::{Path, PathBuf};

pub fn state_directory() -> Result<PathBuf, &'static str> {
    let user = unsafe { libc::geteuid() };
    if user == 0 || user != unsafe { libc::getuid() } {
        return Err("receipt_unavailable");
    }
    let mut pwd = MaybeUninit::<libc::passwd>::uninit();
    let mut buf = vec![0u8; 64 * 1024];
    let mut entry = std::ptr::null_mut();
    let status = unsafe {
        libc::getpwuid_r(
            user,
            pwd.as_mut_ptr(),
            buf.as_mut_ptr().cast(),
            buf.len(),
            &mut entry,
        )
    };
    if status != 0 || entry.is_null() {
        return Err("receipt_unavailable");
    }
    // The passwd strings point into buf and are copied into an owned path.
    let home = unsafe { CStr::from_ptr((*entry).pw_dir) };
    let home = Path::new(std::ffi::OsStr::from_bytes(home.to_bytes()));
    if !home.is_absolute() {
        return Err("receipt_unavailable");
    }
    let home = home.canonicalize().map_err(|_| "receipt_unavailable")?;
    let info = home.metadata().map_err(|_| "receipt_unavailable")?;
    if !info.is_dir() || info.uid() != user || info.mode() & 0o022 != 0 {
        return Err("receipt_unavailable");
    }
    let state = home.join(".pi-coffee-computer-use");
    match state.symlink_metadata() {
        Ok(info) if info.is_dir() && info.uid() == user && info.mode() & 0o077 == 0 => {}
        Err(error) if error.kind() == io::ErrorKind::NotFound => {}
        _ => return Err("receipt_unavailable"),
    }
    Ok(state)
}

#[derive(Debug)]
pub struct WriterLease(File);

impl Drop for WriterLease {
    fn drop(&mut self) {
        // flock belongs to the open file description. A child between fork
        // and exec may still hold a copy after the worker closes its fd.
        let _ = unsafe { libc::flock(self.0.as_raw_fd(), libc::LOCK_UN) };
    }
}

pub fn acquire(state: &Path) -> Result<WriterLease, &'static str> {
    match fs::DirBuilder::new().mode(0o700).create(state) {
        Ok(()) => {
            File::open(state.parent().ok_or("receipt_unavailable")?)
                .and_then(|parent| parent.sync_all())
                .map_err(|_| "receipt_unavailable")?;
        }
        Err(error) if error.kind() == io::ErrorKind::AlreadyExists => {}
        Err(_) => return Err("receipt_unavailable"),
    }
    let uid = unsafe { libc::geteuid() };
    let info = state
        .symlink_metadata()
        .map_err(|_| "receipt_unavailable")?;
    if !info.is_dir() || info.uid() != uid || info.mode() & 0o077 != 0 {
        return Err("receipt_unavailable");
    }
    // Never unlink the lock file. Replacing it would give a second process a
    // different inode while a worker still holds the original lock.
    let file = OpenOptions::new()
        .read(true)
        .write(true)
        .create(true)
        .mode(0o600)
        .custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK)
        .open(state.join("desktop-writer"))
        .map_err(|_| "receipt_unavailable")?;
    let info = file.metadata().map_err(|_| "receipt_unavailable")?;
    if !info.is_file() || info.uid() != uid || info.mode() & 0o077 != 0 || info.nlink() != 1 {
        return Err("receipt_unavailable");
    }
    let locked = unsafe { libc::flock(file.as_raw_fd(), libc::LOCK_EX | libc::LOCK_NB) };
    if locked == 0 {
        Ok(WriterLease(file))
    } else if io::Error::last_os_error().kind() == io::ErrorKind::WouldBlock {
        Err("desktop_busy")
    } else {
        Err("receipt_unavailable")
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn posix_writer_excludes_the_second_worker_until_drop() {
        let root = tempfile::tempdir().unwrap();
        let state = root.path().join("state");
        let first = acquire(&state).unwrap();
        assert_eq!(acquire(&state).unwrap_err(), "desktop_busy");
        drop(first);
        assert!(acquire(&state).is_ok());
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn dropping_writer_releases_lock_while_a_child_still_has_the_pre_exec_fd() {
        use std::io::Write;
        use std::os::unix::net::UnixStream;

        let root = tempfile::tempdir().unwrap();
        let state = root.path().join("state");
        let first = acquire(&state).unwrap();
        let (mut release, wait) = UnixStream::pair().unwrap();
        let (tx, rx) = (release.as_raw_fd(), wait.as_raw_fd());
        // Hold the fork-to-exec window open until the parent has tried the
        // next lease. Only async-signal-safe syscalls run in the child.
        let pid = unsafe { libc::fork() };
        if pid == 0 {
            let mut byte = 0u8;
            unsafe {
                libc::close(tx);
                let received = libc::read(rx, (&mut byte as *mut u8).cast(), 1);
                libc::_exit(if received == 1 { 0 } else { 1 });
            }
        }
        assert!(pid > 0);
        drop(first);
        let next = acquire(&state);
        let sent = release.write_all(&[1]);
        drop(release);
        let mut status = 0;
        assert_eq!(unsafe { libc::waitpid(pid, &mut status, 0) }, pid);
        sent.unwrap();
        assert_eq!(status, 0);
        assert_eq!(next.err(), None);
    }

    #[test]
    fn posix_writer_refuses_a_symlink_for_state_or_lock() {
        let root = tempfile::tempdir().unwrap();
        let alias = root.path().join("alias");
        std::os::unix::fs::symlink(root.path(), &alias).unwrap();
        assert_eq!(acquire(&alias).unwrap_err(), "receipt_unavailable");
        let state = root.path().join("state");
        fs::DirBuilder::new().mode(0o700).create(&state).unwrap();
        std::os::unix::fs::symlink(root.path(), state.join("desktop-writer")).unwrap();
        assert_eq!(acquire(&state).unwrap_err(), "receipt_unavailable");
    }
}
