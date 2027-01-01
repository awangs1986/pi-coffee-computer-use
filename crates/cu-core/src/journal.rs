//! Host operation reservations. The target directory and operation key match
//! the R16 Host ledger so upgrading cannot hide a reservation.
use crate::protocol::{identifier, Binding};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::fs::{self, File, OpenOptions};
use std::io::{self, Write};
use std::path::{Path, PathBuf};

mod posix;
use posix::PosixJournal;
pub use posix::Resolution as PosixResolution;

/// Keep run and reopen distinct on disk, including when their caller
/// deliberately supplies the same identifier.
#[derive(Clone, Copy)]
pub enum Kind {
    Run,
    Reopen,
}

impl Kind {
    fn as_str(self) -> &'static str {
        match self {
            Self::Run => "run",
            Self::Reopen => "reopen",
        }
    }
}

#[derive(Debug, PartialEq, Eq)]
pub enum Error {
    InvalidId,
    Pending,
    AlreadyRecorded,
    Unavailable,
}

impl Error {
    pub fn reason(&self) -> &'static str {
        match self {
            Self::InvalidId => "invalid_operation_id",
            Self::Pending => "pending_receipt",
            Self::AlreadyRecorded => "operation_already_recorded",
            Self::Unavailable => "receipt_unavailable",
        }
    }
}

#[derive(Clone)]
pub struct Journal {
    directory: PathBuf,
    binding: Binding,
    posix: Option<PosixJournal>,
}

/// Proof that a persistent reservation was acquired. Dropping this value
/// never clears the reservation. The next process must reconcile it.
pub struct Reservation {
    id: String,
    key: String,
    binding: Binding,
}

pub fn digest(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}

fn key(value: Value) -> String {
    digest(value.to_string().as_bytes())
}

pub fn target_directory(root: &Path, binding: &Binding) -> PathBuf {
    let identity = key(json!([
        binding.scope,
        binding.target.purpose,
        binding.target.revision
    ]));
    root.join("cua-receipts").join(identity)
}

pub(crate) fn read(path: &Path) -> Result<Option<String>, Error> {
    use std::io::Read;
    let file = match File::open(path) {
        Ok(file) => file,
        Err(err) if err.kind() == io::ErrorKind::NotFound => return Ok(None),
        Err(_) => return Err(Error::Unavailable),
    };
    let mut value = String::new();
    file.take(1024 * 1024 + 1)
        .read_to_string(&mut value)
        .map_err(|_| Error::Unavailable)?;
    if value.len() > 1024 * 1024 {
        return Err(Error::Unavailable);
    }
    Ok(Some(value))
}

#[cfg(unix)]
pub(crate) fn sync_directory(path: &Path) -> io::Result<()> {
    File::open(path)?.sync_all()
}

#[cfg(not(unix))]
pub(crate) fn sync_directory(_: &Path) -> io::Result<()> {
    // The reservation contents are flushed through File::sync_all on every
    // platform. Windows does not support fsync on a standard directory handle.
    Ok(())
}

pub(crate) fn append(path: &Path, value: &[u8]) -> io::Result<()> {
    let mut options = OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    let mut file = options.open(path)?;
    file.write_all(value)?;
    file.sync_all()?;
    sync_directory(path.parent().unwrap())
}

fn settlement_lock(path: &Path) -> Result<File, Error> {
    let lock = OpenOptions::new()
        .read(true)
        .write(true)
        .create(true)
        .truncate(false)
        .open(path)
        .map_err(|_| Error::Unavailable)?;
    lock.try_lock().map_err(|error| match error {
        std::fs::TryLockError::WouldBlock => Error::Pending,
        std::fs::TryLockError::Error(_) => Error::Unavailable,
    })?;
    Ok(lock)
}

pub struct ApplicationResolution<'a> {
    journal: &'a Journal,
    id: String,
    attestation: String,
    instance: String,
}
impl ApplicationResolution<'_> {
    pub fn attestation(&self) -> &str {
        &self.attestation
    }
    pub fn finish(self) -> Result<(), Error> {
        let _lock = self.journal.lock()?;
        if !self.journal.can_attest(&self.id, &self.instance)? {
            return Err(Error::Pending);
        }
        let key = self.journal.operation(&self.id, Kind::Run);
        let record = self.journal.directory.join(format!("{key}.attested"));
        if read(&record)?.as_deref() != Some(&self.attestation) {
            return Err(Error::Unavailable);
        }
        self.journal.release(&key)
    }
}

impl Journal {
    fn lock(&self) -> Result<File, Error> {
        settlement_lock(&self.directory.join("settlement.lock"))
    }

    fn can_attest(&self, id: &str, instance: &str) -> Result<bool, Error> {
        Ok(
            self.pending_instance(id, Kind::Run)?.as_deref() == Some(instance)
                && self.lookup(id, Kind::Run)?.is_some_and(|reply| {
                    reply["status"] == "effect_unknown" && reply["dispatch"] != "not_sent"
                }),
        )
    }

    pub fn current(&self, id: &str) -> Result<bool, Error> {
        if !identifier(id) || self.posix.is_some() {
            return Ok(false);
        }
        let file = self.directory.join(format!(
            "{}.latest",
            key(json!([self.binding.scope, self.binding.task]))
        ));
        Ok(read(&file)?.as_deref() == Some(&self.operation(id, Kind::Run)) && !self.pending()?)
    }

    /// An independent application witness can close the write fence without
    /// rewriting the original receipt or authorizing an automatic retry.
    pub fn prepare_application_resolution(
        &self,
        id: &str,
        instance: &str,
        evidence: &str,
    ) -> Result<Option<ApplicationResolution<'_>>, Error> {
        if self.posix.is_some()
            || !valid_instance(evidence)
            || self.pending_instance(id, Kind::Run)?.as_deref() != Some(instance)
        {
            return Ok(None);
        }
        let _lock = self.lock()?;
        if !self.can_attest(id, instance)? {
            return Ok(None);
        }
        let token = self.operation(id, Kind::Run);
        let attestation = key(json!([
            &self.binding,
            instance,
            id,
            "applicationEffect",
            evidence
        ]));
        let record = self.directory.join(format!("{token}.attested"));
        match append(&record, attestation.as_bytes()) {
            Ok(()) => {}
            Err(e) if e.kind() == io::ErrorKind::AlreadyExists => {
                if read(&record)?.as_deref() != Some(&attestation) {
                    return Ok(None);
                }
                File::open(&record)
                    .and_then(|f| f.sync_all())
                    .and_then(|_| sync_directory(&self.directory))
                    .map_err(|_| Error::Unavailable)?;
            }
            Err(_) => return Err(Error::Unavailable),
        }
        Ok(Some(ApplicationResolution {
            journal: self,
            id: id.into(),
            attestation,
            instance: instance.into(),
        }))
    }

    pub fn new(root: &Path, binding: Binding) -> Result<Self, Error> {
        if !binding.valid() || !root.is_absolute() {
            return Err(Error::Unavailable);
        }
        Ok(Self {
            directory: target_directory(root, &binding),
            binding,
            posix: None,
        })
    }

    pub fn for_posix(root: &Path, binding: Binding) -> Result<Self, Error> {
        let mut journal = Self::new(root, binding.clone())?;
        journal.posix = Some(PosixJournal::new(root, binding));
        Ok(journal)
    }

    fn operation(&self, id: &str, kind: Kind) -> String {
        key(json!([
            self.binding.task,
            self.binding.generation,
            id,
            kind.as_str()
        ]))
    }

    fn marker(&self) -> PathBuf {
        if let Some(posix) = &self.posix {
            return posix.fence.clone();
        }
        self.directory.join("pending")
    }

    pub fn pending(&self) -> Result<bool, Error> {
        Ok(read(&self.marker())?.is_some())
    }

    /// A target-wide marker may belong to a different task. Only return an
    /// indexed ID that still has a matching reservation and login witness.
    pub fn pending_operation_id(&self) -> Result<Option<String>, Error> {
        let marker = self.marker();
        let Some(token) = read(&marker)? else {
            return Ok(None);
        };
        if !valid_instance(&token) {
            return Err(Error::Unavailable);
        }
        let Some(id) = read(&marker.with_file_name(format!("{token}.operation")))? else {
            return Ok(None);
        };
        for kind in [Kind::Run, Kind::Reopen] {
            if self.pending_instance(&id, kind)?.is_some() {
                return Ok(Some(id));
            }
        }
        Ok(None)
    }

    pub fn reserve(&self, id: &str, kind: Kind, arguments: &Value) -> Result<Reservation, Error> {
        self.reserve_bound(id, kind, arguments, None)
    }

    pub fn reserve_for_instance(
        &self,
        id: &str,
        kind: Kind,
        arguments: &Value,
        instance: &str,
    ) -> Result<Reservation, Error> {
        if !valid_instance(instance) {
            return Err(Error::Unavailable);
        }
        self.reserve_bound(id, kind, arguments, Some(instance))
    }

    fn reserve_bound(
        &self,
        id: &str,
        kind: Kind,
        arguments: &Value,
        instance: Option<&str>,
    ) -> Result<Reservation, Error> {
        if !identifier(id) {
            return Err(Error::InvalidId);
        }
        if let Some(posix) = &self.posix {
            if !matches!(kind, Kind::Run) {
                return Err(Error::Unavailable);
            }
            posix.reserve(id, arguments, instance.ok_or(Error::Unavailable)?)?;
            return Ok(Reservation {
                id: id.into(),
                key: posix.token(id),
                binding: self.binding.clone(),
            });
        }
        let key = self.operation(id, kind);
        let operation = self.directory.join(format!("{key}.operation"));
        let intent = self.directory.join(format!("{key}.intent"));
        let mut directory = fs::DirBuilder::new();
        directory.recursive(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::DirBuilderExt;
            directory.mode(0o700);
        }
        directory
            .create(&self.directory)
            .map_err(|_| Error::Unavailable)?;
        // A durable file inside a freshly made directory also needs durable
        // directory entries up to the preconfigured receipt root.
        for path in self.directory.ancestors().skip(1).take(2) {
            sync_directory(path).map_err(|_| Error::Unavailable)?;
        }
        let _lock = self.lock()?;
        // Write durable identity before making the marker visible to other
        // consumers. A stale or unreadable marker always blocks new writes.
        match append(&operation, id.as_bytes()) {
            Ok(()) => {}
            Err(err) if err.kind() == io::ErrorKind::AlreadyExists => {
                if read(&operation)?.as_deref() != Some(id) {
                    return Err(Error::Unavailable);
                }
            }
            Err(_) => return Err(Error::Unavailable),
        }
        match append(&self.marker(), key.as_bytes()) {
            Ok(()) => {}
            Err(err) if err.kind() == io::ErrorKind::AlreadyExists => return Err(Error::Pending),
            Err(_) => return Err(Error::Unavailable),
        }
        let reservation = Reservation {
            id: id.into(),
            key,
            binding: self.binding.clone(),
        };
        if read(&intent)?.is_some()
            || read(&self.directory.join(&reservation.key))?.is_some()
            || read(&self.directory.join(format!("{}.settled", reservation.key)))?.is_some()
        {
            self.release(&reservation.key)?;
            return Err(Error::AlreadyRecorded);
        }
        if let Some(instance) = instance {
            let path = self.directory.join(format!("{}.instance", reservation.key));
            append(&path, instance.as_bytes()).map_err(|_| Error::Unavailable)?;
        }
        append(&intent, digest(arguments.to_string().as_bytes()).as_bytes())
            .map_err(|_| Error::Unavailable)?;
        let latest = self.directory.join(format!(
            "{}.latest",
            self::key(json!([self.binding.scope, self.binding.task]))
        ));
        // R16 also uses this pointer to validate the latest document receipt.
        // Keep the marker on any I/O error, including an interrupted update.
        let mut file = File::create(latest).map_err(|_| Error::Unavailable)?;
        file.write_all(reservation.key.as_bytes())
            .map_err(|_| Error::Unavailable)?;
        file.sync_all().map_err(|_| Error::Unavailable)?;
        Ok(reservation)
    }

    /// Older reservations without a login witness stay fenced. Their original
    /// outcome can only be investigated through the compatible old entry point.
    pub fn pending_instance(&self, id: &str, kind: Kind) -> Result<Option<String>, Error> {
        if !identifier(id) {
            return Err(Error::InvalidId);
        }
        if let Some(posix) = &self.posix {
            return match kind {
                Kind::Run => posix.pending_instance(id),
                Kind::Reopen => Ok(None),
            };
        }
        let key = self.operation(id, kind);
        if read(&self.marker())?.as_deref() != Some(&key) {
            return Ok(None);
        }
        let instance = read(&self.directory.join(format!("{key}.instance")))?;
        if instance
            .as_deref()
            .is_some_and(|value| !valid_instance(value))
        {
            return Err(Error::Unavailable);
        }
        Ok(instance)
    }

    /// Accept a correlated device reply. An uncertain outcome persists on disk
    /// and keeps the target reserved across process restart.
    pub fn record(&self, reservation: Reservation, reply: &Value) -> Result<(), Error> {
        if self.binding != reservation.binding {
            return Err(Error::Pending);
        }
        if let Some(posix) = &self.posix {
            let _lock = posix.lock()?;
            return posix.record(&reservation.id, &reservation.key, reply);
        }
        let _lock = self.lock()?;
        if reply.get("operationId").and_then(Value::as_str) != Some(&reservation.id)
            || read(&self.marker())?.as_deref() != Some(&reservation.key)
        {
            return Err(Error::Pending);
        }
        let content = receipt_summary(&reservation.id, reply).to_string();
        append(&self.directory.join(&reservation.key), content.as_bytes())
            .map_err(|_| Error::Unavailable)?;
        if terminal_reply(reply) {
            self.release(&reservation.key)?;
        }
        Ok(())
    }

    /// Settle only a Rust reservation with the original login and a durable
    /// device receipt. The settled record survives an interrupted marker release.
    pub fn settle(&self, id: &str, kind: Kind, instance: &str, reply: &Value) -> Result<(), Error> {
        if reply["operationId"] != id || !proved_reply(reply) {
            return Err(Error::Unavailable);
        }
        let key = self.operation(id, kind);
        if let Some(posix) = &self.posix {
            let _lock = posix.lock()?;
            if self.pending_instance(id, kind)?.as_deref() != Some(instance) {
                return Err(Error::Pending);
            }
            return posix.record(id, &posix.token(id), reply);
        }
        let _lock = self.lock()?;
        if self.pending_instance(id, kind)?.as_deref() != Some(instance) {
            return Err(Error::Pending);
        }
        if read(&self.directory.join(format!("{key}.intent")))?.is_none() {
            return Err(Error::Unavailable);
        }
        let result = self.directory.join(format!("{key}.settled"));
        let content = receipt_summary(id, reply).to_string();
        match append(&result, content.as_bytes()) {
            Ok(()) => {}
            Err(error)
                if error.kind() == io::ErrorKind::AlreadyExists
                    && read(&result)?.as_deref() == Some(&content) => {}
            Err(_) => return Err(Error::Unavailable),
        }
        self.release(&key)
    }

    pub fn prepare_posix_resolution(
        &self,
        id: &str,
        instance: &str,
        outcome: &str,
        evidence: &str,
    ) -> Result<Option<PosixResolution<'_>>, Error> {
        let Some(posix) = &self.posix else {
            return Ok(None);
        };
        posix.prepare_resolution(id, instance, outcome, evidence)
    }

    pub fn lookup(&self, id: &str, kind: Kind) -> Result<Option<Value>, Error> {
        if !identifier(id) {
            return Err(Error::InvalidId);
        }
        if let Some(posix) = &self.posix {
            return match kind {
                Kind::Run => posix.lookup(id),
                Kind::Reopen => Ok(None),
            };
        }
        let key = self.operation(id, kind);
        let stored = match read(&self.directory.join(format!("{key}.settled")))? {
            Some(value) => Some(value),
            None => read(&self.directory.join(&key))?,
        };
        let pending = read(&self.marker())?;
        if let Some(stored) = stored {
            let mut reply: Value = serde_json::from_str(&stored).map_err(|_| Error::Unavailable)?;
            if !reply.is_object() || reply["id"] != id {
                return Err(Error::Unavailable);
            }
            reply["operationId"] = json!(id);
            reply["canReplay"] = json!(false);
            if matches!(kind, Kind::Run) && reply["progress"] == "waiting_reopen" {
                match read(&self.directory.join(format!("{key}.reopened")))?.as_deref() {
                    Some("verified") => reply["progress"] = json!("reopened"),
                    None => {}
                    Some(_) => return Err(Error::Unavailable),
                }
            }
            Ok(Some(reply))
        } else if pending.as_deref() == Some(&key) {
            Ok(Some(
                json!({"id":id,"operationId":id,"status":"effect_unknown","dispatch":"unknown","canReplay":false}),
            ))
        } else {
            Ok(None)
        }
    }

    pub fn mark_reopened(&self, id: &str) -> Result<(), Error> {
        if let Some(posix) = &self.posix {
            return posix.mark_reopened(id);
        }
        let receipt = self.lookup(id, Kind::Run)?.ok_or(Error::Unavailable)?;
        if receipt["status"] != "verified" || receipt["dispatch"] != "sent" {
            return Err(Error::Unavailable);
        }
        if receipt["progress"] == "reopened" {
            return Ok(());
        }
        if receipt["progress"] != "waiting_reopen" {
            return Err(Error::Unavailable);
        }
        let key = self.operation(id, Kind::Run);
        let marker = self.directory.join(format!("{key}.reopened"));
        match append(&marker, b"verified") {
            Ok(()) => Ok(()),
            Err(error)
                if error.kind() == io::ErrorKind::AlreadyExists
                    && read(&marker)?.as_deref() == Some("verified") =>
            {
                Ok(())
            }
            Err(_) => Err(Error::Unavailable),
        }
    }

    // All callers keep the target lock through the ownership check and unlink.
    fn release(&self, token: &str) -> Result<(), Error> {
        if read(&self.marker())?.as_deref() != Some(token) {
            return Err(Error::Pending);
        }
        fs::remove_file(self.marker()).map_err(|_| Error::Unavailable)?;
        sync_directory(&self.directory).map_err(|_| Error::Unavailable)
    }
}

fn terminal_reply(reply: &Value) -> bool {
    (reply["dispatch"] == "not_sent" && reply["status"] == "refused")
        || (reply["dispatch"] == "sent"
            && matches!(reply["status"].as_str(), Some("verified" | "delivered")))
}

pub fn proved_reply(reply: &Value) -> bool {
    (reply["status"] == "verified"
        && reply["dispatch"] == "sent"
        && reply["requiresVerification"] != true)
        || (reply["status"] == "refused" && reply["dispatch"] == "not_sent")
}

fn receipt_summary(id: &str, reply: &Value) -> Value {
    let mut saved = serde_json::Map::new();
    for field in [
        "status",
        "progress",
        "dispatch",
        "effect",
        "requiresVerification",
        "executor",
        "source",
        "phase",
        "fallbackReason",
        "reason",
    ] {
        if let Some(value) = reply.get(field) {
            saved.insert(field.into(), value.clone());
        }
    }
    if let Ok(proof) =
        serde_json::from_value::<crate::document::FileEvidence>(reply["fileEvidence"].clone())
    {
        if proof.valid() {
            saved.insert("fileEvidence".into(), json!(proof));
        }
    }
    saved.insert("id".into(), json!(id));
    Value::Object(saved)
}

pub fn valid_instance(instance: &str) -> bool {
    instance.len() == 64 && instance.bytes().all(|byte| byte.is_ascii_hexdigit())
}
