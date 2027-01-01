//! Window selection, fresh control references and local capture.
use super::*;

impl Desktop {
    pub fn inspect(&mut self, args: Value) -> Result<Value, &'static str> {
        self.invalidate_control();
        #[cfg(target_os = "macos")]
        let (input, reconnected) = {
            let mut args = args;
            let no_resume = args
                .as_object_mut()
                .and_then(|fields| fields.remove("_noResume"))
                == Some(Value::Bool(true));
            let input: Inspect = serde_json::from_value(args).map_err(|_| "invalid_inspect")?;
            let reconnected = self.resume_mac(&input, no_resume)?;
            (input, reconnected)
        };
        #[cfg(not(target_os = "macos"))]
        let input: Inspect = serde_json::from_value(args).map_err(|_| "invalid_inspect")?;
        if input.request_control && self.mode == Mode::View {
            return Err("view_only");
        }
        if input.request_control && !self.observed.contains(&input.window) {
            return Err("inspect_first");
        }
        if input
            .region
            .as_ref()
            .is_some_and(|region| !region.valid(32768, 32768))
        {
            return Err("invalid_region");
        }
        let query = normalize(&input.window);
        if query.is_empty() || input.window.encode_utf16().count() > 512 {
            return Err("window_required");
        }
        if !self.seat.current() {
            return Err("desktop_session_changed");
        }
        let rows = self.window_roster()?;
        self.known.retain(|_, old| {
            rows.iter()
                .any(|row| row.pid == old.window.pid && row.window_id == old.window.window_id)
        });
        let (id, row) = if let Some(old) = self.known.get(&input.window) {
            let matching = rows
                .iter()
                .find(|row| row.pid == old.window.pid && row.window_id == old.window.window_id)
                .ok_or("window_changed")?;
            (input.window, matching)
        } else {
            if recognized_id(&input.window) {
                return Err("stale_window");
            }
            let best = rows
                .iter()
                .map(|row| rank(row, &query))
                .max()
                .filter(|value| *value > 0)
                .ok_or("window_not_found")?;
            let choices: Vec<_> = rows
                .iter()
                .filter(|row| rank(row, &query) == best)
                .collect();
            if choices.iter().any(|row| row.ambiguous) {
                return Err("window_identity_ambiguous");
            }
            if choices.len() > 1 {
                let mut windows = Vec::new();
                for row in choices.iter().take(24) {
                    let id = self.register(row)?;
                    windows.push(json!({"id":id,"title":row.title,"app":row.app_name}));
                }
                return Ok(json!({
                    "status":"refused","dispatch":"not_sent","reason":"ambiguous_window",
                    "windows":windows,"windowCount":choices.len(),"truncated":windows.len() < choices.len(),
                    "resolution":{"mode":"read_only","by":"window_id","state":"multiple","count":choices.len()}
                }));
            }
            (self.register(choices[0])?, choices[0])
        };
        if row.ambiguous {
            return Err("window_identity_ambiguous");
        }
        let before = self.seat.window(row.pid, row.window_id)?;
        if !same(before, self.known[&id].identity) {
            self.known.remove(&id);
            return Err("window_changed");
        }
        let image_requested = input.image || input.region.is_some();
        let mut request = json!({
            "pid":row.pid,"window_id":row.window_id,"tree_format":"both","include_accessibility_tree":true,
            "include_screenshot":image_requested,"timeout_ms":6500
        });
        if image_requested {
            request["max_image_dimension"] = json!(0);
        }
        let state = self.observe_window(request, row.pid, row.window_id)?;
        if self.process_scoped_windows() {
            self.target_roster(row)?;
        }
        let after = self.seat.window(row.pid, row.window_id)?;
        if !same(before, after) || before.rectangle != after.rectangle || before.dpi != after.dpi {
            self.known.remove(&id);
            return Err("window_changed");
        }
        let view = nonce("v")?;
        let control = input.request_control;
        #[cfg(target_os = "linux")]
        if control && !self.process_scoped_windows() {
            let bounds = if image_requested {
                &state["window_bounds"]
            } else {
                state.get("window_bounds").unwrap_or(&row.bounds)
            };
            self.check_x11_bounds(row, bounds)?;
        }
        let text_available = self.driver.supports_type();
        let keyboard_available =
            self.driver.supports_key(false) || self.driver.supports_key(true) || text_available;
        let activation_available = self.driver.supports_activate();
        #[cfg(target_os = "linux")]
        let activation_available = activation_available
            && match &self.seat {
                Seat::Original(seat) => {
                    self.original_gnome.is_some()
                        || seat
                            .driver_environment()
                            .and_then(|env| env.get("XDG_SESSION_TYPE"))
                            .is_some_and(|kind| kind == "x11")
                }
                Seat::Virtual(seat) => {
                    !seat.desktop().wayland()
                        || self
                            .nested
                            .as_ref()
                            .is_some_and(|nested| nested.can_click(row.window_id))
                }
            };
        let controls = controls(
            &state,
            &input.query,
            input.offset,
            control && self.driver.supports_set(),
            control && self.driver.supports_click(),
            control
                && self.mode == Mode::Control
                && text_available
                && (!cfg!(windows) || after.focused),
        )?;
        #[cfg(target_os = "macos")]
        let mac_frame = window_bounds(&row.bounds).is_some()
            && window_bounds(&row.bounds) == window_bounds(&state["window_bounds"])
            && state["screenshot_scale"]
                .as_f64()
                .is_some_and(|scale| scale > 0.0);
        #[cfg(target_os = "macos")]
        let can_drag =
            control && self.mode == Mode::Control && self.driver.supports_drag() && mac_frame;
        #[cfg(windows)]
        let can_drag = self.driver.supports_drag();
        #[cfg(not(any(target_os = "macos", windows)))]
        let can_drag = false;
        let can_scroll = cfg!(windows) && self.driver.supports_scroll();
        let can_click = self.driver.supports_click();
        #[cfg(target_os = "macos")]
        let can_click = can_click && mac_frame;
        #[cfg(target_os = "linux")]
        let can_click = can_click
            && match &self.seat {
                Seat::Virtual(seat) if seat.desktop().wayland() => self
                    .nested
                    .as_ref()
                    .is_some_and(|nested| nested.can_click(row.window_id)),
                _ => true,
            };
        let focused = after.focused;
        #[cfg(target_os = "linux")]
        let focused = if control && (can_click || keyboard_available || activation_available) {
            match (&self.seat, &self.original_gnome, &self.nested) {
                (Seat::Original(seat), Some(gnome), _) => {
                    gnome.focused(seat, row.pid, row.window_id).unwrap_or(false)
                }
                (Seat::Virtual(_), _, Some(nested)) => nested
                    .focused(&mut self.driver, row.pid, row.window_id)
                    .unwrap_or(false),
                _ => focused,
            }
        } else {
            focused
        };
        #[cfg(target_os = "macos")]
        let focused = if can_drag
            || control
                && self.mode == Mode::Control
                && (activation_available
                    || keyboard_available
                    || can_click && input.region.is_some())
        {
            self.driver
                .mac_focused(row.pid, row.window_id)
                .unwrap_or(false)
                && self
                    .seat
                    .window(row.pid, row.window_id)
                    .is_ok_and(|current| same(after, current))
        } else {
            focused
        };
        self.observed
            .retain(|window| self.known.contains_key(window));
        self.observed.insert(id.clone());
        let click = input
            .region
            .filter(|_| {
                control
                    && self.mode == Mode::Control
                    && focused
                    && (can_click || can_drag || can_scroll)
            })
            .and_then(|region| ClickFrame::new(&state, region).ok());
        let frame = if click.is_some() {
            Some(nonce("f")?)
        } else {
            None
        };
        let (click_frame, click_image) = match click {
            Some((proof, image)) => (frame.clone().map(|id| (id, proof)), Some(image)),
            None => (None, None),
        };
        let background = controls.references.values().any(|control| {
            control
                .actions
                .iter()
                .any(|action| *action != Semantic::Type)
        });
        let can_type = text_available
            && (!cfg!(windows)
                || controls
                    .references
                    .values()
                    .any(|control| control.actions.contains(&Semantic::Type)));
        let keyboard = keyboard_available && control && self.mode == Mode::Control && focused;
        let activate = activation_available && control && self.mode == Mode::Control && !focused;
        #[cfg(windows)]
        let documents = Documents::read(&state);
        #[cfg(windows)]
        let document_summary = documents.summary();
        #[cfg(windows)]
        if self.mode == Mode::Control && documents.complete {
            let window = DocumentWindow {
                id: id.clone(),
                window: row.clone(),
                identity: after,
                documents: documents.clone(),
            };
            self.read_view = Some(reopen::ReadView::new(window, &controls));
        }
        #[cfg(unix)]
        if self.mode != Mode::View {
            let refs = controls
                .values
                .iter()
                .filter(|control| {
                    control["value"].is_string() && control["valueTruncated"] == false
                })
                .filter_map(|control| {
                    let id = control["id"].as_str()?;
                    Some((id.to_owned(), controls.references.get(id)?.element.clone()))
                })
                .collect();
            self.text_view = Some((
                DocumentWindow {
                    id: id.clone(),
                    window: row.clone(),
                    identity: after,
                },
                refs,
            ));
        }
        if control {
            self.control = Some(ControlView {
                id: view.clone(),
                window_id: id.clone(),
                window: row.clone(),
                identity: after,
                issued: Instant::now(),
                controls: controls.references,
                click: click_frame,
                #[cfg(target_os = "linux")]
                x11_scale: state["screenshot_scale"]
                    .as_f64()
                    .filter(|scale| *scale > 0.0 && !self.process_scoped_windows()),
                keyboard,
                activate,
                #[cfg(windows)]
                documents,
            });
        }
        let mut reply = json!({
            "status":"observed","view":view,"windowId":id,"access":if control {"control"} else {"view"},
            "executor":"cua","source":"cua","dispatch":"not_sent","title":row.title,
            "controls":controls.values,"focused":focused,"commands":[],"observationReceived":true,
            "capabilities":{"controls":!controls.values.is_empty(),"background":background,"foreground":frame.is_some() || keyboard || activate,
                "imageRequested":image_requested,"image":false},
            "visual":{"canWatch":frame.is_some(),"clickable":frame.is_some() && can_click,"focused":focused,"source":"cua"},
            "truncated":!complete(&state) || controls.next.is_some()
        });
        #[cfg(windows)]
        {
            reply["documents"] = document_summary;
        }
        if let Some(offset) = controls.next {
            reply["nextOffset"] = json!(offset);
        }
        if image_requested {
            match click_image.map_or_else(|| window_image(&state, input.region.as_ref()), Ok) {
                Ok(image) => {
                    reply["image"] = image;
                    reply["capabilities"]["image"] = json!(true);
                    if let Some(region) = input.region {
                        reply["visual"]["region"] = json!(region);
                    }
                }
                Err(reason) => {
                    let reason = if reason == "capture_unavailable"
                        && state["screenshot_error"]["code"] == "surface_identity_unproven"
                    {
                        "surface_identity_unproven"
                    } else {
                        reason
                    };
                    reply["imageReason"] = json!(reason);
                }
            }
        }
        let mut commands = Vec::new();
        if keyboard {
            if self.driver.supports_key(false) || self.driver.supports_key(true) {
                commands.extend(["key", "keys"]);
            }
            if can_type {
                commands.push("type");
            }
        }
        if activate {
            commands.push("activate");
        }
        if let Some(frame) = frame {
            reply["frame"] = json!(frame);
            if can_click {
                commands.extend(["click", "doubleClick"]);
            }
            if can_drag {
                commands.push("drag");
            }
            if can_scroll {
                commands.push("scroll");
            }
        }
        reply["commands"] = json!(commands);
        #[cfg(target_os = "macos")]
        if reconnected {
            reply["reconnected"] = json!(true);
            reply["recovery"] = json!("same_login");
        }
        Ok(reply)
    }
}
