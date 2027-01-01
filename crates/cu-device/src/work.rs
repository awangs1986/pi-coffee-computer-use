use crate::desktop::{Desktop, DocumentWindow};
use crate::document;
#[cfg(windows)]
use crate::platform::sid_text;
#[cfg(unix)]
use crate::posix_writer::WriterLease;
#[cfg(windows)]
use crate::relay::create_private_pipe;
use cu_core::device_log::{DeviceJournal, Intent};
use cu_core::document::{SaveAction, SaveProof, SaveTarget, SaveWitness};
#[cfg(windows)]
use cu_core::journal::digest;
use cu_core::protocol::{identifier, Binding};
use serde_json::{json, Value};
#[cfg(windows)]
use std::fs::File as WriterLease;
use std::path::PathBuf;
use std::time::{Duration, Instant};
#[cfg(windows)]
type Application = crate::windows_document::Program;
#[cfg(unix)]
type Application = (String, cu_core::posix_apps::Program);

pub struct Work {
    journal: DeviceJournal,
    #[cfg(unix)]
    instance: String,
    lease: Option<WriterLease>,
    #[cfg(windows)]
    writer: String,
    #[cfg(unix)]
    writer: PathBuf,
    dialog: Option<SaveDialog>,
    #[cfg(windows)]
    launch: Option<LaunchPolicy>,
    #[cfg(unix)]
    apps: cu_core::posix_apps::Apps,
    app_ticket: Option<AppTicket>,
}

#[cfg(windows)]
struct LaunchPolicy {
    executable: Option<String>,
}

struct AppTicket {
    program: Application,
    window: String,
    expires: Instant,
    control: Option<(String, String)>,
}

struct SaveDialog {
    id: String,
    parent: DocumentWindow,
    subject: DocumentWindow,
    spec: Option<SaveTarget>,
}

struct DocumentAction {
    action: Option<SaveAction>,
    target: Option<SaveTarget>,
    subject: DocumentWindow,
    confirming: bool,
    owned: bool,
    witness: Option<SaveWitness>,
}

#[cfg(windows)]
fn writer_name(local_data: &str) -> String {
    let key = digest(local_data.to_lowercase().as_bytes());
    format!(r"\\.\pipe\coffee-windows-writer-{}", &key[..24])
}

impl Work {
    pub fn new(binding: &Binding, instance: &str) -> Result<Self, &'static str> {
        #[cfg(windows)]
        let (root, writer) = {
            let local =
                PathBuf::from(std::env::var_os("LOCALAPPDATA").ok_or("receipt_unavailable")?);
            let name = local.to_str().ok_or("receipt_unavailable")?;
            (local.join("PI-Coffee").join("receipts"), writer_name(name))
        };
        #[cfg(unix)]
        let (root, writer) = {
            let state = crate::posix_writer::state_directory()?;
            (state.clone(), state)
        };
        let journal = DeviceJournal::new(&root, binding, instance).map_err(|e| e.reason())?;
        Ok(Self {
            journal,
            #[cfg(unix)]
            instance: instance.to_owned(),
            lease: None,
            writer,
            dialog: None,
            #[cfg(windows)]
            launch: None,
            #[cfg(unix)]
            apps: Default::default(),
            app_ticket: None,
        })
    }

    pub fn acquire(&mut self) -> Result<(), &'static str> {
        if self.lease.is_none() {
            #[cfg(windows)]
            {
                self.lease = Some(writer_lease(&self.writer)?);
            }
            #[cfg(unix)]
            {
                self.lease = Some(crate::posix_writer::acquire(&self.writer)?);
            }
        }
        Ok(())
    }

    pub fn acquire_control(&mut self) -> Result<(), &'static str> {
        let already_held = self.lease.is_some();
        self.acquire()?;
        if let Err(error) = self.journal.ensure_no_pending() {
            if !already_held {
                self.lease = None;
            }
            return Err(error.reason());
        }
        Ok(())
    }

    #[cfg(target_os = "linux")]
    pub fn revoke_control(&mut self) {
        self.lease = None;
        self.app_ticket = None;
    }

    pub fn run(&mut self, desktop: &mut Desktop, args: Value) -> Value {
        let operation = args["operationId"]
            .as_str()
            .filter(|id| identifier(id))
            .unwrap_or_default();
        let no = |reason| json!({"operationId":operation,"status":"refused","dispatch":"not_sent","reason":reason});
        if operation.is_empty() {
            return no("invalid_operation_id");
        }
        #[cfg(target_os = "linux")]
        if let Err(reason) = desktop.check_lease() {
            return no(reason);
        }
        if self.lease.is_none() {
            return no("control_required");
        }
        let ticket = self.app_ticket.take();
        if args["steps"][0]["op"] == "launch" {
            return self.launch_application(desktop, operation, &args, ticket);
        }
        let action = json!({"base":args["base"],"steps":args["steps"]});
        let before = match args["base"]
            .as_str()
            .ok_or("inspect_first")
            .and_then(|id| desktop.document_view(id))
        {
            Ok(view) => view,
            Err(reason) => return no(reason),
        };
        let mut document = match self.prepare_document(desktop, &args, &before) {
            Ok(prepared) => prepared,
            Err(reason) => {
                desktop.invalidate_control();
                return no(reason);
            }
        };
        let intent = match self.journal.reserve(operation, &action) {
            Ok(intent) => intent,
            Err(error) => {
                desktop.invalidate_control();
                return no(error.reason());
            }
        };
        if let Some(witness) = document.witness.as_ref() {
            if self.journal.record_witness(&intent, witness).is_err() {
                desktop.invalidate_control();
                return self.finish(intent, no("receipt_unavailable"), operation);
            }
        }
        if crate::desktop::is_close_request(&args["steps"])
            && self
                .journal
                .record_close_target(&intent, &before.close_target())
                .is_err()
        {
            desktop.invalidate_control();
            return self.finish(intent, no("receipt_unavailable"), operation);
        }
        if !desktop.session_current() {
            desktop.invalidate_control();
            return self.finish(intent, no("binding_changed"), operation);
        }
        let mut result = desktop.run(action).unwrap_or_else(no);
        if document.witness.is_some() && self.journal.record_driver(&intent, &result).is_err() {
            return unknown(operation);
        }
        if result["dispatch"] == "sent"
            && result["status"] == "verified"
            && matches!(
                result["effect"].as_str(),
                Some("window_closed" | "document_closed")
            )
            && self
                .journal
                .record_closure(
                    &intent,
                    &before.subject(),
                    result["effect"].as_str().unwrap_or_default(),
                )
                .is_err()
        {
            return unknown(operation);
        }
        if let Err(reason) =
            self.complete_document(desktop, &intent, before, &mut document, &mut result)
        {
            let dispatch = result["dispatch"].clone();
            result = unknown(operation);
            result["dispatch"] = dispatch;
            result["reason"] = json!(reason);
        }
        self.finish(intent, result, operation)
    }

    fn finish(&self, intent: Intent, mut result: Value, operation: &str) -> Value {
        result["operationId"] = json!(operation);
        result["canReplay"] = json!(false);
        if self.journal.record(intent, &result).is_err() {
            let mut failed = unknown(operation);
            if let Some(child) = result.get("_launch") {
                failed["_launch"] = child.clone();
            }
            return failed;
        }
        result
    }

    fn prepare_document(
        &self,
        desktop: &Desktop,
        args: &Value,
        window: &DocumentWindow,
    ) -> Result<DocumentAction, &'static str> {
        let action = SaveAction::of(&args["steps"]);
        let assigned = serde_json::from_value::<Option<SaveTarget>>(args["spec"].clone())
            .map_err(|_| "invalid_file_target")?
            .map(SaveTarget::validate)
            .transpose()?;
        let dialog = self
            .dialog
            .as_ref()
            .filter(|dialog| window.id == dialog.id && window.owned_by(&dialog.parent));
        let confirming = dialog.is_some() && action == Some(SaveAction::Candidate);
        if self.dialog.is_some()
            && dialog.is_none()
            && window.is_modal()
            && action == Some(SaveAction::Candidate)
        {
            return Err("modal_owner_unverified");
        }
        let prior = if confirming {
            dialog.and_then(|dialog| dialog.spec.as_ref())
        } else {
            None
        };
        if prior
            .zip(assigned.as_ref())
            .is_some_and(|(original, assigned)| original.key() != assigned.key())
        {
            return Err("document_changed");
        }
        let target = assigned.or_else(|| prior.cloned());
        let subject = dialog
            .filter(|_| confirming)
            .map_or(window, |dialog| &dialog.subject)
            .clone();
        let explicit = action.is_some_and(SaveAction::explicit);
        if target.is_none() && (action == Some(SaveAction::Save) || confirming) {
            return Err("file_target_required");
        }
        let toolbar = cfg!(unix)
            && matches!(
                args["steps"][0]["op"].as_str(),
                Some("invoke" | "click" | "doubleClick")
            );
        let witness = if let Some(target) = target
            .as_ref()
            .filter(|_| explicit || confirming || toolbar)
        {
            let path = document::path(target)?;
            let baseline =
                document::sample(path, Instant::now() + Duration::from_millis(3500), &|| {
                    desktop.active()
                })?;
            Some(SaveWitness {
                before: baseline.map(|value| value.sha256),
                spec: target.key(),
                proof: SaveProof {
                    subject: subject.subject(),
                    path: target.path_key(),
                    sha256: None,
                },
            })
        } else {
            None
        };
        Ok(DocumentAction {
            action,
            target,
            subject,
            confirming,
            owned: dialog.is_some(),
            witness,
        })
    }

    fn complete_document(
        &mut self,
        desktop: &mut Desktop,
        intent: &Intent,
        view: DocumentWindow,
        document: &mut DocumentAction,
        result: &mut Value,
    ) -> Result<(), &'static str> {
        if result["dispatch"] != "sent" {
            return Ok(());
        }
        if !desktop.session_current() {
            return Err("binding_changed");
        }
        if let Some(id) = result["dialogWindowId"]
            .as_str()
            .filter(|_| result["effect"] == "dialog_requested")
        {
            if document.action.is_some_and(SaveAction::explicit)
                || document.confirming
                || document.action == Some(SaveAction::Candidate) && document.target.is_some()
            {
                self.dialog = Some(SaveDialog {
                    id: id.to_owned(),
                    parent: view,
                    subject: document.subject.clone(),
                    spec: document.target.take(),
                });
                result["progress"] = json!("save_dialog");
            }
            return Ok(());
        }
        let Some((witness, target)) = document.witness.as_ref().zip(document.target.as_ref())
        else {
            if document.owned && result["effect"] == "dialog_closed" {
                self.dialog = None;
            }
            return Ok(());
        };
        let optional = document.action == Some(SaveAction::Candidate) && !document.confirming;
        let evidence = document::verify(
            target,
            witness.before.as_deref(),
            Instant::now() + Duration::from_millis(5000),
            &|| desktop.active(),
        );
        if optional && evidence.is_none() {
            let latest = document::sample(
                document::path(target)?,
                Instant::now() + Duration::from_secs(1),
                &|| desktop.active(),
            )?;
            if latest.as_ref().map(|s| &s.sha256) == witness.before.as_ref() {
                return Ok(());
            }
        }
        if let Some(file) = evidence {
            #[cfg(unix)]
            if !file.content_verified() {
                result["fileEvidence"] = json!(file);
                result["status"] = json!("effect_unknown");
                result["effect"] = json!(file.effect());
                result["reason"] = json!("save_unconfirmed");
                result["progress"] = json!("verify_only");
                return Ok(());
            }
            let subject = desktop.saved_subject(&document.subject)?;
            let proof = SaveProof {
                subject,
                path: witness.proof.path.clone(),
                sha256: Some(file.snapshot.sha256.clone()),
            };
            self.journal
                .record_save(intent, &proof)
                .map_err(|e| e.reason())?;
            result["status"] = json!("verified");
            result["effect"] = json!(file.effect());
            result["progress"] = json!("waiting_reopen");
            result["fileEvidence"] = json!(file);
            if let Some(fields) = result.as_object_mut() {
                fields.remove("reason");
                fields.remove("requiresVerification");
            }
            self.dialog = None;
        } else {
            result["status"] = json!("effect_unknown");
            result["reason"] = json!("save_unconfirmed");
            result["progress"] = json!("verify_only");
        }
        Ok(())
    }

    fn unknown_launch(&self, operation: &str, reopen: bool) -> Value {
        let mut result = unknown(operation);
        if let Ok(Some(child)) = self.journal.launch_for_receipt(operation, reopen) {
            result["_launch"] = child;
        }
        result
    }

    pub fn receipt(&self, operation: &str, reopen: bool) -> Value {
        if reopen {
            return self.unknown_launch(operation, true);
        }
        self.journal
            .receipt(operation)
            .ok()
            .flatten()
            .unwrap_or_else(|| unknown(operation))
    }

    pub fn settle_receipt(
        &mut self,
        desktop: &mut Desktop,
        args: Value,
    ) -> Result<Value, &'static str> {
        let operation = args["operationId"].as_str().ok_or("invalid_operation_id")?;
        let reopen = args["reopen"] == true;
        if !desktop.session_current() {
            return Err("binding_changed");
        }
        self.acquire()?;
        if !reopen && args["closedDocument"].is_object() {
            let evidence = &args["closedDocument"];
            self.recover_closed_document(desktop, operation, evidence)?;
            return Ok(self
                .journal
                .settle_receipt(operation, false)
                .map_err(|error| error.reason())?
                .unwrap_or_else(|| unknown(operation)));
        }
        if let Some(result) = self
            .journal
            .settle_receipt(operation, reopen)
            .map_err(|error| error.reason())?
        {
            return Ok(result);
        }
        if !reopen && args["spec"].is_object() {
            let target = serde_json::from_value::<SaveTarget>(args["spec"].clone())
                .map_err(|_| "invalid_file_target")?
                .validate()?;
            if let Some(result) = self.recover_saved_document(desktop, operation, &target)? {
                return Ok(result);
            }
        }
        if args["includeLaunch"] == true {
            return Ok(self.unknown_launch(operation, reopen));
        }
        Ok(unknown(operation))
    }

    fn recover_closed_document(
        &self,
        desktop: &mut Desktop,
        operation: &str,
        evidence: &Value,
    ) -> Result<(), &'static str> {
        let save_id = evidence["saveId"].as_str().ok_or("invalid_operation_id")?;
        let evidence_id = evidence["evidenceId"]
            .as_str()
            .filter(|id| cu_core::journal::valid_instance(id))
            .ok_or("invalid_attestation")?;
        let target = target(evidence)?;
        let proof = self
            .journal
            .saved_document(save_id)
            .map_err(|error| error.reason())?
            .ok_or("reopen_unavailable")?;
        if proof.path != target.path_key() {
            return Err("document_changed");
        }
        let original = self
            .journal
            .close_target(operation, save_id, &proof)
            .map_err(|error| error.reason())?;
        verify_document_file(&target, &proof, desktop)?;
        if !desktop.confirms_editor_exit(&original) {
            return Err("editor_exit_unconfirmed");
        }
        verify_document_file(&target, &proof, desktop)?;
        if !desktop.session_current() {
            return Err("binding_changed");
        }
        self.journal
            .record_closure_recovery(operation, save_id, &proof, evidence_id)
            .map_err(|error| error.reason())
    }

    fn recover_saved_document(
        &self,
        desktop: &mut Desktop,
        id: &str,
        target: &SaveTarget,
    ) -> Result<Option<Value>, &'static str> {
        let Some((intent, witness)) = self
            .journal
            .pending_save(id)
            .map_err(|error| error.reason())?
        else {
            return Ok(None);
        };
        if (target.sha256.is_none() && target.expected_text.is_none())
            || witness.spec != target.key()
            || witness.proof.path != target.path_key()
            || witness.proof.sha256.is_some()
        {
            return Ok(None);
        }
        let filename = document::path(target)?
            .file_name()
            .and_then(std::ffi::OsStr::to_str)
            .ok_or("invalid_file_target")?;
        let Some(file) = document::verify(
            target,
            witness.before.as_deref(),
            Instant::now() + Duration::from_millis(5000),
            &|| desktop.active(),
        ) else {
            return Ok(None);
        };
        #[cfg(windows)]
        let same_document = desktop.confirms_saved_subject(
            &witness.proof.subject,
            filename,
            target.expected_text.as_deref(),
        )?;
        #[cfg(unix)]
        let same_document = desktop.confirms_saved_subject(
            &witness.proof.subject,
            filename,
            &file.snapshot.sha256,
        )?;
        if !same_document {
            return Ok(None);
        }
        if document::sample(
            document::path(target)?,
            Instant::now() + Duration::from_millis(3500),
            &|| desktop.active(),
        )? != Some(file.snapshot.clone())
            || !desktop.session_current()
        {
            return Ok(None);
        }
        self.journal
            .record_save_recovery(&intent, target, &file)
            .map_err(|error| error.reason())?;
        self.journal
            .settle_receipt(id, false)
            .map_err(|error| error.reason())
    }

    pub fn resolve_uncertain(
        &mut self,
        operation: &str,
        outcome: &str,
        attestation: &str,
    ) -> Result<Value, &'static str> {
        self.acquire()?;
        let settled = self
            .journal
            .resolve_uncertain(operation, outcome, attestation)
            .map_err(|error| error.reason())?;
        Ok(json!({"operationId":operation,"settled":settled,"attestation":attestation}))
    }

    #[cfg(unix)]
    pub fn resources(&self, ids: &Value) -> Result<Value, &'static str> {
        crate::posix_processes::snapshot(&self.instance, ids)
    }

    #[cfg(windows)]
    pub fn set_launch_policy(&mut self, allowed: bool, executable: Option<String>) {
        self.launch = allowed.then_some(LaunchPolicy { executable });
    }

    #[cfg(windows)]
    pub fn can_reopen(&self) -> bool {
        self.launch.is_some()
    }

    #[cfg(unix)]
    pub fn with_posix_apps(mut self, apps: cu_core::posix_apps::Apps) -> Self {
        self.apps = apps;
        self
    }

    pub fn inspect(&mut self, desktop: &mut Desktop, args: Value) -> Result<Value, &'static str> {
        let previous = self.app_ticket.take();
        let control = args["requestControl"] == true || args["request_control"] == true;
        if let Some(mut ticket) =
            previous.filter(|ticket| args["window"] == ticket.window && control)
        {
            desktop.invalidate_control();
            if Instant::now() >= ticket.expires
                || ticket.control.is_some()
                || !desktop.session_current()
            {
                return Err("inspect_first");
            }
            desktop.app_absent(&ticket.program)?;
            let view = crate::desktop::nonce("v")?;
            let reference = crate::desktop::nonce("l")?;
            let reply = json!({"status":"observed","access":"control","observationReceived":true,
                "windowId":ticket.window,"view":view,"launchRef":reference,"commands":["launch"],"controls":[]});
            ticket.control = Some((view, reference));
            self.app_ticket = Some(ticket);
            return Ok(reply);
        }
        let observed = desktop.inspect(args.clone());
        #[cfg(unix)]
        desktop.track_new_windows(&self.journal);
        if !matches!(observed, Err("window_not_found")) || control {
            return observed;
        }
        let name = args["window"].as_str().ok_or("window_required")?;
        #[cfg(windows)]
        let program = match self.launch.as_ref() {
            Some(policy) => Application::application(name, policy.executable.as_deref())?,
            None => return observed,
        };
        #[cfg(unix)]
        let program = match self.apps.get(name) {
            Some(program) => (name.to_owned(), program.clone()),
            None => return observed,
        };
        desktop.app_absent(&program)?;
        let window = crate::desktop::nonce("l")?;
        let reply = json!({"status":"observed","access":"view","observationReceived":true,
            "windowId":window,"reason":"app_not_running","canLaunch":true,"commands":[],"controls":[]});
        self.app_ticket = Some(AppTicket {
            program,
            window,
            expires: Instant::now() + Duration::from_secs(15),
            control: None,
        });
        Ok(reply)
    }

    fn launch_application(
        &self,
        desktop: &mut Desktop,
        operation: &str,
        args: &Value,
        ticket: Option<AppTicket>,
    ) -> Value {
        let no = |reason| json!({"operationId":operation,"status":"refused","dispatch":"not_sent","reason":reason});
        let Some(ticket) = ticket else {
            return no("inspect_first");
        };
        let [step] = args["steps"]
            .as_array()
            .map(Vec::as_slice)
            .unwrap_or_default()
        else {
            return no("invalid_launch");
        };
        if Instant::now() >= ticket.expires
            || !ticket
                .control
                .as_ref()
                .is_some_and(|(view, reference)| args["base"] == *view && step["ref"] == *reference)
            || !step.as_object().is_some_and(|fields| fields.len() == 2)
        {
            return no("invalid_launch");
        }
        #[cfg(windows)]
        let previous = match desktop.before_application_launch(&ticket.program) {
            Ok(roster) => roster,
            Err(reason) => return no(reason),
        };
        #[cfg(unix)]
        if let Err(reason) = desktop.app_absent(&ticket.program) {
            return no(reason);
        }
        let launch_id = match crate::desktop::nonce("l") {
            Ok(value) => value,
            Err(reason) => return no(reason),
        };
        let intent = match self.journal.reserve(operation, args) {
            Ok(intent) => intent,
            Err(error) => return no(error.reason()),
        };
        if !desktop.session_current() {
            return self.finish(intent, no("binding_changed"), operation);
        }
        #[cfg(windows)]
        let (result, launched) = {
            use crate::windows_document::{launch_receipt, ApplicationLaunch};
            let (activated, launched) = match ticket.program.start_application() {
                Ok(ApplicationLaunch::Child(child)) => (None, launch_receipt(&child, &launch_id)),
                Ok(ApplicationLaunch::Activated(pid)) => (Some(pid), None),
                Ok(ApplicationLaunch::Unknown) => {
                    return self.finish(intent, unknown(operation), operation)
                }
                Err(reason) => return self.finish(intent, no(reason), operation),
            };
            // The directly launched process belongs to this task. A delegate
            // providing the expected window may already belong to the user.
            let result = match desktop.await_application(&ticket.program, &previous, activated) {
                Ok(result) if desktop.session_current() => result,
                _ => unknown(operation),
            };
            (result, launched)
        };
        #[cfg(unix)]
        let (result, launched) = {
            let started = match desktop.start_posix_application(&ticket.program) {
                Ok(Some(started)) => started,
                Ok(None) => return self.finish(intent, unknown(operation), operation),
                Err(reason) => return self.finish(intent, no(reason), operation),
            };
            let launched = started.receipt(&self.instance, &launch_id, &ticket.program.0);
            let result = desktop
                .await_posix_application(started)
                .ok()
                .unwrap_or_else(|| unknown(operation));
            desktop.track_new_windows(&self.journal);
            (result, launched)
        };
        let mut reply = result;
        if let Some(launched) = launched {
            reply["_launch"] = launched;
        }
        self.finish(intent, reply, operation)
    }

    #[cfg(windows)]
    pub fn reopen(&mut self, desktop: &mut Desktop, args: Value) -> Value {
        let id = args["operationId"]
            .as_str()
            .filter(|id| identifier(id))
            .unwrap_or_default();
        let no = |reason| json!({"operationId":id,"status":"refused","dispatch":"not_sent","reason":reason,"canReplay":false});
        if id.is_empty() {
            return no("invalid_operation_id");
        }
        let preflight = (|| {
            let executable = self
                .launch
                .as_ref()
                .ok_or("launch_not_authorized")?
                .executable
                .clone();
            let target = target(&args)?;
            let proof = self.closed_document(id, &target, desktop)?;
            self.acquire()?;
            let program =
                crate::windows_document::Program::resolve(&target, executable.as_deref())?;
            let plan = desktop.plan_reopen(program)?;
            let launch_id = crate::desktop::nonce("l")?;
            if self.closed_document(id, &target, desktop)? != proof {
                return Err("document_changed");
            }
            let reservation = self
                .journal
                .reserve_reopen(id, &proof)
                .map_err(|error| error.reason())?;
            Ok::<_, &'static str>((plan, launch_id, reservation))
        })();
        let (plan, launch_id, reservation) = match preflight {
            Ok(ready) => ready,
            Err(reason) => return no(reason),
        };
        if !desktop.session_current() {
            return self.finish(reservation, no("binding_changed"), id);
        }
        let child = match plan.program.start() {
            Ok(child) => child,
            Err(reason) => return self.finish(reservation, no(reason), id),
        };
        let launch = crate::windows_document::launch_receipt(&child, &launch_id);
        let mut result = match desktop.await_opened(&plan) {
            Ok(window)
                if desktop.session_current()
                    && self
                        .journal
                        .record_opened(&reservation, &window.subject())
                        .is_ok() =>
            {
                json!({"status":"verified","dispatch":"sent","effect":"document_opened",
                    "windowId":window.id,"requiresVerification":true})
            }
            _ => unknown(id),
        };
        if let Some(launch) = launch {
            result["_launch"] = launch;
        }
        self.finish(reservation, result, id)
    }

    fn closed_document(
        &self,
        id: &str,
        target: &SaveTarget,
        desktop: &Desktop,
    ) -> Result<SaveProof, &'static str> {
        if !desktop.session_current() {
            return Err("binding_changed");
        }
        let proof = self
            .journal
            .closed_save(id)
            .map_err(|error| error.reason())?
            .filter(|proof| proof.path == target.path_key())
            .ok_or("reopen_unavailable")?;
        verify_document_file(target, &proof, desktop)?;
        Ok(proof)
    }

    #[cfg(unix)]
    pub fn verify_reopened(
        &self,
        desktop: &mut Desktop,
        args: Value,
    ) -> Result<bool, &'static str> {
        let id = args["operationId"]
            .as_str()
            .filter(|id| identifier(id))
            .ok_or("invalid_operation_id")?;
        let reference = args["ref"]
            .as_str()
            .filter(|id| identifier(id))
            .ok_or("invalid_control")?;
        let target = target(&args)?;
        let proof = self.closed_document(id, &target, desktop)?;
        let (subject, text) = desktop.reopened_text(reference, id)?;
        let digest = proof.sha256.as_deref().ok_or("file_unavailable")?;
        if cu_core::document::encoding_of(&text, digest).is_none()
            || self.closed_document(id, &target, desktop)? != proof
        {
            return Ok(false);
        }
        self.journal
            .mark_observed_reopen(id, &proof, &subject)
            .map_err(|error| error.reason())?;
        Ok(true)
    }

    #[cfg(windows)]
    pub fn verify_reopened(
        &self,
        desktop: &mut Desktop,
        args: Value,
    ) -> Result<bool, &'static str> {
        if !self.can_reopen() {
            return Err("launch_not_authorized");
        }
        let id = args["operationId"]
            .as_str()
            .filter(|id| identifier(id))
            .ok_or("invalid_operation_id")?;
        let reference = args["ref"]
            .as_str()
            .filter(|id| identifier(id))
            .ok_or("invalid_control")?;
        let target = target(&args)?;
        let proof = self.closed_document(id, &target, desktop)?;
        let opened = self
            .journal
            .opened_subject(id)
            .map_err(|error| error.reason())?
            .ok_or("reopen_unavailable")?;
        if opened.subject == proof.subject.subject && opened.document.is_none() {
            return Err("document_unconfirmed");
        }
        let text = desktop.read_reopened_value(&opened, reference)?;
        let digest = proof.sha256.as_deref().ok_or("file_unavailable")?;
        if target
            .expected_text
            .as_ref()
            .is_some_and(|expected| expected.replace("\r\n", "\n") != text.replace("\r\n", "\n"))
            || cu_core::document::encoding_of(&text, digest).is_none()
            || !desktop.session_current()
        {
            return Ok(false);
        }
        // Compare the path again after reading the editor's value.
        if self.closed_document(id, &target, desktop)? != proof {
            return Err("document_changed");
        }
        self.journal
            .mark_reopened(id, &opened)
            .map_err(|error| error.reason())?;
        Ok(true)
    }
}

fn target(args: &Value) -> Result<SaveTarget, &'static str> {
    serde_json::from_value::<SaveTarget>(args["spec"].clone())
        .map_err(|_| "invalid_file_target")?
        .validate()
}

fn verify_document_file(
    target: &SaveTarget,
    proof: &SaveProof,
    desktop: &Desktop,
) -> Result<(), &'static str> {
    let disk = document::verify(
        target,
        None,
        Instant::now() + Duration::from_secs(5),
        &|| desktop.active(),
    )
    .ok_or("document_changed")?;
    #[cfg(unix)]
    if !disk.content_verified() {
        return Err("save_unconfirmed");
    }
    if Some(&disk.snapshot.sha256) != proof.sha256.as_ref() || !desktop.session_current() {
        return Err("document_changed");
    }
    Ok(())
}

#[cfg(windows)]
fn writer_lease(name: &str) -> Result<WriterLease, &'static str> {
    let sid = sid_text(std::process::id()).map_err(|_| "desktop_identity_changed")?;
    create_private_pipe(name, &sid).map_err(|_| "desktop_busy")
}

fn unknown(operation: &str) -> Value {
    json!({"operationId":operation,"status":"effect_unknown",
        "dispatch":"unknown","reason":"receipt_unavailable","canReplay":false})
}

#[cfg(all(test, windows))]
mod tests {
    use super::*;

    #[test]
    fn windows_writer_shares_the_r16_physical_pipe() {
        assert_eq!(
            writer_name(r"C:\Users\runner\AppData\Local"),
            r"\\.\pipe\coffee-windows-writer-60e8ce0440ab824322abfb00"
        );
    }

    #[cfg(windows)]
    #[test]
    fn windows_rejects_a_second_writer_until_the_first_releases() {
        let name = writer_name(&crate::desktop::nonce("writer-test-").unwrap());
        let held = writer_lease(&name).unwrap();
        assert_eq!(writer_lease(&name).unwrap_err(), "desktop_busy");
        drop(held);
        assert!(writer_lease(&name).is_ok());
    }
}

#[cfg(all(test, target_os = "linux"))]
mod managed_seat;
