//! Registered applications and Start-menu metadata.
use crate::platform::process_session;
use std::os::windows::io::{FromRawHandle, OwnedHandle};
use std::time::{Duration, Instant};
use std::{ffi::c_void, ptr};
use windows_sys::core::{GUID, HRESULT};
use windows_sys::Win32::Foundation::HWND;
use windows_sys::Win32::Storage::Packaging::Appx::GetApplicationUserModelId;
use windows_sys::Win32::System::Com::{
    CoCreateInstance, CoInitializeEx, CoTaskMemFree, CoUninitialize, CLSCTX_LOCAL_SERVER,
    COINIT_APARTMENTTHREADED,
};
use windows_sys::Win32::System::Threading::{OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION};
use windows_sys::Win32::UI::WindowsAndMessaging::{EnumChildWindows, GetWindowThreadProcessId};

type Object = *mut c_void;
mod shortcuts;
pub(super) use shortcuts::find as find_shortcut;
const FOLDER_APPS: GUID = GUID::from_u128(0x1e87508d_89c2_42f0_8a7e_645a0f50ca58);
const SHELL_ITEM: GUID = GUID::from_u128(0x43826d1e_e718_42ee_bc55_a1e261c37bfe);
const SHELL_ITEM2: GUID = GUID::from_u128(0x7e9fb0d3_919f_4307_ab2e_9b1860310c93);
const ENUM_ITEMS: GUID = GUID::from_u128(0x70629033_e363_4a28_a567_0db78006e6d7);
const BIND_ENUM: GUID = GUID::from_u128(0x94f60519_2850_4924_aa5a_d15e84868039);
const ACTIVATOR: GUID = GUID::from_u128(0x45ba127d_10a8_46ea_8ab7_56ea9078943c);
const ACTIVATION_MANAGER: GUID = GUID::from_u128(0x2e941141_7f97_4756_ba1d_9decde894a3d);

#[repr(C)]
struct PropertyKey {
    format: GUID,
    id: u32,
}

const APP_ID: PropertyKey = PropertyKey {
    format: GUID::from_u128(0x9f4c2855_9f79_4b39_a8d0_e1d42de1d5f3),
    id: 5,
};

// The COM layouts follow shobjidl_core.h. Each opaque slot is a method
// preceding the one we use. No shell item is invoked during discovery.
#[repr(C)]
struct Unknown {
    query: unsafe extern "system" fn(Object, *const GUID, *mut Object) -> HRESULT,
    add_ref: usize,
    release: unsafe extern "system" fn(Object) -> u32,
}

#[repr(C)]
struct Item {
    unknown: Unknown,
    bind:
        unsafe extern "system" fn(Object, Object, *const GUID, *const GUID, *mut Object) -> HRESULT,
    get_parent: usize,
    display_name: unsafe extern "system" fn(Object, i32, *mut *mut u16) -> HRESULT,
}

#[repr(C)]
struct Item2 {
    item: Item,
    preceding_methods: [usize; 11],
    get_string: unsafe extern "system" fn(Object, *const PropertyKey, *mut *mut u16) -> HRESULT,
}

#[repr(C)]
struct Items {
    unknown: Unknown,
    next: unsafe extern "system" fn(Object, u32, *mut Object, *mut u32) -> HRESULT,
}

#[repr(C)]
struct Activation {
    unknown: Unknown,
    activate: unsafe extern "system" fn(Object, *const u16, *const u16, i32, *mut u32) -> HRESULT,
}

#[link(name = "shell32")]
extern "system" {
    fn SHGetKnownFolderItem(
        folder: *const GUID,
        flags: u32,
        user: Object,
        interface: *const GUID,
        output: *mut Object,
    ) -> HRESULT;
}

struct Apartment;

impl Apartment {
    fn open() -> Result<Self, &'static str> {
        let hr = unsafe { CoInitializeEx(ptr::null(), COINIT_APARTMENTTHREADED as u32) };
        (hr >= 0)
            .then(|| Self)
            .ok_or("application_catalog_unavailable")
    }
}

impl Drop for Apartment {
    fn drop(&mut self) {
        unsafe { CoUninitialize() };
    }
}

struct Com(Object);

impl Com {
    fn from_call(f: impl FnOnce(*mut Object) -> HRESULT) -> Result<Self, &'static str> {
        let mut output = ptr::null_mut();
        let status = f(&mut output);
        if status < 0 || output.is_null() {
            return Err("application_catalog_unavailable");
        }
        Ok(Self(output))
    }

    fn query(&self, id: &GUID) -> Result<Self, &'static str> {
        Self::from_call(|output| unsafe { (self.vtable::<Unknown>().query)(self.0, id, output) })
    }

    // Each caller knows the interface by the IID used to acquire it.
    unsafe fn vtable<T>(&self) -> &T {
        &**self.0.cast::<*const T>()
    }
}

impl Drop for Com {
    fn drop(&mut self) {
        unsafe { (self.vtable::<Unknown>().release)(self.0) };
    }
}

fn text(read: impl FnOnce(*mut *mut u16) -> HRESULT) -> Option<String> {
    let mut output = ptr::null_mut();
    let status = read(&mut output);
    if output.is_null() {
        return None;
    }
    let result = if status >= 0 {
        (0..2048)
            .find(|&i| unsafe { *output.add(i) } == 0)
            .and_then(|length| {
                String::from_utf16(unsafe { std::slice::from_raw_parts(output, length) }).ok()
            })
    } else {
        None
    };
    unsafe { CoTaskMemFree(output.cast()) };
    result
}

fn valid_id(id: &str) -> bool {
    id.split_once('!').is_some_and(|(family, app)| {
        family.contains('_')
            && [family, app].into_iter().all(|part| {
                !part.is_empty()
                    && part
                        .bytes()
                        .all(|b| b.is_ascii_alphanumeric() || b"._-".contains(&b))
            })
    })
}

pub(super) fn find(selector: &str) -> Result<Option<String>, &'static str> {
    let Ok(_apartment) = Apartment::open() else {
        return Ok(None);
    };
    let Ok(folder) = Com::from_call(|out| unsafe {
        SHGetKnownFolderItem(&FOLDER_APPS, 0, ptr::null_mut(), &SHELL_ITEM, out)
    }) else {
        return Ok(None);
    };
    let Ok(list) = Com::from_call(|out| unsafe {
        (folder.vtable::<Item>().bind)(folder.0, ptr::null_mut(), &BIND_ENUM, &ENUM_ITEMS, out)
    }) else {
        return Ok(None);
    };
    let name = selector.to_lowercase();
    let name = name.strip_suffix(".exe").unwrap_or(&name);
    let mut found: Option<String> = None;
    let deadline = Instant::now() + Duration::from_secs(5);
    for _ in 0..4096 {
        if Instant::now() >= deadline {
            return Err("application_catalog_unavailable");
        }
        let mut output = ptr::null_mut();
        let mut count = 0;
        let status = unsafe { (list.vtable::<Items>().next)(list.0, 1, &mut output, &mut count) };
        if status == 1 && count == 0 {
            return Ok(found);
        }
        if status != 0 || count != 1 || output.is_null() {
            return Err("application_catalog_unavailable");
        }
        let item = Com(output);
        let Some(id) = item
            .query(&SHELL_ITEM2)
            .ok()
            .and_then(|item| {
                text(|out| unsafe { (item.vtable::<Item2>().get_string)(item.0, &APP_ID, out) })
            })
            .filter(|id| valid_id(id))
        else {
            continue;
        };
        let display = text(|out| unsafe { (item.vtable::<Item>().display_name)(item.0, 0, out) });
        if id.eq_ignore_ascii_case(selector)
            || display.is_some_and(|label| label.trim().to_lowercase() == name)
        {
            if found
                .as_ref()
                .is_some_and(|old| !old.eq_ignore_ascii_case(&id))
            {
                return Err("ambiguous_application");
            }
            found = Some(id);
        }
    }
    Err("application_catalog_unavailable")
}

pub(super) fn activate(aumid: &str) -> Result<Option<u32>, &'static str> {
    let _apartment = Apartment::open()?;
    let manager = Com::from_call(|out| unsafe {
        CoCreateInstance(
            &ACTIVATOR,
            ptr::null_mut(),
            CLSCTX_LOCAL_SERVER,
            &ACTIVATION_MANAGER,
            out,
        )
    })?;
    let id: Vec<_> = aumid.encode_utf16().chain([0]).collect();
    let mut pid = 0;
    // AO_NOERRORUI is a normal launch without a modal error dialog.
    let status = unsafe {
        (manager.vtable::<Activation>().activate)(manager.0, id.as_ptr(), ptr::null(), 2, &mut pid)
    };
    Ok((status >= 0 && pid > 1).then_some(pid))
}

pub(super) fn process_matches(pid: u32, aumid: &str) -> bool {
    let handle = unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid) };
    if handle.is_null() {
        return false;
    }
    let _handle = unsafe { OwnedHandle::from_raw_handle(handle) };
    let mut buffer = [0_u16; 512];
    let mut length = buffer.len() as u32;
    (unsafe { GetApplicationUserModelId(handle, &mut length, buffer.as_mut_ptr()) }) == 0
        && buffer
            .get(..length.saturating_sub(1) as usize)
            .and_then(|data| String::from_utf16(data).ok())
            .is_some_and(|actual| actual.eq_ignore_ascii_case(aumid))
}

pub(super) fn child_matches(
    window: u64,
    session: u32,
    activated: Option<u32>,
    aumid: &str,
) -> bool {
    struct Query<'a> {
        session: u32,
        activated: Option<u32>,
        aumid: &'a str,
        found: bool,
    }
    unsafe extern "system" fn visit(window: HWND, state: isize) -> i32 {
        let query = &mut *(state as *mut Query<'_>);
        let mut pid = 0;
        if GetWindowThreadProcessId(window, &mut pid) != 0
            && query.activated.is_none_or(|target| target == pid)
            && process_session(pid) == Some(query.session)
            && process_matches(pid, query.aumid)
        {
            query.found = true;
            return 0;
        }
        1
    }
    let Ok(handle) = usize::try_from(window) else {
        return false;
    };
    let mut query = Query {
        session,
        activated,
        aumid,
        found: false,
    };
    unsafe {
        EnumChildWindows(
            handle as HWND,
            Some(visit),
            (&mut query as *mut Query<'_>) as isize,
        )
    };
    query.found
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn registered_application_catalog_does_not_resolve_unregistered_ids() {
        assert!(find("InvalidCoffeeFixture_0000000000000!Unregistered")
            .unwrap()
            .is_none());
        assert!(!process_matches(
            std::process::id(),
            "InvalidCoffeeFixture_0000000000000!Unregistered"
        ));
    }
}
