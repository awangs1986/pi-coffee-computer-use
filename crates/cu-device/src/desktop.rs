mod input;
mod observe;
use crate::driver::{Delivery, Driver};
use crate::picture::{window_image, ClickFrame, Region};
use crate::platform::{Seat, WindowIdentity};
use cu_core::document::{CloseTarget, Subject};
use cu_core::protocol::Mode;
use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};
use unicode_normalization::UnicodeNormalization;

const MAX_WINDOWS: usize = 1024;
const PAGE_SIZE: usize = 100;

#[cfg(unix)]
mod posix;
#[cfg(windows)]
mod reopen;

#[derive(Clone, Deserialize)]
struct Window {
    pid: u32,
    window_id: u64,
    #[serde(skip)]
    ambiguous: bool,
    #[serde(default)]
    title: String,
    #[serde(default, alias = "app")]
    app_name: String,
    #[cfg(any(target_os = "linux", target_os = "macos"))]
    #[serde(default)]
    bounds: Value,
    #[cfg(target_os = "linux")]
    #[serde(default)]
    display_id: Value,
}

struct KnownWindow {
    #[cfg(unix)]
    closed_on_registration: Option<Arc<cu_core::device_log::ClosedOperations>>,
    window: Window,
    identity: WindowIdentity,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Inspect {
    window: String,
    #[serde(default)]
    query: String,
    #[serde(default)]
    offset: usize,
    #[serde(default)]
    image: bool,
    #[serde(default, rename = "requestControl", alias = "request_control")]
    request_control: bool,
    region: Option<Region>,
}

pub struct Desktop {
    seat: Seat,
    driver: Driver,
    known: HashMap<String, KnownWindow>,
    observed: HashSet<String>,
    mode: Mode,
    alive: Arc<AtomicBool>,
    control: Option<ControlView>,
    #[cfg(windows)]
    read_view: Option<reopen::ReadView>,
    #[cfg(unix)]
    text_view: Option<(DocumentWindow, HashMap<String, Element>)>,
    #[cfg(target_os = "linux")]
    managed_seat: Option<crate::linux_seat::ManagedSeat>,
    #[cfg(target_os = "linux")]
    nested: Option<crate::linux_wayland::Nested>,
    #[cfg(target_os = "linux")]
    original_gnome: Option<crate::linux_wayland::OriginalGnome>,
    #[cfg(target_os = "macos")]
    mac_reconnect: bool,
    #[cfg(target_os = "macos")]
    resume_ms: u64,
}

struct ControlView {
    id: String,
    window_id: String,
    window: Window,
    identity: WindowIdentity,
    issued: Instant,
    controls: HashMap<String, Control>,
    click: Option<(String, ClickFrame)>,
    #[cfg(target_os = "linux")]
    x11_scale: Option<f64>,
    keyboard: bool,
    activate: bool,
    #[cfg(windows)]
    documents: Documents,
}

#[derive(Clone)]
pub struct DocumentWindow {
    pub id: String,
    window: Window,
    identity: WindowIdentity,
    #[cfg(windows)]
    documents: Documents,
}

impl DocumentWindow {
    pub fn subject(&self) -> Subject {
        #[cfg(windows)]
        let document = self
            .documents
            .selected
            .filter(|_| self.documents.can_close_selected())
            .map(|index| (index, self.documents.names[index].as_str()));
        #[cfg(not(windows))]
        let document = None;
        Subject::new(
            self.window.pid,
            self.identity.birth,
            self.window.window_id,
            document,
        )
    }

    pub fn close_target(&self) -> CloseTarget {
        CloseTarget {
            subject: self.subject(),
            pid: self.window.pid,
            birth: self.identity.birth,
            window: self.window.window_id,
        }
    }

    pub fn owned_by(&self, parent: &Self) -> bool {
        self.window.pid == parent.window.pid
            && self.identity.birth == parent.identity.birth
            && self.identity.owner == parent.window.window_id
    }

    pub fn is_modal(&self) -> bool {
        self.identity.owner != 0
    }
}

#[derive(Clone, PartialEq, Eq)]
struct Element {
    index: u64,
    role: String,
    label: String,
    automation_id: Value,
    frame: Value,
    #[cfg(target_os = "macos")]
    parent_index: Value,
}

struct Controls {
    values: Vec<Value>,
    next: Option<usize>,
    references: HashMap<String, Control>,
}

struct Control {
    element: Element,
    actions: Vec<Semantic>,
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum Semantic {
    Set,
    Type,
    Invoke,
    Select,
}

impl Semantic {
    fn from_step(step: &Value) -> Option<Self> {
        match step["op"].as_str()? {
            "set" => Some(Self::Set),
            "type" => Some(Self::Type),
            "select" => Some(Self::Select),
            "invoke" => Some(Self::Invoke),
            _ => None,
        }
    }

    fn name(self) -> &'static str {
        match self {
            Self::Set => "set",
            Self::Type => "type",
            Self::Select => "select",
            Self::Invoke => "invoke",
        }
    }

    fn available(self, node: &Value, supports_set: bool, supports_click: bool) -> bool {
        let Some(role) = node["role"].as_str().map(normalize) else {
            return false;
        };
        if !public_element(node, &role)
            || role.contains("edit") && node["is_password"] != false && cfg!(windows)
            || node["enabled"] == false
            || !node["element_token"]
                .as_str()
                .is_some_and(|token| !token.is_empty())
        {
            return false;
        }
        let offers = |names: &[&str]| {
            node["actions"].as_array().is_some_and(|actions| {
                actions.iter().any(|action| {
                    action
                        .as_str()
                        .or_else(|| action["name"].as_str())
                        .is_some_and(|name| names.contains(&normalize(name).as_str()))
                })
            })
        };
        let text = matches!(
            role.as_str(),
            "edit"
                | "text"
                | "text box"
                | "textbox"
                | "text area"
                | "textarea"
                | "text field"
                | "textfield"
                | "axtextarea"
                | "axtextfield"
                | "axsearchfield"
                | "document"
                | "entry"
        ) || role.contains("edit");
        match self {
            Self::Set | Self::Type => {
                let writable = offers(&["set", "set value", "set_value", "setvalue"]);
                let readable = node["value"].is_string();
                supports_set
                    && node["read_only"] != true
                    && node["is_read_only"] != true
                    && node["value_truncated"] != true
                    && (readable
                        || self == Self::Type
                            && text
                            && (offers(&["type", "type_text"]) || cfg!(windows) && !writable)
                            && node["value"].is_null()
                            && node["is_password"] == false
                            && node["is_protected"] != true
                        || self == Self::Set
                            && node["value"].is_null()
                            && (writable || cfg!(target_os = "macos") && text))
                    && (text
                        || (self == Self::Set || cfg!(unix))
                            && (role.contains("spin") || role.contains("slider") || writable))
            }
            Self::Select => supports_click && node["selected"] == false && offers(&["select"]),
            Self::Invoke => {
                supports_click
                    && (offers(&["invoke", "click", "press", "toggle", "activate"])
                        || role.contains("button")
                        || role.contains("check box")
                        || role.contains("checkbox")
                        || role.contains("menu item")
                        || role.contains("menuitem"))
            }
        }
    }
}

fn complete(state: &Value) -> bool {
    state["truncated"] != true
        && state["elements_truncated"] != true
        && state["observations_truncated"] != true
        && state["elements_complete"] != false
        && state["observations_complete"] != false
}

fn addressable_element(state: &Value, element: &Value) -> bool {
    #[cfg(target_os = "macos")]
    {
        mac_addressable_element(state, element)
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = element;
        complete(state)
    }
}

#[cfg(any(target_os = "macos", test))]
fn mac_addressable_element(state: &Value, element: &Value) -> bool {
    // Cua deliberately does not attest whole-tree completeness on macOS.
    // It does bind each actionable row to the exact window's fresh snapshot.
    let Some(snapshot) = state["snapshot_id"].as_str().filter(|id| !id.is_empty()) else {
        return false;
    };
    let Some(index) = element["element_index"].as_u64() else {
        return false;
    };
    let token = element["element_token"]
        .as_str()
        .and_then(|token| token.split_once(':'));
    state["degraded"] != true
        && state["truncated"] != true
        && state["elements_truncated"] != true
        && token.is_some_and(|(id, value)| id == snapshot && value.parse::<u64>() == Ok(index))
        && state["elements"].as_array().is_some_and(|rows| {
            let mut matching = rows.iter().filter(|row| row["element_index"] == index);
            matching.next() == Some(element) && matching.next().is_none()
        })
}

fn elements(state: &Value) -> impl Iterator<Item = &Value> {
    ["elements", "observations"]
        .into_iter()
        .filter_map(|key| state[key].as_array())
        .flatten()
}

fn element_label(element: &Value) -> &str {
    element["label"]
        .as_str()
        .filter(|name| !name.is_empty())
        .or_else(|| element["name"].as_str())
        .unwrap_or_default()
}

fn public_element(element: &Value, role: &str) -> bool {
    element["is_password"] != true
        && element["is_protected"] != true
        && !role.contains("password")
        && !role.contains("protected")
        && !role.contains("securetext")
        && !element["subrole"]
            .as_str()
            .is_some_and(|role| role == "AXSecureTextField")
        && (!is_tab(role) || element["selected"] == true)
}

fn is_tab(role: &str) -> bool {
    matches!(role, "tabitem" | "tab item" | "tab-item" | "tab_item")
}

impl Element {
    fn identity(element: &Value) -> Option<Self> {
        let role = element["role"].as_str()?;
        if !public_element(element, &normalize(role)) {
            return None;
        }
        #[cfg(not(target_os = "macos"))]
        let label = element_label(element);
        // Cua falls back to the current value for a nameless control's label.
        // Keep the identity stable when reading back a successful write.
        #[cfg(target_os = "macos")]
        let label = ["title", "description", "placeholder"]
            .into_iter()
            .find_map(|field| element[field].as_str())
            .unwrap_or("");
        Some(Self {
            index: element["element_index"].as_u64()?,
            role: role.into(),
            label: label.into(),
            automation_id: element["automation_id"].clone(),
            frame: element["frame"].clone(),
            #[cfg(target_os = "macos")]
            parent_index: element["parent_index"].clone(),
        })
    }

    fn locate<'a>(&self, state: &'a Value) -> Option<&'a Value> {
        let mut found =
            elements(state).filter(|element| Self::identity(element).as_ref() == Some(self));
        let first = found.next()?;
        (found.next().is_none() && addressable_element(state, first)).then_some(first)
    }
}

struct Condition<'a> {
    target: &'a Element,
    expected: &'a Value,
    timeout: u64,
}

struct KeyStroke {
    keys: Vec<String>,
}

impl KeyStroke {
    fn parse(step: &Value, posix: bool) -> Result<Self, &'static str> {
        if !step.as_object().is_some_and(|fields| fields.len() == 2) {
            return Err("single_chord_required");
        }
        let key = match step["op"].as_str() {
            Some("key") => step["key"].as_str(),
            Some("keys") => step["keys"]
                .as_array()
                .and_then(|keys| match keys.as_slice() {
                    [key] => key.as_str(),
                    _ => None,
                }),
            _ => None,
        }
        .filter(|key| key.len() <= 48)
        .ok_or("single_chord_required")?;
        let keys: Vec<_> = key.split('+').map(str::to_ascii_lowercase).collect();
        let (key, modifiers) = keys.split_last().ok_or("invalid_key")?;
        let named = matches!(
            key.as_str(),
            "tab"
                | "enter"
                | "space"
                | "escape"
                | "backspace"
                | "up"
                | "down"
                | "left"
                | "right"
                | "home"
                | "end"
                | "delete"
                | "f1"
                | "f2"
                | "f3"
                | "f4"
                | "f5"
                | "f6"
                | "f7"
                | "f8"
                | "f9"
                | "f10"
                | "f11"
                | "f12"
        );
        if !(named || key.len() == 1 && key.as_bytes()[0].is_ascii_alphanumeric())
            || modifiers.iter().any(|modifier| {
                !matches!(modifier.as_str(), "ctrl" | "shift" | "alt")
                    && !(posix && matches!(modifier.as_str(), "cmd" | "super"))
            })
            || modifiers.iter().collect::<HashSet<_>>().len() != modifiers.len()
        {
            return Err("invalid_key");
        }
        Ok(Self { keys })
    }

    fn save(&self) -> bool {
        self.keys == ["ctrl", "s"] || cfg!(target_os = "macos") && self.keys == ["cmd", "s"]
    }
}

pub fn is_close_request(steps: &Value) -> bool {
    let Some([step]) = steps.as_array().map(Vec::as_slice) else {
        return false;
    };
    let Ok(stroke) = KeyStroke::parse(step, cfg!(unix)) else {
        return false;
    };
    if cfg!(target_os = "macos") {
        stroke.keys == ["cmd", "w"] || stroke.keys == ["cmd", "q"]
    } else {
        stroke.keys == ["ctrl", "w"] || stroke.keys == ["alt", "f4"]
    }
}

#[cfg(any(windows, test))]
#[derive(Clone, PartialEq, Eq)]
struct Documents {
    names: Vec<String>,
    selected: Option<usize>,
    selected_count: usize,
    complete: bool,
}

#[cfg(any(windows, test))]
impl Documents {
    fn read(state: &Value) -> Self {
        let mut names = Vec::new();
        let mut selected = None;
        let mut selected_count = 0;
        for node in elements(state) {
            let role = node["role"].as_str().map(normalize).unwrap_or_default();
            if !is_tab(&role) {
                continue;
            }
            if node["selected"] == true {
                selected = Some(names.len());
                selected_count += 1;
            }
            let name = if node["is_password"] == true
                || node["is_protected"] == true
                || node["label_truncated"] == true
            {
                ""
            } else {
                element_label(node).trim()
            };
            names.push(name.to_owned());
        }
        Self {
            names,
            selected,
            selected_count,
            complete: state["elements"].is_array() && complete(state),
        }
    }

    fn check(&self, current: &Value) -> Result<(), &'static str> {
        let now = Self::read(current);
        if (!self.names.is_empty() || !now.names.is_empty())
            && (self != &now
                || !self.complete
                || (self.names.len() > 1 && !self.can_close_selected()))
        {
            return Err("document_changed");
        }
        Ok(())
    }

    fn can_close_selected(&self) -> bool {
        self.complete
            && self.selected_count == 1
            && self.selected.is_some_and(|index| {
                self.names.len() == 1
                    || (self.names.iter().all(|name| !name.is_empty())
                        && self
                            .names
                            .iter()
                            .filter(|name| normalize(name) == normalize(&self.names[index]))
                            .count()
                            == 1)
            })
    }

    fn summary(&self) -> Value {
        json!({"tabs":self.names.len(),"selected":self.selected_count,"complete":self.complete,
            "canCloseSelected":self.can_close_selected()})
    }
}

impl<'a> Condition<'a> {
    fn parse(
        step: &'a Value,
        references: &'a HashMap<String, Control>,
    ) -> Result<Self, &'static str> {
        if !matches!(step["op"].as_str(), Some("check" | "wait"))
            || !step.as_object().is_some_and(|fields| {
                fields
                    .keys()
                    .all(|name| matches!(name.as_str(), "op" | "ref" | "value" | "timeoutMs"))
            })
        {
            return Err("unsupported_batch");
        }
        let reference = step["ref"]
            .as_str()
            .and_then(|key| references.get(key))
            .ok_or("invalid_control")?;
        let expected = &step["value"];
        if !matches!(
            expected,
            Value::String(_) | Value::Bool(_) | Value::Number(_)
        ) {
            return Err("invalid_condition");
        }
        let timeout = step
            .get("timeoutMs")
            .map_or(Some(0), Value::as_u64)
            .ok_or("invalid_condition")?
            .min(4000);
        Ok(Self {
            target: &reference.element,
            expected,
            timeout,
        })
    }

    fn satisfied(&self, state: &Value) -> Option<bool> {
        let node = self.target.locate(state)?;
        if self.expected.is_boolean() {
            if let Some(value) = ["checked", "selected"]
                .into_iter()
                .map(|name| &node[name])
                .find(|value| value.is_boolean())
            {
                return Some(value == self.expected);
            }
        }
        if node["value_truncated"] == true {
            return None;
        }
        let role = normalize(&self.target.role);
        if role.contains("edit") && cfg!(windows) && node["is_password"] != false {
            return None;
        }
        if !node["value"].is_null() {
            return Some(&node["value"] == self.expected);
        }
        matches!(role.as_str(), "text" | "static" | "label")
            .then(|| self.expected.as_str() == Some(element_label(node)))
    }
}

fn normalize(text: &str) -> String {
    text.nfkc().collect::<String>().trim().to_lowercase()
}

fn rank(window: &Window, query: &str) -> u8 {
    let title = normalize(&window.title);
    let app = normalize(&window.app_name);
    if cfg!(unix) {
        return if title == query || app == query { 3 } else { 0 };
    }
    if title == query {
        3
    } else if app.strip_suffix(".exe").unwrap_or(&app)
        == query.strip_suffix(".exe").unwrap_or(query)
    {
        2
    } else if title.contains(query) {
        1
    } else {
        0
    }
}

pub fn nonce(prefix: &str) -> Result<String, &'static str> {
    let mut bytes = [0; 12];
    getrandom::fill(&mut bytes).map_err(|_| "identity_unavailable")?;
    Ok(prefix.to_owned()
        + &bytes
            .iter()
            .map(|byte| format!("{byte:02x}"))
            .collect::<String>())
}

fn recognized_id(input: &str) -> bool {
    input.len() == 25 && input.starts_with('w') && input[1..].bytes().all(|c| c.is_ascii_hexdigit())
}

fn same(identity: WindowIdentity, other: WindowIdentity) -> bool {
    (identity.birth, identity.thread, identity.owner) == (other.birth, other.thread, other.owner)
}

#[cfg(any(target_os = "linux", target_os = "macos"))]
fn window_bounds(bounds: &Value) -> Option<(f64, f64, f64, f64)> {
    let (x, y, width, height) = (
        bounds["x"].as_f64()?,
        bounds["y"].as_f64()?,
        bounds["width"].as_f64()?,
        bounds["height"].as_f64()?,
    );
    (x.is_finite() && y.is_finite() && width > 0.0 && height > 0.0).then_some((x, y, width, height))
}

impl Desktop {
    #[cfg(windows)]
    pub fn resources(&self, args: &Value) -> Result<Value, &'static str> {
        if !self.alive.load(Ordering::Acquire) || !self.seat.current() {
            return Err("desktop_session_changed");
        }
        let result = crate::processes::snapshot(self.seat.session(), &args["pids"])?;
        if !self.alive.load(Ordering::Acquire) || !self.seat.current() {
            return Err("desktop_session_changed");
        }
        Ok(result)
    }

    pub fn new(seat: Seat, driver: Driver, mode: Mode, alive: Arc<AtomicBool>) -> Self {
        #[cfg(target_os = "linux")]
        let nested = match &seat {
            Seat::Virtual(session) if session.desktop().wayland() => {
                crate::linux_wayland::Nested::bind(session).ok()
            }
            _ => None,
        };
        Self {
            seat,
            driver,
            known: HashMap::new(),
            observed: HashSet::new(),
            mode,
            alive,
            control: None,
            #[cfg(windows)]
            read_view: None,
            #[cfg(unix)]
            text_view: None,
            #[cfg(target_os = "linux")]
            managed_seat: None,
            #[cfg(target_os = "linux")]
            nested,
            #[cfg(target_os = "linux")]
            original_gnome: None,
            #[cfg(target_os = "macos")]
            mac_reconnect: false,
            #[cfg(target_os = "macos")]
            resume_ms: 12000,
        }
    }

    #[cfg(target_os = "linux")]
    pub fn watch_seat(
        mut self,
        lease: &crate::linux_seat::ManagedSeat,
    ) -> Result<Self, &'static str> {
        self.managed_seat = Some(lease.monitor()?);
        self.check_lease()?;
        Ok(self)
    }

    #[cfg(target_os = "linux")]
    pub fn check_lease(&self) -> Result<(), &'static str> {
        self.managed_seat
            .as_ref()
            .map_or(Ok(()), |lease| lease.check())
    }

    #[cfg(target_os = "linux")]
    pub fn with_original_gnome(
        mut self,
        helper: Option<crate::linux_wayland::OriginalGnome>,
    ) -> Self {
        self.original_gnome = helper;
        self
    }

    fn observe_window(
        &mut self,
        request: Value,
        pid: u32,
        window: u64,
    ) -> Result<Value, &'static str> {
        #[cfg(target_os = "linux")]
        let recover = request["include_screenshot"] == true;
        let result = self.driver.observe("get_window_state", request)?;
        if result["pid"] != pid || result["window_id"] != window {
            return Err("window_changed");
        }
        #[cfg(target_os = "linux")]
        let result = {
            let mut result = result;
            if let Some(nested) = self.nested.as_ref().filter(|_| recover) {
                nested.recover_frame(&mut self.driver, &mut result, pid, window);
            }
            result
        };
        Ok(result)
    }

    fn register(&mut self, row: &Window) -> Result<String, &'static str> {
        if row.ambiguous {
            return Err("window_identity_ambiguous");
        }
        let snapshot = self.seat.window(row.pid, row.window_id)?;
        if snapshot.owner != 0
            && !self.known.values().any(|old| {
                old.window.pid == row.pid
                    && old.window.window_id == snapshot.owner
                    && old.identity.birth == snapshot.birth
                    && self
                        .seat
                        .window(old.window.pid, old.window.window_id)
                        .is_ok_and(|owner| same(owner, old.identity))
            })
        {
            return Err("modal_owner_unverified");
        }
        for (id, old) in &self.known {
            if old.window.window_id == row.window_id
                && old.window.pid == row.pid
                && same(snapshot, old.identity)
            {
                return Ok(id.clone());
            }
        }
        let process_scoped = self.process_scoped_windows();
        self.known.retain(|_, old| {
            old.window.window_id != row.window_id || process_scoped && old.window.pid != row.pid
        });
        if self.known.len() >= MAX_WINDOWS {
            return Err("window_limit");
        }
        let id = nonce("w")?;
        self.known.insert(
            id.clone(),
            KnownWindow {
                #[cfg(unix)]
                closed_on_registration: None,
                window: row.clone(),
                identity: snapshot,
            },
        );
        Ok(id)
    }

    #[cfg(target_os = "macos")]
    pub fn allow_mac_reconnect(mut self, allowed: bool, timeout: u64) -> Self {
        self.resume_ms = timeout;
        self.mac_reconnect = allowed;
        self
    }

    #[cfg(target_os = "macos")]
    fn resume_mac(&mut self, input: &Inspect, no_resume: bool) -> Result<bool, &'static str> {
        if !self.mac_reconnect || !self.seat.interrupted_by_lock() {
            return Ok(false);
        }
        if no_resume
            || input.request_control
            || input.window.trim().is_empty()
            || recognized_id(&input.window)
        {
            return Err("fresh_selector_required");
        }
        self.mac_reconnect = false;
        if !self.driver.close() {
            return Err("driver_stop_unconfirmed");
        }
        let instance = self.seat.instance().to_owned();
        let seat = Seat::wait_for_login(&self.alive, Some(&instance), None, Some(self.resume_ms))?;
        let driver = Driver::open_mac(&crate::driver_path()?, &seat, &self.alive)?;
        if !seat.current() {
            return Err("desktop_session_changed");
        }
        self.seat = seat;
        self.driver = driver;
        self.known.clear();
        self.observed.clear();
        self.mac_reconnect = true;
        Ok(true)
    }

    pub fn invalidate_control(&mut self) {
        self.control = None;
        #[cfg(windows)]
        {
            self.read_view = None;
        }
        #[cfg(unix)]
        {
            self.text_view = None;
        }
    }

    fn checked_window(&self, view: &ControlView) -> Result<WindowIdentity, &'static str> {
        if !self.alive.load(Ordering::Acquire) {
            return Err("binding_changed");
        }
        let current = self.seat.window(view.window.pid, view.window.window_id)?;
        if !same(current, view.identity)
            || current.rectangle != view.identity.rectangle
            || current.dpi != view.identity.dpi
        {
            return Err("window_changed");
        }
        Ok(current)
    }

    pub fn document_view(&self, id: &str) -> Result<DocumentWindow, &'static str> {
        let view = self
            .control
            .as_ref()
            .filter(|view| view.id == id)
            .ok_or("inspect_first")?;
        self.checked_window(view)?;
        Ok(DocumentWindow {
            id: view.window_id.clone(),
            window: view.window.clone(),
            identity: view.identity,
            #[cfg(windows)]
            documents: view.documents.clone(),
        })
    }

    pub fn active(&self) -> bool {
        #[cfg(target_os = "linux")]
        if self.check_lease().is_err() {
            return false;
        }
        self.alive.load(Ordering::Acquire)
    }

    pub fn session_current(&self) -> bool {
        self.alive.load(Ordering::Acquire) && self.seat.current() && self.active()
    }

    fn window_roster(&mut self) -> Result<Vec<Window>, &'static str> {
        if !self.session_current() {
            return Err("desktop_session_changed");
        }
        let listed = self.driver.observe("list_windows", json!({}))?;
        checked_window_roster(listed, self.process_scoped_windows())
    }

    fn process_scoped_windows(&self) -> bool {
        #[cfg(target_os = "linux")]
        {
            self.seat
                .driver_environment()
                .and_then(|env| env.get("XDG_SESSION_TYPE"))
                .is_some_and(|kind| kind == "wayland")
        }
        #[cfg(not(target_os = "linux"))]
        false
    }

    // X11's process identity alone has no window rectangle. Bind controls
    // to Cua's desktop-space bounds and compare the fresh capture separately
    // from its window-relative pixels. Wayland has its own placement checks.
    #[cfg(target_os = "linux")]
    fn check_x11_bounds(&self, window: &Window, bounds: &Value) -> Result<(), &'static str> {
        if !self.process_scoped_windows() {
            let expected = window_bounds(&window.bounds).ok_or("window_changed")?;
            if window_bounds(bounds) != Some(expected) {
                return Err("window_changed");
            }
        }
        Ok(())
    }

    pub fn saved_subject(&mut self, window: &DocumentWindow) -> Result<Subject, &'static str> {
        let pid = window.window.pid;
        let id = window.window.window_id;
        let check = |desktop: &Self| {
            desktop.session_current()
                && desktop
                    .seat
                    .window(pid, id)
                    .is_ok_and(|current| same(current, window.identity))
        };
        if !check(self) {
            return Err("window_changed");
        }
        #[cfg(windows)]
        if window.documents.can_close_selected() {
            let state = self.observe_window(
                json!({"pid":pid,"window_id":id,"tree_format":"both",
                "include_accessibility_tree":true,"include_screenshot":false,"timeout_ms":6500}),
                pid,
                id,
            )?;
            let after = Documents::read(&state);
            let index = window.documents.selected.ok_or("document_changed")?;
            if !after.can_close_selected()
                || after.selected != Some(index)
                || after.names.len() != window.documents.names.len()
                || after
                    .names
                    .iter()
                    .zip(&window.documents.names)
                    .enumerate()
                    .any(|(i, (now, old))| i != index && now != old)
                || !check(self)
            {
                return Err("document_changed");
            }
            return Ok(Subject::new(
                pid,
                window.identity.birth,
                id,
                Some((index, &after.names[index])),
            ));
        }
        #[cfg(windows)]
        if window.documents.names.len() > 1 {
            return Err("document_changed");
        }
        Ok(window.subject())
    }

    fn read_control(&mut self, view: &ControlView, image: bool) -> Result<Value, &'static str> {
        let mut args = json!({
            "pid":view.window.pid,"window_id":view.window.window_id,"tree_format":"both",
            "include_accessibility_tree":true,"include_screenshot":image,"timeout_ms":6500
        });
        if image {
            args["max_image_dimension"] = json!(0);
        }
        self.observe_window(args, view.window.pid, view.window.window_id)
    }

    fn read_before_dispatch(
        &mut self,
        view: &ControlView,
        image: bool,
    ) -> Result<Value, &'static str> {
        let state = self.read_control(view, image)?;
        if state["window_title"]
            .as_str()
            .is_some_and(|title| title != view.window.title)
        {
            return Err("window_changed");
        }
        #[cfg(target_os = "linux")]
        if image || state.get("window_bounds").is_some() {
            self.check_x11_bounds(&view.window, &state["window_bounds"])?;
        }
        // Semantic and keyboard reads do not request a screenshot. Compare
        // scale when Cua supplies it, without requiring pixels for these reads.
        #[cfg(target_os = "linux")]
        if !image
            && view
                .x11_scale
                .zip(state["screenshot_scale"].as_f64())
                .is_some_and(|(previous, current)| previous != current)
        {
            return Err("window_changed");
        }
        #[cfg(windows)]
        view.documents.check(&state)?;
        Ok(state)
    }

    fn checked_focus(&mut self, view: &ControlView) -> Result<bool, &'static str> {
        #[cfg(target_os = "macos")]
        {
            self.checked_window(view)?;
            let focused = self
                .driver
                .mac_focused(view.window.pid, view.window.window_id)?;
            self.checked_window(view)?;
            Ok(focused)
        }
        #[cfg(target_os = "linux")]
        if let Some(nested) = &self.nested {
            self.checked_window(view)?;
            return nested.focused(&mut self.driver, view.window.pid, view.window.window_id);
        }
        #[cfg(target_os = "linux")]
        if self.original_gnome.is_some() {
            self.checked_window(view)?;
            self.target_roster(&view.window)?;
            if let (Seat::Original(seat), Some(gnome)) = (&self.seat, &self.original_gnome) {
                let focused = gnome.focused(seat, view.window.pid, view.window.window_id)?;
                self.checked_window(view)?;
                return Ok(focused);
            }
        }
        #[cfg(not(target_os = "macos"))]
        self.checked_window(view).map(|window| window.focused)
    }

    pub fn close(&mut self) -> bool {
        self.invalidate_control();
        self.known.clear();
        let closed = self.driver.close();
        #[cfg(target_os = "linux")]
        let closed = self
            .nested
            .as_mut()
            .is_none_or(crate::linux_wayland::Nested::close)
            && closed;
        closed
    }
}

fn checked_window_roster(
    mut listed: Value,
    process_scoped: bool,
) -> Result<Vec<Window>, &'static str> {
    let mut rows: Vec<Window> =
        serde_json::from_value(listed["windows"].take()).map_err(|_| "window_list_unavailable")?;
    if listed["truncated"] == true || rows.iter().any(|row| row.pid == 0 || row.window_id == 0) {
        return Err("window_list_unavailable");
    }
    if process_scoped {
        let mut addresses = HashSet::new();
        let mut duplicates = HashSet::new();
        for address in rows.iter().map(|row| (row.pid, row.window_id)) {
            if !addresses.insert(address) {
                duplicates.insert(address);
            }
        }
        for row in &mut rows {
            row.ambiguous = duplicates.contains(&(row.pid, row.window_id));
        }
    } else if rows
        .iter()
        .map(|row| row.window_id)
        .collect::<HashSet<_>>()
        .len()
        != rows.len()
    {
        return Err("window_list_unavailable");
    }
    Ok(rows)
}

fn controls(
    state: &Value,
    query: &str,
    offset: usize,
    supports_set: bool,
    supports_click: bool,
    supports_type: bool,
) -> Result<Controls, &'static str> {
    let normalized = normalize(query);
    let mut result = Vec::new();
    let mut references = HashMap::new();
    let mut seen = 0usize;
    for element in elements(state) {
        let Some(role) = element["role"].as_str() else {
            continue;
        };
        let normalized_role = normalize(role);
        if !public_element(element, &normalized_role) {
            continue;
        }
        let name = element_label(element);
        let value = visible_value(element);
        if !normalized.is_empty()
            && ![Some(name), Some(role), value.and_then(Value::as_str)]
                .into_iter()
                .flatten()
                .any(|part| normalize(part).contains(&normalized))
        {
            continue;
        }
        seen += 1;
        if seen <= offset {
            continue;
        }
        if result.len() == PAGE_SIZE {
            return Ok(Controls {
                values: result,
                next: Some(offset + PAGE_SIZE),
                references,
            });
        }
        let id = nonce("r")?;
        let mut control = json!({
            "id":id,"name":name.chars().take(512).collect::<String>(),
            "role":role.chars().take(64).collect::<String>(),"enabled":element["enabled"] != false,
            "actions":[],"valueTruncated":element["value_truncated"] == true
        });
        for property in ["selected", "checked"] {
            if element[property].is_boolean() {
                control[property] = element[property].clone();
            }
        }
        if let Some(value) = value {
            control["value"] = match value.as_str() {
                Some(text) => {
                    control["valueTruncated"] = json!(text.chars().count() > 2048);
                    json!(text.chars().take(2048).collect::<String>())
                }
                None => value.clone(),
            };
        }
        if (supports_set || supports_click || supports_type || value.is_some())
            && addressable_element(state, element)
        {
            if let Some(identity) = Element::identity(element) {
                let actions: Vec<_> = [
                    Semantic::Set,
                    Semantic::Select,
                    Semantic::Invoke,
                    Semantic::Type,
                ]
                .into_iter()
                .filter(|action| {
                    action.available(
                        element,
                        if *action == Semantic::Type {
                            supports_type
                        } else {
                            supports_set
                        },
                        supports_click,
                    )
                })
                .collect();
                control["actions"] = json!(actions
                    .iter()
                    .map(|action| action.name())
                    .collect::<Vec<_>>());
                references.insert(
                    id,
                    Control {
                        element: identity,
                        actions,
                    },
                );
            }
        }
        result.push(control);
    }
    Ok(Controls {
        values: result,
        next: None,
        references,
    })
}

fn visible_value(element: &Value) -> Option<&Value> {
    let role = normalize(element["role"].as_str()?);
    if !public_element(element, &role)
        || element["value_truncated"] == true
        || role.contains("edit") && element["is_password"] != false && cfg!(windows)
    {
        return None;
    }
    element
        .get("value")
        .filter(|value| matches!(value, Value::String(_) | Value::Bool(_) | Value::Number(_)))
}

fn verified_insertion(previous: &str, current: &str, typed: &str) -> bool {
    if typed.is_empty() || previous.len().checked_add(typed.len()) != Some(current.len()) {
        return false;
    }
    // Valid insertion points have an unchanged prefix on the left and an
    // unchanged suffix on the right. Search that interval for the literal.
    let prefix = previous
        .bytes()
        .zip(current.bytes())
        .take_while(|(a, b)| a == b)
        .count();
    let suffix = previous
        .bytes()
        .rev()
        .zip(current.bytes().rev())
        .take_while(|(a, b)| a == b)
        .count();
    let earliest = previous.len() - suffix;
    let Some(start) = (earliest..=prefix).find(|index| current.is_char_boundary(*index)) else {
        return false;
    };
    current[start..]
        .find(typed)
        .is_some_and(|offset| start + offset <= prefix)
}

fn unknown(reason: &str, route: &str) -> Value {
    unconfirmed_effect(reason, route, "unknown")
}

#[cfg(unix)]
fn changed_controls(before: &Value, after: &Value) -> bool {
    if !complete(before)
        || !complete(after)
        || !before["elements"].is_array()
        || !after["elements"].is_array()
    {
        return false;
    }
    let projection = |state: &Value| {
        elements(state)
            .filter(|e| e["is_password"] != true && e["is_protected"] != true)
            .map(|e| {
                json!([
                    e["role"],
                    element_label(e),
                    e["value"],
                    e["selected"],
                    e["checked"],
                    e["enabled"]
                ])
            })
            .collect::<Vec<_>>()
    };
    projection(before) != projection(after)
}
#[cfg(unix)]
fn observed_change(route: &str) -> Value {
    json!({"status":"delivered","dispatch":"sent","effect":"observed_change","requiresVerification":true,
        "executor":"cua","source":"cua","route":route})
}

fn sent_unverified(reason: &str, route: &str) -> Value {
    unconfirmed_effect(reason, route, "sent")
}

fn unconfirmed_effect(reason: &str, route: &str, dispatch: &str) -> Value {
    json!({"status":"effect_unknown","dispatch":dispatch,"reason":reason,
        "executor":"cua","source":"cua","route":route})
}

fn verified(route: &str, mut evidence: Value) -> Value {
    evidence["status"] = json!("verified");
    evidence["dispatch"] = json!("sent");
    evidence["executor"] = json!("cua");
    evidence["source"] = json!("cua");
    evidence["route"] = json!(route);
    evidence
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn wayland_duplicate_addresses_do_not_hide_an_unrelated_window() {
        let listed = json!({"windows":[
            {"pid":51,"window_id":17,"title":"First reported window"},
            {"pid":51,"window_id":17,"title":"Second reported window"},
            {"pid":65,"window_id":17,"title":"Mousepad"}
        ]});
        assert!(checked_window_roster(listed.clone(), false).is_err());
        let windows = checked_window_roster(listed, true).unwrap();
        assert!(windows[0].ambiguous);
        assert!(windows[1].ambiguous);
        assert_eq!(windows[2].title, "Mousepad");
        assert!(!windows[2].ambiguous);
    }

    #[test]
    fn mac_positive_control_evidence_does_not_require_a_complete_tree() {
        let state = json!({"elements_complete":false,"snapshot_id":"s42","elements":[
            {"element_index":7,"element_token":"s42:7","role":"AXTextArea","value":"原文"}
        ]});
        assert!(!complete(&state));
        assert!(mac_addressable_element(&state, &state["elements"][0]));
        let mut stale = state.clone();
        stale["elements"][0]["element_token"] = json!("s41:7");
        assert!(!mac_addressable_element(&stale, &stale["elements"][0]));
        let mut duplicates = state.clone();
        duplicates["elements"]
            .as_array_mut()
            .unwrap()
            .push(state["elements"][0].clone());
        assert!(!mac_addressable_element(
            &duplicates,
            &duplicates["elements"][0]
        ));
        let mut time_limit = state;
        time_limit["truncated"] = json!(true);
        assert!(!mac_addressable_element(
            &time_limit,
            &time_limit["elements"][0]
        ));
        assert!(!public_element(
            &json!({"role":"AXTextField","subrole":"AXSecureTextField"}),
            "axtextfield"
        ));
    }

    #[test]
    fn an_editable_control_can_receive_a_value_when_cua_omits_the_old_value() {
        let field = json!({"element_index":1,"role":"Edit","label":"Note",
            "is_password":false,"actions":["set_value"],"element_token":"edit"});
        assert!(Semantic::Set.available(&field, true, false));
        assert!(!Semantic::Type.available(&field, true, false));
        assert!(visible_value(&field).is_none());
        let mut unspecified = field.clone();
        unspecified["actions"] = json!([]);
        assert!(!Semantic::Set.available(&unspecified, true, false));
        let mut typeable = field.clone();
        typeable["actions"] = json!(["type_text"]);
        assert!(Semantic::Type.available(&typeable, true, false));
        typeable["is_password"] = json!(true);
        assert!(!Semantic::Type.available(&typeable, true, false));
        let mut secret = field;
        secret["is_password"] = json!(true);
        assert!(!Semantic::Set.available(&secret, true, false));
    }

    #[test]
    fn typing_requires_exact_literal_insertion_even_with_repeated_text() {
        assert!(verified_insertion("ab", "a文字b", "文字"));
        assert!(verified_insertion("abba", "abababa", "aba"));
        assert!(!verified_insertion("ab", "文字", "文字"));
        assert!(!verified_insertion("ab", "a其他b", "文字"));
        assert!(!verified_insertion("ab", "ab", ""));
        assert!(Semantic::from_step(&json!({"op":"type"})) == Some(Semantic::Type));
    }

    #[test]
    fn control_view_offers_background_invocation_and_selection_for_supported_controls() {
        let state = json!({"elements":[
            {"element_index":1,"role":"button","label":"Apply","element_token":"apply"},
            {"element_index":2,"role":"list item","label":"Option B","selected":false,
                "actions":[{"name":"select"}],"element_token":"option"},
            {"element_index":3,"role":"button","label":"Disabled","enabled":false,"element_token":"disabled"},
            {"element_index":4,"role":"edit","label":"Secret","is_password":true,
                "actions":["invoke"],"element_token":"secret"}
        ]});
        let view = controls(&state, "", 0, true, true, false).unwrap();
        let actions: Vec<_> = view
            .values
            .iter()
            .map(|control| control["actions"].clone())
            .collect();
        assert_eq!(actions, [json!(["invoke"]), json!(["select"]), json!([])]);
    }

    #[test]
    fn keyboard_operation_accepts_one_platform_chord_and_refuses_sequences() {
        let one = json!({"op":"keys","keys":["Ctrl+S"]});
        let keys = KeyStroke::parse(&one, false).unwrap();
        assert_eq!(keys.keys, ["ctrl", "s"]);
        assert!(keys.save());
        for bad in [
            json!({"op":"keys","keys":["Ctrl+S","Enter"]}),
            json!({"op":"key","key":"Ctrl+Ctrl+S"}),
            json!({"op":"key","key":"Ctrl+S","pid":1}),
            json!({"op":"key","key":"Ctrl+Shift"}),
            json!({"op":"key","key":"Cmd+S"}),
        ] {
            assert!(KeyStroke::parse(&bad, false).is_err(), "{bad}");
        }
    }

    #[test]
    fn changing_only_the_selected_document_invalidates_the_view() {
        let mut observed = json!({"elements":[
            {"role":"tab item","label":"First","selected":true},
            {"role":"tab item","label":"Second","selected":false}
        ]});
        let docs = Documents::read(&observed);
        assert!(docs.check(&observed).is_ok());
        observed["elements"][0]["selected"] = json!(false);
        observed["elements"][1]["selected"] = json!(true);
        assert_eq!(docs.check(&observed), Err("document_changed"));
    }

    #[test]
    fn document_close_requires_a_unique_selected_tab_in_a_complete_snapshot() {
        let tabs = json!({"elements":[
            {"element_index":1,"role":"tab item","label":"Notes","selected":true},
            {"element_index":2,"role":"tab item","label":"Log","selected":false}
        ]});
        assert_eq!(
            Documents::read(&tabs).summary(),
            json!({
                "tabs":2,"selected":1,"complete":true,"canCloseSelected":true
            })
        );
        let mut duplicate = tabs.clone();
        duplicate["elements"][1]["label"] = json!("notes");
        assert!(!Documents::read(&duplicate).can_close_selected());
        let mut partial = tabs;
        partial["elements_complete"] = json!(false);
        assert!(!Documents::read(&partial).can_close_selected());
    }
}
