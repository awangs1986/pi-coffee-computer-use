//! Read independent file evidence on the same device as the application.
use cu_core::document::{FileEvidence, SaveTarget, Snapshot};
use sha2::{Digest, Sha256};
use std::fs::{self, File, OpenOptions};
use std::io::{self, Read};
use std::path::Path;
use std::time::{Duration, Instant};

const UNAVAILABLE: &str = "file_unavailable";

pub fn path(target: &SaveTarget) -> Result<&Path, &'static str> {
    let name = target.path.as_str();
    let path = Path::new(name);
    if !path.is_absolute() || name.chars().any(|character| character.is_ascii_control()) {
        return Err("invalid_file_target");
    }
    #[cfg(windows)]
    {
        let [drive, b':', b'\\' | b'/', ..] = name.as_bytes() else {
            return Err("invalid_file_target");
        };
        let invalid = |segment: &str| {
            let stem = segment
                .split('.')
                .next()
                .unwrap_or_default()
                .to_ascii_lowercase();
            segment.is_empty()
                || segment.ends_with(['.', ' '])
                || segment.contains([':', '*', '?', '"', '<', '>', '|'])
                || matches!(
                    stem.as_str(),
                    "aux" | "con" | "nul" | "prn" | "conin$" | "conout$"
                )
                || stem
                    .strip_prefix("com")
                    .or_else(|| stem.strip_prefix("lpt"))
                    .is_some_and(|index| {
                        matches!(
                            index,
                            "1" | "2" | "3" | "4" | "5" | "6" | "7" | "8" | "9" | "¹" | "²" | "³"
                        )
                    })
        };
        if !drive.is_ascii_alphabetic() || name[3..].split(['\\', '/']).any(invalid) {
            return Err("invalid_file_target");
        }
    }
    #[cfg(unix)]
    if name.len() > 4096
        || name[1..]
            .split('/')
            .any(|part| matches!(part, "" | "." | ".."))
    {
        return Err("invalid_file_target");
    }
    Ok(path)
}

fn open(path: &Path) -> io::Result<File> {
    let mut options = OpenOptions::new();
    options.read(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK);
    }
    #[cfg(windows)]
    {
        use std::os::windows::fs::OpenOptionsExt;
        options.custom_flags(windows_sys::Win32::Storage::FileSystem::FILE_FLAG_OPEN_REPARSE_POINT);
    }
    options.open(path)
}

#[derive(PartialEq, Eq)]
struct FileStamp {
    key: (u64, u128),
    size: u64,
    modified: (i64, i64),
    changed: (i64, i64),
}

#[cfg(unix)]
fn identity(file: &File) -> Option<FileStamp> {
    use std::os::unix::fs::MetadataExt;
    let meta = file.metadata().ok()?;
    meta.is_file().then(|| FileStamp {
        key: (meta.dev(), u128::from(meta.ino())),
        size: meta.len(),
        modified: (meta.mtime(), meta.mtime_nsec()),
        changed: (meta.ctime(), meta.ctime_nsec()),
    })
}

#[cfg(windows)]
fn identity(file: &File) -> Option<FileStamp> {
    use std::os::windows::io::AsRawHandle;
    use windows_sys::Win32::Storage::FileSystem::{
        FileBasicInfo, FileIdInfo, GetFileInformationByHandleEx, GetFileType,
        FILE_ATTRIBUTE_REPARSE_POINT, FILE_BASIC_INFO, FILE_ID_INFO, FILE_TYPE_DISK,
    };
    let handle = file.as_raw_handle();
    let meta = file.metadata().ok()?;
    if !meta.is_file() || unsafe { GetFileType(handle) } != FILE_TYPE_DISK {
        return None;
    }
    let mut id = FILE_ID_INFO::default();
    let mut stamp = FILE_BASIC_INFO::default();
    let ok = unsafe {
        GetFileInformationByHandleEx(
            handle,
            FileIdInfo,
            (&mut id as *mut FILE_ID_INFO).cast(),
            std::mem::size_of_val(&id) as u32,
        ) != 0
            && GetFileInformationByHandleEx(
                handle,
                FileBasicInfo,
                (&mut stamp as *mut FILE_BASIC_INFO).cast(),
                std::mem::size_of_val(&stamp) as u32,
            ) != 0
    };
    (ok && stamp.FileAttributes & FILE_ATTRIBUTE_REPARSE_POINT == 0).then(|| FileStamp {
        key: (
            id.VolumeSerialNumber,
            u128::from_le_bytes(id.FileId.Identifier),
        ),
        size: meta.len(),
        modified: (stamp.LastWriteTime, 0),
        changed: (stamp.ChangeTime, 0),
    })
}

pub fn sample(
    path: &Path,
    deadline: Instant,
    active: &impl Fn() -> bool,
) -> Result<Option<Snapshot>, &'static str> {
    if !active() || Instant::now() >= deadline {
        return Err(UNAVAILABLE);
    }
    let entry = match fs::symlink_metadata(path) {
        Ok(entry) if entry.is_file() => entry,
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(None),
        _ => return Err(UNAVAILABLE),
    };
    let mut file = open(path).map_err(|_| UNAVAILABLE)?;
    let stamp = identity(&file).ok_or(UNAVAILABLE)?;
    if stamp.size != entry.len() || stamp.size > 9_007_199_254_740_991 {
        return Err(UNAVAILABLE);
    }
    let mut hash = Sha256::new();
    let mut remaining = stamp.size;
    let mut buffer = vec![0; 128 * 1024];
    loop {
        if !active() || Instant::now() >= deadline {
            return Err(UNAVAILABLE);
        }
        let read = file.read(&mut buffer).map_err(|_| UNAVAILABLE)?;
        if read == 0 {
            break;
        }
        remaining = remaining.checked_sub(read as u64).ok_or(UNAVAILABLE)?;
        hash.update(&buffer[..read]);
    }
    // A new file may have been renamed over the path while the first handle
    // still points at the old inode. Read back the path through a fresh handle.
    if remaining != 0
        || identity(&file).as_ref() != Some(&stamp)
        || open(path).ok().and_then(|file| identity(&file)).as_ref() != Some(&stamp)
        || !active()
    {
        return Err(UNAVAILABLE);
    }
    Ok(Some(Snapshot {
        sha256: format!("{:x}", hash.finalize()),
        bytes: stamp.size,
    }))
}

pub fn verify(
    target: &SaveTarget,
    before: Option<&str>,
    deadline: Instant,
    active: &impl Fn() -> bool,
) -> Option<FileEvidence> {
    let path = path(target).ok()?;
    for delay in [0, 120, 300, 600] {
        if !active() || Instant::now() >= deadline {
            return None;
        }
        if delay != 0 {
            std::thread::sleep(Duration::from_millis(delay));
        }
        if let Ok(Some(snapshot)) = sample(path, deadline, active) {
            if let Some(evidence) = target.assess(before, snapshot) {
                return Some(evidence);
            }
        }
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;
    use cu_core::document::{Encoding, EvidenceState};

    #[test]
    fn sample_distinguishes_replaced_utf16_contents_from_unchanged_files() {
        let root = tempfile::tempdir().unwrap();
        let file = root.path().join("sample.txt");
        let target = SaveTarget {
            path: file.to_str().unwrap().into(),
            sha256: None,
            expected_text: Some("保存验证\n下一行".into()),
        };
        let sample_path = path(&target).unwrap();
        let deadline = || Instant::now() + Duration::from_secs(3);
        assert_eq!(sample(sample_path, deadline(), &|| true).unwrap(), None);
        fs::write(&file, "previous").unwrap();
        let old = sample(sample_path, deadline(), &|| true).unwrap().unwrap();
        assert!(target.assess(Some(&old.sha256), old.clone()).is_none());
        let bytes: Vec<_> = "\u{feff}保存验证\r\n下一行"
            .encode_utf16()
            .flat_map(u16::to_le_bytes)
            .collect();
        let replacement = root.path().join("replacement.txt");
        fs::write(&replacement, &bytes).unwrap();
        fs::rename(replacement, &file).unwrap();

        let evidence = verify(&target, Some(&old.sha256), deadline(), &|| true).unwrap();
        assert_eq!(evidence.state, EvidenceState::DiskVerified);
        assert_eq!(evidence.encoding, Some(Encoding::Utf16leBom));
        assert_eq!(evidence.snapshot.bytes, bytes.len() as u64);

        let path_only = SaveTarget {
            expected_text: None,
            ..target
        };
        assert_eq!(
            verify(&path_only, Some(&old.sha256), deadline(), &|| true)
                .unwrap()
                .state,
            EvidenceState::FileChanged
        );
    }

    #[cfg(unix)]
    #[test]
    fn sample_does_not_follow_a_document_symlink() {
        let root = tempfile::tempdir().unwrap();
        let file = root.path().join("sample.txt");
        let alias = root.path().join("alias.txt");
        fs::write(&file, b"separate path").unwrap();
        std::os::unix::fs::symlink(&file, &alias).unwrap();
        assert_eq!(
            sample(&alias, Instant::now() + Duration::from_secs(3), &|| true),
            Err(UNAVAILABLE)
        );
    }
}
