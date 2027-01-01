//! Validate a selector, stage a read, and re-establish interrupted observations.
use super::*;

impl Provider {
    pub(super) fn startup_blocked(&self) -> bool {
        self.journal
            .as_ref()
            .is_none_or(|j| j.pending().unwrap_or(true))
    }

    pub(super) fn inspect(
        &mut self,
        broker: &mut Broker<impl Write>,
        mut request: Value,
    ) -> Result<Value, &'static str> {
        // Only another successful observation of this exact window can
        // carry the offer forward. Refusal and ambiguity discard it.
        let offer = self.foreground_offer.take();
        self.control_view = None;
        self.frame = None;
        let images = self.setup.as_ref().is_some_and(|s| s.images != Some(false));
        let fresh_apps = self.hello.is_none()
            && self
                .setup
                .as_ref()
                .and_then(|s| s.linux_virtual.as_ref())
                .is_some_and(|v| {
                    v.display == cu_core::linux_policy::Display::Virtual
                        && !v.startup.is_empty()
                        && !self.startup_blocked()
                });
        if !request["window"]
            .as_str()
            .is_some_and(|s| !s.trim().is_empty() && s.encode_utf16().count() <= 512)
        {
            return Err("window_required");
        }
        if !request.as_object().is_some_and(|fields| {
            fields.keys().all(|name| {
                matches!(
                    name.as_str(),
                    "window"
                        | "image"
                        | "requestControl"
                        | "request_control"
                        | "query"
                        | "region"
                        | "offset"
                )
            })
        }) {
            return Err("invalid_arguments");
        }
        if ["image", "requestControl", "request_control"]
            .iter()
            .any(|&k| request.get(k).is_some_and(|v| !v.is_boolean()))
            || request.get("offset").is_some_and(|v| !v.is_u64())
            || request.get("query").is_some_and(|v| !v.is_string())
            || (request.get("requestControl").is_some() && request.get("request_control").is_some())
        {
            return Err("invalid_arguments");
        }
        let visual = visual::Observation::prepare(&mut request, images)?;
        let request_control =
            request["requestControl"] == true || request["request_control"] == true;
        if request_control && !self.writable() {
            return Err("view_only");
        }
        self.check(broker)?;
        if request_control
            && self
                .journal
                .as_ref()
                .ok_or("invalid_binding")?
                .pending()
                .map_err(|error| error.reason())?
        {
            return Err("pending_receipt");
        }
        if request_control && (self.hello.is_none() || self.interrupted.is_some()) {
            return Err("inspect_first");
        }
        if let Err(reason) = self.ensure_device(broker, None) {
            self.close(broker);
            return Err(reason);
        }
        let mac = self
            .setup
            .as_ref()
            .is_some_and(|setup| setup.platform == "macos");
        if mac {
            request["_noResume"] = json!(self
                .journal
                .as_ref()
                .is_none_or(|journal| journal.pending().unwrap_or(true)));
        }
        // A POSIX stream or an existing --once endpoint is already bound to
        // one worker. Re-probe that worker only, never launch a replacement.
        let same_worker =
            self.command.is_some() || self.setup.as_ref().is_some_and(|s| s.platform != "windows");
        let retrying = same_worker && self.interrupted.is_some();
        let first = if retrying {
            self.observe_ready(broker, &request, false)
        } else if let Some(reason) = self.interrupted {
            Err(reason)
        } else {
            self.observe_ready(broker, &request, fresh_apps && !request_control)
        };
        let first = first.and_then(|value| match value["reason"].as_str() {
            Some(
                "desktop_session_changed"
                | "desktop_session_locked"
                | "desktop_session_disconnected",
            ) if value["status"] == "refused" => Err("desktop_session_changed"),
            _ => Ok(value),
        });
        let mut result = match first {
            // A Mac resume closes the old driver before waiting for the owner.
            // Keep the admission reason and retire the unusable worker.
            Ok(mut reply)
                if mac
                    && reply["status"] == "refused"
                    && matches!(
                        reply["reason"].as_str(),
                        Some(
                            "desktop_resume_timeout"
                                | "driver_stop_unconfirmed"
                                | "driver_disconnected"
                                | "mac_accessibility_required"
                                | "mac_screen_recording_required"
                                | "mac_daemon_unavailable"
                                | "mac_permission_unavailable"
                                | "mac_permission_identity"
                                | "binding_changed"
                        )
                    ) =>
            {
                self.close(broker);
                if reply["reason"] != "binding_changed" {
                    reply["recovery"] = json!("rebind_required");
                }
                return Ok(envelope(reply));
            }
            Ok(v) => v,
            Err(reason) if same_worker && (reason == "desktop_session_changed" || retrying) => {
                self.close(broker);
                return Err(if reason == "binding_changed" {
                    reason
                } else {
                    "rebind_required"
                });
            }
            Err(
                reason @ ("host_callback_failed"
                | "host_callback_unconfirmed"
                | "transport_closed"
                | "desktop_session_changed"),
            ) => {
                self.interrupted = Some(reason);
                self.selected = None;
                if request_control || same_worker {
                    return Err("inspect_first");
                }
                self.restore_observer(broker, reason)?;
                let mut next = self.exchange(broker, "inspect", request)?;
                if next["status"] == "observed" {
                    next["reconnected"] = json!(true);
                }
                next
            }
            Err(reason) => return Err(reason),
        };
        self.frame = visual.deliver(
            &mut result,
            request_control && self.setup.as_ref().is_some_and(|s| s.mode == Mode::Control),
        );
        self.check_display(broker)?;
        if retrying && result["status"] == "observed" {
            self.interrupted = None;
            result["reconnected"] = json!(true);
        }
        if request_control && result["status"] == "observed" && result["access"] == "control" {
            self.control_view = result["view"].as_str().map(str::to_owned);
        }
        if result["reason"] == "pending_receipt" {
            result["guidance"] = json!({"route":"blocked","reason":"resolve_previous_outcome","actions":[],"canReplay":false});
        }
        if result["status"] == "observed" {
            self.selected = result["windowId"].as_str().map(str::to_owned);
            let pending = self
                .journal
                .as_ref()
                .is_none_or(|j| j.pending().unwrap_or(true));
            let fallback = !pending
                && result["reconnected"] != true
                && offer.is_some()
                && offer == self.selected;
            if fallback {
                self.foreground_offer = offer;
            }
            let mode = self.setup.as_ref().ok_or("invalid_binding")?.mode;
            result["guidance"] = guidance::next(&result, mode, pending, fallback);
        }
        Ok(envelope(result))
    }

    // A startup ticket may return before the desktop has mapped the
    // application's first window. Poll only the read, never open or run.
    fn observe_ready(
        &mut self,
        broker: &mut Broker<impl Write>,
        args: &Value,
        wait: bool,
    ) -> Result<Value, &'static str> {
        let deadline = Instant::now() + Duration::from_secs(4);
        loop {
            self.check_display(broker)?;
            let result = self.exchange(broker, "inspect", args.clone())?;
            if !wait
                || result["status"] != "refused"
                || result["reason"] != "window_not_found"
                || result["dispatch"] != "not_sent"
                || Instant::now() >= deadline
            {
                return Ok(result);
            }
            std::thread::sleep(Duration::from_millis(300));
        }
    }

    // Reconnect a Windows observation once. Never carry over input authority or replay a write.
    fn restore_observer(
        &mut self,
        broker: &mut Broker<impl Write>,
        reason: &'static str,
    ) -> Result<(), &'static str> {
        self.check(broker)?;
        let setup = self.setup.as_ref().ok_or("invalid_binding")?;
        if setup.platform != "windows" || self.command.is_some() {
            return Err(reason);
        }
        let hello = self.hello.as_ref().ok_or("inspect_first")?;
        let instance = required_id(&hello["instance"])?.to_owned();
        let worker = required_id(&hello["workerId"])?.to_owned();
        let receipt = self.close(broker);
        if receipt["displayReturned"] == false {
            return Err("display_return_unconfirmed");
        }
        if receipt["confirmed"] != true {
            if !worker.starts_with("worker-") {
                return Err("stop_unknown");
            }
            self.prior_worker = Some(worker);
        }
        self.control_view = None;
        self.frame = None;
        self.hello = None;
        self.closed = None;
        self.remote_started = false;
        self.worker_not_started = false;
        self.sequence = 0;
        if let Some(display) = &mut self.display {
            display.after_release();
        }
        self.prefer_command = reason != "desktop_session_changed";
        if let Err(e) = self.ensure_device(broker, Some(&instance)) {
            self.close(broker);
            return Err(e);
        }
        self.interrupted = None;
        Ok(())
    }
}
