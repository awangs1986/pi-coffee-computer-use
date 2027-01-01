//! Private KWin software capture policy. The Qt adapter reports compositor
//! facts and copies pixels only after this policy approves the request.
use std::fs;
use std::os::unix::fs::MetadataExt;

const MAX_PIXELS: i64 = 6_000_000;

fn birth(pid: u32) -> Option<u64> {
    let stat = fs::read_to_string(format!("/proc/{pid}/stat")).ok()?;
    let (_, fields) = stat.rsplit_once(") ")?;
    fields.split_ascii_whitespace().nth(19)?.parse().ok()
}

fn parent(pid: u32) -> Option<u32> {
    let status = fs::read_to_string(format!("/proc/{pid}/status")).ok()?;
    status
        .lines()
        .find_map(|line| line.strip_prefix("PPid:"))?
        .trim()
        .parse()
        .ok()
}

fn approved_sender(sender_uid: u32, sender_pid: u32) -> bool {
    let controller = std::env::var("PI_COFFEE_PRIVATE_CONTROLLER")
        .ok()
        .and_then(|p| p.parse::<u32>().ok());
    let expected = std::env::var("PI_COFFEE_PRIVATE_CONTROLLER_BIRTH")
        .ok()
        .and_then(|p| p.parse::<u64>().ok());
    let (Some(controller), Some(expected)) = (controller, expected) else {
        return false;
    };
    let mut args = std::env::args_os();
    let expected_display = std::env::var_os("DISPLAY");
    let nested = args.by_ref().find(|arg| arg == "--x11-display").is_some()
        && args.next().is_some_and(|value| {
            expected_display.as_ref() == Some(&value) && value.as_encoded_bytes().starts_with(b":")
        })
        && args.any(|arg| arg == "wayland-coffee");
    let pid_path = format!("/proc/{sender_pid}");
    let start = birth(sender_pid);
    nested
        && controller > 1
        && sender_pid > 1
        && start.is_some()
        && expected > 0
        && fs::metadata("/proc/self").is_ok_and(|entry| entry.uid() == sender_uid)
        && fs::metadata(&pid_path).is_ok_and(|entry| entry.uid() == sender_uid)
        && birth(controller) == Some(expected)
        && parent(sender_pid) == Some(controller)
        && fs::read_link(format!("{pid_path}/exe"))
            .is_ok_and(|path| path == std::path::Path::new("/usr/bin/busctl"))
        && birth(sender_pid) == start
        && birth(controller) == Some(expected)
}

#[no_mangle]
pub extern "C" fn coffee_kwin_sender(
    sender_uid: u32,
    sender_pid: u32,
    software: bool,
    locked: bool,
) -> bool {
    software && !locked && approved_sender(sender_uid, sender_pid)
}

#[repr(C)]
pub struct Geometry {
    x: i32,
    y: i32,
    width: i32,
    height: i32,
}

impl Geometry {
    fn bounded(&self) -> bool {
        self.width > 0
            && self.height > 0
            && i64::from(self.width) * i64::from(self.height) <= MAX_PIXELS
    }

    fn contains(&self, area: &Self) -> bool {
        let right = |rect: &Self| i64::from(rect.x) + i64::from(rect.width);
        let bottom = |rect: &Self| i64::from(rect.y) + i64::from(rect.height);
        self.x <= area.x
            && self.y <= area.y
            && right(self) >= right(area)
            && bottom(self) >= bottom(area)
    }
}

#[no_mangle]
pub extern "C" fn coffee_kwin_window(
    requested: u32,
    actual: i64,
    client: bool,
    deleted: bool,
    minimized: bool,
    shown: bool,
    desktop: bool,
    activity: bool,
) -> bool {
    requested != 0
        && i64::from(requested) == actual
        && client
        && !deleted
        && !minimized
        && shown
        && desktop
        && activity
}

#[no_mangle]
pub extern "C" fn coffee_kwin_surface(
    mapped: bool,
    elevation: bool,
    below: bool,
    normal_transform: bool,
) -> bool {
    mapped && !elevation && !below && normal_transform
}

#[no_mangle]
pub extern "C" fn coffee_kwin_geometry(
    frame: Geometry,
    area: Geometry,
    width: i32,
    height: i32,
    shared_memory: bool,
    whole_source: bool,
) -> bool {
    shared_memory
        && whole_source
        && frame.bounded()
        && area.bounded()
        && width == area.width
        && height == area.height
        && (frame.contains(&area) || area.contains(&frame))
}

#[no_mangle]
pub extern "C" fn coffee_kwin_png_length(bytes: i64) -> bool {
    (1..=8 * 1024 * 1024).contains(&bytes)
}
