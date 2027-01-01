//! Original-ID receipt lookup, reconciliation and independent application evidence.
use super::*;

impl Provider {
    pub(super) fn receipt(
        &mut self,
        broker: &mut Broker<impl Write>,
        id: &str,
    ) -> Result<Value, &'static str> {
        let reply = self.original_receipt(broker, id)?;
        Ok(self.checked_receipt(reply, id))
    }

    pub(super) fn checked_receipt(&self, reply: Value, id: &str) -> Value {
        let result = &reply["result"];
        // Historic or delayed receipts must not turn a mere file change
        // back into a content proof on the next read.
        if self.setup.as_ref().is_some_and(|s| s.platform != "windows")
            && matches!(
                result["progress"].as_str(),
                Some("waiting_reopen" | "reopened")
            )
            && result["status"] == "verified"
        {
            return envelope(checked_save_reply(result.clone(), id, None, false));
        }
        reply
    }

    fn original_receipt(
        &mut self,
        broker: &mut Broker<impl Write>,
        id: &str,
    ) -> Result<Value, &'static str> {
        self.check(broker)?;
        let journal = self.journal.as_ref().ok_or("invalid_binding")?;
        if let Some(instance) = journal
            .pending_instance(id, Kind::Reopen)
            .map_err(|e| e.reason())?
        {
            if self.resources.is_some() {
                return self.live_receipt(broker, id, &instance, true);
            }
            return Ok(unknown(id, "reopen_unconfirmed"));
        }
        let stored = match journal.lookup(id, Kind::Run) {
            Ok(Some(known)) if known["status"] != "effect_unknown" => return Ok(envelope(known)),
            Ok(result) => result,
            Err(JournalError::Unavailable) => return Ok(unknown(id, "receipt_unavailable")),
            Err(error) => return Err(error.reason()),
        };
        let instance = match journal.pending_instance(id, Kind::Run) {
            Ok(Some(instance)) => instance,
            Ok(None) => {
                let Some(mut stored) = stored.filter(|reply| write_result(reply, id)) else {
                    return Ok(unknown(id, "receipt_unconfirmed"));
                };
                // Legacy ledgers can acknowledge dispatch without recording
                // the login identity required to query the original worker.
                if stored["reason"].is_null() {
                    stored["reason"] = json!("receipt_unconfirmed");
                }
                return Ok(envelope(stored));
            }
            Err(_) => return Ok(unknown(id, "receipt_unavailable")),
        };
        match self.recorded_receipt_command(broker, &instance) {
            Ok(Some(command)) => {
                return Ok(
                    match self.recorded_receipt(broker, &command, id, &instance, false) {
                        Ok(mut reply) if write_result(&reply, id) => {
                            self.register_launch(&mut reply);
                            envelope(reply)
                        }
                        Ok(_) => unknown(id, "receipt_unconfirmed"),
                        Err(reason) => unknown(id, reason),
                    },
                );
            }
            Err(reason) => return Ok(unknown(id, reason)),
            Ok(None) => {}
        }
        self.live_receipt(broker, id, &instance, false)
    }

    fn live_receipt(
        &mut self,
        broker: &mut Broker<impl Write>,
        id: &str,
        instance: &str,
        reopen: bool,
    ) -> Result<Value, &'static str> {
        if let Err(reason) = self.ensure_device(broker, Some(instance)) {
            self.close(broker);
            return Ok(unknown(id, reason));
        }
        if self.check_display(broker).is_err() {
            return Ok(unknown(id, "binding_changed"));
        }
        let mut query = json!({"operationId":id});
        if self.resources.is_some() {
            query["includeLaunch"] = json!(true);
            query["reopen"] = json!(reopen);
        }
        match self.exchange(broker, "receipt", query) {
            Ok(mut result) if write_result(&result, id) && self.check_display(broker).is_ok() => {
                // Read-only recovery exposes original-device evidence. Only a
                // separate reconciliation may settle the persisted fence.
                result["canReplay"] = json!(false);
                self.register_launch(&mut result);
                if reopen {
                    return Ok(unknown(id, "reopen_unconfirmed"));
                }
                Ok(envelope(result))
            }
            _ => Ok(unknown(id, "receipt_unconfirmed")),
        }
    }

    fn recorded_receipt_command(
        &self,
        broker: &mut Broker<impl Write>,
        instance: &str,
    ) -> Result<Option<String>, &'static str> {
        let setup = self.setup.as_ref().ok_or("invalid_binding")?;
        let Some(package) = setup.package.as_ref().filter(|_| {
            setup.platform != "windows"
                && setup.release.profile == "business"
                && self
                    .hello
                    .as_ref()
                    .is_none_or(|hello| hello["instance"] != instance)
        }) else {
            return Ok(None);
        };
        let prepared = deploy::prepare(
            broker,
            &self.root,
            &setup.binding,
            &setup.release.build_id,
            package,
            &setup.platform,
        )?;
        prepared["receiptCommand"]
            .as_str()
            .map(str::to_owned)
            .map(Some)
            .ok_or("receipt_unavailable")
    }

    fn recorded_receipt(
        &self,
        broker: &mut Broker<impl Write>,
        command: &str,
        id: &str,
        instance: &str,
        settle: bool,
    ) -> Result<Value, &'static str> {
        let setup = self.setup.as_ref().ok_or("invalid_binding")?;
        let mut query = json!({
            "binding":setup.binding,"operationId":id,"instance":instance,"settle":settle
        });
        if self.resources.is_some() {
            query["includeLaunch"] = json!(true);
        }
        deploy::read_recorded_receipt(broker, command, &query)
    }

    pub(super) fn reconcile(
        &mut self,
        broker: &mut Broker<impl Write>,
        id: &str,
    ) -> Result<Value, &'static str> {
        self.check(broker)?;
        if !self.writable() {
            return Err("view_only");
        }
        let journal = self.journal.clone().ok_or("invalid_binding")?;
        let mut pending = None;
        for kind in [Kind::Run, Kind::Reopen] {
            if let Some(instance) = journal
                .pending_instance(id, kind)
                .map_err(|error| error.reason())?
            {
                pending = Some((kind, instance));
                break;
            }
        }
        let Some((kind, instance)) = pending else {
            return Ok(json!({"settled":false}));
        };
        self.control_view = None;
        let recorded = self.recorded_receipt_command(broker, &instance)?;
        let mut result = if let Some(command) = recorded.as_deref() {
            self.recorded_receipt(broker, command, id, &instance, false)?
        } else {
            if let Err(reason) = self.ensure_device(broker, Some(&instance)) {
                self.close(broker);
                return Ok(json!({"id":id,"settled":false,"reason":reason}));
            }
            self.check_display(broker)?;
            let mut request = json!({"operationId":id,"reopen":matches!(kind, Kind::Reopen)});
            if self.resources.is_some() {
                request["includeLaunch"] = json!(true);
            }
            if matches!(kind, Kind::Run) {
                if let Some(target) = self.document_target(broker, id)? {
                    request["spec"] =
                        serde_json::to_value(target).map_err(|_| "invalid_file_target")?;
                }
            }
            self.exchange(broker, "settleReceipt", request)?
        };
        self.check_display(broker)?;
        if !write_result(&result, id) {
            return Ok(json!({"id":id,"settled":false,"reason":"receipt_unconfirmed"}));
        }
        if !proved_reply(&result) {
            // A confirmed child can need tracking while its business result
            // is still unresolved. The pending fence prevents a close prompt.
            self.register_launch(&mut result);
            return Ok(json!({"id":id,"settled":false,"reason":"receipt_unconfirmed"}));
        }
        if result["progress"] == "waiting_reopen"
            || result["progress"] == "reopened"
                && self.setup.as_ref().is_some_and(|s| s.platform != "windows")
        {
            let target = self.document_target(broker, id)?;
            if target.is_none()
                || checked_save_reply(
                    result.clone(),
                    id,
                    target.as_ref(),
                    self.setup.as_ref().is_some_and(|s| s.platform == "windows"),
                )["status"]
                    != "verified"
            {
                return Ok(json!({"id":id,"settled":false,"reason":"save_unconfirmed"}));
            }
        }
        if result["effect"] == "dialog_requested" {
            return Ok(json!({"id":id,"settled":false,"reason":"receipt_unconfirmed"}));
        }
        if let Some(command) = recorded.as_deref() {
            if self.recorded_receipt(broker, command, id, &instance, true)? != result {
                return Ok(json!({"id":id,"settled":false,"reason":"receipt_unconfirmed"}));
            }
        }
        self.check_display(broker)?;
        self.register_launch(&mut result);
        if matches!(kind, Kind::Reopen) && result["dispatch"] == "sent" {
            if result["effect"] != "document_opened" || result["progress"] != "reopened" {
                return Ok(json!({"id":id,"settled":false,"reason":"reopen_unconfirmed"}));
            }
            // Publish the verified progress before releasing the reservation.
            // If interrupted, receipt() still sees the pending reopen first.
            journal.mark_reopened(id).map_err(|e| e.reason())?;
        }
        journal
            .settle(id, kind, &instance, &result)
            .map_err(|error| error.reason())?;
        Ok(json!({"id":id,"settled":true,"status":result["status"],
            "dispatch":result["dispatch"],"progress":result["progress"]}))
    }

    // The argument comes from the trusted Host session interface, never from
    // desktop tools or the agent-facing CLI.
    pub(super) fn resolve_uncertain(
        &mut self,
        broker: &mut Broker<impl Write>,
        id: &str,
        proof: &Value,
    ) -> Result<Value, &'static str> {
        self.check(broker)?;
        let unsettled = || json!({"id":id,"settled":false});
        if !self.writable() {
            return Ok(unsettled());
        }
        if proof["kind"] == "documentClose" {
            return self.resolve_document_closure(broker, id, proof);
        }
        let journal = self.journal.clone().ok_or("invalid_binding")?;
        let Some(instance) = journal
            .pending_instance(id, Kind::Run)
            .map_err(|e| e.reason())?
        else {
            return Ok(unsettled());
        };
        let outcome = proof["outcome"].as_str().ok_or("invalid_attestation")?;
        let evidence = proof["evidenceId"].as_str().ok_or("invalid_attestation")?;
        self.control_view = None;
        if self.setup.as_ref().is_some_and(|s| s.platform == "windows") {
            if proof["kind"] != "applicationEffect"
                || outcome != "verified"
                || !cu_core::journal::valid_instance(evidence)
            {
                return Ok(unsettled());
            }
            self.ensure_device(broker, Some(&instance))?;
            self.check_display(broker)?;
            let Some(resolution) = journal
                .prepare_application_resolution(id, &instance, evidence)
                .map_err(|e| e.reason())?
            else {
                return Ok(unsettled());
            };
            let tag = resolution.attestation();
            let result = self.exchange(
                broker,
                "resolveUncertain",
                json!({"operationId":id,"outcome":outcome,"attestation":tag}),
            )?;
            self.check_display(broker)?;
            if result["operationId"] != id
                || result["settled"] != true
                || result["attestation"] != tag
            {
                return Ok(unsettled());
            }
            resolution.finish().map_err(|e| e.reason())?;
            return Ok(json!({"id":id,"settled":true}));
        }
        let recorded = self.recorded_receipt_command(broker, &instance)?;
        if recorded.is_none() && self.ensure_device(broker, Some(&instance)).is_err() {
            self.close(broker);
            return Ok(unsettled());
        }
        self.check_display(broker)?;
        let Some(resolution) = journal
            .prepare_posix_resolution(id, &instance, outcome, evidence)
            .map_err(|e| e.reason())?
        else {
            return Ok(unsettled());
        };
        let attestation = resolution.attestation();
        let result = if let Some(command) = recorded {
            let binding = &self.setup.as_ref().ok_or("invalid_binding")?.binding;
            deploy::read_recorded_receipt(
                broker,
                &command,
                &json!({"binding":binding,"instance":instance,"settle":false,"operationId":id,"attestation":attestation,"outcome":outcome}),
            )?
        } else {
            self.exchange(
                broker,
                "resolveUncertain",
                json!({"operationId":id,"outcome":outcome,"attestation":attestation}),
            )?
        };
        self.check_display(broker)?;
        if result["operationId"] != id
            || result["settled"] != true
            || result["attestation"] != attestation
        {
            return Ok(unsettled());
        }
        resolution.finish().map_err(|e| e.reason())?;
        Ok(json!({"id":id,"settled":true}))
    }

    fn resolve_document_closure(
        &mut self,
        broker: &mut Broker<impl Write>,
        id: &str,
        proof: &Value,
    ) -> Result<Value, &'static str> {
        let unsettled = || json!({"id":id,"settled":false});
        if proof["kind"] != "documentClose" || proof["outcome"] != "verified" {
            return Ok(unsettled());
        }
        let save_id = required_id(&proof["saveId"])?;
        let evidence_id = proof["evidenceId"]
            .as_str()
            .filter(|value| cu_core::journal::valid_instance(value))
            .ok_or("invalid_attestation")?;
        let journal = self.journal.clone().ok_or("invalid_binding")?;
        let Some(instance) = journal
            .pending_instance(id, Kind::Run)
            .map_err(|error| error.reason())?
        else {
            return Ok(unsettled());
        };
        if id == save_id
            || !journal
                .lookup(save_id, Kind::Run)
                .map_err(|error| error.reason())?
                .is_some_and(|receipt| {
                    proved_reply(&receipt) && receipt["progress"] == "waiting_reopen"
                })
        {
            return Ok(unsettled());
        }
        let Some(spec) = self.document_target(broker, save_id)? else {
            return Ok(unsettled());
        };
        self.control_view = None;
        if let Err(reason) = self.ensure_device(broker, Some(&instance)) {
            self.close(broker);
            return Err(reason);
        }
        self.check_display(broker)?;
        let result = self.exchange(
            broker,
            "settleReceipt",
            json!({"operationId":id,
            "closedDocument":{"saveId":save_id,"evidenceId":evidence_id,"spec":spec}}),
        )?;
        self.check_display(broker)?;
        if !write_result(&result, id)
            || !proved_reply(&result)
            || result["effect"] != "window_closed"
        {
            return Ok(unsettled());
        }
        journal
            .settle(id, Kind::Run, &instance, &result)
            .map_err(|error| error.reason())?;
        Ok(json!({"id":id,"settled":true}))
    }
}
