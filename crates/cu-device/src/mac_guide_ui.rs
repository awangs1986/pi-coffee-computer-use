//! Main-thread AppKit adapters for the Rust guide and its native URL drag.
use super::{save, Check, Guide, Phase, ResultState};
use std::cell::RefCell;
use std::ffi::{c_char, c_void, CString};
use std::ptr::null_mut;
use std::sync::atomic::Ordering;
use std::time::{Duration, Instant};

type Obj = *mut c_void;
type Sel = *const c_void;

#[repr(C)]
#[derive(Clone, Copy)]
struct Point {
    x: f64,
    y: f64,
}

#[repr(C)]
#[derive(Clone, Copy)]
struct Rect {
    origin: Point,
    width: f64,
    height: f64,
}

fn rect(x: f64, y: f64, width: f64, height: f64) -> Rect {
    Rect {
        origin: Point { x, y },
        width,
        height,
    }
}

#[link(name = "objc")]
extern "C" {
    fn objc_getClass(name: *const c_char) -> Obj;
    fn sel_registerName(name: *const c_char) -> Sel;
    fn objc_msgSend();
    fn objc_allocateClassPair(superclass: Obj, name: *const c_char, extra: usize) -> Obj;
    fn objc_registerClassPair(class: Obj);
    fn class_addMethod(class: Obj, selector: Sel, imp: *const c_void, types: *const c_char)
        -> bool;
}

fn class(name: &str) -> Obj {
    let name = CString::new(name).expect("static class name");
    unsafe { objc_getClass(name.as_ptr()) }
}

fn sel(name: &str) -> Sel {
    let name = CString::new(name).expect("static selector");
    unsafe { sel_registerName(name.as_ptr()) }
}

// Exact native signatures at each call site. AppKit objects remain on the
// main thread. Objective-C callbacks never unwind across the runtime.
macro_rules! send {
    ($receiver:expr, $name:literal, $result:ty $(, $arg:expr => $ty:ty)*) => {{
        let call: unsafe extern "C" fn(Obj, Sel $(, $ty)*) -> $result =
            unsafe { std::mem::transmute(objc_msgSend as *const ()) };
        unsafe { call($receiver, sel($name) $(, $arg)*) }
    }};
}

fn string(text: &str) -> Obj {
    CString::new(text).ok().map_or(null_mut(), |text| {
        send!(class("NSString"), "stringWithUTF8String:", Obj, text.as_ptr() => *const c_char)
    })
}

fn label(view: Obj, bounds: Rect, size: f64, weight: f64) -> Obj {
    let label = send!(class("NSTextField"), "wrappingLabelWithString:", Obj, string("") => Obj);
    let font = send!(class("NSFont"), "systemFontOfSize:weight:", Obj, size => f64, weight => f64);
    send!(label, "setFont:", (), font => Obj);
    send!(label, "setFrame:", (), bounds => Rect);
    send!(view, "addSubview:", (), label => Obj);
    label
}

fn button(view: Obj, target: Obj, title: &str, action: Sel, bounds: Rect) -> Obj {
    let button = send!(class("NSButton"), "buttonWithTitle:target:action:", Obj,
        string(title) => Obj, target => Obj, action => Sel);
    send!(button, "setFrame:", (), bounds => Rect);
    send!(button, "setBezelStyle:", (), 1 => isize);
    send!(view, "addSubview:", (), button => Obj);
    button
}

fn text(field: Obj, value: &str) {
    send!(field, "setStringValue:", (), string(value) => Obj);
}

fn hidden(view: Obj, hidden: bool) {
    send!(view, "setHidden:", (), hidden => bool);
}

thread_local! {
    static WINDOW: RefCell<Option<Window>> = const {RefCell::new(None)};
}

struct Window {
    guide: Guide,
    app: Obj,
    window: Obj,
    tile: Obj,
    icon: Obj,
    bundle: Obj,
    headline: Obj,
    detail: Obj,
    hint: Obj,
    settings: Obj,
    recheck: Obj,
    reveal: Obj,
    later: Obj,
    phase: Phase,
    in_flight: bool,
    next: Instant,
    down: Option<Point>,
}

fn with_window<T>(action: impl FnOnce(&mut Window) -> T) -> Option<T> {
    WINDOW
        .try_with(|state| {
            state
                .try_borrow_mut()
                .ok()
                .and_then(|mut slot| slot.as_mut().map(action))
        })
        .ok()
        .flatten()
}

impl Window {
    fn render(&mut self, state: ResultState) {
        let previous = self.phase;
        let phase = state.phase;
        self.phase = phase;
        let permission = matches!(phase, Phase::Accessibility | Phase::Capture);
        let (headline, detail, hint) = match (phase, state.reason) {
            (Phase::Checking, _) => ("正在检查这台 Mac", "正在确认桌面助手的权限。", ""),
            (Phase::Locked, _) => ("解锁后继续设置", "解锁后会自动打开所需的系统设置。", ""),
            (Phase::Accessibility, _) => (
                "允许操作应用",
                "在「辅助功能」中开启 Cua Driver。",
                "找不到应用时，把上方图标拖进设置列表。",
            ),
            (Phase::Capture, _) => (
                "允许查看窗口",
                "在「屏幕录制」中开启 Cua Driver。",
                "找不到应用时，把上方图标拖进设置列表。",
            ),
            (Phase::Verify, _) => (
                "还没读到窗口画面",
                "如系统提示允许直接访问屏幕，请在 Mac 上确认后重新检测。",
                "",
            ),
            (Phase::Ready, _) => (
                "这台 Mac 已就绪",
                "已核实辅助功能和录屏。可以回到 PI Coffee 继续工作。",
                "",
            ),
            (Phase::Interrupted, Some("desktop_session_changed")) => (
                "当前登录已变化",
                "确认原 Mac 用户已登录后，点击「重新检测」。",
                "",
            ),
            (Phase::Interrupted, _) => ("权限检查已暂停", "点击「重新检测」，或稍后继续。", ""),
        };
        text(self.headline, headline);
        text(self.detail, detail);
        text(self.hint, hint);
        hidden(self.tile, !permission);
        hidden(self.reveal, !permission);
        hidden(self.settings, !(permission || phase == Phase::Ready));
        hidden(self.later, phase == Phase::Ready);
        hidden(
            self.recheck,
            !permission && !matches!(phase, Phase::Verify | Phase::Interrupted),
        );
        let title = if phase == Phase::Ready {
            "完成"
        } else {
            "打开系统设置"
        };
        send!(self.settings, "setTitle:", (), string(title) => Obj);
        let level = if permission { 3 } else { 0 };
        send!(self.window, "setLevel:", (), level => isize);
        if !permission {
            self.down = None;
        }
        let visible = send!(self.window, "isVisible", bool);
        let _ = save(&self.guide, phase, state.reason, false, visible);
        if previous != phase && permission {
            self.open_settings();
        }
        if previous != phase && phase == Phase::Ready {
            send!(self.window, "makeKeyAndOrderFront:", (), null_mut() => Obj);
            send!(self.app, "activate", ());
        }
    }

    fn check(&mut self, refresh: bool) {
        if self.in_flight || self.phase == Phase::Ready {
            return;
        }
        if refresh {
            send!(self.window, "makeKeyAndOrderFront:", (), null_mut() => Obj);
            text(self.hint, "正在检测…");
        }
        let id = send!(self.window, "windowNumber", isize);
        self.in_flight = self
            .guide
            .checks
            .send(Check {
                window: u64::try_from(id).unwrap_or(0),
                refresh,
            })
            .is_ok();
        send!(self.recheck, "setEnabled:", (), !self.in_flight => bool);
    }

    fn tick(&mut self) {
        if let Ok(state) = self.guide.replies.try_recv() {
            self.in_flight = false;
            send!(self.recheck, "setEnabled:", (), true => bool);
            self.render(state);
            self.next = Instant::now() + Duration::from_secs(4);
        }
        if matches!(
            self.phase,
            Phase::Locked | Phase::Capture | Phase::Accessibility
        ) && Instant::now() >= self.next
        {
            self.check(false);
            self.next = Instant::now() + Duration::from_secs(4);
        }
    }

    fn open_settings(&mut self) {
        let section = match self.phase {
            Phase::Accessibility => "Privacy_Accessibility",
            Phase::Capture => "Privacy_ScreenCapture",
            Phase::Ready => return self.finish(),
            _ => return,
        };
        let value = string(&format!(
            "x-apple.systempreferences:com.apple.preference.security?{section}"
        ));
        let url = send!(class("NSURL"), "URLWithString:", Obj, value => Obj);
        let workspace = send!(class("NSWorkspace"), "sharedWorkspace", Obj);
        if !send!(workspace, "openURL:", bool, url => Obj) {
            text(self.hint, "请在系统设置中打开「隐私与安全性」。");
        }
    }

    fn finish(&mut self) {
        self.guide.alive.store(false, Ordering::Release);
        let visible = send!(self.window, "isVisible", bool);
        let _ = save(
            &self.guide,
            self.phase,
            None,
            self.phase != Phase::Ready,
            visible,
        );
        send!(self.app, "stop:", (), null_mut() => Obj);
    }
}

extern "C" fn tick(_: Obj, _: Sel, _: Obj) {
    with_window(Window::tick);
}
extern "C" fn open_settings(_: Obj, _: Sel, _: Obj) {
    with_window(Window::open_settings);
}
extern "C" fn recheck(_: Obj, _: Sel, _: Obj) {
    with_window(|window| window.check(true));
}
extern "C" fn finish(_: Obj, _: Sel, _: Obj) {
    with_window(Window::finish);
}
extern "C" fn quit(_: Obj, _: Sel, _: Obj) -> usize {
    with_window(Window::finish);
    0
}

extern "C" fn reveal(_: Obj, _: Sel, _: Obj) {
    with_window(|window| {
        let paths = send!(class("NSArray"), "arrayWithObject:", Obj, window.bundle => Obj);
        let workspace = send!(class("NSWorkspace"), "sharedWorkspace", Obj);
        send!(workspace, "activateFileViewerSelectingURLs:", (), paths => Obj);
    });
}

extern "C" fn no_window_motion(_: Obj, _: Sel) -> bool {
    false
}
extern "C" fn first_mouse(_: Obj, _: Sel, _: Obj) -> bool {
    true
}

extern "C" fn tile_draw(_: Obj, _: Sel, _: Rect) {
    with_window(|window| {
        send!(window.icon, "drawInRect:", (), rect(10.,8.,48.,48.) => Rect);
        let name = string("Cua Driver");
        send!(name, "drawAtPoint:withAttributes:", (), Point {x:72.,y:25.} => Point, null_mut() => Obj);
    });
}

extern "C" fn tile_down(_: Obj, _: Sel, event: Obj) {
    with_window(|window| {
        let point = send!(event, "locationInWindow", Point);
        window.down = Some(point);
    });
}

extern "C" fn tile_up(_: Obj, _: Sel, _: Obj) {
    with_window(|window| window.down = None);
}

extern "C" fn tile_drag(view: Obj, _: Sel, event: Obj) {
    with_window(|window| {
        let Some(down) = window.down else { return };
        let point = send!(event, "locationInWindow", Point);
        if (point.x - down.x).hypot(point.y - down.y) < 3.0
            || !matches!(window.phase, Phase::Accessibility | Phase::Capture)
        {
            return;
        }
        window.down = None;
        let position =
            send!(view, "convertPoint:fromView:", Point, point => Point, null_mut() => Obj);
        let item = send!(class("NSDraggingItem"), "alloc", Obj);
        let item = send!(item, "initWithPasteboardWriter:", Obj, window.bundle => Obj);
        if item.is_null() {
            return;
        }
        let frame = rect(position.x - 24., position.y - 24., 48., 48.);
        send!(item,"setDraggingFrame:contents:",(),frame => Rect,window.icon => Obj);
        let items = send!(class("NSArray"), "arrayWithObject:", Obj, item => Obj);
        let _ = send!(view,"beginDraggingSessionWithItems:event:source:",Obj,items => Obj,event => Obj,view => Obj);
        send!(item, "release", ());
    });
}

extern "C" fn drag_mask(_: Obj, _: Sel, _: Obj, context: isize) -> usize {
    // NSDraggingContextOutsideApplication; NSDragOperationCopy.
    usize::from(context == 0)
}

fn subclass(
    parent: &str,
    name: &str,
    entries: &[(&str, *const c_void, &str)],
) -> Result<Obj, &'static str> {
    let name = CString::new(name).map_err(|_| "guide_unavailable")?;
    let kind = unsafe { objc_allocateClassPair(class(parent), name.as_ptr(), 0) };
    if kind.is_null() {
        return Err("guide_unavailable");
    }
    for &(action, function, encoding) in entries {
        let encoding = CString::new(encoding).map_err(|_| "guide_unavailable")?;
        if !unsafe { class_addMethod(kind, sel(action), function, encoding.as_ptr()) } {
            return Err("guide_unavailable");
        }
    }
    unsafe { objc_registerClassPair(kind) };
    Ok(kind)
}

pub(super) fn run(guide: Guide) -> Result<(), &'static str> {
    load_appkit()?;
    let pool = send!(class("NSAutoreleasePool"), "new", Obj);
    let result = show(guide);
    send!(pool, "drain", ());
    result
}

fn load_appkit() -> Result<(), &'static str> {
    let framework = c"/System/Library/Frameworks/AppKit.framework/AppKit";
    if unsafe { libc::dlopen(framework.as_ptr(), libc::RTLD_NOW | libc::RTLD_LOCAL) }.is_null() {
        return Err("guide_unavailable");
    }
    Ok(())
}

fn show(guide: Guide) -> Result<(), &'static str> {
    let delegate_class = subclass(
        "NSObject",
        "CoffeeRustSetupDelegate",
        &[
            ("poll:", tick as *const c_void, "v@:@"),
            ("openSettings:", open_settings as *const c_void, "v@:@"),
            ("checkNow:", recheck as *const c_void, "v@:@"),
            ("showBundle:", reveal as *const c_void, "v@:@"),
            ("finishLater:", finish as *const c_void, "v@:@"),
            ("windowWillClose:", finish as *const c_void, "v@:@"),
            ("applicationShouldTerminate:", quit as *const c_void, "Q@:@"),
        ],
    )?;
    let tile_class = subclass(
        "NSView",
        "CoffeeRustSetupTile",
        &[
            (
                "mouseDownCanMoveWindow",
                no_window_motion as *const c_void,
                "B@:",
            ),
            ("acceptsFirstMouse:", first_mouse as *const c_void, "B@:@"),
            (
                "drawRect:",
                tile_draw as *const c_void,
                "v@:{CGRect={CGPoint=dd}{CGSize=dd}}",
            ),
            ("mouseDown:", tile_down as *const c_void, "v@:@"),
            ("mouseUp:", tile_up as *const c_void, "v@:@"),
            ("mouseDragged:", tile_drag as *const c_void, "v@:@"),
            (
                "draggingSession:sourceOperationMaskForDraggingContext:",
                drag_mask as *const c_void,
                "Q@:@q",
            ),
        ],
    )?;
    let app = send!(class("NSApplication"), "sharedApplication", Obj);
    let _ = send!(app, "setActivationPolicy:", bool, 0 => isize);
    let target = send!(delegate_class, "new", Obj);
    send!(app, "setDelegate:", (), target => Obj);
    let window = send!(class("NSWindow"), "alloc", Obj);
    let window = send!(window, "initWithContentRect:styleMask:backing:defer:", Obj,
        rect(0.,0.,446.,302.) => Rect, 3 => usize, 2 => usize, false => bool);
    if window.is_null() {
        return Err("guide_unavailable");
    }
    send!(window, "setDelegate:", (), target => Obj);
    send!(window, "setReleasedWhenClosed:", (), false => bool);
    send!(window, "setMovableByWindowBackground:", (), false => bool);
    send!(window, "setTitle:", (), string("PI Coffee 桌面助手") => Obj);
    send!(window, "center", ());
    let view = send!(window, "contentView", Obj);
    let headline = label(view, rect(22., 235., 402., 42.), 24., 0.4);
    let detail = label(view, rect(22., 181., 402., 48.), 15., 0.);
    let hint = label(view, rect(22., 83., 402., 33.), 13., 0.);
    let tile = send!(tile_class, "alloc", Obj);
    let tile = send!(tile, "initWithFrame:", Obj, rect(22.,119.,402.,60.) => Rect);
    send!(tile, "setToolTip:", (), string("拖动 Cua Driver 图标到系统设置") => Obj);
    send!(tile, "setAccessibilityLabel:", (), string("Cua Driver 应用图标，可拖动") => Obj);
    send!(view, "addSubview:", (), tile => Obj);
    send!(tile, "release", ());
    let path = string(guide.app.to_str().ok_or("guide_invalid_arguments")?);
    let bundle =
        send!(class("NSURL"), "fileURLWithPath:isDirectory:", Obj, path => Obj, true => bool);
    let workspace = send!(class("NSWorkspace"), "sharedWorkspace", Obj);
    let icon = send!(workspace, "iconForFile:", Obj, path => Obj);
    if bundle.is_null() || icon.is_null() {
        return Err("guide_invalid_application");
    }
    let settings = button(
        view,
        target,
        "打开系统设置",
        sel("openSettings:"),
        rect(314., 20., 118., 36.),
    );
    let recheck = button(
        view,
        target,
        "重新检测",
        sel("checkNow:"),
        rect(222., 20., 92., 36.),
    );
    let reveal = button(
        view,
        target,
        "显示应用",
        sel("showBundle:"),
        rect(130., 20., 92., 36.),
    );
    let later = button(
        view,
        target,
        "稍后设置",
        sel("finishLater:"),
        rect(18., 20., 104., 36.),
    );
    let state = Window {
        guide,
        app,
        window,
        tile,
        icon,
        bundle,
        headline,
        detail,
        hint,
        settings,
        recheck,
        reveal,
        later,
        phase: Phase::Checking,
        in_flight: false,
        next: Instant::now(),
        down: None,
    };
    WINDOW.with(|slot| slot.replace(Some(state)));
    send!(window,"makeKeyAndOrderFront:",(),null_mut() => Obj);
    send!(app, "activate", ());
    with_window(|state| {
        state.render(ResultState::phase(Phase::Checking));
        state.check(false);
    });
    let timer = send!(class("NSTimer"),"scheduledTimerWithTimeInterval:target:selector:userInfo:repeats:",Obj,
        0.25 => f64,target => Obj,sel("poll:") => Sel,null_mut() => Obj,true => bool);
    send!(app, "run", ());
    send!(timer, "invalidate", ());
    send!(window,"setDelegate:",(),null_mut() => Obj);
    send!(app,"setDelegate:",(),null_mut() => Obj);
    send!(window,"orderOut:",(),null_mut() => Obj);
    WINDOW.with(|slot| slot.replace(None));
    send!(window, "release", ());
    send!(target, "release", ());
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn macos_provides_the_native_bundle_drag_and_window_methods() {
        extern "C" {
            fn class_getInstanceMethod(class: Obj, selector: Sel) -> Obj;
        }
        load_appkit().unwrap();
        for (kind, name) in [
            ("NSApplication", "activate"),
            ("NSWindow", "setMovableByWindowBackground:"),
            ("NSView", "setAccessibilityLabel:"),
            ("NSView", "beginDraggingSessionWithItems:event:source:"),
            ("NSDraggingItem", "initWithPasteboardWriter:"),
            ("NSDraggingItem", "setDraggingFrame:contents:"),
            ("NSWorkspace", "openURL:"),
            ("NSString", "drawAtPoint:withAttributes:"),
        ] {
            assert!(
                !unsafe { class_getInstanceMethod(class(kind), sel(name)) }.is_null(),
                "{kind}.{name}"
            );
        }
        assert_eq!(drag_mask(null_mut(), sel("test"), null_mut(), 0), 1);
        assert_eq!(drag_mask(null_mut(), sel("test"), null_mut(), 1), 0);
    }
}
