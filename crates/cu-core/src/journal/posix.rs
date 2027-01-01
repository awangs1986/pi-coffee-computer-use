//! R13 target fence and R12 receipt format. Both versions reserve the same
//! operation file and target marker when sharing a Host receipt root.
use super::{append, key, read, receipt_summary, sync_directory, valid_instance, Error};
use crate::protocol::{identifier, Binding};
use serde_json::{json, Value};
use std::fs::{self, File};
use std::io::{self, Write};
use std::path::{Path, PathBuf};

#[derive(Clone)]
pub(super) struct PosixJournal {
    receipts: PathBuf,
    pub(super) fence: PathBuf,
    binding: Binding,
}

pub struct Resolution<'a> {
    journal: &'a PosixJournal,
    id: String,
    instance: String,
    outcome: String,
    attestation: String,
}

impl Resolution<'_> {
    pub fn attestation(&self) -> &str {
        &self.attestation
    }

    pub fn finish(self) -> Result<(), Error> {
        let _lock = self.journal.lock()?;
        if !self
            .journal
            .can_attest(&self.id, &self.instance, &self.outcome)?
        {
            return Err(Error::Pending);
        }
        if !self
            .journal
            .check_proof(&self.id, &self.outcome, &self.attestation, false)?
        {
            return Err(Error::Unavailable);
        }
        self.journal.release(&self.journal.token(&self.id))
    }
}

impl PosixJournal {
    pub(super) fn new(root: &Path, binding: Binding) -> Self {
        let device = key(json!([
            binding.scope,
            binding.target.purpose,
            binding.target.revision
        ]));
        Self {
            receipts: root.join("provider-receipts"),
            fence: root.join("posix-intents").join(device),
            binding,
        }
    }

    fn owner(&self) -> String {
        key(json!([
            self.binding.generation,
            self.binding.target.purpose,
            self.binding.target.revision
        ]))
    }

    pub(super) fn token(&self, id: &str) -> String {
        key(json!([
            self.binding.scope,
            self.binding.task,
            self.binding.generation,
            self.binding.target.revision,
            id
        ]))
    }

    fn path(&self, id: &str) -> PathBuf {
        self.receipts
            .join(key(json!([self.binding.scope, self.binding.task, id])))
    }

    fn pending(&self) -> Result<bool, Error> {
        Ok(read(&self.fence)?.is_some())
    }

    pub(super) fn lock(&self) -> Result<File, Error> {
        super::settlement_lock(&self.fence.with_extension("lock"))
    }

    fn settlement(&self, token: &str) -> PathBuf {
        self.fence.with_file_name(format!("{token}.settled"))
    }

    fn can_attest(&self, id: &str, instance: &str, outcome: &str) -> Result<bool, Error> {
        Ok(self.pending_instance(id)?.as_deref() == Some(instance)
            && self.lookup(id)?.is_some_and(|reply| {
                reply["status"] == "effect_unknown"
                    && (outcome != "not_sent" || reply["dispatch"] != "sent")
            }))
    }

    // Keep the original R13 digest immutable. Only a recorded dispatch can
    // contradict a known not-sent proposal. Pin the correction in the same
    // receipt before asking the device, which still owns the final decision.
    fn check_proof(
        &self,
        id: &str,
        outcome: &str,
        proof: &str,
        prepare: bool,
    ) -> Result<bool, Error> {
        let original = read(&self.settlement(&self.token(id)))?.ok_or(Error::Unavailable)?;
        if original == proof && outcome == "verified" {
            return Ok(true);
        }
        let mut row = self.row(id)?.ok_or(Error::Unavailable)?;
        let field = if original == proof {
            "notSentProposal"
        } else if outcome == "verified"
            && row["notSentProposal"] == original
            && row["reply"]["result"]["dispatch"] == "sent"
        {
            "verifiedAfterDispatch"
        } else {
            return Ok(false);
        };
        if prepare && row.get(field).is_none() {
            row[field] = json!(proof);
            self.replace(id, &row)?;
        }
        Ok(row[field] == proof)
    }

    pub(super) fn prepare_resolution(
        &self,
        id: &str,
        instance: &str,
        outcome: &str,
        evidence: &str,
    ) -> Result<Option<Resolution<'_>>, Error> {
        if !matches!(outcome, "verified" | "not_sent")
            || evidence.len() != 36
            || !evidence
                .bytes()
                .all(|byte| byte.is_ascii_hexdigit() || byte == b'-')
            || self.pending_instance(id)?.as_deref() != Some(instance)
        {
            return Ok(None);
        }
        let _lock = self.lock()?;
        if !self.can_attest(id, instance, outcome)? {
            return Ok(None);
        }
        let token = self.token(id);
        let attestation = key(json!([outcome, evidence]));
        let settlement = self.settlement(&token);
        match append(&settlement, attestation.as_bytes()) {
            Ok(()) => {}
            Err(error) if error.kind() == io::ErrorKind::AlreadyExists => {
                File::open(&settlement)
                    .and_then(|file| file.sync_all())
                    .and_then(|()| sync_directory(settlement.parent().unwrap()))
                    .map_err(|_| Error::Unavailable)?;
            }
            Err(_) => return Err(Error::Unavailable),
        }
        if !self.check_proof(id, outcome, &attestation, true)? {
            return Ok(None);
        }
        Ok(Some(Resolution {
            journal: self,
            id: id.into(),
            instance: instance.into(),
            outcome: outcome.into(),
            attestation,
        }))
    }

    fn release(&self, token: &str) -> Result<(), Error> {
        if read(&self.fence)?.as_deref() != Some(token) {
            return Err(Error::Pending);
        }
        fs::remove_file(&self.fence).map_err(|_| Error::Unavailable)?;
        sync_directory(self.fence.parent().ok_or(Error::Unavailable)?)
            .map_err(|_| Error::Unavailable)
    }

    pub(super) fn reserve(&self, id: &str, arguments: &Value, instance: &str) -> Result<(), Error> {
        if self.pending()? {
            return Err(Error::Pending);
        }
        let fence_dir = self.fence.parent().ok_or(Error::Unavailable)?;
        for path in [&self.receipts, fence_dir] {
            let mut builder = fs::DirBuilder::new();
            #[cfg(unix)]
            {
                use std::os::unix::fs::DirBuilderExt;
                builder.mode(0o700);
            }
            builder
                .recursive(true)
                .create(path)
                .map_err(|_| Error::Unavailable)?;
            sync_directory(path.parent().ok_or(Error::Unavailable)?)
                .map_err(|_| Error::Unavailable)?;
        }
        let _lock = self.lock()?;
        if self.pending()? {
            return Err(Error::Pending);
        }
        let owner = self.owner();
        let digest = key(json!([
            self.binding.generation,
            self.binding.target.purpose,
            self.binding.target.revision,
            arguments
        ]));
        let row = json!({"owner":owner,"digest":digest,"instance":instance,
            "reply":{"status":"effect_unknown","reason":"receipt_unavailable",
            "result":{"status":"effect_unknown","dispatch":"unknown","canReplay":false}}});
        match append(&self.path(id), row.to_string().as_bytes()) {
            Ok(()) => {}
            Err(error) if error.kind() == io::ErrorKind::AlreadyExists => {
                return Err(Error::AlreadyRecorded);
            }
            Err(_) => return Err(Error::Unavailable),
        }
        // Keep the R13 fence and latest pointer byte-compatible. The ID is
        // durable before the reservation becomes visible or can dispatch.
        let token = self.token(id);
        append(&fence_dir.join(format!("{token}.operation")), id.as_bytes())
            .map_err(|_| Error::Unavailable)?;
        match append(&self.fence, token.as_bytes()) {
            Ok(()) => {}
            Err(error) if error.kind() == io::ErrorKind::AlreadyExists => {
                return Err(Error::Pending)
            }
            Err(_) => return Err(Error::Unavailable),
        }
        let latest = self.receipts.join(format!(
            "{}.latest",
            key(json!([self.binding.scope, self.binding.task]))
        ));
        let mut checkpoint = File::create(latest).map_err(|_| Error::Unavailable)?;
        checkpoint
            .write_all(key(json!([owner, id])).as_bytes())
            .map_err(|_| Error::Unavailable)?;
        checkpoint.sync_all().map_err(|_| Error::Unavailable)?;
        Ok(())
    }

    fn row(&self, id: &str) -> Result<Option<Value>, Error> {
        if !identifier(id) {
            return Err(Error::InvalidId);
        }
        let Some(data) = read(&self.path(id))? else {
            return Ok(None);
        };
        let row: Value = serde_json::from_str(&data).map_err(|_| Error::Unavailable)?;
        if row["owner"] != self.owner() || !row["reply"]["result"].is_object() {
            return Err(Error::Unavailable);
        }
        Ok(Some(row))
    }

    pub(super) fn pending_instance(&self, id: &str) -> Result<Option<String>, Error> {
        if !identifier(id) {
            return Err(Error::InvalidId);
        }
        if read(&self.fence)?.as_deref() != Some(&self.token(id)) {
            return Ok(None);
        }
        let row = self.row(id)?.ok_or(Error::Unavailable)?;
        match row["instance"].as_str() {
            Some(instance) if valid_instance(instance) => Ok(Some(instance.into())),
            None if row["instance"].is_null() => Ok(None),
            _ => Err(Error::Unavailable),
        }
    }

    pub(super) fn lookup(&self, id: &str) -> Result<Option<Value>, Error> {
        let Some(row) = self.row(id)? else {
            return Ok(None);
        };
        let reply = &row["reply"];
        let mut result = reply["result"].clone();
        if result["status"].is_null() {
            result["status"] = reply["status"].clone();
        }
        if result["reason"].is_null() && reply["reason"].is_string() {
            result["reason"] = reply["reason"].clone();
        }
        if !result["status"].is_string() {
            return Err(Error::Unavailable);
        }
        result["id"] = json!(id);
        result["operationId"] = json!(id);
        result["canReplay"] = json!(false);
        if let Some(proof) = row["fileProof"].as_str() {
            let marker = self.receipts.join(format!(
                "{}.reopened",
                key(json!([self.binding.scope, self.binding.task, id]))
            ));
            if read(&marker)?.as_deref() == Some(proof) {
                result["progress"] = json!("reopened");
            }
        }
        Ok(Some(result))
    }

    pub(super) fn record(&self, id: &str, token: &str, result: &Value) -> Result<(), Error> {
        if result["operationId"] != id || read(&self.fence)?.as_deref() != Some(token) {
            return Err(Error::Pending);
        }
        let mut row = self.row(id)?.ok_or(Error::Unavailable)?;
        let status = result["status"].as_str().ok_or(Error::Unavailable)?;
        let terminal = super::terminal_reply(result);
        let saved = receipt_summary(id, result);
        let envelope = if matches!(status, "verified" | "delivered") {
            "ok"
        } else {
            status
        };
        row["reply"] = json!({"status":envelope,"reason":result["reason"],"result":saved});
        self.replace(id, &row)?;
        if terminal {
            self.release(token)?;
        }
        Ok(())
    }

    pub(super) fn mark_reopened(&self, id: &str) -> Result<(), Error> {
        let mut row = self.row(id)?.ok_or(Error::Unavailable)?;
        if row["instance"]
            .as_str()
            .is_none_or(|instance| !valid_instance(instance))
        {
            return Err(Error::Unavailable);
        }
        let result = &mut row["reply"]["result"];
        if result["status"] != "verified" || result["dispatch"] != "sent" {
            return Err(Error::Unavailable);
        }
        match result["progress"].as_str() {
            Some("reopened") => Ok(()),
            Some("waiting_reopen") => {
                result["progress"] = json!("reopened");
                self.replace(id, &row)
            }
            _ => Err(Error::Unavailable),
        }
    }

    fn replace(&self, id: &str, row: &Value) -> Result<(), Error> {
        let mut next =
            tempfile::NamedTempFile::new_in(&self.receipts).map_err(|_| Error::Unavailable)?;
        next.write_all(row.to_string().as_bytes())
            .map_err(|_| Error::Unavailable)?;
        next.as_file().sync_all().map_err(|_| Error::Unavailable)?;
        next.persist(self.path(id))
            .map_err(|_| Error::Unavailable)?;
        sync_directory(&self.receipts).map_err(|_| Error::Unavailable)
    }
}
