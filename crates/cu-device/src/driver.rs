use cu_core::frame::{read_frame, write_frame, REQUEST_LIMIT, RESPONSE_LIMIT};
use cu_core::protocol::{ASSISTANT_VERSION, CUA_VERSION};
use serde_json::{json, Value};
use std::collections::{BTreeMap, HashSet};
use std::io::BufReader;
use std::path::Path;
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::mpsc::{self, Receiver};
use std::thread;
use std::time::{Duration, Instant};

pub struct Driver {
    child: Child,
    input: Option<ChildStdin>,
    output: Receiver<Value>,
    sequence: u64,
    tools: HashSet<String>,
    #[cfg(target_os = "macos")]
    lease: Option<crate::mac_driver::Lease>,
}

pub enum Delivery {
    Sent,
    Refused(&'static str),
    Unknown,
}

impl Driver {
    #[cfg(not(target_os = "macos"))]
    pub fn open(
        executable: &Path,
        environment: Option<&BTreeMap<String, String>>,
    ) -> Result<Self, &'static str> {
        Self::start(executable, environment, &[])
    }

    #[cfg(target_os = "macos")]
    pub fn open_mac(
        executable: &Path,
        seat: &crate::mac::Seat,
        alive: &std::sync::atomic::AtomicBool,
    ) -> Result<Self, &'static str> {
        let lease = crate::mac_driver::Lease::start(executable, seat, alive)?;
        lease.permissions()?;
        Self::connect_mac(lease)
    }

    #[cfg(target_os = "macos")]
    pub fn connect_mac(lease: crate::mac_driver::Lease) -> Result<Self, &'static str> {
        let mut driver = Self::start(lease.cli(), None, &["--socket", lease.socket()?])?;
        driver.lease = Some(lease);
        Ok(driver)
    }

    fn start(
        executable: &Path,
        environment: Option<&BTreeMap<String, String>>,
        extra: &[&str],
    ) -> Result<Self, &'static str> {
        let mut command = Command::new(executable);
        if let Some(environment) = environment {
            command.env_clear().envs(environment);
        }
        command
            .args(["mcp", "--legacy-mcp"])
            .args(extra)
            .env("DO_NOT_TRACK", "1")
            .env("CUA_DRIVER_RS_TELEMETRY_ENABLED", "false")
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null());
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            command.creation_flags(0x08000000); // CREATE_NO_WINDOW
        }
        let mut child = command.spawn().map_err(|_| "driver_unavailable")?;
        let input = child.stdin.take();
        let Some(stdout) = child.stdout.take() else {
            let _ = child.kill();
            let _ = child.wait();
            return Err("driver_unavailable");
        };
        let (send, output) = mpsc::sync_channel(2);
        thread::spawn(move || {
            let mut reader = BufReader::new(stdout);
            let mut frame = Vec::new();
            while let Ok(true) = read_frame(&mut reader, &mut frame, RESPONSE_LIMIT) {
                let Ok(message) = serde_json::from_slice(&frame) else {
                    break;
                };
                if send.send(message).is_err() {
                    break;
                }
            }
        });
        let mut driver = Self {
            child,
            input,
            output,
            sequence: 0,
            tools: HashSet::new(),
            #[cfg(target_os = "macos")]
            lease: None,
        };
        let init = driver.rpc(
            "initialize",
            json!({
                "protocolVersion":"2025-03-26","capabilities":{},
                "clientInfo":{"name":"pi-coffee-computer-use","version":ASSISTANT_VERSION}
            }),
        )?;
        if init["serverInfo"]["name"] != "cua-driver"
            || init["serverInfo"]["version"] != CUA_VERSION
        {
            return Err("driver_version_mismatch");
        }
        driver.send(&json!({"jsonrpc":"2.0","method":"notifications/initialized"}))?;
        let list = driver.rpc("tools/list", json!({}))?;
        driver.tools = list["tools"]
            .as_array()
            .ok_or("incomplete_driver")?
            .iter()
            .filter_map(|tool| tool["name"].as_str().map(str::to_owned))
            .collect();
        if !["list_windows", "get_window_state"]
            .into_iter()
            .all(|name| driver.tools.contains(name))
        {
            return Err("incomplete_driver");
        }
        Ok(driver)
    }

    fn send(&mut self, message: &Value) -> Result<(), &'static str> {
        let input = self.input.as_mut().ok_or("driver_disconnected")?;
        write_frame(input, message, REQUEST_LIMIT).map_err(|_| "driver_disconnected")
    }

    fn rpc(&mut self, method: &str, params: Value) -> Result<Value, &'static str> {
        self.sequence += 1;
        let id = self.sequence;
        self.send(&json!({"jsonrpc":"2.0","id":id,"method":method,"params":params}))?;
        let limit = Instant::now() + Duration::from_millis(16_500);
        while let Some(left) = limit.checked_duration_since(Instant::now()) {
            let message = match self.output.recv_timeout(left) {
                Ok(message) => message,
                Err(mpsc::RecvTimeoutError::Disconnected) => return Err("driver_disconnected"),
                Err(mpsc::RecvTimeoutError::Timeout) => break,
            };
            if message.get("id").is_none() && message["method"].is_string() {
                continue;
            }
            if message["id"] != id {
                self.close();
                return Err("driver_reply_mismatch");
            }
            if message.get("error").is_some() {
                return Err("driver_rpc_error");
            }
            return message.get("result").cloned().ok_or("invalid_driver_reply");
        }
        self.close();
        Err("driver_timeout")
    }

    pub fn observe(&mut self, name: &str, arguments: Value) -> Result<Value, &'static str> {
        if !matches!(name, "list_windows" | "get_window_state") {
            return Err("unsupported_tool");
        }
        #[cfg(target_os = "macos")]
        let mut arguments = arguments;
        #[cfg(target_os = "macos")]
        let image_denied = {
            let screen = self
                .lease
                .as_ref()
                .ok_or("mac_daemon_unavailable")?
                .permissions()?;
            if name == "list_windows" {
                arguments["on_screen_only"] = json!(true);
            }
            let wants_image = name == "get_window_state" && arguments["include_screenshot"] == true;
            if wants_image {
                arguments["include_screenshot"] = json!(screen);
                if screen {
                    arguments["screenshot_format"] = json!("png");
                }
            }
            wants_image && !screen
        };
        let result = self.call(name, arguments)?;
        if result["error"] == true || result["code"].is_string() {
            return Err("driver_observation_failed");
        }
        #[cfg(target_os = "macos")]
        let result = {
            let mut result = result;
            if let Some(windows) = result["windows"].as_array_mut() {
                windows.retain(|row| {
                    row["kind"] != "window_sharing_indicator"
                        && row["is_on_screen"] == true
                        && row["on_current_space"] != false
                        && row["layer"] == 0
                });
            }
            if name == "get_window_state"
                && (image_denied
                    || result["screenshot_frame_valid"] != true
                    || result["on_current_space"] == false)
            {
                if let Some(row) = result.as_object_mut() {
                    row.remove("image");
                    row.remove("capture_id");
                }
                if image_denied {
                    result["screenshot_error"] = json!({"code":"mac_screen_recording_required"});
                }
            }
            result
        };
        Ok(result)
    }

    pub fn supports_set(&self) -> bool {
        self.tools.contains("set_value")
    }

    pub fn supports_click(&self) -> bool {
        self.tools.contains("click")
    }

    pub fn supports_scroll(&self) -> bool {
        cfg!(windows) && self.tools.contains("scroll")
    }

    pub fn supports_key(&self, chord: bool) -> bool {
        self.tools
            .contains(if chord { "hotkey" } else { "press_key" })
    }

    pub fn supports_type(&self) -> bool {
        self.tools.contains("type_text")
    }

    pub fn supports_activate(&self) -> bool {
        self.tools.contains("bring_to_front")
            && (!cfg!(target_os = "macos") || self.tools.contains("list_apps"))
    }

    #[cfg(target_os = "macos")]
    pub fn supports_drag(&self) -> bool {
        self.tools.contains("drag") && self.tools.contains("list_apps")
    }

    #[cfg(windows)]
    pub fn supports_drag(&self) -> bool {
        self.tools.contains("drag")
    }

    #[cfg(target_os = "macos")]
    pub fn mac_focused(&mut self, pid: u32, window: u64) -> Result<bool, &'static str> {
        self.lease
            .as_ref()
            .ok_or("mac_daemon_unavailable")?
            .permissions()?;
        let apps = self.call("list_apps", json!({}))?;
        let active: Vec<_> = apps["apps"]
            .as_array()
            .ok_or("focus_unavailable")?
            .iter()
            .filter(|app| app["active"] == true)
            .collect();
        if apps["error"] == true
            || apps["truncated"] == true
            || active.len() != 1
            || active[0]["pid"] != pid
        {
            return Ok(false);
        }
        let rows = self.observe("list_windows", json!({}))?;
        let windows = rows["windows"].as_array().ok_or("focus_unavailable")?;
        let mut highest = None;
        let mut unique = false;
        for row in windows {
            let key = row["z_index"].as_u64().ok_or("focus_unavailable")?;
            match highest {
                Some((previous, _)) if key < previous => {}
                Some((previous, _)) if key == previous => unique = false,
                _ => {
                    highest = Some((key, row));
                    unique = true;
                }
            }
        }
        Ok(rows["truncated"] != true
            && unique
            && highest.is_some_and(|(_, row)| row["pid"] == pid && row["window_id"] == window))
    }

    #[cfg(any(target_os = "macos", windows))]
    pub fn drag(&mut self, pid: u32, window: u64, points: crate::picture::DragPoints) -> Delivery {
        let args = json!({
            "pid":pid,"window_id":window,"from_x":points.from.0,"from_y":points.from.1,
            "to_x":points.to.0,"to_y":points.to.1,"duration_ms":points.duration_ms,"delivery_mode":"foreground"
        });
        #[cfg(target_os = "macos")]
        let args = {
            let mut args = args;
            args["scope"] = json!("window");
            args
        };
        self.mutate("drag", "foreground", args)
    }

    pub fn set_value(&mut self, pid: u32, element: &str, value: &str) -> Delivery {
        let mut arguments = json!({"pid":pid,"element_token":element,"value":value});
        if !cfg!(target_os = "macos") {
            arguments["delivery_mode"] = json!("background");
        }
        self.mutate("set_value", "background", arguments)
    }

    pub fn invoke(&mut self, pid: u32, element: &str) -> Delivery {
        self.mutate(
            "click",
            "background",
            json!({
                "pid":pid,"element_token":element,"delivery_mode":"background"
            }),
        )
    }

    pub fn type_text(&mut self, pid: u32, element: &str, text: &str) -> Delivery {
        let arguments =
            json!({"pid":pid,"element_token":element,"text":text,"delivery_mode":"foreground"});
        #[cfg(any(windows, target_os = "macos"))]
        let arguments = {
            let mut arguments = arguments;
            arguments["literal"] = json!(true);
            arguments
        };
        self.mutate("type_text", "foreground", arguments)
    }

    pub fn key(&mut self, pid: u32, window: u64, keys: &[String]) -> Delivery {
        let mut args = json!({"pid":pid,"window_id":window,"delivery_mode":"foreground"});
        let name = match keys {
            [key] => {
                args["key"] = json!(key);
                "press_key"
            }
            _ => {
                args["keys"] = json!(keys);
                "hotkey"
            }
        };
        self.mutate(name, "foreground", args)
    }

    pub fn activate(&mut self, pid: u32, window: u64) -> Delivery {
        let args = json!({"pid":pid,"window_id":window});
        #[cfg(target_os = "macos")]
        {
            self.call("bring_to_front", args)
                .map_or(Delivery::Unknown, |reply| {
                    mac_activation(&reply, pid, window)
                })
        }
        #[cfg(not(target_os = "macos"))]
        self.mutate("bring_to_front", "foreground", args)
    }

    #[cfg(target_os = "macos")]
    pub fn mac_window_closed(&mut self, pid: u32, window: u64) -> bool {
        // Check the original address directly. A live process can withdraw a
        // window from WindowServer when it is hidden, so require exit as well.
        if self
            .lease
            .as_ref()
            .is_none_or(|lease| lease.permissions().is_err())
        {
            return false;
        }
        self.call(
            "get_window_state",
            json!({"pid":pid,"window_id":window,"include_screenshot":false,
                "include_accessibility_tree":true,"max_elements":1,"timeout_ms":1000}),
        )
        .is_ok_and(|reply| mac_missing_window(&reply, pid, window))
    }

    pub fn click(
        &mut self,
        pid: u32,
        window: u64,
        capture: &str,
        point: (u32, u32),
        count: u8,
    ) -> Delivery {
        self.mutate(
            "click",
            "foreground",
            json!({
                "pid":pid,"window_id":window,"capture_id":capture,"x":point.0,"y":point.1,"count":count,
                "delivery_mode":"foreground"
            }),
        )
    }

    #[cfg(windows)]
    pub fn scroll(
        &mut self,
        pid: u32,
        window: u64,
        input: crate::picture::ScrollInput,
    ) -> Delivery {
        self.mutate(
            "scroll",
            "foreground",
            json!({
                "pid":pid,"window_id":window,"x":input.point.0,"y":input.point.1,
                "direction":input.direction,"amount":input.amount,"delivery_mode":"foreground"
            }),
        )
    }

    fn mutate(&mut self, name: &str, mode: &str, arguments: Value) -> Delivery {
        #[cfg(windows)]
        let foreground_pixel_click =
            name == "click" && mode == "foreground" && arguments["capture_id"].is_string();
        let Ok(reply) = self.call(name, arguments) else {
            return Delivery::Unknown;
        };
        #[cfg(windows)]
        if foreground_pixel_click && windows_pixel_click_sent(&reply) {
            return Delivery::Sent;
        }
        if reply["status"] == "effect_unknown"
            || reply["dispatch"] == "unknown"
            || reply["delivery_mode"]
                .as_str()
                .is_some_and(|actual| actual != mode)
        {
            return Delivery::Unknown;
        }
        let refused = (reply["committed"] == false || reply["committed"] == "not_committed")
            && matches!(reply["effect"].as_str(), Some("none" | "refused"));
        let unsupported = [
            "background_unavailable",
            "background_occluded",
            "background_uipi_blocked",
        ]
        .into_iter()
        .find(|code| mode == "background" && reply["code"] == *code);
        // Cua can omit committed on an explicit background refusal.
        let blocked = unsupported.is_some()
            && reply["effect"] == "refused"
            && reply.get("committed").is_none();
        if (refused || blocked) && reply["dispatch"] != "sent" {
            Delivery::Refused(if reply["code"] == "stale_element" {
                "stale_element"
            } else {
                unsupported.unwrap_or("not_actionable")
            })
        } else if reply["error"] == true
            || reply["code"].is_string()
            || reply["committed"] == false
            || reply["committed"] == "not_committed"
            || reply["committed"] == "unproven" && reply["effect"] != "confirmed"
            || reply["dispatch"] == "not_sent"
            || matches!(reply["effect"].as_str(), Some("refused" | "unverifiable"))
        {
            Delivery::Unknown
        } else {
            Delivery::Sent
        }
    }

    fn call(&mut self, name: &str, arguments: Value) -> Result<Value, &'static str> {
        if !self.tools.contains(name) {
            return Err("unsupported_tool");
        }
        let response = self.rpc("tools/call", json!({"name":name,"arguments":arguments}))?;
        let contents = response["content"].as_array();
        let structured = response.get("structuredContent").cloned();
        let text = contents.and_then(|list| list.iter().find(|v| v["type"] == "text"));
        let mut result =
            match structured.or_else(|| serde_json::from_str(text?["text"].as_str()?).ok()) {
                Some(data) => data,
                None if response.is_object() && contents.is_none() => response.clone(),
                _ => return Err("invalid_driver_reply"),
            };
        if !result.is_object() {
            return Err("invalid_driver_reply");
        }
        if response["isError"] == true {
            result["error"] = json!(true);
        }
        if let Some(image) = contents.and_then(|list| {
            list.iter().find(|v| {
                v["type"] == "image"
                    && matches!(v["mimeType"].as_str(), Some("image/png" | "image/jpeg"))
                    && v["data"].is_string()
            })
        }) {
            result["image"] = json!({"mimeType":image["mimeType"],"data":image["data"]});
        }
        Ok(result)
    }

    pub fn close(&mut self) -> bool {
        let channel = self.close_channel();
        #[cfg(target_os = "macos")]
        return self
            .lease
            .as_mut()
            .is_none_or(crate::mac_driver::Lease::close)
            && channel;
        #[cfg(not(target_os = "macos"))]
        channel
    }

    fn close_channel(&mut self) -> bool {
        self.input.take();
        let limit = Instant::now() + Duration::from_millis(1900);
        while Instant::now() < limit {
            match self.child.try_wait() {
                Ok(Some(_)) => return true,
                Err(_) => return false,
                Ok(None) => thread::sleep(Duration::from_millis(20)),
            }
        }
        self.child.kill().is_ok() && self.child.wait().is_ok()
    }
}

#[cfg(any(windows, test))]
fn windows_pixel_click_sent(reply: &Value) -> bool {
    // In Cua's legacy Windows protocol this shape acknowledges SendInput.
    // The application effect still requires a fresh read of the same crop.
    reply["path"] == "pixel"
        && reply["verified"] == false
        && reply["effect"] == "unverifiable"
        && reply["error"] != true
        && reply.get("code").is_none()
        && reply.get("status").is_none_or(|status| status == "ok")
        && reply
            .get("dispatch")
            .is_none_or(|dispatch| dispatch == "sent")
        && reply
            .get("delivery_mode")
            .is_none_or(|mode| mode == "foreground")
        && reply
            .get("committed")
            .is_none_or(|committed| committed == true || committed == "committed")
}

impl Drop for Driver {
    fn drop(&mut self) {
        self.close();
    }
}

#[cfg(any(target_os = "macos", test))]
fn mac_activation(reply: &Value, pid: u32, window: u64) -> Delivery {
    let exact = &reply["exact_window_effect"];
    let observed = &reply["observed"];
    if reply["pid"] == pid
        && reply["window_id"] == window
        && reply["error"] != true
        && reply["status"] == "activated"
        && reply["code"] == "bring_to_front_exact_window_verified"
        && reply["activated"] == true
        && reply["process_activated"] == true
        && exact["verified"] == true
        && exact["focused"] == true
        && exact["target_visible_ordinary"] == true
        && exact["front_in_process_on_display"] == true
        && observed["frontmost_pid"] == pid
        && observed["focused_window_id"] == window
        && observed["process_front_window_on_display"] == window
    {
        return Delivery::Sent;
    }
    if reply["pid"] == pid
        && reply["window_id"] == window
        && reply["error"] == true
        && reply["activated"] == false
        && reply["request_accepted"] == false
        && matches!(
            reply["code"].as_str(),
            Some(
                "bring_to_front_window_not_found"
                    | "bring_to_front_window_pid_mismatch"
                    | "bring_to_front_window_not_ordinary"
            )
        )
    {
        return Delivery::Refused("not_actionable");
    }
    Delivery::Unknown
}

#[cfg(any(target_os = "macos", test))]
fn mac_missing_window(reply: &Value, pid: u32, window: u64) -> bool {
    reply["error"] == true
        && reply["code"] == "window_id_not_found"
        && reply["pid"] == pid
        && reply["window_id"] == window
        && reply["stale_pid_alive"] == false
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn windows_pixel_click_acknowledges_dispatch_without_claiming_the_effect() {
        let reply = json!({"path":"pixel","verified":false,"effect":"unverifiable"});
        assert!(windows_pixel_click_sent(&reply));
        for (key, value) in [
            ("path", json!("post_message")),
            ("error", json!(true)),
            ("code", json!("input_blocked")),
            ("status", json!("effect_unknown")),
            ("dispatch", json!("not_sent")),
            ("dispatch", json!("unknown")),
            ("delivery_mode", json!("background")),
            ("committed", json!("unproven")),
        ] {
            let mut unconfirmed = reply.clone();
            unconfirmed[key] = value;
            assert!(!windows_pixel_click_sent(&unconfirmed), "{key}");
        }
    }

    #[test]
    fn mac_activation_separates_verified_focus_from_acknowledgement_and_refusal() {
        let exact = json!({
            "pid":42,"window_id":71,"code":"bring_to_front_exact_window_verified",
            "status":"activated","activated":true,"process_activated":true,
            "request_accepted":false,
            "exact_window_effect":{"verified":true,"focused":true,"target_visible_ordinary":true,
                "front_in_process_on_display":true,"frontmost_ordinary":false},
            "observed":{"frontmost_pid":42,"focused_window_id":71,
                "process_front_window_on_display":71}
        });
        assert!(matches!(mac_activation(&exact, 42, 71), Delivery::Sent));
        assert!(matches!(mac_activation(&exact, 42, 72), Delivery::Unknown));

        let mut partial = exact.clone();
        partial["status"] = json!("partial");
        partial["activated"] = json!(false);
        partial["request_accepted"] = json!(true);
        assert!(matches!(
            mac_activation(&partial, 42, 71),
            Delivery::Unknown
        ));

        let mut refused = json!({
            "error":true,"pid":42,"window_id":71,"code":"bring_to_front_window_not_found",
            "activated":false,"request_accepted":false
        });
        assert!(matches!(
            mac_activation(&refused, 42, 71),
            Delivery::Refused(_)
        ));
        refused["code"] = json!("bring_to_front_exact_window_unverified");
        assert!(matches!(
            mac_activation(&refused, 42, 71),
            Delivery::Unknown
        ));
    }

    #[test]
    fn mac_closure_needs_the_original_window_and_process_to_be_gone() {
        let absent = json!({
            "error":true,"code":"window_id_not_found","pid":42,"window_id":71,"stale_pid_alive":false
        });
        assert!(mac_missing_window(&absent, 42, 71));
        assert!(!mac_missing_window(&absent, 42, 72));
        for code in [
            "window_owner_pid_mismatch",
            "screen_locked",
            "app_unresponsive",
        ] {
            let mut other = absent.clone();
            other["code"] = json!(code);
            assert!(!mac_missing_window(&other, 42, 71));
        }
        let mut live = absent;
        live["stale_pid_alive"] = json!(true);
        assert!(!mac_missing_window(&live, 42, 71));
        let offscreen = json!({"pid":42,"window_id":71,"on_current_space":false});
        assert!(!mac_missing_window(&offscreen, 42, 71));
    }
}
