#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct WindowIdentity {
    pub birth: u64,
    pub thread: u32,
    pub owner: u64,
    pub rectangle: [i32; 4],
    pub dpi: u32,
    pub focused: bool,
}

#[cfg(windows)]
mod native {
    use super::WindowIdentity;
    use cu_core::document::Subject;
    use std::io;
    use std::os::windows::io::AsRawHandle;
    use std::{mem, ptr};
    use windows_sys::Win32::Foundation::{CloseHandle, LocalFree, FILETIME, HANDLE, HWND, RECT};
    use windows_sys::Win32::Security::Authorization::ConvertSidToStringSidW;
    use windows_sys::Win32::Security::{
        EqualSid, GetTokenInformation, LookupAccountNameW, RevertToSelf, TokenUser, SID_NAME_USE,
        TOKEN_QUERY, TOKEN_USER,
    };
    use windows_sys::Win32::System::Pipes::ImpersonateNamedPipeClient;
    use windows_sys::Win32::System::RemoteDesktop::{
        ProcessIdToSessionId, WTSActive, WTSClientName, WTSConnected, WTSDisconnected,
        WTSDomainName, WTSEnumerateProcessesW, WTSEnumerateSessionsW, WTSFreeMemory,
        WTSGetActiveConsoleSessionId, WTSListen, WTSQuerySessionInformationW, WTSSessionInfoEx,
        WTSUserName, WTSINFOEXW, WTSINFOEX_LEVEL1_W, WTS_CURRENT_SERVER_HANDLE, WTS_PROCESS_INFOW,
        WTS_SESSIONSTATE_LOCK, WTS_SESSIONSTATE_UNLOCK,
    };
    use windows_sys::Win32::System::Threading::{
        GetCurrentProcess, GetCurrentThread, GetProcessTimes, OpenProcess, OpenProcessToken,
        OpenThreadToken, PROCESS_QUERY_LIMITED_INFORMATION,
    };
    use windows_sys::Win32::UI::HiDpi::GetDpiForWindow;
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        GetForegroundWindow, GetWindow, GetWindowRect, GetWindowThreadProcessId, IsWindow,
        IsWindowVisible, GW_OWNER,
    };

    #[derive(Clone, Copy, PartialEq, Eq)]
    pub struct Seat {
        session: u32,
        logon: i64,
    }

    impl Seat {
        pub fn open() -> Result<Self, &'static str> {
            let session = process_session(std::process::id())
                .filter(|id| *id != 0)
                .ok_or("display_unavailable")?;
            let logon = logon(session).ok_or("desktop_session_disconnected")?;
            Ok(Self { session, logon })
        }

        pub fn current(&self) -> bool {
            logon(self.session) == Some(self.logon)
        }

        pub fn driver_environment(&self) -> Option<&std::collections::BTreeMap<String, String>> {
            None
        }

        pub fn session(&self) -> u32 {
            self.session
        }

        pub fn logon_time(&self) -> i64 {
            self.logon
        }

        pub fn instance(&self, sid: &str) -> String {
            cu_core::journal::digest(format!("{sid}/{}/{}", self.session, self.logon).as_bytes())
        }

        pub fn window(&self, pid: u32, number: u64) -> Result<WindowIdentity, &'static str> {
            let window = usize::try_from(number).map_err(|_| "window_changed")? as HWND;
            if !self.current() || process_session(pid) != Some(self.session) {
                return Err("desktop_session_changed");
            }
            // Handle identity is checked before and after reading the geometry
            // so PID/handle reuse cannot authorize an old observation.
            let mut actual = 0;
            let thread = unsafe { GetWindowThreadProcessId(window, &mut actual) };
            if thread == 0 || actual != pid || unsafe { IsWindowVisible(window) } == 0 {
                return Err("window_changed");
            }
            let birth = birth(pid).ok_or("window_changed")?;
            let mut rect = RECT::default();
            if unsafe { GetWindowRect(window, &mut rect) } == 0 {
                return Err("window_changed");
            }
            let dpi = unsafe { GetDpiForWindow(window) };
            let owner = unsafe { GetWindow(window, GW_OWNER) } as usize as u64;
            let focused = unsafe { GetForegroundWindow() } == window;
            if dpi == 0
                || unsafe { GetWindowThreadProcessId(window, &mut actual) } != thread
                || actual != pid
            {
                return Err("window_changed");
            }
            Ok(WindowIdentity {
                birth,
                thread,
                owner,
                rectangle: [rect.left, rect.top, rect.right, rect.bottom],
                dpi,
                focused,
            })
        }

        pub fn window_gone(&self, number: u64) -> Result<bool, &'static str> {
            let handle = usize::try_from(number).map_err(|_| "window_changed")? as HWND;
            if handle.is_null() || !self.current() {
                return Err("desktop_session_changed");
            }
            let gone = unsafe { IsWindow(handle) } == 0;
            self.current()
                .then_some(gone)
                .ok_or("desktop_session_changed")
        }

        pub fn process_gone(&self, original: &Subject) -> bool {
            if !self.current() || !original.valid() {
                return false;
            }
            // WTS exposes the caller's processes without elevating the
            // desktop worker. Compare creation times as well as PIDs.
            let result = with_sid(unsafe { GetCurrentProcess() }, |sid| {
                let mut rows: *mut WTS_PROCESS_INFOW = ptr::null_mut();
                let mut count = 0;
                if unsafe {
                    WTSEnumerateProcessesW(WTS_CURRENT_SERVER_HANDLE, 0, 1, &mut rows, &mut count)
                } == 0
                {
                    return Err(io::Error::last_os_error());
                }
                let mut own_process_present = false;
                let mut original_missing = !rows.is_null() && (1..=65536).contains(&count);
                if original_missing {
                    for row in unsafe { std::slice::from_raw_parts(rows, count as usize) } {
                        if row.SessionId != self.session
                            || row.pUserSid.is_null()
                            || unsafe { EqualSid(sid, row.pUserSid) } == 0
                        {
                            continue;
                        }
                        own_process_present |= row.ProcessId == std::process::id();
                        if birth(row.ProcessId).is_none_or(|created| {
                            Subject::process_key(row.ProcessId, created) == original.process
                        }) {
                            original_missing = false;
                            break;
                        }
                    }
                }
                unsafe { WTSFreeMemory(rows.cast()) };
                Ok(own_process_present && original_missing)
            });
            matches!(result, Ok(true)) && self.current()
        }
    }

    pub fn process_session(pid: u32) -> Option<u32> {
        let mut session = 0;
        (unsafe { ProcessIdToSessionId(pid, &mut session) } != 0).then_some(session)
    }

    fn birth(pid: u32) -> Option<u64> {
        let handle = unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid) };
        if handle.is_null() {
            return None;
        }
        let (mut start, mut exit, mut kernel, mut user) = (
            FILETIME::default(),
            FILETIME::default(),
            FILETIME::default(),
            FILETIME::default(),
        );
        let ok = unsafe { GetProcessTimes(handle, &mut start, &mut exit, &mut kernel, &mut user) };
        unsafe { CloseHandle(handle) };
        (ok != 0 && exit.dwHighDateTime == 0 && exit.dwLowDateTime == 0)
            .then_some(u64::from(start.dwHighDateTime) << 32 | u64::from(start.dwLowDateTime))
    }

    fn logon(session: u32) -> Option<i64> {
        let row = session_info(session)?;
        (row.SessionState == WTSActive
            && row.LogonTime > 0
            && row.SessionFlags == WTS_SESSIONSTATE_UNLOCK as i32)
            .then_some(row.LogonTime)
    }

    fn session_info(session: u32) -> Option<WTSINFOEX_LEVEL1_W> {
        let mut buffer = ptr::null_mut();
        let mut size = 0;
        if unsafe {
            WTSQuerySessionInformationW(
                WTS_CURRENT_SERVER_HANDLE,
                session,
                WTSSessionInfoEx,
                &mut buffer,
                &mut size,
            )
        } == 0
            || buffer.is_null()
        {
            return None;
        }
        let mut logon = None;
        if size as usize >= mem::size_of::<WTSINFOEXW>() {
            let info = unsafe { buffer.cast::<WTSINFOEXW>().read_unaligned() };
            if info.Level == 1 {
                let row = unsafe { info.Data.WTSInfoExLevel1 };
                if row.SessionId == session {
                    logon = Some(row);
                }
            }
        }
        unsafe { WTSFreeMemory(buffer.cast()) };
        logon
    }

    pub fn sid_text(pid: u32) -> io::Result<String> {
        let process = unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid) };
        if process.is_null() {
            return Err(io::Error::last_os_error());
        }
        let result = with_sid(process, format_sid);
        unsafe { CloseHandle(process) };
        result
    }

    pub fn pipe_client_sid(pipe: &std::fs::File) -> io::Result<String> {
        // The command client connects at SecurityIdentification. Read the SID
        // attached to its last message without opening its process token.
        if unsafe { ImpersonateNamedPipeClient(pipe.as_raw_handle()) } == 0 {
            return Err(io::Error::last_os_error());
        }
        let mut token = ptr::null_mut();
        let opened = unsafe { OpenThreadToken(GetCurrentThread(), TOKEN_QUERY, 1, &mut token) };
        let error = (opened == 0).then(io::Error::last_os_error);
        if unsafe { RevertToSelf() } == 0 {
            std::process::exit(1);
        }
        if let Some(error) = error {
            return Err(error);
        }
        let result = with_token_sid(token, format_sid);
        unsafe { CloseHandle(token) };
        result
    }

    fn format_sid(sid: *mut std::ffi::c_void) -> io::Result<String> {
        let mut text = ptr::null_mut();
        if unsafe { ConvertSidToStringSidW(sid, &mut text) } == 0 {
            return Err(io::Error::last_os_error());
        }
        let len = (0..256).find(|index| unsafe { *text.add(*index) } == 0);
        let out = len
            .and_then(|len| {
                String::from_utf16(unsafe { std::slice::from_raw_parts(text, len) }).ok()
            })
            .ok_or_else(|| io::Error::other("invalid_sid"));
        unsafe { LocalFree(text.cast()) };
        out
    }

    fn with_sid<T>(
        process: HANDLE,
        read: impl FnOnce(*mut std::ffi::c_void) -> io::Result<T>,
    ) -> io::Result<T> {
        let mut token = ptr::null_mut();
        if unsafe { OpenProcessToken(process, TOKEN_QUERY, &mut token) } == 0 {
            return Err(io::Error::last_os_error());
        }
        let result = with_token_sid(token, read);
        unsafe { CloseHandle(token) };
        result
    }

    fn with_token_sid<T>(
        token: HANDLE,
        read: impl FnOnce(*mut std::ffi::c_void) -> io::Result<T>,
    ) -> io::Result<T> {
        let mut size = 0;
        unsafe { GetTokenInformation(token, TokenUser, ptr::null_mut(), 0, &mut size) };
        if size as usize > 4096 || (size as usize) < mem::size_of::<TOKEN_USER>() {
            return Err(io::Error::other("invalid_sid"));
        }
        let mut data = vec![0usize; (size as usize).div_ceil(mem::size_of::<usize>())];
        if unsafe {
            GetTokenInformation(token, TokenUser, data.as_mut_ptr().cast(), size, &mut size)
        } == 0
        {
            return Err(io::Error::last_os_error());
        }
        let user = unsafe { data.as_ptr().cast::<TOKEN_USER>().read() };
        read(user.User.Sid)
    }

    fn session_text(session: u32, field: i32) -> io::Result<String> {
        let mut buffer = ptr::null_mut();
        let mut size = 0;
        if unsafe {
            WTSQuerySessionInformationW(
                WTS_CURRENT_SERVER_HANDLE,
                session,
                field,
                &mut buffer,
                &mut size,
            )
        } == 0
            || buffer.is_null()
        {
            return Err(io::Error::last_os_error());
        }
        let result = if (2..=1024).contains(&size) && size % 2 == 0 {
            let text = unsafe { std::slice::from_raw_parts(buffer, size as usize / 2) };
            String::from_utf16(text.split(|c| *c == 0).next().unwrap_or_default())
                .map_err(io::Error::other)
        } else {
            Err(io::Error::other("invalid_session_name"))
        };
        unsafe { WTSFreeMemory(buffer.cast()) };
        result
    }

    fn account_matches(name: &str, sid: *mut std::ffi::c_void) -> bool {
        let name: Vec<_> = name.encode_utf16().chain([0]).collect();
        let mut size = 128;
        let mut domain_size = 256;
        let mut account_sid = [0u32; 32];
        let mut domain = [0u16; 256];
        let mut kind: SID_NAME_USE = 0;
        let found = unsafe {
            LookupAccountNameW(
                ptr::null(),
                name.as_ptr(),
                account_sid.as_mut_ptr().cast(),
                &mut size,
                domain.as_mut_ptr(),
                &mut domain_size,
                &mut kind,
            )
        };
        found != 0 && unsafe { EqualSid(account_sid.as_mut_ptr().cast(), sid) != 0 }
    }

    fn owned_session() -> Result<WTSINFOEX_LEVEL1_W, &'static str> {
        let mut rows = ptr::null_mut();
        let mut count = 0;
        if unsafe { WTSEnumerateSessionsW(WTS_CURRENT_SERVER_HANDLE, 0, 1, &mut rows, &mut count) }
            == 0
            || rows.is_null()
        {
            return Err("desktop_session_unknown");
        }
        let result = with_sid(unsafe { GetCurrentProcess() }, |sid| {
            if count == 0 || count > 4096 {
                return Ok(Err("desktop_session_unknown"));
            }
            let console = unsafe { WTSGetActiveConsoleSessionId() };
            let mut vacant = false;
            let mut selected = None;
            for row in unsafe { std::slice::from_raw_parts(rows, count as usize) } {
                if row.SessionId == 0 || row.State == WTSListen {
                    continue;
                }
                let user = session_text(row.SessionId, WTSUserName)?;
                if user.is_empty() {
                    if row.SessionId == console && row.State == WTSConnected {
                        vacant = true;
                        continue;
                    }
                    return Ok(Err("desktop_session_unknown"));
                }
                let domain = session_text(row.SessionId, WTSDomainName)?;
                if selected.is_some()
                    || domain.is_empty()
                    || !account_matches(&format!("{domain}\\{user}"), sid)
                {
                    return Ok(Err("desktop_session_unknown"));
                }
                selected = session_info(row.SessionId);
                if selected.is_none() {
                    return Ok(Err("desktop_session_unknown"));
                }
            }
            if unsafe { WTSGetActiveConsoleSessionId() } != console {
                return Ok(Err("desktop_session_changed"));
            }
            Ok(selected.ok_or(if vacant {
                "desktop_login_required"
            } else {
                "desktop_session_unknown"
            }))
        });
        unsafe { WTSFreeMemory(rows.cast()) };
        result.unwrap_or(Err("desktop_session_unknown"))
    }

    pub fn interactive_seat() -> Result<Seat, &'static str> {
        let row = owned_session()?;
        if row.SessionState == WTSDisconnected {
            return Err("desktop_session_disconnected");
        }
        if row.SessionState != WTSActive || row.LogonTime <= 0 {
            return Err("desktop_session_unknown");
        }
        if row.SessionFlags != WTS_SESSIONSTATE_UNLOCK as i32 {
            return Err("desktop_session_locked");
        }
        Ok(Seat {
            session: row.SessionId,
            logon: row.LogonTime,
        })
    }

    pub fn display_state() -> Result<serde_json::Value, &'static str> {
        let sid = sid_text(std::process::id()).map_err(|_| "desktop_session_unknown")?;
        let row = match owned_session() {
            Ok(row) => row,
            Err("desktop_login_required") => return Ok(serde_json::json!({"state":"vacant"})),
            Err(reason) => return Err(reason),
        };
        if row.LogonTime <= 0 {
            return Err("desktop_session_unknown");
        }
        let locked = match row.SessionFlags as u32 {
            WTS_SESSIONSTATE_LOCK => true,
            WTS_SESSIONSTATE_UNLOCK => false,
            _ => return Err("desktop_session_unknown"),
        };
        let console = unsafe { WTSGetActiveConsoleSessionId() };
        let (state, client) = if row.SessionState == WTSDisconnected {
            ("disconnected", None)
        } else if row.SessionState == WTSActive {
            let state = if locked { "locked" } else { "active" };
            let client = if row.SessionId == console {
                "console".into()
            } else {
                session_text(row.SessionId, WTSClientName).map_err(|_| "desktop_session_unknown")?
            };
            if client.trim().is_empty() {
                return Err("desktop_session_unknown");
            }
            (state, Some(client))
        } else {
            return Err("desktop_session_unknown");
        };
        if unsafe { WTSGetActiveConsoleSessionId() } != console
            || !session_info(row.SessionId).is_some_and(|later| {
                later.LogonTime == row.LogonTime
                    && later.SessionState == row.SessionState
                    && later.SessionFlags == row.SessionFlags
            })
        {
            return Err("desktop_session_changed");
        }
        let seat = Seat {
            session: row.SessionId,
            logon: row.LogonTime,
        };
        Ok(
            serde_json::json!({"state":state,"instance":seat.instance(&sid),"client":client,"locked":locked}),
        )
    }
}

#[cfg(windows)]
pub use native::{
    display_state, interactive_seat, pipe_client_sid, process_session, sid_text, Seat,
};

#[cfg(target_os = "linux")]
pub enum Seat {
    Original(crate::linux::Seat),
    Virtual(crate::linux_virtual::Session),
}

#[cfg(target_os = "linux")]
impl Seat {
    pub fn current(&self) -> bool {
        match self {
            Self::Original(seat) => seat.current(),
            Self::Virtual(seat) => seat.current(),
        }
    }

    pub fn instance(&self) -> Result<String, &'static str> {
        match self {
            Self::Original(seat) => seat.instance(),
            Self::Virtual(seat) => Ok(seat.instance().to_owned()),
        }
    }

    pub fn driver_environment(&self) -> Option<&crate::linux::Fields> {
        match self {
            Self::Original(seat) => seat.driver_environment(),
            Self::Virtual(seat) => Some(seat.driver_environment()),
        }
    }

    pub fn window(&self, pid: u32, id: u64) -> Result<WindowIdentity, &'static str> {
        match self {
            Self::Original(seat) => seat.window(pid, id),
            Self::Virtual(seat) => seat.window(pid, id),
        }
    }
}

#[cfg(target_os = "macos")]
pub use crate::mac::Seat;

#[cfg(not(any(windows, target_os = "linux", target_os = "macos")))]
pub struct Seat;

#[cfg(not(any(windows, target_os = "linux", target_os = "macos")))]
impl Seat {
    pub fn open() -> Result<Self, &'static str> {
        Err("platform_unavailable")
    }

    pub fn current(&self) -> bool {
        false
    }

    pub fn driver_environment(&self) -> Option<&std::collections::BTreeMap<String, String>> {
        None
    }

    pub fn window(&self, _: u32, _: u64) -> Result<WindowIdentity, &'static str> {
        Err("platform_unavailable")
    }
}
