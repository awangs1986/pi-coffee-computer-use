use super::{Apartment, Com, Object, Unknown};
use crate::windows_document::trusted_executable;
use std::fs;
use std::io;
use std::os::windows::ffi::OsStrExt;
use std::os::windows::fs::MetadataExt;
use std::path::{Component, Path, PathBuf, Prefix};
use std::ptr;
use std::time::{Duration, Instant};
use windows_sys::core::{GUID, HRESULT};
use windows_sys::Win32::Storage::FileSystem::FILE_ATTRIBUTE_REPARSE_POINT;
use windows_sys::Win32::System::Com::{CoCreateInstance, CLSCTX_INPROC_SERVER};

const CLSID_SHELL_LINK: GUID = GUID::from_u128(0x00021401_0000_0000_c000_000000000046);
const IID_SHELL_LINK_W: GUID = GUID::from_u128(0x000214f9_0000_0000_c000_000000000046);
const IID_PERSIST_FILE: GUID = GUID::from_u128(0x0000010b_0000_0000_c000_000000000046);
const PROGRAMS: GUID = GUID::from_u128(0xa77f5d77_2e2b_44c3_a6a2_aba601054a51);
const COMMON_PROGRAMS: GUID = GUID::from_u128(0x0139d44e_6afe_49f2_8690_3dafcae6ffb8);
const UNAVAILABLE: &str = "application_catalog_unavailable";

#[link(name = "shell32")]
extern "system" {
    fn SHGetKnownFolderPath(
        folder: *const GUID,
        flags: u32,
        user: Object,
        out: *mut *mut u16,
    ) -> HRESULT;
}

#[repr(C)]
struct ShellLink {
    unknown: Unknown,
    get_path: unsafe extern "system" fn(Object, *mut u16, i32, Object, u32) -> HRESULT,
    before_arguments: [usize; 6],
    get_arguments: unsafe extern "system" fn(Object, *mut u16, i32) -> HRESULT,
    #[cfg(test)]
    set_arguments: unsafe extern "system" fn(Object, *const u16) -> HRESULT,
    #[cfg(test)]
    before_set_path: [usize; 8],
    #[cfg(test)]
    set_path: unsafe extern "system" fn(Object, *const u16) -> HRESULT,
}

#[repr(C)]
struct PersistFile {
    unknown: Unknown,
    get_class_id: usize,
    is_dirty: usize,
    load: unsafe extern "system" fn(Object, *const u16, u32) -> HRESULT,
    #[cfg(test)]
    save: unsafe extern "system" fn(Object, *const u16, i32) -> HRESULT,
}

fn shell_link() -> Result<Com, &'static str> {
    Com::from_call(|out| unsafe {
        CoCreateInstance(
            &CLSID_SHELL_LINK,
            ptr::null_mut(),
            CLSCTX_INPROC_SERVER,
            &IID_SHELL_LINK_W,
            out,
        )
    })
}

fn wide(path: &Path) -> Vec<u16> {
    path.as_os_str().encode_wide().chain(Some(0)).collect()
}

pub(in crate::windows_document) fn find(
    selector: &str,
) -> Result<Option<(PathBuf, String)>, &'static str> {
    let roots = [&PROGRAMS, &COMMON_PROGRAMS]
        .into_iter()
        .filter_map(|folder| {
            super::text(|out| unsafe { SHGetKnownFolderPath(folder, 0, ptr::null_mut(), out) })
                .map(PathBuf::from)
        });
    find_in(selector, roots)
}

fn find_in(
    selector: &str,
    roots: impl IntoIterator<Item = PathBuf>,
) -> Result<Option<(PathBuf, String)>, &'static str> {
    let _apartment = Apartment::open()?;
    let selector = selector.to_lowercase();
    let name = selector.strip_suffix(".exe").unwrap_or(&selector);
    let mut folders: Vec<_> = roots
        .into_iter()
        .filter(|root| {
            root.is_absolute()
                && matches!(
                    root.components().next(),
                    Some(Component::Prefix(prefix))
                        if matches!(prefix.kind(), Prefix::Disk(_) | Prefix::VerbatimDisk(_))
                )
        })
        .collect();
    let mut found: Option<(PathBuf, String)> = None;
    let deadline = Instant::now() + Duration::from_secs(5);
    let mut remaining = 4096usize;
    while let Some(folder) = folders.pop() {
        let rows = match fs::read_dir(folder) {
            Ok(rows) => rows,
            Err(error) if error.kind() == io::ErrorKind::NotFound => continue,
            Err(_) => return Err(UNAVAILABLE),
        };
        for row in rows {
            if Instant::now() >= deadline || remaining == 0 {
                return Err(UNAVAILABLE);
            }
            remaining -= 1;
            let path = row.map_err(|_| UNAVAILABLE)?.path();
            let metadata = match fs::symlink_metadata(&path) {
                Ok(metadata) => metadata,
                Err(error) if error.kind() == io::ErrorKind::NotFound => continue,
                Err(_) => return Err(UNAVAILABLE),
            };
            if metadata.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0 {
                continue;
            }
            if metadata.is_dir() {
                folders.push(path);
                continue;
            }
            if !metadata.is_file()
                || !path
                    .extension()
                    .is_some_and(|ext| ext.eq_ignore_ascii_case("lnk"))
                || !path
                    .file_stem()
                    .and_then(|stem| stem.to_str())
                    .is_some_and(|stem| stem.to_lowercase() == name)
            {
                continue;
            }
            let Some(target) = target(&path) else {
                continue;
            };
            let Ok(identity) = trusted_executable(&target) else {
                continue;
            };
            if let Some((_, previous)) = &found {
                if previous != &identity {
                    return Err("program_ambiguous");
                }
            } else {
                found = Some((target, identity));
            }
        }
    }
    Ok(found)
}

fn target(path: &Path) -> Option<PathBuf> {
    let link = shell_link().ok()?;
    let persist = link.query(&IID_PERSIST_FILE).ok()?;
    let loaded =
        unsafe { (persist.vtable::<PersistFile>().load)(persist.0, wide(path).as_ptr(), 0) };
    if loaded != 0 {
        return None;
    }
    let vtable = unsafe { link.vtable::<ShellLink>() };
    let mut buffer = vec![1u16; 32_768];
    let size = buffer.len() as i32;
    let args = unsafe { (vtable.get_arguments)(link.0, buffer.as_mut_ptr(), size) };
    if args != 0 || buffer[0] != 0 {
        return None;
    }
    buffer.fill(0);
    // Read the stored path. Resolve could search for a replacement or prompt.
    let result =
        unsafe { (vtable.get_path)(link.0, buffer.as_mut_ptr(), size, ptr::null_mut(), 0) };
    if result != 0 || buffer[0] == 0 {
        return None;
    }
    let end = buffer.iter().position(|unit| *unit == 0)?;
    String::from_utf16(&buffer[..end]).ok().map(PathBuf::from)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn make_shortcut(path: &Path, target: &Path, args: &str) {
        let _apartment = Apartment::open().unwrap();
        let link = shell_link().unwrap();
        let vtable = unsafe { link.vtable::<ShellLink>() };
        let args: Vec<u16> = args.encode_utf16().chain(Some(0)).collect();
        assert_eq!(
            unsafe { (vtable.set_path)(link.0, wide(target).as_ptr()) },
            0
        );
        assert_eq!(unsafe { (vtable.set_arguments)(link.0, args.as_ptr()) }, 0);
        let persist = link.query(&IID_PERSIST_FILE).unwrap();
        assert_eq!(
            unsafe { (persist.vtable::<PersistFile>().save)(persist.0, wide(path).as_ptr(), 1) },
            0
        );
    }

    #[test]
    fn start_menu_matches_exact_labels_without_arguments_or_ambiguous_targets() {
        let temp = tempfile::tempdir().unwrap();
        let user = temp.path().join("user");
        let common = temp.path().join("common");
        fs::create_dir_all(user.join("Group")).unwrap();
        fs::create_dir(&common).unwrap();
        let target = temp.path().join("First.exe");
        let other = temp.path().join("Second.exe");
        fs::write(&target, b"fixture").unwrap();
        fs::write(&other, b"fixture").unwrap();
        make_shortcut(&user.join("Group/Fixture Tool.lnk"), &target, "");
        let roots = || [user.clone(), common.clone()];
        let found = find_in("fixture tool", roots()).unwrap().unwrap();
        assert_eq!(
            fs::canonicalize(found.0).unwrap(),
            fs::canonicalize(&target).unwrap()
        );
        assert!(find_in("fixture", roots()).unwrap().is_none());
        make_shortcut(&common.join("Fixture Tool.lnk"), &other, "--arguments");
        assert!(find_in("fixture tool", roots()).unwrap().is_some());
        make_shortcut(&common.join("Fixture Tool.lnk"), &other, "");
        assert_eq!(
            find_in("fixture tool", roots()).unwrap_err(),
            "program_ambiguous"
        );
    }
}
