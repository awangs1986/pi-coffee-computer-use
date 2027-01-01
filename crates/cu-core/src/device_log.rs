//! The R16 device-side intent ledger. A desktop worker holds the legacy
//! physical writer lease before reserving an operation in this directory.
use crate::document::{CloseTarget, FileEvidence, SaveProof, SaveTarget, SaveWitness, Subject};
use crate::journal::{append, digest, proved_reply, read, sync_directory, valid_instance, Error};
use crate::protocol::{identifier, Binding};
use serde_json::{json, Value};
use std::fs::{self, File, OpenOptions};
use std::io;
use std::path::{Path, PathBuf};

pub struct DeviceJournal {
    root: PathBuf,
    device: PathBuf,
    task: PathBuf,
    instance: String,
}

#[cfg(unix)]
#[derive(Default)]
pub struct ClosedOperations(std::collections::HashSet<String>);

#[cfg(unix)]
impl ClosedOperations {
    pub fn contains(&self, id: &str) -> bool {
        self.0.contains(&hash(json!(["operation", id])))
    }
}

pub struct Intent {
    id: String,
    operation: PathBuf,
}

fn hash(value: Value) -> String {
    digest(value.to_string().as_bytes())
}

fn sibling(operation: &Path, extension: &str) -> PathBuf {
    let mut filename = operation.as_os_str().to_owned();
    filename.push(".");
    filename.push(extension);
    PathBuf::from(filename)
}

fn read_json(path: &Path) -> Result<Option<Value>, Error> {
    read(path)?
        .map(|row| serde_json::from_str(&row).map_err(|_| Error::Unavailable))
        .transpose()
}

fn append_json(path: &Path, value: &Value) -> io::Result<()> {
    append(path, value.to_string().as_bytes())
}

fn append_or_verify(path: &Path, value: &Value) -> Result<(), Error> {
    match read_json(path)? {
        None => append_json(path, value).map_err(|_| Error::Unavailable),
        Some(old) if &old == value => OpenOptions::new()
            .write(true)
            .open(path)
            .and_then(|file| file.sync_all())
            .and_then(|()| sync_directory(path.parent().ok_or(io::ErrorKind::InvalidInput)?))
            .map_err(|_| Error::Unavailable),
        Some(_) => Err(Error::Unavailable),
    }
}

impl DeviceJournal {
    pub fn new(root: &Path, binding: &Binding, instance: &str) -> Result<Self, Error> {
        if !root.is_absolute() || !binding.valid() || !valid_instance(instance) {
            return Err(Error::Unavailable);
        }
        let root = root.join("windows-intents");
        let device = root.join(hash(json!([
            binding.scope,
            binding.target.purpose,
            binding.target.revision
        ])));
        let task = device.join(hash(json!([binding.task, binding.generation])));
        Ok(Self {
            root,
            device,
            task,
            instance: instance.into(),
        })
    }

    fn operation(&self, id: &str) -> Result<PathBuf, Error> {
        if !identifier(id) {
            return Err(Error::InvalidId);
        }
        Ok(self.task.join(hash(json!(["operation", id]))))
    }

    fn pending(&self) -> PathBuf {
        self.device.join("pending")
    }

    fn pending_value(operation: &Path) -> Result<Value, Error> {
        Ok(json!(hash(json!(operation
            .to_str()
            .ok_or(Error::Unavailable)?))))
    }

    pub fn reserve(&self, id: &str, action: &Value) -> Result<Intent, Error> {
        let operation = self.operation(id)?;
        self.reserve_operation(id, operation, json!(hash(action.clone())))
    }

    /// Check all bindings of this physical writer before granting control.
    pub fn ensure_no_pending(&self) -> Result<(), Error> {
        Self::check_directory(&self.root)
    }

    /// Startup occurs before a virtual desktop has its own login identity.
    /// The caller must hold the same physical writer lease as normal input.
    pub fn ensure_idle(root: &Path) -> Result<(), Error> {
        Self::check_directory(&root.join("windows-intents"))
    }

    fn check_directory(directory: &Path) -> Result<(), Error> {
        let entries = match fs::read_dir(directory) {
            Ok(entries) => entries,
            Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(()),
            Err(_) => return Err(Error::Unavailable),
        };
        for entry in entries {
            let entry = entry.map_err(|_| Error::Unavailable)?;
            if !entry.file_name().to_str().is_some_and(valid_instance) {
                continue;
            }
            if !entry.file_type().map_err(|_| Error::Unavailable)?.is_dir() {
                return Err(Error::Unavailable);
            }
            if read(&entry.path().join("pending"))?.is_some() {
                return Err(Error::Pending);
            }
        }
        Ok(())
    }

    fn reserve_operation(
        &self,
        id: &str,
        operation: PathBuf,
        stamp: Value,
    ) -> Result<Intent, Error> {
        self.ensure_no_pending()?;
        let mut directory = fs::DirBuilder::new();
        directory.recursive(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::DirBuilderExt;
            directory.mode(0o700);
        }
        directory
            .create(&self.task)
            .map_err(|_| Error::Unavailable)?;
        for dir in self.task.ancestors().skip(1).take(3) {
            sync_directory(dir).map_err(|_| Error::Unavailable)?;
        }
        for extension in ["intent", "instance", "result", "settled", "operation"] {
            if read(&sibling(&operation, extension))?.is_some() {
                return Err(Error::AlreadyRecorded);
            }
        }
        let marker = Self::pending_value(&operation)?;
        match append_json(&self.pending(), &marker) {
            Ok(()) => {}
            Err(error) if error.kind() == io::ErrorKind::AlreadyExists => {
                return Err(Error::Pending)
            }
            Err(_) => return Err(Error::Unavailable),
        }
        for (suffix, value) in [
            ("operation", json!(id)),
            ("instance", json!(self.instance)),
            ("intent", stamp),
        ] {
            append_json(&sibling(&operation, suffix), &value).map_err(|_| Error::Unavailable)?;
        }
        Ok(Intent {
            id: id.into(),
            operation,
        })
    }

    fn check_intent(&self, intent: &Intent) -> Result<(), Error> {
        let original = self.operation(&intent.id)?;
        if (original != intent.operation && sibling(&original, "reopen") != intent.operation)
            || read_json(&self.pending())? != Some(Self::pending_value(&intent.operation)?)
            || read_json(&sibling(&intent.operation, "instance"))? != Some(json!(self.instance))
        {
            return Err(Error::Pending);
        }
        Ok(())
    }

    pub fn record_witness(&self, intent: &Intent, witness: &SaveWitness) -> Result<(), Error> {
        self.check_intent(intent)?;
        let witness = serde_json::to_value(witness).map_err(|_| Error::Unavailable)?;
        append_json(&sibling(&intent.operation, "witness"), &witness)
            .map_err(|_| Error::Unavailable)
    }

    pub fn record_driver(&self, intent: &Intent, result: &Value) -> Result<(), Error> {
        self.check_intent(intent)?;
        append_json(
            &sibling(&intent.operation, "driver"),
            &Self::safe_result(result)?,
        )
        .map_err(|_| Error::Unavailable)
    }

    fn document_marker(&self, subject: &Subject) -> PathBuf {
        self.task.join(format!(
            "{}.last",
            hash(json!([subject.subject, subject.document]))
        ))
    }

    pub fn record_save(&self, intent: &Intent, proof: &SaveProof) -> Result<(), Error> {
        self.check_intent(intent)?;
        let save = serde_json::to_value(proof).map_err(|_| Error::Unavailable)?;
        let record = sibling(&intent.operation, "save");
        match read_json(&record)? {
            None => append_json(&record, &save).map_err(|_| Error::Unavailable)?,
            Some(existing) if existing == save => OpenOptions::new()
                .write(true)
                .open(&record)
                .and_then(|file| file.sync_all())
                .map_err(|_| Error::Unavailable)?,
            Some(_) => return Err(Error::Unavailable),
        }
        let mut file =
            File::create(self.document_marker(&proof.subject)).map_err(|_| Error::Unavailable)?;
        use std::io::Write;
        file.write_all(
            json!(hash(json!(["operation", intent.id])))
                .to_string()
                .as_bytes(),
        )
        .map_err(|_| Error::Unavailable)?;
        file.sync_all().map_err(|_| Error::Unavailable)?;
        sync_directory(&self.task).map_err(|_| Error::Unavailable)
    }

    /// Returns the witness for the same unconfirmed save under the writer
    /// lease. An unresolved ordinary input has no document witness.
    pub fn pending_save(&self, id: &str) -> Result<Option<(Intent, SaveWitness)>, Error> {
        let operation = self.operation(id)?;
        if read_json(&self.pending())? != Some(Self::pending_value(&operation)?) {
            return Ok(None);
        }
        let intent = Intent {
            id: id.into(),
            operation,
        };
        self.check_intent(&intent)?;
        if read_json(&sibling(&intent.operation, "operation"))? != Some(json!(id)) {
            return Err(Error::Unavailable);
        }
        let driver = read_json(&sibling(&intent.operation, "driver"))?;
        let lost_reply = driver
            .as_ref()
            .is_some_and(|row| row["status"] == "effect_unknown" && row["dispatch"] == "unknown");
        let awaiting_file = driver.as_ref().is_some_and(|row| row["dispatch"] == "sent")
            && read_json(&sibling(&intent.operation, "result"))?
                .is_none_or(|row| row["status"] == "effect_unknown" && row["dispatch"] == "sent");
        if !lost_reply && !awaiting_file {
            return Ok(None);
        }
        let Some(witness) = read_json(&sibling(&intent.operation, "witness"))? else {
            return Ok(None);
        };
        let witness = serde_json::from_value(witness).map_err(|_| Error::Unavailable)?;
        Ok(Some((intent, witness)))
    }

    pub fn record_save_recovery(
        &self,
        intent: &Intent,
        target: &SaveTarget,
        evidence: &FileEvidence,
    ) -> Result<(), Error> {
        let Some((pending, witness)) = self.pending_save(&intent.id)? else {
            return Err(Error::Unavailable);
        };
        if pending.operation != intent.operation
            || !witness.proof.subject.valid()
            || witness.proof.sha256.is_some()
            || witness.spec != target.key()
            || witness.proof.path != target.path_key()
            || !evidence.valid()
            || evidence.effect() != "disk_verified"
            || target
                .assess(witness.before.as_deref(), evidence.snapshot.clone())
                .as_ref()
                != Some(evidence)
        {
            return Err(Error::Unavailable);
        }
        let proof = SaveProof {
            sha256: Some(evidence.snapshot.sha256.clone()),
            ..witness.proof
        };
        self.record_save(intent, &proof)?;
        // Preserve the driver's original response for diagnosis and rollback.
        let row = json!({"status":"verified","dispatch":"sent","effect":"disk_verified",
            "progress":"waiting_reopen","fileEvidence":evidence});
        append_or_verify(&sibling(&intent.operation, "recovered"), &row)
    }

    pub fn record_closure(
        &self,
        intent: &Intent,
        subject: &Subject,
        effect: &str,
    ) -> Result<(), Error> {
        self.check_intent(intent)?;
        if effect == "document_closed" && subject.document.is_none() {
            return Ok(());
        }
        let marker = self.document_marker(subject);
        let Some(key) = read_json(&marker)? else {
            return Ok(());
        };
        let key = key
            .as_str()
            .filter(|key| valid_instance(key))
            .ok_or(Error::Unavailable)?;
        let operation = self.task.join(key);
        let proof = read_json(&sibling(&operation, "save"))?.ok_or(Error::Unavailable)?;
        let proof: SaveProof = serde_json::from_value(proof).map_err(|_| Error::Unavailable)?;
        if proof.subject.subject != subject.subject || proof.subject.document != subject.document {
            return Err(Error::Unavailable);
        }
        append_json(&sibling(&operation, "closed"), &json!(subject.subject))
            .map_err(|_| Error::Unavailable)?;
        fs::remove_file(marker).map_err(|_| Error::Unavailable)?;
        sync_directory(&self.task).map_err(|_| Error::Unavailable)
    }

    pub fn saved_document(&self, id: &str) -> Result<Option<SaveProof>, Error> {
        let operation = self.operation(id)?;
        let Some(receipt) = self.receipt(id)? else {
            return Ok(None);
        };
        if receipt["status"] != "verified"
            || receipt["dispatch"] != "sent"
            || !matches!(
                receipt["progress"].as_str(),
                Some("waiting_reopen" | "reopened")
            )
        {
            return Ok(None);
        }
        let Some(row) = read_json(&sibling(&operation, "save"))? else {
            return Ok(None);
        };
        let proof: SaveProof = serde_json::from_value(row).map_err(|_| Error::Unavailable)?;
        if !proof.subject.valid()
            || !valid_instance(&proof.path)
            || !proof.sha256.as_deref().is_some_and(valid_instance)
        {
            return Err(Error::Unavailable);
        }
        Ok(Some(proof))
    }

    pub fn closed_save(&self, id: &str) -> Result<Option<SaveProof>, Error> {
        let operation = self.operation(id)?;
        let Some(proof) = self.saved_document(id)? else {
            return Ok(None);
        };
        Ok(
            (read_json(&sibling(&operation, "closed"))? == Some(json!(proof.subject.subject)))
                .then_some(proof),
        )
    }

    // Snapshot only the closure markers of this task, never file contents.
    // Later verification still checks the full save, binding and closure.
    #[cfg(unix)]
    pub fn closed_operations(&self) -> Result<ClosedOperations, Error> {
        let mut closed = ClosedOperations::default();
        let entries = match fs::read_dir(&self.task) {
            Ok(entries) => entries,
            Err(err) if err.kind() == io::ErrorKind::NotFound => return Ok(closed),
            Err(_) => return Err(Error::Unavailable),
        };
        for entry in entries {
            let name = entry.map_err(|_| Error::Unavailable)?.file_name();
            if let Some(key) = name
                .to_str()
                .and_then(|s| s.strip_suffix(".closed"))
                .filter(|key| valid_instance(key))
            {
                closed.0.insert(key.to_owned());
            }
        }
        Ok(closed)
    }

    pub fn record_close_target(&self, intent: &Intent, target: &CloseTarget) -> Result<(), Error> {
        self.check_intent(intent)?;
        if !target.valid() {
            return Err(Error::Unavailable);
        }
        let Some(key) = read_json(&self.document_marker(&target.subject))? else {
            return Ok(());
        };
        let key = key
            .as_str()
            .filter(|key| valid_instance(key))
            .ok_or(Error::Unavailable)?;
        let saved = self.task.join(key);
        let id = read_json(&sibling(&saved, "operation"))?.ok_or(Error::Unavailable)?;
        let id = id.as_str().ok_or(Error::Unavailable)?;
        if self.operation(id)? != saved
            || self
                .saved_document(id)?
                .is_none_or(|proof| proof.subject != target.subject)
        {
            return Err(Error::Unavailable);
        }
        append_or_verify(
            &sibling(&intent.operation, "close-target"),
            &json!({"saveId":id,"target":target}),
        )
    }

    pub fn close_target(
        &self,
        close_id: &str,
        save_id: &str,
        proof: &SaveProof,
    ) -> Result<CloseTarget, Error> {
        let operation = self.operation(close_id)?;
        let record = read_json(&sibling(&operation, "close-target"))?.ok_or(Error::Unavailable)?;
        let target: CloseTarget =
            serde_json::from_value(record["target"].clone()).map_err(|_| Error::Unavailable)?;
        if close_id == save_id
            || record["saveId"] != save_id
            || !target.valid()
            || target.subject != proof.subject
            || read_json(&sibling(&operation, "operation"))? != Some(json!(close_id))
            || read_json(&sibling(&operation, "instance"))? != Some(json!(self.instance))
            || self.saved_document(save_id)?.as_ref() != Some(proof)
        {
            return Err(Error::Unavailable);
        }
        Ok(target)
    }

    // The caller holds the platform writer lease and has independently
    // verified the original editor's exit and the saved file on this login.
    pub fn record_closure_recovery(
        &self,
        close_id: &str,
        save_id: &str,
        proof: &SaveProof,
        evidence: &str,
    ) -> Result<(), Error> {
        if !valid_instance(evidence) {
            return Err(Error::Unavailable);
        }
        self.close_target(close_id, save_id, proof)?;
        let operation = self.operation(close_id)?;
        let recorded_reply = read_json(&sibling(&operation, "result"))?;
        let attestation = sibling(&operation, "closure-evidence");
        let row = json!({"saveId":save_id,"subject":proof.subject.subject,"evidenceId":evidence});
        let closed = json!({"status":"verified","dispatch":"sent","effect":"window_closed"});
        // The device may have committed before the Host lost the response.
        // Keep the same file binding and require the original attestation on retry.
        if self.closed_save(save_id)?.as_ref() == Some(proof) {
            if read_json(&sibling(&operation, "recovered"))? == Some(closed.clone()) {
                return if read_json(&attestation)? == Some(row) {
                    Ok(())
                } else {
                    Err(Error::Unavailable)
                };
            }
            if recorded_reply.as_ref().is_some_and(|reply| {
                reply["status"] == "verified"
                    && reply["dispatch"] == "sent"
                    && reply["effect"] == "window_closed"
            }) {
                return Ok(());
            }
        }
        self.check_intent(&Intent {
            id: close_id.into(),
            operation: operation.clone(),
        })?;
        let unknown = recorded_reply.is_some_and(|reply| {
            reply["status"] == "effect_unknown"
                && matches!(reply["dispatch"].as_str(), Some("unknown" | "sent"))
        });
        let intent = read_json(&sibling(&operation, "intent"))?;
        if !unknown
            || !intent
                .as_ref()
                .and_then(Value::as_str)
                .is_some_and(valid_instance)
            || read_json(&sibling(&operation, "witness"))?.is_some()
        {
            return Err(Error::Unavailable);
        }

        let save = self.operation(save_id)?;
        let marker = self.document_marker(&proof.subject);
        let recorded = read_json(&marker)?;
        let expected = json!(hash(json!(["operation", save_id])));
        if recorded.as_ref().is_some_and(|value| value != &expected)
            || recorded.is_none() && read_json(&attestation)? != Some(row.clone())
        {
            return Err(Error::Unavailable);
        }
        append_or_verify(&attestation, &row)?;
        append_or_verify(&sibling(&save, "closed"), &json!(proof.subject.subject))?;
        if recorded.is_some() {
            fs::remove_file(marker).map_err(|_| Error::Unavailable)?;
            sync_directory(&self.task).map_err(|_| Error::Unavailable)?;
        }
        append_or_verify(&sibling(&operation, "recovered"), &closed)
    }

    pub fn reserve_reopen(&self, id: &str, proof: &SaveProof) -> Result<Intent, Error> {
        let operation = self.operation(id)?;
        let launch = sibling(&operation, "launch");
        if read(&launch)?.is_some() {
            return Err(Error::AlreadyRecorded);
        }
        if self.closed_save(id)?.as_ref() != Some(proof) {
            return Err(Error::Unavailable);
        }
        let intent =
            self.reserve_operation(id, sibling(&operation, "reopen"), json!(proof.path))?;
        // Keep the R16 launch marker before spawning, including when an
        // interrupted attempt cannot produce a final reopen receipt.
        append_json(&launch, &json!(true)).map_err(|_| Error::Unavailable)?;
        Ok(intent)
    }

    pub fn record_opened(&self, intent: &Intent, opened: &Subject) -> Result<(), Error> {
        self.check_intent(intent)?;
        let original = self.operation(&intent.id)?;
        if intent.operation != sibling(&original, "reopen") || !opened.valid() {
            return Err(Error::Unavailable);
        }
        let opened = serde_json::to_value(opened).map_err(|_| Error::Unavailable)?;
        append_json(&sibling(&original, "opened"), &opened).map_err(|_| Error::Unavailable)
    }

    pub fn opened_subject(&self, id: &str) -> Result<Option<Subject>, Error> {
        let original = self.operation(id)?;
        let Some(row) = read_json(&sibling(&original, "opened"))? else {
            return Ok(None);
        };
        let action = sibling(&original, "reopen");
        if read_json(&sibling(&action, "instance"))? != Some(json!(self.instance))
            || read_json(&sibling(&action, "operation"))? != Some(json!(id))
        {
            return Err(Error::Unavailable);
        }
        let subject: Subject = serde_json::from_value(row).map_err(|_| Error::Unavailable)?;
        subject
            .valid()
            .then_some(Some(subject))
            .ok_or(Error::Unavailable)
    }

    pub fn mark_reopened(&self, id: &str, subject: &Subject) -> Result<(), Error> {
        if self.opened_subject(id)?.as_ref() != Some(subject) {
            return Err(Error::Unavailable);
        }
        self.mark_verified(id)
    }

    pub fn mark_observed_reopen(
        &self,
        id: &str,
        original: &SaveProof,
        reopened: &Subject,
    ) -> Result<(), Error> {
        if !reopened.valid()
            || reopened.subject == original.subject.subject
            || self.closed_save(id)?.as_ref() != Some(original)
        {
            return Err(Error::Unavailable);
        }
        self.mark_verified(id)
    }

    fn mark_verified(&self, id: &str) -> Result<(), Error> {
        let marker = sibling(&self.operation(id)?, "verified");
        match append_json(&marker, &json!(true)) {
            Ok(()) => Ok(()),
            Err(error)
                if error.kind() == io::ErrorKind::AlreadyExists
                    && read_json(&marker)? == Some(json!(true)) =>
            {
                Ok(())
            }
            Err(_) => Err(Error::Unavailable),
        }
    }

    fn safe_result(result: &Value) -> Result<Value, Error> {
        let mut row: serde_json::Map<_, _> = [
            "id", "status", "dispatch", "effect", "reason", "executor", "route", "source",
            "progress",
        ]
        .into_iter()
        .filter_map(|name| {
            Some((
                name.into(),
                Value::String(result[name].as_str()?.to_owned()),
            ))
        })
        .collect();
        if result["requiresVerification"] == true {
            row.insert("requiresVerification".into(), json!(true));
        }
        if let Ok(proof) = serde_json::from_value::<FileEvidence>(result["fileEvidence"].clone()) {
            if !proof.valid() {
                return Err(Error::Unavailable);
            }
            row.insert(
                "fileEvidence".into(),
                serde_json::to_value(proof).map_err(|_| Error::Unavailable)?,
            );
        }
        Ok(Value::Object(row))
    }

    pub fn record(&self, intent: Intent, result: &Value) -> Result<(), Error> {
        self.check_intent(&intent)?;
        let mut row = Self::safe_result(result)?;
        // Only the worker's direct child belongs to this operation. Never
        // persist the launch command, arguments or document path.
        if result["_launch"]["source"] == "runner" && result["dispatch"] != "not_sent" {
            let mut launch = json!({"source":"runner"});
            for field in ["launchId", "pid", "sessionId", "createdAt", "label"] {
                if let Some(value) = result["_launch"].get(field) {
                    launch[field] = value.clone();
                }
            }
            row["_launch"] = launch;
        }
        append_json(&sibling(&intent.operation, "result"), &row).map_err(|_| Error::Unavailable)?;
        if matches!(
            (row["status"].as_str(), row["dispatch"].as_str()),
            (Some("refused"), Some("not_sent")) | (Some("verified" | "delivered"), Some("sent"))
        ) {
            fs::remove_file(self.pending()).map_err(|_| Error::Unavailable)?;
            sync_directory(&self.device).map_err(|_| Error::Unavailable)?;
        }
        Ok(())
    }

    pub fn receipt(&self, id: &str) -> Result<Option<Value>, Error> {
        self.receipt_at(id, self.operation(id)?)
    }

    /// A child can need tracking before an uncertain launch or a document
    /// reopen can settle. Its identity alone never proves the action.
    pub fn launch_for_receipt(&self, id: &str, reopen: bool) -> Result<Option<Value>, Error> {
        let mut operation = self.operation(id)?;
        if reopen {
            operation = sibling(&operation, "reopen");
        }
        Ok(self
            .receipt_at(id, operation)?
            .and_then(|row| row.get("_launch").cloned()))
    }

    /// The caller holds the platform writer lease. The final reply must
    /// already exist on disk under this operation and the original login.
    pub fn settle_receipt(&self, id: &str, reopen: bool) -> Result<Option<Value>, Error> {
        let original = self.operation(id)?;
        let operation = if reopen {
            sibling(&original, "reopen")
        } else {
            original
        };
        let Some(mut reply) = self.receipt_at(id, operation.clone())? else {
            return Ok(None);
        };
        // The original launch reply only proves that a window opened. The
        // same-login readback is recorded separately on the save operation.
        if reopen && reply["status"] == "verified" && reply["dispatch"] == "sent" {
            if reply["effect"] != "document_opened"
                || self.closed_save(id)?.is_none()
                || self.opened_subject(id)?.is_none()
                || read_json(&sibling(&self.operation(id)?, "verified"))? != Some(json!(true))
            {
                return Ok(None);
            }
            reply["requiresVerification"] = json!(false);
            reply["progress"] = json!("reopened");
        }
        if !proved_reply(&reply) {
            return Ok(None);
        }
        let marker = read_json(&self.pending())?;
        if marker == Some(Self::pending_value(&operation)?) {
            let recovered = sibling(&operation, "recovered");
            let proof = if read_json(&recovered)?.is_some() {
                recovered
            } else {
                sibling(&operation, "result")
            };
            OpenOptions::new()
                .write(true)
                .open(proof)
                .and_then(|file| file.sync_all())
                .and_then(|()| sync_directory(&self.task))
                .map_err(|_| Error::Unavailable)?;
            fs::remove_file(self.pending()).map_err(|_| Error::Unavailable)?;
            sync_directory(&self.device).map_err(|_| Error::Unavailable)?;
        }
        Ok(Some(reply))
    }

    /// A Host assertion does not replace a device receipt. The writer lease
    /// and original login permit acknowledgement without dispatching input.
    pub fn resolve_uncertain(
        &self,
        id: &str,
        outcome: &str,
        attestation: &str,
    ) -> Result<bool, Error> {
        if !matches!(outcome, "verified" | "not_sent") || !valid_instance(attestation) {
            return Ok(false);
        }
        let operation = self.operation(id)?;
        if read_json(&sibling(&operation, "close-target"))?.is_some() {
            return Ok(false);
        }
        let marker = read_json(&self.pending())?;
        let belongs = marker.as_ref() == Some(&Self::pending_value(&operation)?);
        let stored_instance = read_json(&sibling(&operation, "instance"))?;
        let stored_id = read_json(&sibling(&operation, "operation"))?;
        let result = read_json(&sibling(&operation, "result"))?;
        let intent = read_json(&sibling(&operation, "intent"))?;
        let record = sibling(&operation, "attested");
        let previous = read_json(&record)?;
        if outcome == "not_sent"
            && marker.is_none()
            && stored_instance.is_none()
            && stored_id.is_none()
            && result.is_none()
            && intent.is_none()
            && previous.is_none()
        {
            // The Host had reserved the ID but the device never reserved it.
            return Ok(true);
        }
        if stored_instance != Some(json!(self.instance)) || stored_id != Some(json!(id)) {
            return Ok(false);
        }
        if outcome == "not_sent"
            && read_json(&sibling(&operation, "driver"))?
                .is_some_and(|row| row["dispatch"] == "sent")
        {
            return Ok(false);
        }
        if let Some(reply) = result {
            match (reply["status"].as_str(), reply["dispatch"].as_str()) {
                (Some("effect_unknown"), Some("unknown")) => {}
                (Some("effect_unknown" | "delivered" | "verified"), Some("sent"))
                    if outcome == "verified" => {}
                (Some("refused"), Some("not_sent")) if outcome == "not_sent" => {}
                _ => return Ok(false),
            }
        } else if !belongs && previous.is_none() {
            return Ok(false);
        }
        let row = json!([outcome, attestation]);
        match previous {
            None => append_json(&record, &row).map_err(|_| Error::Unavailable)?,
            Some(prior) if prior == row => {
                File::open(&record)
                    .and_then(|file| file.sync_all())
                    .and_then(|()| sync_directory(&self.task))
                    .map_err(|_| Error::Unavailable)?;
            }
            Some(_) => return Ok(false),
        }
        if belongs {
            fs::remove_file(self.pending()).map_err(|_| Error::Unavailable)?;
            sync_directory(&self.device).map_err(|_| Error::Unavailable)?;
        }
        Ok(true)
    }

    fn receipt_at(&self, id: &str, operation: PathBuf) -> Result<Option<Value>, Error> {
        let pending = read_json(&self.pending())? == Some(Self::pending_value(&operation)?);
        let recovered = read_json(&sibling(&operation, "recovered"))?;
        let stored = if let Some(recovered) = recovered {
            if !proved_reply(&recovered) {
                return Err(Error::Unavailable);
            }
            Some(recovered)
        } else {
            read_json(&sibling(&operation, "result"))?
        };
        if !pending && stored.is_none() {
            return Ok(None);
        }
        if read_json(&sibling(&operation, "instance"))? != Some(json!(self.instance))
            || read_json(&sibling(&operation, "operation"))? != Some(json!(id))
        {
            return Err(Error::Unavailable);
        }
        let mut reply = match stored {
            Some(reply) => reply,
            None => {
                let sent = read_json(&sibling(&operation, "driver"))?
                    .is_some_and(|row| row["dispatch"] == "sent");
                json!({"status":"effect_unknown","dispatch":if sent { "sent" } else { "unknown" }})
            }
        };
        if !reply.is_object() {
            return Err(Error::Unavailable);
        }
        reply["operationId"] = json!(id);
        reply["canReplay"] = json!(false);
        if reply["progress"] == "waiting_reopen" {
            match read_json(&sibling(&operation, "verified"))? {
                Some(Value::Bool(true)) => reply["progress"] = json!("reopened"),
                None => {}
                Some(_) => return Err(Error::Unavailable),
            }
        }
        Ok(Some(reply))
    }
}
