//! Host-owned task metadata. Operation reservations use their own journal.
use cu_core::journal::digest;
use cu_core::protocol::Binding;
use serde::{de::DeserializeOwned, Serialize};
use serde_json::{json, Value};
use std::fs::{self, File, OpenOptions};
use std::io::{self, Read, Write};
use std::path::Path;

pub fn scope(binding: &Binding) -> String {
    key(json!([
        binding.scope,
        binding.generation,
        binding.target.purpose,
        binding.target.revision
    ]))
}

pub fn key(value: Value) -> String {
    digest(value.to_string().as_bytes())
}

pub fn id() -> io::Result<String> {
    let mut bytes = [0_u8; 16];
    getrandom::fill(&mut bytes).map_err(|_| io::Error::other("random_unavailable"))?;
    bytes[6] = bytes[6] & 0x0f | 0x40;
    bytes[8] = bytes[8] & 0x3f | 0x80;
    let hex: String = bytes.iter().map(|byte| format!("{byte:02x}")).collect();
    Ok(format!(
        "{}-{}-{}-{}-{}",
        &hex[..8],
        &hex[8..12],
        &hex[12..16],
        &hex[16..20],
        &hex[20..]
    ))
}

pub fn read<T: Default + DeserializeOwned>(path: &Path, limit: u64) -> io::Result<T> {
    let file = match File::open(path) {
        Ok(file) => file,
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(T::default()),
        Err(error) => return Err(error),
    };
    let mut bytes = Vec::new();
    file.take(limit + 1).read_to_end(&mut bytes)?;
    if bytes.len() as u64 > limit {
        return Err(io::Error::other("metadata_too_large"));
    }
    Ok(serde_json::from_slice(&bytes)?)
}

pub fn edit<S, T>(
    path: &Path,
    limit: u64,
    unavailable: &'static str,
    update: impl FnOnce(&mut S) -> Result<(T, bool), &'static str>,
) -> Result<T, &'static str>
where
    S: Default + DeserializeOwned + Serialize,
{
    let directory = path.parent().ok_or(unavailable)?;
    let mut dirs = fs::DirBuilder::new();
    dirs.recursive(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::DirBuilderExt;
        dirs.mode(0o700);
    }
    dirs.create(directory).map_err(|_| unavailable)?;
    // Sessions run in separate processes. The lock must survive replacing
    // the data inode to serialize read/modify/rename across sessions.
    let lock = OpenOptions::new()
        .read(true)
        .write(true)
        .create(true)
        .truncate(false)
        .open(path.with_extension("lock"))
        .map_err(|_| unavailable)?;
    lock.lock().map_err(|_| unavailable)?;
    let mut state = read(path, limit).map_err(|_| unavailable)?;
    let (result, changed) = update(&mut state)?;
    if changed {
        let bytes = serde_json::to_vec(&state).map_err(|_| unavailable)?;
        if bytes.len() as u64 > limit {
            return Err(unavailable);
        }
        let mut temporary = tempfile::NamedTempFile::new_in(directory).map_err(|_| unavailable)?;
        temporary.write_all(&bytes).map_err(|_| unavailable)?;
        temporary.as_file().sync_all().map_err(|_| unavailable)?;
        temporary.persist(path).map_err(|_| unavailable)?;
        #[cfg(unix)]
        File::open(directory)
            .and_then(|dir| dir.sync_all())
            .map_err(|_| unavailable)?;
    }
    Ok(result)
}
