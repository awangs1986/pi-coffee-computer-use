//! Read only the trusted Work's registered PIDs on the current Windows seat.
use crate::platform::process_session;
use serde_json::{json, Value};
use std::mem::size_of;
use std::os::windows::io::{FromRawHandle, OwnedHandle};
use std::time::{SystemTime, UNIX_EPOCH};
use windows_sys::Win32::Foundation::{GetLastError, ERROR_INVALID_PARAMETER, FILETIME};
use windows_sys::Win32::System::ProcessStatus::{K32GetProcessMemoryInfo, PROCESS_MEMORY_COUNTERS};
use windows_sys::Win32::System::SystemInformation::{GlobalMemoryStatusEx, MEMORYSTATUSEX};
use windows_sys::Win32::System::Threading::{
    GetProcessTimes, OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION,
};

const DOTNET_EPOCH_OFFSET: u64 = 504_911_232_000_000_000;
const MIB: usize = 1_048_576;

pub fn timing(handle: windows_sys::Win32::Foundation::HANDLE) -> Option<(u64, bool)> {
    let mut start = FILETIME::default();
    let mut exit = FILETIME::default();
    let mut kernel = FILETIME::default();
    let mut user = FILETIME::default();
    let ok = unsafe { GetProcessTimes(handle, &mut start, &mut exit, &mut kernel, &mut user) };
    let birth = u64::from(start.dwHighDateTime) << 32 | u64::from(start.dwLowDateTime);
    (ok != 0 && birth > 0).then_some((birth, exit.dwHighDateTime != 0 || exit.dwLowDateTime != 0))
}

pub fn created_at(birth: u64) -> String {
    (birth + DOTNET_EPOCH_OFFSET).to_string()
}

fn probe(session: u32, pid: u32) -> Option<Value> {
    let unreadable = || json!({"pid":pid,"error":"unreadable"});
    let handle = unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid) };
    if handle.is_null() {
        return (unsafe { GetLastError() } != ERROR_INVALID_PARAMETER).then(unreadable);
    }
    let _handle = unsafe { OwnedHandle::from_raw_handle(handle) };
    let Some((birth, exited)) = timing(handle) else {
        return Some(unreadable());
    };
    if exited {
        return None;
    }
    if process_session(pid) != Some(session) {
        return Some(unreadable());
    }
    let mut counters = PROCESS_MEMORY_COUNTERS {
        cb: size_of::<PROCESS_MEMORY_COUNTERS>() as u32,
        ..Default::default()
    };
    let memory_ok = unsafe { K32GetProcessMemoryInfo(handle, &mut counters, counters.cb) };
    let Some((_, exited)) = timing(handle) else {
        return Some(unreadable());
    };
    if exited {
        return None;
    }
    if memory_ok == 0 {
        return Some(unreadable());
    }
    Some(json!({
        "pid":pid,
        "sessionId":session,
        "createdAt":created_at(birth),
        "workingSetMB":counters.WorkingSetSize.div_ceil(MIB)
    }))
}

pub fn snapshot(session: u32, ids: &Value) -> Result<Value, &'static str> {
    let ids = ids.as_array().ok_or("invalid_process")?;
    let mut queried = Vec::with_capacity(ids.len());
    let mut processes = Vec::new();
    for id in ids {
        let pid = id
            .as_u64()
            .filter(|&pid| pid > 0 && pid <= i32::MAX as u64)
            .ok_or("invalid_process")? as u32;
        queried.push(pid);
        if let Some(process) = probe(session, pid) {
            processes.push(process);
        }
    }
    let observed_at = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(|_| "probe_unavailable")?
        .as_millis() as u64;
    let mut result =
        json!({"complete":true,"queried":queried,"observedAt":observed_at,"processes":processes});
    let mut memory = MEMORYSTATUSEX {
        dwLength: size_of::<MEMORYSTATUSEX>() as u32,
        ..Default::default()
    };
    if unsafe { GlobalMemoryStatusEx(&mut memory) } != 0 {
        result["availableMB"] = json!(memory.ullAvailPhys / MIB as u64);
        result["totalMB"] = json!(memory.ullTotalPhys / MIB as u64);
    }
    Ok(result)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::process::Command;

    #[test]
    fn reports_working_set_for_live_windows_process_and_excludes_an_exited_process() {
        let active = std::process::id();
        let session = process_session(active).unwrap();
        let mut child = Command::new("cmd.exe")
            .args(["/d", "/c", "exit", "0"])
            .spawn()
            .unwrap();
        let done = child.id();
        assert!(child.wait().unwrap().success());
        // Hold the child handle so the OS cannot reassign its ID during the probe.
        let result = snapshot(session, &json!([active, done])).unwrap();
        assert_eq!(result["queried"], json!([active, done]));
        let processes = result["processes"].as_array().unwrap();
        assert_eq!(processes.len(), 1);
        assert_eq!(processes[0]["pid"], active);
        assert_eq!(processes[0]["sessionId"], session);
        assert_eq!(processes[0]["createdAt"].as_str().unwrap().len(), 18);
        assert!(processes[0]["workingSetMB"].as_u64().unwrap() > 0);
        assert!(result["totalMB"].as_u64().unwrap() > 0);
    }
}
