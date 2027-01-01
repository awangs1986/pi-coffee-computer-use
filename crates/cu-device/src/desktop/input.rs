//! One-shot control dispatch, target validation and readback.
use super::*;

impl Desktop {
    pub fn run(&mut self, args: Value) -> Result<Value, &'static str> {
        #[cfg(windows)]
        {
            self.read_view = None;
        }
        #[cfg(unix)]
        {
            self.text_view = None;
        }
        let mut view = self.control.take().ok_or("inspect_first")?;
        if args["base"] != view.id || view.issued.elapsed() >= Duration::from_secs(15) {
            return Err("stale_view");
        }
        let steps = args["steps"].as_array().ok_or("invalid_steps")?;
        if let [step, wait] = steps.as_slice() {
            if wait["op"] == "waitChange" {
                if !wait
                    .as_object()
                    .is_some_and(|o| o.keys().all(|k| matches!(k.as_str(), "op" | "timeoutMs")))
                {
                    return Err("invalid_steps");
                }
                let timeout = wait
                    .get("timeoutMs")
                    .map_or(Some(0), Value::as_u64)
                    .ok_or("invalid_steps")?
                    .clamp(if cfg!(unix) { 2300 } else { 2200 }, 4000);
                if let Some((_, frame)) = view.click.as_mut() {
                    frame.timeout_ms = timeout;
                    if matches!(step["op"].as_str(), Some("click" | "doubleClick")) {
                        let point = |key: &str| {
                            step[key]
                                .as_u64()
                                .and_then(|v| u32::try_from(v).ok())
                                .ok_or("outside_region")
                        };
                        frame.focus_point(point("x")?, point("y")?)?;
                    }
                }
            }
        }
        self.check_target(&view)?;
        if let Some((step, rest)) = steps.split_first() {
            if let Some(operation) = Semantic::from_step(step) {
                return self.run_semantic(&view, step, rest, operation);
            }
            if matches!(step["op"].as_str(), Some("key" | "keys")) {
                return self.run_key(&view, step, rest);
            }
        }
        match steps.as_slice() {
            [step] if step["op"] == "activate" => self.run_activate(&view, step),
            [step, wait] if wait["op"] == "waitChange" => match step["op"].as_str() {
                Some("click") => self.run_click(&view, step, 1),
                Some("doubleClick") => self.run_click(&view, step, 2),
                #[cfg(any(target_os = "macos", windows))]
                Some("drag") => self.run_drag(&view, step),
                #[cfg(windows)]
                Some("scroll") => self.run_scroll(&view, step),
                _ => Err("unsupported_operation"),
            },
            #[cfg(target_os = "macos")]
            [step] if step["op"] == "drag" => self.run_drag(&view, step),
            _ => Err("unsupported_operation"),
        }
    }

    fn check_dispatch(&self, view: &ControlView) -> Result<(), &'static str> {
        if view.issued.elapsed() >= Duration::from_secs(15) || !self.alive.load(Ordering::Acquire) {
            return Err("stale_view");
        }
        #[cfg(target_os = "linux")]
        self.check_lease()?;
        Ok(())
    }

    fn check_target(&mut self, view: &ControlView) -> Result<(), &'static str> {
        for row in self.target_roster(&view.window)? {
            if row["pid"] == view.window.pid {
                let handle = row["window_id"].as_u64().ok_or("window_changed")?;
                if self.seat.window(view.window.pid, handle)?.owner == view.window.window_id {
                    return Err("dialog_active");
                }
            }
        }
        Ok(())
    }

    pub(super) fn target_roster(&mut self, window: &Window) -> Result<Vec<Value>, &'static str> {
        let mut listed = self
            .driver
            .observe("list_windows", json!({"pid":window.pid}))?;
        if listed["truncated"] == true {
            return Err("window_changed");
        }
        let rows = listed["windows"]
            .as_array_mut()
            .ok_or("window_list_unavailable")?;
        let mut matching = rows
            .iter()
            .filter(|row| row["pid"] == window.pid && row["window_id"] == window.window_id);
        let current = matching.next().ok_or("window_changed")?;
        if matching.next().is_some() {
            return Err("window_identity_ambiguous");
        }
        #[cfg(target_os = "linux")]
        if !self.process_scoped_windows() {
            self.check_x11_bounds(window, &current["bounds"])?;
            if window.display_id != current["display_id"] {
                return Err("window_changed");
            }
        }
        if current["title"] != window.title {
            return Err("window_changed");
        }
        Ok(std::mem::take(rows))
    }

    #[cfg(windows)]
    pub(super) fn window_transition(
        &mut self,
        view: &ControlView,
    ) -> Result<Option<Value>, &'static str> {
        if !self.alive.load(Ordering::Acquire) || !self.seat.current() {
            return Err("binding_changed");
        }
        let pid = view.window.pid;
        let handle = view.window.window_id;
        let reply = self.driver.observe("list_windows", json!({"pid":pid}))?;
        let rows = reply["windows"]
            .as_array()
            .ok_or("window_list_unavailable")?;
        if reply["truncated"] == true {
            return Err("window_list_unavailable");
        }
        if !rows
            .iter()
            .any(|row| row["pid"] == pid && row["window_id"] == handle)
            && self.seat.window_gone(handle)?
        {
            if view.identity.owner == 0 {
                return Ok(Some(json!({"effect":"window_closed"})));
            }
            let parent = self
                .known
                .iter()
                .find(|(id, parent)| {
                    self.observed.contains(*id)
                        && parent.window.pid == pid
                        && parent.window.window_id == view.identity.owner
                        && parent.identity.birth == view.identity.birth
                })
                .ok_or("modal_owner_unverified")?;
            let identity = self.seat.window(pid, view.identity.owner)?;
            if !same(identity, parent.1.identity) {
                return Err("modal_owner_unverified");
            }
            return Ok(Some(
                json!({"effect":"dialog_closed","parentWindowId":parent.0}),
            ));
        }
        self.checked_window(view)?;
        let mut dialog = None;
        for row in rows
            .iter()
            .filter(|row| row["pid"] == pid && row["window_id"] != handle)
        {
            let child = row["window_id"]
                .as_u64()
                .filter(|id| *id > 0)
                .ok_or("window_changed")?;
            let identity = self.seat.window(pid, child)?;
            if identity.owner == handle && identity.birth == view.identity.birth {
                if dialog.replace(row).is_some() {
                    return Err("ambiguous_dialog");
                }
            }
        }
        let Some(dialog) = dialog else {
            return Ok(None);
        };
        let window: Window =
            serde_json::from_value(dialog.clone()).map_err(|_| "window_changed")?;
        let id = self.register(&window)?;
        self.checked_window(view)?;
        Ok(Some(
            json!({"effect":"dialog_requested","dialogWindowId":id}),
        ))
    }

    fn run_semantic(
        &mut self,
        view: &ControlView,
        step: &Value,
        rest: &[Value],
        operation: Semantic,
    ) -> Result<Value, &'static str> {
        let typing = operation == Semantic::Type;
        let setting = matches!(operation, Semantic::Set | Semantic::Type);
        if typing && (self.mode != Mode::Control || !view.keyboard || !self.driver.supports_type())
        {
            return Err("foreground_required");
        }
        let route = if typing { "foreground" } else { "background" };
        if !step.as_object().is_some_and(|fields| {
            fields
                .keys()
                .all(|name| matches!(name.as_str(), "op" | "ref") || setting && name == "value")
        }) || rest.len() >= if cfg!(windows) { 16 } else { 32 }
        {
            return Err("invalid_steps");
        }
        let reference = step["ref"].as_str().ok_or("invalid_control")?;
        let target = view
            .controls
            .get(reference)
            .filter(|target| target.actions.contains(&operation))
            .ok_or("not_actionable")?;
        let value = if setting {
            Some(
                step["value"]
                    .as_str()
                    .filter(|text| !text.contains('\0') && (!typing || !text.is_empty()))
                    .ok_or("invalid_value")?,
            )
        } else {
            None
        };
        let checks: Vec<_> = rest
            .iter()
            .map(|step| Condition::parse(step, &view.controls))
            .collect::<Result<_, _>>()?;
        let before = self.read_before_dispatch(view, false)?;
        let node = target.element.locate(&before).ok_or("control_changed")?;
        if !operation.available(
            node,
            if typing {
                self.driver.supports_type()
            } else {
                self.driver.supports_set()
            },
            self.driver.supports_click(),
        ) {
            return Err("control_changed");
        }
        if !typing && value.is_some_and(|value| node["value"] == value) {
            return Err("value_unchanged");
        }
        let prior: Vec<_> = checks
            .iter()
            .map(|check| check.satisfied(&before))
            .collect::<Option<_>>()
            .ok_or("control_changed")?;
        let token = node["element_token"].as_str().ok_or("not_actionable")?;
        let focus = self.checked_focus(view)?;
        if typing && !focus {
            return Err("focus_required");
        }
        self.check_dispatch(view)?;
        // From this point every failed proof is an uncertain *write*. Never
        // convert an observation or transport error into a retry decision.
        let delivered = match (operation, value) {
            (Semantic::Type, Some(value)) => self.driver.type_text(view.window.pid, token, value),
            (Semantic::Set, Some(value)) => self.driver.set_value(view.window.pid, token, value),
            _ => self.driver.invoke(view.window.pid, token),
        };
        match delivered {
            Delivery::Refused(reason) => return Err(reason),
            Delivery::Unknown => {
                if operation == Semantic::Invoke && checks.is_empty() {
                    return Ok(self.verify_closure_after_unknown(view, route));
                }
                return Ok(unknown("write_unconfirmed", route));
            }
            Delivery::Sent => {}
        }
        let default = if operation == Semantic::Invoke {
            2200
        } else {
            900
        };
        let timeout = checks
            .iter()
            .map(|check| check.timeout)
            .max()
            .unwrap_or_default()
            .max(default);
        let until = Instant::now() + Duration::from_millis(timeout);
        while Instant::now() < until {
            #[cfg(windows)]
            if operation == Semantic::Invoke && checks.is_empty() {
                match self.window_transition(view) {
                    Ok(Some(evidence)) => return Ok(verified("background", evidence)),
                    Ok(None) => {}
                    Err(reason) => return Ok(sent_unverified(reason, "background")),
                }
            }
            #[cfg(unix)]
            if operation == Semantic::Invoke
                && checks.is_empty()
                && self.confirm_closed_window(view.window.pid, view.window.window_id)
            {
                return Ok(verified(route, json!({"effect":"window_closed"})));
            }
            let Ok(state) = self.read_control(view, false) else {
                return Ok(sent_unverified("readback_missing", route));
            };
            let Ok(current) = self.checked_focus(view) else {
                return Ok(sent_unverified("window_changed", route));
            };
            if current && !focus || typing && !current {
                return Ok(sent_unverified("focus_changed", route));
            }
            if checks
                .iter()
                .all(|check| check.satisfied(&state) == Some(true))
            {
                let evidence = match operation {
                    Semantic::Set => target
                        .element
                        .locate(&state)
                        .filter(|node| visible_value(node).and_then(Value::as_str) == value)
                        .map(|_| "value_readback"),
                    Semantic::Type if prior.contains(&false) => Some("postcondition"),
                    Semantic::Type => {
                        if let Some(typed) = value {
                            let observed = target
                                .element
                                .locate(&state)
                                .and_then(visible_value)
                                .and_then(Value::as_str);
                            if node["value"].is_null() && observed == Some(typed) {
                                return Ok(verified(route, json!({"effect":"value_readback"})));
                            }
                            if node["value"].as_str().zip(observed).is_some_and(
                                |(previous, current)| verified_insertion(previous, current, typed),
                            ) {
                                return Ok(verified(route, json!({"effect":"value_readback"})));
                            }
                        }
                        #[cfg(unix)]
                        if checks.is_empty()
                            && target
                                .element
                                .locate(&state)
                                .and_then(visible_value)
                                .is_some_and(|value| *value != node["value"])
                        {
                            return Ok(
                                json!({"status":"delivered","dispatch":"sent","route":route,
                                "effect":"observed_change","requiresVerification":true,"source":"cua","executor":"cua"}),
                            );
                        }
                        None
                    }
                    Semantic::Select => target
                        .element
                        .locate(&state)
                        .filter(|node| node["selected"] == true)
                        .map(|_| "selection_readback"),
                    Semantic::Invoke => {
                        let toggle = target.element.locate(&state).is_some_and(|after| {
                            node["checked"].is_boolean()
                                && after["checked"].is_boolean()
                                && node["checked"] != after["checked"]
                        });
                        (toggle || prior.contains(&false)).then_some("postcondition")
                    }
                };
                #[cfg(unix)]
                if evidence.is_none()
                    && operation == Semantic::Invoke
                    && checks.is_empty()
                    && changed_controls(&before, &state)
                {
                    return Ok(observed_change(route));
                }
                if let Some(effect) = evidence {
                    return Ok(verified(route, json!({"effect":effect})));
                }
            }
            std::thread::sleep(Duration::from_millis(80));
        }
        Ok(sent_unverified("readback_missing", route))
    }

    fn run_key(
        &mut self,
        view: &ControlView,
        step: &Value,
        rest: &[Value],
    ) -> Result<Value, &'static str> {
        if self.mode != Mode::Control {
            return Err("background_only");
        }
        if !view.keyboard {
            return Err("focus_required");
        }
        if rest.len() >= if cfg!(windows) { 16 } else { 32 } {
            return Err("invalid_steps");
        }
        let stroke = KeyStroke::parse(step, !cfg!(windows))?;
        if !self.driver.supports_key(stroke.keys.len() > 1) {
            return Err("unsupported_operation");
        }
        let checks: Vec<_> = rest
            .iter()
            .map(|step| Condition::parse(step, &view.controls))
            .collect::<Result<_, _>>()?;
        let before = self.read_before_dispatch(view, false)?;
        let prior: Vec<_> = checks
            .iter()
            .map(|check| check.satisfied(&before))
            .collect::<Option<_>>()
            .ok_or("control_changed")?;
        #[cfg(windows)]
        let remaining = {
            let close_tab = stroke.keys == ["ctrl", "w"];
            let close_window = stroke.keys == ["alt", "f4"];
            let documents = Documents::read(&before);
            if close_window
                && (!documents.complete
                    || documents.names.len() > 1
                    || !view.documents.complete
                    || view.documents.names.len() > 1)
            {
                return Err("multiple_tabs");
            }
            if close_tab
                && (!checks.is_empty()
                    || !view.documents.can_close_selected()
                    || !documents.can_close_selected()
                    || documents != view.documents)
            {
                return Err("document_changed");
            }
            let selected = documents.selected.filter(|_| close_tab);
            selected.map(|selected| {
                documents
                    .names
                    .iter()
                    .enumerate()
                    .filter(|(index, _)| *index != selected)
                    .map(|(_, name)| name.clone())
                    .collect::<Vec<_>>()
            })
        };
        if !self.checked_focus(view)? {
            return Err("focus_required");
        }
        self.check_dispatch(view)?;
        match self
            .driver
            .key(view.window.pid, view.window.window_id, &stroke.keys)
        {
            Delivery::Refused(reason) => return Err(reason),
            Delivery::Unknown => {
                #[cfg(windows)]
                if checks.is_empty()
                    && (stroke.keys == ["alt", "f4"]
                        || remaining.as_ref().is_some_and(Vec::is_empty))
                {
                    return Ok(self.verify_closure_after_unknown(view, "foreground"));
                }
                #[cfg(target_os = "macos")]
                if checks.is_empty() && (stroke.keys == ["cmd", "w"] || stroke.keys == ["cmd", "q"])
                {
                    return Ok(self.verify_closure_after_unknown(view, "foreground"));
                }
                return Ok(unknown("write_unconfirmed", "foreground"));
            }
            Delivery::Sent => {}
        }
        let timeout = checks
            .iter()
            .map(|check| check.timeout)
            .max()
            .unwrap_or_default()
            .max(2200);
        let until = Instant::now() + Duration::from_millis(timeout);
        #[cfg(windows)]
        let mut selected = None;
        let save_requested = stroke.save() && checks.is_empty();
        while Instant::now() < until {
            if !self.alive.load(Ordering::Acquire) || !self.seat.current() {
                return Ok(sent_unverified("binding_changed", "foreground"));
            }
            #[cfg(unix)]
            if !save_requested
                && checks.is_empty()
                && self.confirm_closed_window(view.window.pid, view.window.window_id)
            {
                return Ok(verified("foreground", json!({"effect":"window_closed"})));
            }
            #[cfg(windows)]
            if checks.is_empty() {
                match self.window_transition(view) {
                    Ok(Some(evidence))
                        if evidence["effect"] == "window_closed"
                            && remaining.as_ref().is_some_and(|tabs| !tabs.is_empty()) =>
                    {
                        return Ok(sent_unverified("document_unconfirmed", "foreground"));
                    }
                    Ok(Some(evidence)) => return Ok(verified("foreground", evidence)),
                    Ok(None) => {}
                    Err(reason) => return Ok(sent_unverified(reason, "foreground")),
                }
            }
            if save_requested {
                #[cfg(windows)]
                {
                    // A first save may open a modal after the driver's key reply.
                    std::thread::sleep(Duration::from_millis(80));
                    continue;
                }
                #[cfg(not(windows))]
                break;
            }
            let result = self.read_control(view, false).and_then(|state| {
                self.checked_focus(view)?
                    .then_some(state)
                    .ok_or("focus_changed")
            });
            let state = match result {
                Ok(state) => state,
                Err(reason) => {
                    #[cfg(unix)]
                    if !save_requested
                        && checks.is_empty()
                        && self.confirm_closed_window(view.window.pid, view.window.window_id)
                    {
                        return Ok(verified("foreground", json!({"effect":"window_closed"})));
                    }
                    return Ok(sent_unverified(reason, "foreground"));
                }
            };
            #[cfg(windows)]
            if let Some(remaining) = &remaining {
                let after = Documents::read(&state);
                if !after.complete || after.selected_count > 1 {
                    return Ok(sent_unverified("document_unconfirmed", "foreground"));
                }
                if after.names == *remaining {
                    if selected == Some(after.selected) {
                        return Ok(verified("foreground", json!({"effect":"document_closed"})));
                    }
                    selected = Some(after.selected);
                } else if after.names == view.documents.names {
                    selected = None;
                } else {
                    return Ok(sent_unverified("document_unconfirmed", "foreground"));
                }
            }
            #[cfg(unix)]
            if checks.is_empty() && changed_controls(&before, &state) {
                return Ok(observed_change("foreground"));
            }
            if prior.contains(&false)
                && checks
                    .iter()
                    .all(|check| check.satisfied(&state) == Some(true))
            {
                return Ok(verified("foreground", json!({"effect":"postcondition"})));
            }
            std::thread::sleep(Duration::from_millis(80));
        }
        if save_requested && self.session_current() {
            return Ok(
                json!({"status":"delivered","dispatch":"sent","effect":"save_requested",
                "requiresVerification":true,"executor":"cua","source":"cua","route":"foreground"}),
            );
        }
        Ok(sent_unverified("readback_missing", "foreground"))
    }

    fn verify_closure_after_unknown(&mut self, view: &ControlView, route: &str) -> Value {
        let until = Instant::now() + Duration::from_millis(1200);
        while Instant::now() < until && self.session_current() {
            #[cfg(windows)]
            let closed = match self.window_transition(view) {
                Ok(Some(evidence)) => evidence["effect"] == "window_closed",
                Ok(None) => false,
                Err(_) => break,
            };
            #[cfg(unix)]
            let closed = self.confirm_closed_window(view.window.pid, view.window.window_id);
            if closed && self.session_current() {
                return verified(route, json!({"effect":"window_closed"}));
            }
            std::thread::sleep(Duration::from_millis(80));
        }
        unknown("write_unconfirmed", route)
    }

    pub fn confirms_editor_exit(&mut self, target: &CloseTarget) -> bool {
        #[cfg(windows)]
        {
            self.session_current() && self.seat.process_gone(&target.subject)
        }
        #[cfg(unix)]
        self.confirm_closed_window(target.pid, target.window)
    }

    #[cfg(target_os = "macos")]
    pub(super) fn confirm_closed_window(&mut self, pid: u32, window: u64) -> bool {
        self.session_current()
            && crate::posix_processes::gone(pid)
            && self.driver.mac_window_closed(pid, window)
            && crate::posix_processes::gone(pid)
            && self.session_current()
    }

    #[cfg(all(unix, not(target_os = "macos")))]
    pub(super) fn confirm_closed_window(&mut self, pid: u32, window: u64) -> bool {
        self.session_current()
            && crate::posix_processes::gone(pid)
            && self
                .driver
                .observe("list_windows", json!({}))
                .is_ok_and(|state| {
                    state["truncated"] != true
                        && state["windows"].as_array().is_some_and(|rows| {
                            !rows
                                .iter()
                                .any(|row| row["pid"] == pid && row["window_id"] == window)
                        })
                })
            && self.session_current()
    }

    fn run_activate(&mut self, view: &ControlView, step: &Value) -> Result<Value, &'static str> {
        if self.mode != Mode::Control {
            return Err("background_only");
        }
        if !view.activate || !step.as_object().is_some_and(|step| step.len() == 1) {
            return Err("not_actionable");
        }
        if self.checked_focus(view)? {
            return Err("already_focused");
        }
        self.check_dispatch(view)?;
        let (dispatch, unconfirmed) =
            match self.driver.activate(view.window.pid, view.window.window_id) {
                Delivery::Refused(reason) => return Err(reason),
                Delivery::Unknown => ("unknown", "write_unconfirmed"),
                Delivery::Sent => {
                    // The Mac driver's exact activation receipt proves the target
                    // focused on its display, even with a window on another display
                    // above it in the global list.
                    #[cfg(target_os = "macos")]
                    return Ok(
                        if self.target_roster(&view.window).is_ok()
                            && self.checked_window(view).is_ok()
                        {
                            verified("foreground", json!({"effect":"focused"}))
                        } else {
                            sent_unverified("window_changed", "foreground")
                        },
                    );
                    #[cfg(not(target_os = "macos"))]
                    ("sent", "focus_unconfirmed")
                }
            };
        // A partial driver acknowledgement may be followed by a verified
        // transition of this exact window. Only poll, without sending input.
        let until = Instant::now() + Duration::from_millis(900);
        while Instant::now() < until {
            match self.checked_focus(view) {
                Ok(true) => return Ok(verified("foreground", json!({"effect":"focused"}))),
                Ok(false) => std::thread::sleep(Duration::from_millis(80)),
                Err(reason) => return Ok(unconfirmed_effect(reason, "foreground", dispatch)),
            }
        }
        Ok(unconfirmed_effect(unconfirmed, "foreground", dispatch))
    }

    fn run_click(
        &mut self,
        view: &ControlView,
        step: &Value,
        count: u8,
    ) -> Result<Value, &'static str> {
        let (id, frame) = view.click.as_ref().ok_or("fresh_frame_required")?;
        if self.mode != Mode::Control
            || !self.driver.supports_click()
            || step["frame"] != *id
            || !step.as_object().is_some_and(|step| step.len() == 4)
        {
            return Err("fresh_frame_required");
        }
        let point = || {
            frame.coordinates(
                u32::try_from(step["x"].as_u64()?).ok()?,
                u32::try_from(step["y"].as_u64()?).ok()?,
            )
        };
        let (x, y) = point().ok_or("outside_region")?;
        let before = self.read_before_dispatch(view, true)?;
        let capture = frame.confirm(&before)?;
        if !self.checked_focus(view)? {
            return Err("focus_required");
        }
        self.check_dispatch(view)?;
        #[cfg(target_os = "linux")]
        if let Some(nested) = self.nested.as_mut() {
            let ready = nested.prepare_click(
                &mut self.driver,
                &before,
                view.window.pid,
                view.window.window_id,
                (x, y),
            )?;
            self.check_dispatch(view)?;
            let delivery = self
                .nested
                .as_mut()
                .ok_or("desktop_session_changed")?
                .dispatch_click(ready, count)?;
            return self.finish_click(view, frame, delivery);
        }
        let delivery = self.driver.click(
            view.window.pid,
            view.window.window_id,
            capture,
            (x, y),
            count,
        );
        self.finish_click(view, frame, delivery)
    }

    fn finish_click(
        &mut self,
        view: &ControlView,
        frame: &ClickFrame,
        delivery: Delivery,
    ) -> Result<Value, &'static str> {
        match delivery {
            Delivery::Refused(reason) => return Err(reason),
            Delivery::Unknown => return Ok(unknown("write_unconfirmed", "foreground")),
            Delivery::Sent => {}
        }
        self.observe_visual_change(view, frame)
    }

    #[cfg(windows)]
    fn run_scroll(&mut self, view: &ControlView, step: &Value) -> Result<Value, &'static str> {
        let (id, frame) = view.click.as_ref().ok_or("fresh_frame_required")?;
        if self.mode != Mode::Control || !self.driver.supports_scroll() || step["frame"] != *id {
            return Err("fresh_frame_required");
        }
        let scroll = frame.scroll_input(step)?;
        self.validate_visual_dispatch(view, frame)?;
        let delivery = self
            .driver
            .scroll(view.window.pid, view.window.window_id, scroll);
        self.finish_click(view, frame, delivery)
    }

    #[cfg(windows)]
    fn validate_visual_dispatch(
        &mut self,
        view: &ControlView,
        frame: &ClickFrame,
    ) -> Result<(), &'static str> {
        let before = self.read_before_dispatch(view, true)?;
        frame.confirm(&before)?;
        if !self.checked_focus(view)? {
            return Err("focus_required");
        }
        if view.issued.elapsed() >= Duration::from_secs(15) || !self.alive.load(Ordering::Acquire) {
            return Err("stale_view");
        }
        Ok(())
    }

    #[cfg(any(target_os = "macos", windows))]
    fn run_drag(&mut self, view: &ControlView, step: &Value) -> Result<Value, &'static str> {
        let (id, frame) = view.click.as_ref().ok_or("fresh_frame_required")?;
        if self.mode != Mode::Control {
            return Err("background_only");
        }
        if !self.driver.supports_drag() || step["frame"] != *id {
            return Err("fresh_frame_required");
        }
        if !step.as_object().is_some_and(|fields| {
            fields.keys().all(|name| {
                matches!(
                    name.as_str(),
                    "op" | "frame" | "x" | "y" | "toX" | "toY" | "durationMs"
                )
            })
        }) {
            return Err("invalid_drag");
        }
        let points = frame.drag_points(step)?;
        #[cfg(windows)]
        self.validate_visual_dispatch(view, frame)?;
        #[cfg(target_os = "macos")]
        {
            let before = self.read_before_dispatch(view, true)?;
            let expected = window_bounds(&view.window.bounds).ok_or("fresh_frame_required")?;
            if window_bounds(&before["window_bounds"]) != Some(expected)
                || !before["screenshot_scale"]
                    .as_f64()
                    .is_some_and(|scale| scale > 0.0)
            {
                return Err("frame_changed");
            }
            frame.confirm(&before)?;
            if !self.checked_focus(view)? {
                return Err("focus_required");
            }
            if view.issued.elapsed() >= Duration::from_secs(15) {
                return Err("stale_view");
            }
        }
        let delivery = self
            .driver
            .drag(view.window.pid, view.window.window_id, points);
        self.finish_click(view, frame, delivery)
    }

    fn observe_visual_change(
        &mut self,
        view: &ControlView,
        frame: &ClickFrame,
    ) -> Result<Value, &'static str> {
        let until = Instant::now() + Duration::from_millis(frame.timeout_ms);
        let mut previous = None;
        while Instant::now() < until {
            let outcome = self.read_control(view, true).and_then(|state| {
                if !self.checked_focus(view)? {
                    return Err("focus_changed");
                }
                #[cfg(target_os = "macos")]
                if window_bounds(&state["window_bounds"]) != window_bounds(&view.window.bounds) {
                    return Err("window_changed");
                }
                frame.change(&state)
            });
            match outcome {
                Ok(Some((fingerprint, image))) if previous.as_ref() == Some(&fingerprint) => {
                    return Ok(json!({"status":"verified","dispatch":"sent",
                        "effect":"region_changed","requiresVerification":true,"image":image,
                        "executor":"cua","source":"cua","route":"foreground"}))
                }
                Ok(Some((fingerprint, _))) => previous = Some(fingerprint),
                Ok(None) => previous = None,
                Err(reason) => {
                    #[cfg(windows)]
                    if let Ok(Some(modal)) = self.window_transition(view) {
                        if modal["effect"] == "dialog_requested" {
                            return Ok(verified("foreground", modal));
                        }
                    }
                    return Ok(sent_unverified(reason, "foreground"));
                }
            }
            std::thread::sleep(Duration::from_millis(80));
        }
        Ok(sent_unverified("readback_missing", "foreground"))
    }
}
