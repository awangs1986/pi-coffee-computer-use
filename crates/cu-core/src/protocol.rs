use serde::{Deserialize, Serialize};
use serde_json::Value;

pub const PROTOCOL_VERSION: u32 = 1;
pub const CUA_VERSION: &str = "0.84.1";
pub const ASSISTANT_VERSION: &str = env!("CARGO_PKG_VERSION");
const SAFE_INTEGER: u64 = 9_007_199_254_740_991;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Mode {
    View,
    Background,
    Control,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(untagged)]
pub enum Generation {
    Text(String),
    Number(i64),
}

impl Generation {
    fn valid(&self) -> bool {
        match self {
            Self::Text(value) => identifier(value),
            Self::Number(value) => value.unsigned_abs() <= SAFE_INTEGER,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Target {
    #[serde(alias = "domain", default = "default_purpose")]
    pub purpose: String,
    pub revision: String,
}

fn default_purpose() -> String {
    "default".into()
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Binding {
    pub scope: String,
    pub task: String,
    pub generation: Generation,
    pub target: Target,
}

impl Binding {
    pub fn valid(&self) -> bool {
        self.generation.valid()
            && [
                &self.scope,
                &self.task,
                &self.target.purpose,
                &self.target.revision,
            ]
            .into_iter()
            .all(|field| identifier(field))
    }
}

pub fn identifier(value: &str) -> bool {
    !value.trim().is_empty()
        && value.encode_utf16().count() <= 256
        && !value.contains(['\0', '\r', '\n'])
}

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct Request {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub id: Option<u64>,
    pub name: String,
    #[serde(default = "empty_object")]
    pub args: Value,
}

impl Request {
    pub fn valid(&self) -> bool {
        self.id
            .map_or(self.name == "ping", |id| id > 0 && id <= SAFE_INTEGER)
            && identifier(&self.name)
            && self.args.is_object()
    }
}

/// The original SSH command-mode envelope. The session capability travels in
/// stdin; the local worker advertises only its one-way endpoint identifier.
#[derive(Debug, Deserialize, Serialize)]
pub struct SingleCommand {
    session: String,
    #[serde(flatten)]
    pub request: Request,
}

impl SingleCommand {
    pub fn new(session: String, request: Request) -> Self {
        Self { session, request }
    }

    pub fn endpoint(&self) -> Result<String, &'static str> {
        if self.session.len() != 64
            || !self
                .session
                .bytes()
                .all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase())
            || !self.request.valid()
            || self.request.id.is_none()
            || (self.request.name == "open") != (self.request.id == Some(1))
        {
            return Err("invalid_session");
        }
        Ok(crate::journal::digest(self.session.as_bytes()))
    }
}

pub struct CommandSession {
    endpoint: String,
    last: u64,
    closed: bool,
}

impl CommandSession {
    pub fn new(endpoint: String) -> Self {
        Self {
            endpoint,
            last: 0,
            closed: false,
        }
    }

    pub fn accept(&mut self, command: SingleCommand) -> Result<Request, &'static str> {
        if self.closed
            || command.endpoint()? != self.endpoint
            || (self.last == 0) != (command.request.name == "open")
        {
            return Err("invalid_session");
        }
        let request = command.request;
        let id = request.id.ok_or("invalid_session")?;
        // A ping from another SSH process may reach the worker ahead of a
        // business request. It must never advance the business sequence.
        if request.name != "ping" {
            if id <= self.last {
                return Err("stale_request");
            }
            self.last = id;
        }
        self.closed = request.name == "close";
        Ok(request)
    }
}

fn empty_object() -> Value {
    Value::Object(Default::default())
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(untagged)]
pub enum Reply {
    Result {
        id: u64,
        result: Value,
    },
    Error {
        id: u64,
        error: String,
        #[serde(rename = "workerStarted", skip_serializing_if = "Option::is_none")]
        worker_started: Option<bool>,
    },
}

impl Reply {
    pub fn success(id: u64, result: Value) -> Self {
        Self::Result { id, result }
    }

    pub fn error(id: u64, error: impl Into<String>) -> Self {
        Self::Error {
            id,
            error: error.into(),
            worker_started: None,
        }
    }

    pub fn id(&self) -> u64 {
        match self {
            Self::Result { id, .. } | Self::Error { id, .. } => *id,
        }
    }
}
