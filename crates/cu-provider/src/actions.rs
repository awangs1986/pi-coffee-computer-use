//! Reserve each application change before handing it to the only authorized device writer.
use super::*;

impl Provider {
    pub(super) fn run_write(
        &mut self,
        broker: &mut Broker<impl Write>,
        mut args: Value,
    ) -> Result<Value, &'static str> {
        let offer = self.foreground_offer.take();
        if !self.writable() {
            return Err("view_only");
        }
        if !args.as_object().is_some_and(|fields| {
            fields
                .keys()
                .all(|name| matches!(name.as_str(), "operationId" | "base" | "steps"))
        }) {
            return Err("invalid_arguments");
        }
        self.check(broker)?;
        let operation = args["operationId"]
            .as_str()
            .filter(|id| cu_core::protocol::identifier(id))
            .ok_or("invalid_operation_id")?
            .to_owned();
        let journal = self.journal.clone().ok_or("invalid_binding")?;
        let view = self.control_view.take();
        if journal.pending().map_err(|e| e.reason())? {
            return Err("pending_receipt");
        }
        let view = view.ok_or("inspect_first")?;
        if args["base"] != view {
            return Err("inspect_first");
        }
        let setup = self.setup.as_ref().ok_or("invalid_binding")?;
        let steps = args["steps"].as_array().ok_or("invalid_steps")?;
        let mac = setup.platform == "macos";
        let windows = setup.platform == "windows";
        let limit = if windows { 16 } else { 32 };
        if !(1..=limit).contains(&steps.len())
            || steps
                .iter()
                .any(|s| !s["op"].is_string() || s.get("when").is_some() || s.get("find").is_some())
        {
            return Err("invalid_steps");
        }
        let activating = setup.mode == Mode::Control
            && steps.len() == 1
            && steps[0]["op"] == "activate"
            && offer == self.selected;
        self.check_display(broker)?;
        let hello = self.hello.as_ref().ok_or("inspect_first")?;
        if hello["capabilities"]["input"]["background"] != true {
            return Err("device_view_only");
        }
        let instance = hello["instance"]
            .as_str()
            .ok_or("release_mismatch")?
            .to_owned();
        let frame = self.frame.take();
        let images = self.setup.as_ref().is_some_and(|s| s.images != Some(false));
        if steps.iter().any(|s| visual::pixel(&s["op"])) {
            if !images {
                return Err("images_disabled");
            }
            if !(mac && steps.len() == 1 && steps[0]["op"] == "drag")
                && !(steps.len() == 2 && steps[1]["op"] == "waitChange")
            {
                return Err("wait_change_required");
            }
            if frame.is_none() || args["steps"][0]["frame"].as_str() != frame.as_deref() {
                return Err("fresh_frame_required");
            }
        }
        let semantic = matches!(steps[0]["op"].as_str(), Some("set" | "invoke" | "select"));
        let save = SaveAction::of(&args["steps"]);
        let target = if let Some(action) = save {
            let target = self.document_target(broker, &operation)?;
            if let Some(spec) = &target {
                args["spec"] = serde_json::to_value(spec).map_err(|_| "invalid_file_target")?;
            } else if action == SaveAction::Save {
                return Err("file_target_required");
            }
            target
        } else {
            None
        };
        let reservation = journal
            .reserve_for_instance(&operation, Kind::Run, &args, &instance)
            .map_err(|error| error.reason())?;
        let mut result = match self.check_display(broker) {
            Ok(()) => {
                let last = self
                    .last_operation
                    .replace(json!({"id":operation,"status":"effect_unknown"}));
                match self.exchange(broker, "run", args.take()) {
                    Ok(result) if write_result(&result, &operation) => {
                        if result["dispatch"] == "not_sent" {
                            self.last_operation = last;
                        }
                        if save.is_some_and(SaveAction::explicit)
                            || result["fileEvidence"].is_object()
                            || result["effect"] == "save_requested"
                        {
                            checked_save_reply(result, &operation, target.as_ref(), windows)
                        } else {
                            result
                        }
                    }
                    Err(
                        "host_callback_failed" | "host_callback_unconfirmed" | "transport_closed",
                    ) => {
                        self.interrupted = Some("transport_closed");
                        return Ok(unknown(&operation, "write_unconfirmed"));
                    }
                    _ => return Ok(unknown(&operation, "write_unconfirmed")),
                }
            }
            Err(reason) => json!({"operationId":operation,"status":"refused",
                "dispatch":"not_sent","reason":reason}),
        };
        // A result arriving after takeover cannot release the write fence.
        if result["dispatch"] != "not_sent" && self.check_display(broker).is_err() {
            return Ok(unknown(&operation, "binding_changed"));
        }
        if semantic
            && result["dispatch"] == "not_sent"
            && matches!(
                result["reason"].as_str(),
                Some("background_unavailable" | "background_occluded" | "background_uipi_blocked")
            )
        {
            self.foreground_offer = self.selected.clone();
        } else if result["dispatch"] == "not_sent"
            && matches!(
                result["reason"].as_str(),
                Some("stale_element" | "control_changed" | "not_actionable")
            )
        {
            result["guidance"] = json!({"route":"observe","reason":result["reason"],
                "actions":["inspect"],"canReplay":false});
        } else if activating && result["status"] == "verified" && result["effect"] == "focused" {
            self.foreground_offer = offer;
        }
        if !images {
            visual::strip(&mut result);
        }
        if result["status"] == "effect_unknown" {
            result["guidance"] = json!({"route":"blocked","reason":"resolve_previous_outcome","actions":[],"canReplay":false});
        }
        self.register_launch(&mut result);
        if journal.record(reservation, &result).is_err() {
            return Ok(unknown(&operation, "receipt_unavailable"));
        }
        if result["dispatch"] != "not_sent" {
            self.last_operation = Some(
                json!({"id":operation,"status":result["status"],"progress":result["progress"]}),
            );
        }
        result["canReplay"] = json!(false);
        Ok(envelope(result))
    }

    pub(super) fn document_target(
        &self,
        broker: &mut Broker<impl Write>,
        operation: &str,
    ) -> Result<Option<SaveTarget>, &'static str> {
        if !self
            .setup
            .as_ref()
            .is_some_and(|setup| setup.allow_document_target)
        {
            return Ok(None);
        }
        let reply = broker
            .host(
                "document.target",
                json!({"operationId":operation}),
                CONTROL_DEADLINE,
            )
            .map_err(|_| "file_target_unavailable")?;
        let spec = serde_json::from_value::<Option<SaveTarget>>(reply)
            .map_err(|_| "invalid_file_target")?;
        spec.map(SaveTarget::validate).transpose()
    }

    fn reopen_ready(&self) -> Result<&Value, &'static str> {
        let setup = self.setup.as_ref().ok_or("invalid_binding")?;
        if setup.mode != Mode::Control {
            return Err("foreground_required");
        }
        if setup.platform != "windows" || !setup.allow_launch {
            return Err("launch_not_authorized");
        }
        let hello = self.hello.as_ref().ok_or("inspect_first")?;
        if hello["capabilities"]["reopen"] != true {
            return Err("reopen_unavailable");
        }
        Ok(hello)
    }

    pub(super) fn reopen(
        &mut self,
        broker: &mut Broker<impl Write>,
        args: Value,
    ) -> Result<Value, &'static str> {
        if !args.as_object().is_some_and(|fields| fields.len() == 1) {
            return Err("invalid_arguments");
        }
        let id = required_id(&args["operationId"])?;
        let instance = self.reopen_ready()?["instance"]
            .as_str()
            .ok_or("release_mismatch")?
            .to_owned();
        self.control_view = None;
        self.check_display(broker)?;
        let journal = self.journal.clone().ok_or("invalid_binding")?;
        if journal.pending().map_err(|error| error.reason())? {
            return Err("pending_receipt");
        }
        let saved = journal
            .lookup(id, Kind::Run)
            .map_err(|error| error.reason())?
            .filter(|receipt| {
                receipt["status"] == "verified"
                    && receipt["dispatch"] == "sent"
                    && receipt["progress"] == "waiting_reopen"
            });
        if saved.is_none() {
            return Err("reopen_unavailable");
        }
        let target = self
            .document_target(broker, id)?
            .ok_or("file_target_required")?;
        let request = json!({"operationId":id,"spec":target});
        let reservation = journal
            .reserve_for_instance(id, Kind::Reopen, &request, &instance)
            .map_err(|error| error.reason())?;
        let mut result = match self.check_display(broker) {
            Ok(()) => match self.exchange(broker, "reopen", request) {
                Ok(result) if write_result(&result, id) => result,
                _ => return Ok(unknown(id, "reopen_unconfirmed")),
            },
            Err(reason) => {
                json!({"operationId":id,"status":"refused","dispatch":"not_sent","reason":reason})
            }
        };
        if result["dispatch"] != "not_sent" && self.check_display(broker).is_err() {
            return Ok(unknown(id, "binding_changed"));
        }
        self.register_launch(&mut result);
        if journal.record(reservation, &result).is_err() {
            return Ok(unknown(id, "receipt_unavailable"));
        }
        result["canReplay"] = json!(false);
        Ok(envelope(result))
    }

    pub(super) fn register_launch(&self, result: &mut Value) {
        if let Some(launch) = result
            .as_object_mut()
            .and_then(|fields| fields.remove("_launch"))
        {
            if self.resources.as_ref().is_some_and(|resources| {
                launch["source"] != "runner"
                    || result["dispatch"] == "not_sent"
                    || resources.register(&launch).is_err()
            }) {
                result["resourceWarning"] = json!("registration_failed");
            }
        }
    }

    pub(super) fn verify_reopened(
        &mut self,
        broker: &mut Broker<impl Write>,
        args: Value,
    ) -> Result<Value, &'static str> {
        let setup = self.setup.as_ref().ok_or("invalid_binding")?;
        if setup.platform == "windows" {
            self.reopen_ready()?;
        } else if setup.mode == Mode::View || self.hello.is_none() {
            return Err("inspect_first");
        }
        let id = required_id(&args["operationId"])?;
        let reference = required_id(&args["ref"])?;
        let opened = args["openedPath"].as_str().ok_or("invalid_file_target")?;
        self.check_display(broker)?;
        let target = self
            .document_target(broker, id)?
            .filter(|spec| spec.path == opened)
            .ok_or("file_target_required")?;
        if self.setup.as_ref().is_some_and(|s| s.platform != "windows") {
            let saved = self
                .journal
                .as_ref()
                .ok_or("invalid_binding")?
                .lookup(id, Kind::Run)
                .map_err(|e| e.reason())?
                .ok_or("save_unconfirmed")?;
            if !matches!(
                saved["progress"].as_str(),
                Some("waiting_reopen" | "reopened")
            ) || checked_save_reply(saved, id, Some(&target), false)["status"] != "verified"
            {
                return Ok(json!({"verified":false}));
            }
        }
        let observed = self.exchange(
            broker,
            "verifyReopenedText",
            json!({
                "operationId":id,"ref":reference,"spec":target
            }),
        )?;
        self.check_display(broker)?;
        if observed["verified"] != true {
            return Ok(json!({"verified":false}));
        }
        self.journal
            .as_ref()
            .ok_or("invalid_binding")?
            .mark_reopened(id)
            .map_err(|error| error.reason())?;
        Ok(json!({"verified":true}))
    }
}
