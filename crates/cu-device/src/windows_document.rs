//! Resolve and start the trusted editor inside the interactive Windows worker.
//! Association metadata contributes only one executable path.
use crate::document;
use crate::platform::process_session;
use cu_core::document::SaveTarget;
use std::fs;
use std::os::windows::ffi::OsStringExt;
use std::os::windows::fs::MetadataExt;
use std::os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use windows_sys::Win32::Storage::FileSystem::FILE_ATTRIBUTE_REPARSE_POINT;
use windows_sys::Win32::System::Threading::{
    OpenProcess, QueryFullProcessImageNameW, PROCESS_QUERY_LIMITED_INFORMATION,
};

mod shell;

#[link(name = "shlwapi")]
extern "system" {
    fn AssocQueryStringW(
        flags: u32,
        kind: u32,
        association: *const u16,
        verb: *const u16,
        output: *mut u16,
        length: *mut u32,
    ) -> i32;
}

const ASSOCSTR_EXECUTABLE: u32 = 2;
const ASSOCF_INIT_BYEXENAME: u32 = 2;
const UNAVAILABLE: &str = "program_unavailable";

pub struct Program {
    target: Target,
    document: Option<PathBuf>,
    name: String,
}

enum Target {
    Executable { path: PathBuf, identity: String },
    Packaged(String),
}

pub enum ApplicationLaunch {
    Child(Child),
    Activated(u32),
    Unknown,
}

impl Program {
    pub fn resolve(target: &SaveTarget, configured: Option<&str>) -> Result<Self, &'static str> {
        let path = document::path(target)?;
        let extension = path
            .extension()
            .and_then(|value| value.to_str())
            .map(str::to_ascii_lowercase)
            .filter(|ext| allowed_extension(ext))
            .ok_or("invalid_document")?;
        let name = path
            .file_name()
            .and_then(|name| name.to_str())
            .ok_or("invalid_document")?
            .to_owned();
        let executable = match configured {
            Some(path) => PathBuf::from(path),
            None => association(0, &format!(".{extension}"))?,
        };
        let identity = trusted_executable(&executable)?;
        Ok(Self {
            target: Target::Executable {
                path: executable,
                identity,
            },
            document: Some(path.to_path_buf()),
            name,
        })
    }

    pub fn application(selector: &str, configured: Option<&str>) -> Result<Self, &'static str> {
        let name = selector.trim();
        if name.is_empty()
            || name.len() > 160
            || name.ends_with([' ', '.'])
            || name.contains(['\\', '/', ':', '*', '?', '"', '<', '>', '|'])
            || name.chars().any(char::is_control)
        {
            return Err("invalid_program");
        }
        let selector = name;
        let name = if name.to_ascii_lowercase().ends_with(".exe") {
            name.to_owned()
        } else {
            format!("{name}.exe")
        };
        let configured = configured.map(PathBuf::from).filter(|path| {
            path.file_name()
                .and_then(|leaf| leaf.to_str())
                .is_some_and(|leaf| leaf.eq_ignore_ascii_case(&name))
        });
        let (executable, identity) = if let Some(path) = configured {
            let identity = trusted_executable(&path)?;
            (path, identity)
        } else {
            if let Some(aumid) = shell::find(selector)? {
                return Ok(Self {
                    target: Target::Packaged(aumid),
                    document: None,
                    name,
                });
            }
            if let Some(program) =
                named_executable(association(ASSOCF_INIT_BYEXENAME, &name), &name)
            {
                program
            } else if let Some(program) = shell::find_shortcut(selector)? {
                program
            } else {
                let system = std::env::var_os("SystemRoot").ok_or(UNAVAILABLE)?;
                let path = PathBuf::from(system).join("System32").join(&name);
                let identity = trusted_executable(&path)?;
                (path, identity)
            }
        };
        Ok(Self {
            target: Target::Executable {
                path: executable,
                identity,
            },
            document: None,
            name,
        })
    }

    pub fn matches(&self, session: u32, pid: u32) -> Option<bool> {
        if process_session(pid)? != session {
            return Some(false);
        }
        match &self.target {
            Target::Executable { identity, .. } => {
                let image = process_image(pid)?;
                Some(canonical_identity(&image).ok()? == *identity)
            }
            Target::Packaged(aumid) => Some(shell::process_matches(pid, aumid)),
        }
    }

    pub fn matches_window(
        &self,
        session: u32,
        pid: u32,
        window: u64,
        activated: Option<u32>,
    ) -> bool {
        if activated.is_none_or(|target| target == pid) && self.matches(session, pid) == Some(true)
        {
            return true;
        }
        match &self.target {
            Target::Packaged(aumid) if process_session(pid) == Some(session) => {
                shell::child_matches(window, session, activated, aumid)
            }
            _ => false,
        }
    }

    pub fn name(&self) -> &str {
        &self.name
    }

    pub fn start(&self) -> Result<Child, &'static str> {
        let Target::Executable { path, identity } = &self.target else {
            return Err(UNAVAILABLE);
        };
        if trusted_executable(path)? != *identity {
            return Err("program_changed");
        }
        Command::new(path)
            .current_dir(path.parent().ok_or(UNAVAILABLE)?)
            .args(self.document.iter())
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|_| "launch_unavailable")
    }

    pub fn start_application(&self) -> Result<ApplicationLaunch, &'static str> {
        match &self.target {
            Target::Executable { .. } => self.start().map(ApplicationLaunch::Child),
            Target::Packaged(aumid) => Ok(match shell::activate(aumid)? {
                Some(pid) => ApplicationLaunch::Activated(pid),
                None => ApplicationLaunch::Unknown,
            }),
        }
    }
}

pub fn launch_receipt(child: &Child, launch_id: &str) -> Option<serde_json::Value> {
    let pid = child.id();
    let session = process_session(pid)?;
    let (birth, _) = crate::processes::timing(child.as_raw_handle())?;
    Some(
        serde_json::json!({"launchId":launch_id,"source":"runner","pid":pid,"sessionId":session,
        "createdAt":crate::processes::created_at(birth),"label":"Document editor"}),
    )
}

fn allowed_extension(extension: &str) -> bool {
    !extension.is_empty()
        && extension.len() <= 32
        && extension
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || b"_+-".contains(&byte))
        && !matches!(
            extension,
            "exe"
                | "dll"
                | "msi"
                | "cmd"
                | "bat"
                | "ps1"
                | "vbs"
                | "vbe"
                | "com"
                | "cpl"
                | "js"
                | "jse"
                | "hta"
                | "scr"
                | "wsf"
                | "wsh"
                | "lnk"
                | "url"
                | "reg"
                | "pif"
        )
}

fn canonical_identity(path: &Path) -> Result<String, &'static str> {
    fs::canonicalize(path)
        .ok()
        .and_then(|path| path.to_str().map(str::to_lowercase))
        .ok_or(UNAVAILABLE)
}

fn trusted_executable(exe: &Path) -> Result<String, &'static str> {
    let path = exe.to_str().ok_or(UNAVAILABLE)?.to_owned();
    let target = SaveTarget {
        path,
        sha256: None,
        expected_text: None,
    };
    document::path(&target).map_err(|_| UNAVAILABLE)?;
    if !exe
        .extension()
        .and_then(|extension| extension.to_str())
        .is_some_and(|extension| extension.eq_ignore_ascii_case("exe"))
    {
        return Err(UNAVAILABLE);
    }
    let info = fs::symlink_metadata(exe).map_err(|_| UNAVAILABLE)?;
    if !info.is_file() || info.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0 {
        return Err(UNAVAILABLE);
    }
    canonical_identity(exe)
}

fn named_executable(path: Result<PathBuf, &'static str>, name: &str) -> Option<(PathBuf, String)> {
    let path = path.ok()?;
    // An association may return a default handler for an unregistered name.
    if !path.file_name()?.to_str()?.eq_ignore_ascii_case(name) {
        return None;
    }
    let identity = trusted_executable(&path).ok()?;
    Some((path, identity))
}

fn association(flags: u32, name: &str) -> Result<PathBuf, &'static str> {
    let name: Vec<u16> = format!("{name}\0").encode_utf16().collect();
    let verb: Vec<u16> = "open\0".encode_utf16().collect();
    let mut path = vec![0u16; 32_768];
    let mut len = path.len() as u32;
    // ASSOCSTR_EXECUTABLE returns a path and never a registry command line.
    let code = unsafe {
        AssocQueryStringW(
            flags,
            ASSOCSTR_EXECUTABLE,
            name.as_ptr(),
            verb.as_ptr(),
            path.as_mut_ptr(),
            &mut len,
        )
    };
    if code != 0 {
        return Err(UNAVAILABLE);
    }
    let end = path
        .iter()
        .position(|code| *code == 0)
        .filter(|index| *index > 0)
        .ok_or(UNAVAILABLE)?;
    Ok(PathBuf::from(std::ffi::OsString::from_wide(&path[..end])))
}

fn process_image(pid: u32) -> Option<PathBuf> {
    let raw = unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid) };
    if raw.is_null() {
        return None;
    }
    let _handle = unsafe { OwnedHandle::from_raw_handle(raw) };
    let mut path = vec![0u16; 32_768];
    let mut len = path.len() as u32;
    if unsafe { QueryFullProcessImageNameW(raw, 0, path.as_mut_ptr(), &mut len) } == 0 {
        return None;
    }
    Some(PathBuf::from(std::ffi::OsString::from_wide(
        path.get(..len as usize)?,
    )))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn application_lookup_uses_a_program_name_and_rejects_a_command_path() {
        let configured = std::env::current_exe().unwrap();
        let name = configured.file_name().unwrap().to_str().unwrap();
        let program = Program::application(name, configured.to_str()).unwrap();
        let pid = std::process::id();
        assert_eq!(
            program.matches(process_session(pid).unwrap(), pid),
            Some(true)
        );
        assert_eq!(
            Program::application("C:\\unapproved.exe", configured.to_str()).err(),
            Some("invalid_program")
        );
    }

    #[test]
    fn identifies_the_configured_executable_without_launching_an_application() {
        let temp = tempfile::tempdir().unwrap();
        let program = std::env::current_exe().unwrap();
        let pid = std::process::id();
        let seat = process_session(pid).unwrap();
        let target = SaveTarget {
            path: temp.path().join("Note.txt").to_str().unwrap().to_owned(),
            sha256: None,
            expected_text: None,
        };
        let resolved = Program::resolve(&target, program.to_str()).unwrap();
        assert_eq!(resolved.name(), "Note.txt");
        assert_eq!(resolved.matches(seat, pid), Some(true));
        let script = SaveTarget {
            path: temp.path().join("Note.ps1").to_str().unwrap().to_owned(),
            ..target
        };
        assert_eq!(
            Program::resolve(&script, program.to_str()).err(),
            Some("invalid_document")
        );
    }
}
