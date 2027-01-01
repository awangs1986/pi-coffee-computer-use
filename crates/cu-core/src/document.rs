//! The trusted document target and the file evidence shared by the Host and worker.
use crate::journal::{digest, valid_instance};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SaveTarget {
    pub path: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sha256: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub expected_text: Option<String>,
}

impl SaveTarget {
    pub fn validate(mut self) -> Result<Self, &'static str> {
        if self.path.is_empty() || self.path.contains('\0') {
            return Err("invalid_file_target");
        }
        if let Some(sha) = &mut self.sha256 {
            sha.make_ascii_lowercase();
            if !valid_instance(sha) {
                return Err("invalid_file_target");
            }
        }
        Ok(self)
    }

    pub fn path_key(&self) -> String {
        let path = if cfg!(windows) {
            self.path.to_lowercase()
        } else {
            self.path.clone()
        };
        digest(json!(path).to_string().as_bytes())
    }

    pub fn key(&self) -> String {
        digest(
            json!([self.path_key(), self.sha256, self.expected_text])
                .to_string()
                .as_bytes(),
        )
    }

    pub fn assess(&self, before: Option<&str>, snapshot: Snapshot) -> Option<FileEvidence> {
        if before == Some(&snapshot.sha256)
            || self
                .sha256
                .as_ref()
                .is_some_and(|expected| expected != &snapshot.sha256)
        {
            return None;
        }
        let encoding = match &self.expected_text {
            Some(text) => Some(encoding_of(text, &snapshot.sha256)?),
            None => None,
        };
        let state = if self.sha256.is_some() || encoding.is_some() {
            EvidenceState::DiskVerified
        } else {
            EvidenceState::FileChanged
        };
        Some(FileEvidence {
            state,
            snapshot,
            encoding,
        })
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Deserialize, Serialize)]
pub struct Snapshot {
    pub sha256: String,
    pub bytes: u64,
}

#[derive(Clone, Debug, PartialEq, Eq, Deserialize, Serialize)]
pub struct Subject {
    pub subject: String,
    pub process: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub document: Option<String>,
}

impl Subject {
    pub fn new(pid: u32, birth: u64, window: u64, document: Option<(usize, &str)>) -> Self {
        Self {
            subject: digest(
                json!([pid, birth.to_string(), window])
                    .to_string()
                    .as_bytes(),
            ),
            process: Self::process_key(pid, birth),
            document: document
                .map(|(index, name)| digest(json!([index, name]).to_string().as_bytes())),
        }
    }

    pub fn process_key(pid: u32, birth: u64) -> String {
        digest(json!([pid, birth.to_string()]).to_string().as_bytes())
    }

    pub fn valid(&self) -> bool {
        valid_instance(&self.subject)
            && valid_instance(&self.process)
            && self.document.as_deref().is_none_or(valid_instance)
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Deserialize, Serialize)]
pub struct SaveProof {
    #[serde(flatten)]
    pub subject: Subject,
    pub path: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sha256: Option<String>,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct SaveWitness {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub before: Option<String>,
    pub spec: String,
    pub proof: SaveProof,
}

#[derive(Clone, Debug, PartialEq, Eq, Deserialize, Serialize)]
pub struct CloseTarget {
    pub subject: Subject,
    pub pid: u32,
    pub birth: u64,
    pub window: u64,
}

impl CloseTarget {
    pub fn valid(&self) -> bool {
        let identity = Subject::new(self.pid, self.birth, self.window, None);
        self.pid > 1
            && self.birth != 0
            && self.window != 0
            && self.subject.valid()
            && self.subject.subject == identity.subject
            && self.subject.process == identity.process
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum EvidenceState {
    DiskVerified,
    FileChanged,
}

#[derive(Clone, Debug, PartialEq, Eq, Deserialize, Serialize)]
pub struct FileEvidence {
    pub state: EvidenceState,
    #[serde(flatten)]
    pub snapshot: Snapshot,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub encoding: Option<Encoding>,
}

impl FileEvidence {
    pub fn valid(&self) -> bool {
        valid_instance(&self.snapshot.sha256)
            && self.snapshot.bytes <= 9_007_199_254_740_991
            && (self.state == EvidenceState::DiskVerified || self.encoding.is_none())
    }

    /// Path-only changes are useful observations, not a content match.
    pub fn content_verified(&self) -> bool {
        self.valid() && self.state == EvidenceState::DiskVerified
    }

    pub fn effect(&self) -> &'static str {
        match self.state {
            EvidenceState::DiskVerified => "disk_verified",
            EvidenceState::FileChanged => "file_changed",
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum Encoding {
    Utf8,
    Utf8Bom,
    Utf16leBom,
    Utf16beBom,
}

pub fn encoding_of(text: &str, sha: &str) -> Option<Encoding> {
    let lf = text.replace("\r\n", "\n");
    let crlf = lf.replace('\n', "\r\n");
    for candidate in [lf, crlf] {
        if digest(candidate.as_bytes()) == sha {
            return Some(Encoding::Utf8);
        }
        let bom = format!("\u{feff}{candidate}");
        if digest(bom.as_bytes()) == sha {
            return Some(Encoding::Utf8Bom);
        }
        let le: Vec<u8> = bom.encode_utf16().flat_map(u16::to_le_bytes).collect();
        if digest(&le) == sha {
            return Some(Encoding::Utf16leBom);
        }
        let be: Vec<u8> = bom.encode_utf16().flat_map(u16::to_be_bytes).collect();
        if digest(&be) == sha {
            return Some(Encoding::Utf16beBom);
        }
    }
    None
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum SaveAction {
    Save,
    SaveAs,
    Candidate,
}

impl SaveAction {
    pub fn of(steps: &Value) -> Option<Self> {
        let step = steps.as_array()?.first()?;
        let key = match step["op"].as_str()? {
            "invoke" | "click" | "doubleClick" => return Some(Self::Candidate),
            "key" => step["key"].as_str(),
            "keys" => match step["keys"].as_array()?.as_slice() {
                [key] => key.as_str(),
                _ => None,
            },
            _ => None,
        }?;
        match key.to_ascii_lowercase().as_str() {
            "ctrl+s" | "cmd+s" => Some(Self::Save),
            "ctrl+shift+s" | "shift+ctrl+s" | "cmd+shift+s" | "shift+cmd+s" => Some(Self::SaveAs),
            "enter" => Some(Self::Candidate),
            _ => None,
        }
    }

    pub fn explicit(self) -> bool {
        matches!(self, Self::Save | Self::SaveAs)
    }
}
