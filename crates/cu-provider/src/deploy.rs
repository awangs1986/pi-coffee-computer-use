//! Managed bootstrap. Each outbound attempt is reserved on the same
//! target before the Host starts a transfer. A subsequent Provider can probe
//! the original stage, but can never resend that attempt.
use crate::broker::Broker;
use base64::{engine::general_purpose::STANDARD, Engine};
use cu_core::journal::target_directory;
use cu_core::protocol::Binding;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::fs::{self, File, OpenOptions};
use std::io::{self, Read, Write};
use std::path::{Path, PathBuf};
use std::time::Duration;

#[path = "posix_deploy.rs"]
mod posix;

const COMMAND_TIMEOUT: Duration = Duration::from_secs(60);
const TRANSFER_TIMEOUT: Duration = Duration::from_secs(180);
const MAX_PACKAGE: u64 = 256 * 1024 * 1024;
// The text fallback must fit after adding Base64 overhead.
const CHUNK_SIZE: usize = 32 * 1024;
const CHUNK_CONCURRENCY: usize = 4;
const TIERS: [Tier; 4] = [Tier::LocalSend, Tier::Scp, Tier::Stream, Tier::Chunks];

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Package {
    source: PathBuf,
    sha256: String,
    manifest_sha256: String,
    size: u64,
    #[serde(default)]
    parallel_chunks: bool,
}

impl Package {
    pub fn valid(&self) -> bool {
        fn hash(input: &str) -> bool {
            input.len() == 64
                && input
                    .bytes()
                    .all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase())
        }
        self.source.is_absolute()
            && hash(&self.sha256)
            && hash(&self.manifest_sha256)
            && (1..=MAX_PACKAGE).contains(&self.size)
    }

    fn verified_source(&self) -> Result<File, &'static str> {
        let path = &self.source;
        let file = File::open(path).map_err(|_| "deployment_asset_missing")?;
        let meta = fs::symlink_metadata(path).map_err(|_| "deployment_asset_missing")?;
        if !meta.is_file() || meta.len() != self.size {
            return Err("deployment_asset_mismatch");
        }
        let mut file = io::BufReader::new(file);
        let mut hasher = Sha256::new();
        let count = io::copy(&mut file.by_ref().take(self.size + 1), &mut hasher)
            .map_err(|_| "deployment_asset_mismatch")?;
        if count != self.size || format!("{:x}", hasher.finalize()) != self.sha256 {
            return Err("deployment_asset_mismatch");
        }
        let mut file = file.into_inner();
        std::io::Seek::rewind(&mut file).map_err(|_| "deployment_asset_mismatch")?;
        Ok(file)
    }
}

#[derive(Clone, Copy, Deserialize, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
enum Tier {
    LocalSend,
    Scp,
    Stream,
    Chunks,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct Attempt {
    operation_id: String,
    tier: Tier,
    build_id: String,
    sha256: String,
    size: u64,
    installing: bool,
    #[serde(default = "windows_platform")]
    platform: String,
}

fn windows_platform() -> String {
    "windows".into()
}

impl Attempt {
    fn new(
        tier: Tier,
        build_id: &str,
        package: &Package,
        platform: &str,
    ) -> Result<Self, &'static str> {
        let mut random = [0u8; 16];
        getrandom::fill(&mut random).map_err(|_| "deployment_identity_unavailable")?;
        let operation_id = format!("{:032x}", u128::from_be_bytes(random));
        Ok(Self {
            operation_id,
            tier,
            build_id: build_id.into(),
            sha256: package.sha256.clone(),
            size: package.size,
            installing: false,
            platform: platform.into(),
        })
    }

    fn matches(&self, build_id: &str, package: &Package, platform: &str) -> bool {
        self.platform == platform
            && self.build_id == build_id
            && self.sha256 == package.sha256
            && self.size == package.size
            && self.operation_id.len() == 32
            && self.operation_id.bytes().all(|b| b.is_ascii_hexdigit())
    }

    fn path(&self) -> String {
        format!("$zip=Join-Path $base '{}.zip'\n", self.operation_id)
    }

    fn evidence(&self, state: &str) -> Value {
        json!({"operationId":self.operation_id,"method":self.tier,"state":state,
            "bytes":self.size,"sha256":self.sha256})
    }
}

struct Checkpoint {
    directory: PathBuf,
    _lock: File,
}

impl Checkpoint {
    fn open(root: &Path, binding: &Binding) -> Result<Self, &'static str> {
        let directory = target_directory(root, binding);
        let mut builder = fs::DirBuilder::new();
        builder.recursive(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::DirBuilderExt;
            builder.mode(0o700);
        }
        builder
            .create(&directory)
            .map_err(|_| "deployment_state_unavailable")?;
        let mut options = OpenOptions::new();
        options.read(true).write(true).create(true).truncate(false);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            options.mode(0o600);
        }
        let lock = options
            .open(directory.join("deployment.lock"))
            .map_err(|_| "deployment_state_unavailable")?;
        lock.try_lock().map_err(|_| "deployment_busy")?;
        Ok(Self {
            directory,
            _lock: lock,
        })
    }

    fn path(&self) -> PathBuf {
        self.directory.join("deployment.pending")
    }

    fn pending(&self) -> Result<Option<Attempt>, &'static str> {
        let file = match File::open(self.path()) {
            Ok(file) => file,
            Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(None),
            Err(_) => return Err("deployment_state_unavailable"),
        };
        let mut data = Vec::new();
        file.take(4097)
            .read_to_end(&mut data)
            .map_err(|_| "deployment_state_unavailable")?;
        if data.len() > 4096 {
            return Err("deployment_state_unavailable");
        }
        serde_json::from_slice(&data)
            .map(Some)
            .map_err(|_| "deployment_state_unavailable")
    }

    fn write(&self, attempt: &Attempt) -> Result<(), &'static str> {
        let mut stage = tempfile::NamedTempFile::new_in(&self.directory)
            .map_err(|_| "deployment_state_unavailable")?;
        serde_json::to_writer(&mut stage, attempt).map_err(|_| "deployment_state_unavailable")?;
        stage
            .as_file()
            .sync_all()
            .map_err(|_| "deployment_state_unavailable")?;
        stage
            .persist(self.path())
            .map_err(|_| "deployment_state_unavailable")?;
        self.sync()
    }

    fn clear(&self) -> Result<(), &'static str> {
        fs::remove_file(self.path()).map_err(|_| "deployment_state_unavailable")?;
        self.sync()
    }

    fn sync(&self) -> Result<(), &'static str> {
        #[cfg(unix)]
        for name in self.directory.ancestors().take(3) {
            File::open(name)
                .and_then(|dir| dir.sync_all())
                .map_err(|_| "deployment_state_unavailable")?;
        }
        Ok(())
    }
}

pub fn pending(root: &Path, binding: &Binding) -> Result<bool, &'static str> {
    target_directory(root, binding)
        .join("deployment.pending")
        .try_exists()
        .map_err(|_| "deployment_state_unavailable")
}

struct Bootstrap<'a, W> {
    broker: &'a mut Broker<W>,
    shell: &'static str,
    package: &'a Package,
    build_id: &'a str,
}

trait Deployment {
    fn authorize(&mut self) -> Result<(), &'static str>;
    fn preflight(&self, attempt: &Attempt) -> Result<(), &'static str>;
    fn cached(&mut self) -> Result<bool, &'static str>;
    fn staged(&mut self, attempt: &Attempt) -> Result<bool, &'static str>;
    fn transfer_status(&mut self, attempt: &Attempt) -> Result<Value, &'static str>;
    fn attempt(&mut self, stage: &Attempt, source: &mut File) -> bool;
    fn install(&mut self, attempt: &Attempt) -> Result<(), &'static str>;
    fn cleanup(&mut self, attempt: &Attempt) -> Result<(), &'static str>;
    fn launch(&self, evidence: Value) -> Result<Value, &'static str>;
}

#[derive(Deserialize)]
struct Output {
    code: i32,
    stdout: String,
}

fn authorized(broker: &mut Broker<impl Write>) -> Result<(), &'static str> {
    if broker.cancelled()
        || broker.host("current", json!({}), COMMAND_TIMEOUT)? != true
        || broker.cancelled()
    {
        return Err("binding_changed");
    }
    Ok(())
}

impl<W: Write> Bootstrap<'_, W> {
    fn command(&self, body: &str) -> Result<String, &'static str> {
        let hash = &self.package.sha256;
        let manifest = &self.package.manifest_sha256;
        let prefix = &hash[..16];
        let source = format!(
            r#"
$ErrorActionPreference='Stop'
$ProgressPreference='SilentlyContinue'
$hash='{hash}'
$manifest='{manifest}'
if(![Environment]::Is64BitProcess){{exit 11}}
$parent=Join-Path $env:LOCALAPPDATA 'ComputerUse'
$base=Join-Path $parent 'windows'
$dest=Join-Path $base 'rust-{prefix}'
foreach($p in @($parent,$base)){{
 [void][IO.Directory]::CreateDirectory($p)
 if([IO.File]::GetAttributes($p) -band 1024){{exit 12}}
}}
function Valid($dir){{
 try{{
  if(![IO.Directory]::Exists($dir) -or ([IO.File]::GetAttributes($dir) -band 1024)){{return $false}}
  $m=Join-Path $dir 'files.json'
  if((Get-FileHash -LiteralPath $m).Hash -ne $manifest){{return $false}}
  $map=[IO.File]::ReadAllText($m)|ConvertFrom-Json
  $count=0
  foreach($item in (Get-ChildItem -LiteralPath $dir -Force -Recurse)){{
   if($item.Attributes -band 1024){{return $false}}
   if(!$item.PSIsContainer){{$count++}}
  }}
  foreach($k in $map.PSObject.Properties){{
   if($k.Name -notmatch '^[a-zA-Z0-9_.-]+(/[a-zA-Z0-9_.-]+)*$' -or ($k.Name.Split('/') -contains '..')){{return $false}}
   if((Get-FileHash -LiteralPath (Join-Path $dir $k.Name)).Hash -ne $k.Value){{return $false}}
   $count--
  }}
  return $count -eq 1
 }}catch{{return $false}}
}}
{body}"#
        );
        let encoded = STANDARD.encode(
            source
                .encode_utf16()
                .flat_map(u16::to_le_bytes)
                .collect::<Vec<_>>(),
        );
        let command = format!(
            "{} -NoLogo -NoProfile -NonInteractive -ExecutionPolicy RemoteSigned -EncodedCommand {encoded}",
            self.shell
        );
        if command.len() > 8000 {
            return Err("bootstrap_too_large");
        }
        Ok(command)
    }

    fn send(&mut self, body: &str, input: Option<&[u8]>) -> Result<String, &'static str> {
        let command = self.command(body)?;
        let reply = execute(self.broker, &command, input)?;
        match reply.code {
            0 => Ok(reply.stdout.trim().to_owned()),
            11 => Err("unsupported_architecture"),
            12 => Err("deployment_directory_not_private"),
            13 => Err("desktop_hash_mismatch"),
            14 => Err("desktop_package_invalid"),
            _ => Err("deployment_command_failed"),
        }
    }
}

impl<W: Write> Deployment for Bootstrap<'_, W> {
    fn authorize(&mut self) -> Result<(), &'static str> {
        authorized(self.broker)
    }

    fn preflight(&self, attempt: &Attempt) -> Result<(), &'static str> {
        self.command(&verify(attempt)).map(|_| ())
    }

    fn cached(&mut self) -> Result<bool, &'static str> {
        let state = self.send("if(Valid $dest){'ready'}else{'need'}", None)?;
        match state.as_str() {
            "ready" => Ok(true),
            "need" => Ok(false),
            _ => Err("deployment_probe_failed"),
        }
    }

    fn staged(&mut self, attempt: &Attempt) -> Result<bool, &'static str> {
        match self
            .send(&format!("{}{}", attempt.path(), verify(attempt)), None)?
            .as_str()
        {
            "ready" => Ok(true),
            "unconfirmed" => Ok(false),
            _ => Err("deployment_probe_failed"),
        }
    }

    fn transfer_status(&mut self, attempt: &Attempt) -> Result<Value, &'static str> {
        authorized(self.broker)?;
        let reply = self.broker.host(
            "transfer.status",
            json!({"operationId":attempt.operation_id,"method":attempt.tier}),
            COMMAND_TIMEOUT,
        );
        authorized(self.broker)?;
        Ok(reply.unwrap_or(Value::Null))
    }

    fn attempt(&mut self, stage: &Attempt, source: &mut File) -> bool {
        match stage.tier {
            Tier::LocalSend | Tier::Scp | Tier::Stream => {
                let args = if stage.tier == Tier::Stream {
                    match self.command(&format!(
                        "{}$remaining={}\n{RECEIVE}",
                        stage.path(),
                        stage.size
                    )) {
                        Ok(command) => json!({"command":command}),
                        Err(_) => return false,
                    }
                } else {
                    let destination = self.send(&format!(
                        "{}[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false)\n[Console]::WriteLine($zip)",
                        stage.path()
                    ), None);
                    let Ok(destination) = destination else {
                        return false;
                    };
                    if !valid_destination(&destination, &stage.operation_id) {
                        return false;
                    }
                    json!({"destination":destination})
                };
                let mut args = args;
                args["operationId"] = json!(stage.operation_id);
                args["source"] = json!(self.package.source);
                args["size"] = json!(stage.size);
                args["sha256"] = json!(stage.sha256);
                let method = match stage.tier {
                    Tier::LocalSend => "transfer.localSend",
                    Tier::Scp => "transfer.scp",
                    Tier::Stream => "transfer.stream",
                    Tier::Chunks => unreachable!(),
                };
                if authorized(self.broker).is_err() {
                    return false;
                }
                self.broker
                    .host(method, args, TRANSFER_TIMEOUT)
                    .is_ok_and(|reply| not_sent(&reply, stage))
            }
            Tier::Chunks => {
                let _ = self.chunks(stage, source);
                false
            }
        }
    }

    fn install(&mut self, attempt: &Attempt) -> Result<(), &'static str> {
        self.install_windows(attempt)
    }

    fn cleanup(&mut self, attempt: &Attempt) -> Result<(), &'static str> {
        self.cleanup_windows(attempt)
    }

    fn launch(&self, evidence: Value) -> Result<Value, &'static str> {
        self.launch_windows(evidence)
    }
}

impl<W: Write> Bootstrap<'_, W> {
    fn chunks(&mut self, stage: &Attempt, source: &mut File) -> Result<(), &'static str> {
        let mut buffer = vec![0; CHUNK_SIZE];
        let mut left = stage.size as usize;
        let count = left.div_ceil(CHUNK_SIZE);
        let mut batch = Vec::new();
        for i in 0..count {
            let take = left.min(CHUNK_SIZE);
            source
                .read_exact(&mut buffer[..take])
                .map_err(|_| "deployment_asset_mismatch")?;
            let mut encoded = STANDARD.encode(&buffer[..take]);
            encoded.push('\n');
            let script = format!(
                r#"{}$encoded=[byte[]]::new({})
$in=[Console]::OpenStandardInput()
$offset=0
while($offset -lt $encoded.Length){{
 $n=$in.Read($encoded,$offset,$encoded.Length-$offset)
 if($n -eq 0){{exit 15}}
 $offset+=$n
}}
$part=[Convert]::FromBase64String([Text.Encoding]::ASCII.GetString($encoded))
if($part.Length -ne {take}){{exit 15}}
$out=[IO.File]::Open($zip+'.{i}','CreateNew','Write','None')
try{{$out.Write($part,0,$part.Length)}}finally{{$out.Dispose()}}"#,
                stage.path(),
                encoded.len()
            );
            if self.package.parallel_chunks {
                batch.push(
                    json!({"command":self.command(&script)?,"input":STANDARD.encode(encoded)}),
                );
                if batch.len() == CHUNK_CONCURRENCY || i + 1 == count {
                    self.write_chunk_batch(std::mem::take(&mut batch))?;
                }
            } else {
                self.send(&script, Some(encoded.as_bytes()))?;
            }
            left -= take;
        }
        self.send(
            &format!(
                r#"{}$out=[IO.File]::Open($zip,'CreateNew','Write','None')
try{{
 for($i=0;$i -lt {count};$i++){{
  $in=[IO.File]::OpenRead($zip+'.'+$i)
  try{{$in.CopyTo($out)}}finally{{$in.Dispose()}}
 }}
}}finally{{$out.Dispose()}}"#,
                stage.path()
            ),
            None,
        )?;
        Ok(())
    }

    fn write_chunk_batch(&mut self, jobs: Vec<Value>) -> Result<(), &'static str> {
        authorized(self.broker)?;
        let count = jobs.len();
        let reply = self
            .broker
            .host("ssh.executeBatch", json!({"jobs":jobs}), COMMAND_TIMEOUT)?;
        authorized(self.broker)?;
        let replies: Vec<Output> =
            serde_json::from_value(reply).map_err(|_| "invalid_ssh_reply")?;
        if replies.len() != count
            || replies
                .iter()
                .any(|row| row.code != 0 || row.stdout.len() > 8192)
        {
            return Err("deployment_command_failed");
        }
        Ok(())
    }

    fn install_windows(&mut self, attempt: &Attempt) -> Result<(), &'static str> {
        let body = format!(
            r#"{}
if(!(Valid $dest)){{
 if(!({})){{exit 13}}
 $stage=Join-Path $base ([guid]::NewGuid().ToString('N'))
 $old=$stage+'.previous'
 try{{
  Add-Type -AssemblyName System.IO.Compression.FileSystem
  [IO.Compression.ZipFile]::ExtractToDirectory($zip,$stage)
  if(!(Valid $stage)){{exit 14}}
  if([IO.Directory]::Exists($dest)){{[IO.Directory]::Move($dest,$old)}}
  try{{[IO.Directory]::Move($stage,$dest)}}catch{{
   if([IO.Directory]::Exists($old) -and ![IO.Directory]::Exists($dest)){{[IO.Directory]::Move($old,$dest)}}
   throw
  }}
 }}finally{{if([IO.Directory]::Exists($stage)){{[IO.Directory]::Delete($stage,$true)}}}}
}}
if(!(Valid $dest)){{exit 14}}
'ready'"#,
            attempt.path(),
            condition(attempt)
        );
        if self.send(&body, None)? != "ready" {
            return Err("deployment_install_unconfirmed");
        }
        Ok(())
    }

    fn cleanup_windows(&mut self, attempt: &Attempt) -> Result<(), &'static str> {
        let count = if attempt.tier == Tier::Chunks {
            (attempt.size as usize).div_ceil(CHUNK_SIZE)
        } else {
            0
        };
        self.send(&format!("{}[IO.File]::Delete($zip)\nfor($i=0;$i -lt {count};$i++){{[IO.File]::Delete($zip+'.'+$i)}}",
            attempt.path()), None)?;
        Ok(())
    }

    fn launch_windows(&self, evidence: Value) -> Result<Value, &'static str> {
        let command = self.command(&format!(
            "if(!(Valid $dest)){{exit 14}}\n& (Join-Path $dest 'cu-device.exe') --relay '{}' '{}'\nexit $LASTEXITCODE",
            self.build_id, self.shell
        ))?;
        let display = self.command(&format!(
            "if(!(Valid $dest)){{exit 14}}\n& (Join-Path $dest 'cu-device.exe') --display-state '{}'\nexit $LASTEXITCODE",
            self.build_id
        ))?;
        let once = self.command(&format!(
            "if(!(Valid $dest)){{exit 14}}\n& (Join-Path $dest 'cu-device.exe') --once '{}' '{}'\nexit $LASTEXITCODE",
            self.build_id, self.shell
        ))?;
        Ok(
            json!({"command":command,"commandOnce":once,"displayCommand":display,"deployment":evidence}),
        )
    }
}

// During cold start the Rust assistant does not exist yet. The system command
// uses the inherited SSH pipe, as R16 did, instead of the PowerShell console
// stream, which can stall on large redirected input. The single SDK import
// exposes that handle; all staging and acceptance policy stays in Rust.
const RECEIVE: &str = r#"Add-Type -Namespace CoffeeBootstrap -Name Native -MemberDefinition @'
[System.Runtime.InteropServices.DllImport("kernel32.dll")]
public static extern System.IntPtr GetStdHandle(int kind);
'@
$handle=[CoffeeBootstrap.Native]::GetStdHandle(-10)
if($handle -eq [IntPtr]::Zero -or $handle.ToInt64() -eq -1){exit 15}
$stdin=[Microsoft.Win32.SafeHandles.SafeFileHandle]::new($handle,$false)
$in=[IO.FileStream]::new($stdin,[IO.FileAccess]::Read,65536,$false)
try{
 $out=[IO.File]::Open($zip,'CreateNew','Write','None')
 try{
  $buffer=[byte[]]::new(65536)
  while($remaining -gt 0){
   $n=$in.Read($buffer,0,[Math]::Min($remaining,$buffer.Length))
   if($n -eq 0){exit 15}
   $out.Write($buffer,0,$n)
   $remaining-=$n
  }
  if($in.ReadByte() -ne -1){$out.SetLength(0);exit 15}
  $out.Flush($true)
 }finally{$out.Dispose()}
}finally{$in.Dispose()}"#;

fn condition(stage: &Attempt) -> String {
    format!(
        "[IO.File]::Exists($zip) -and !([IO.File]::GetAttributes($zip) -band 1024) \
         -and (Get-Item -LiteralPath $zip).Length -eq {} -and (Get-FileHash -LiteralPath $zip).Hash -eq $hash",
         stage.size
    )
}

fn verify(stage: &Attempt) -> String {
    format!("if({}){{'ready'}}else{{'unconfirmed'}}", condition(stage))
}

fn valid_destination(path: &str, id: &str) -> bool {
    let Some((drive, directories)) = path.split_once(":\\") else {
        return false;
    };
    let mut names = directories.rsplit('\\');
    drive.len() == 1
        && drive.as_bytes()[0].is_ascii_alphabetic()
        && names.next() == Some(format!("{id}.zip").as_str())
        && names.next() == Some("windows")
        && names.next() == Some("ComputerUse")
        && directories.split('\\').all(|name| {
            !name.is_empty()
                && !name.ends_with(['.', ' '])
                && name
                    .chars()
                    .all(|ch| ch.is_alphanumeric() || "_ .-".contains(ch))
        })
}

fn not_sent(reply: &Value, stage: &Attempt) -> bool {
    reply["operationId"] == stage.operation_id
        && matches!(reply["state"].as_str(), Some("not_sent" | "unavailable"))
}

fn execute(
    broker: &mut Broker<impl Write>,
    command: &str,
    input: Option<&[u8]>,
) -> Result<Output, &'static str> {
    authorized(broker)?;
    let reply = broker.host(
        "ssh.execute",
        json!({
            "command":command,"input":input.map(|data| STANDARD.encode(data))
        }),
        COMMAND_TIMEOUT,
    )?;
    authorized(broker)?;
    let output: Output = serde_json::from_value(reply).map_err(|_| "invalid_ssh_reply")?;
    if output.stdout.len() > 8192 {
        return Err("invalid_ssh_reply");
    }
    Ok(output)
}

pub fn read_recorded_receipt(
    broker: &mut Broker<impl Write>,
    command: &str,
    query: &Value,
) -> Result<Value, &'static str> {
    let mut input = Vec::new();
    cu_core::frame::write_frame(&mut input, query, 8192).map_err(|_| "invalid_receipt_query")?;
    let reply = execute(broker, command, Some(&input))?;
    if reply.code != 0 {
        return Err("receipt_unavailable");
    }
    serde_json::from_str(&reply.stdout).map_err(|_| "receipt_unavailable")
}

pub fn mac_setup_status(
    broker: &mut Broker<impl Write>,
    build_id: &str,
    package: &Package,
) -> Result<Value, &'static str> {
    posix::Bootstrap {
        broker,
        platform: "macos",
        package,
        build_id,
    }
    .setup_status()
}

pub fn start_mac_setup(
    broker: &mut Broker<impl Write>,
    prepared: &Value,
) -> Result<Value, &'static str> {
    let command = prepared["macSetup"].as_str().ok_or("guide_unavailable")?;
    setup_reply(execute(broker, command, None)?)
}

fn setup_reply(output: Output) -> Result<Value, &'static str> {
    if output.code != 0 {
        return Err("guide_unavailable");
    }
    let raw: Value = serde_json::from_str(&output.stdout).map_err(|_| "guide_status_invalid")?;
    let state = raw["state"]
        .as_str()
        .filter(|state| {
            matches!(
                *state,
                "ready" | "pending" | "deferred" | "unavailable" | "not_started"
            )
        })
        .ok_or("guide_status_invalid")?;
    let mut result = json!({"state":state});
    if let Some(step) = raw["step"]
        .as_str()
        .filter(|step| matches!(*step, "accessibility" | "screen" | "verify"))
    {
        result["step"] = json!(step);
    }
    if let Some(reason) = raw["reason"].as_str().filter(|reason| {
        matches!(
            *reason,
            "desktop_locked"
                | "desktop_session_changed"
                | "guide_storage_unavailable"
                | "guide_capture_unverified"
                | "guide_window_required"
                | "guide_status_invalid"
                | "guide_launch_failed"
                | "guide_invalid_application"
                | "mac_driver_mismatch"
                | "mac_app_missing"
                | "mac_app_signature_invalid"
                | "mac_guide_signature_invalid"
                | "mac_daemon_unavailable"
                | "mac_daemon_return_unconfirmed"
        )
    }) {
        result["reason"] = json!(reason);
    }
    Ok(result)
}

pub fn prepare(
    broker: &mut Broker<impl Write>,
    root: &Path,
    binding: &Binding,
    build_id: &str,
    package: &Package,
    platform: &str,
) -> Result<Value, &'static str> {
    let checkpoint = Checkpoint::open(root, binding)?;
    let pending = checkpoint.pending()?;
    if pending
        .as_ref()
        .is_some_and(|stage| !stage.matches(build_id, package, platform))
    {
        return Err("deployment_pending");
    }
    if platform != "windows" {
        let mut bootstrap = posix::Bootstrap {
            broker,
            platform,
            package,
            build_id,
        };
        return prepare_package(
            &mut bootstrap,
            &checkpoint,
            pending,
            build_id,
            package,
            platform,
            &TIERS[..3],
        );
    }
    let mut shell = None;
    for name in ["powershell.exe", "pwsh.exe"] {
        match execute(broker, &format!("where.exe /q {name}"), None)?.code {
            0 => {
                shell = Some(name);
                break;
            }
            1 => continue,
            _ => return Err("shell_probe_failed"),
        }
    }
    let mut bootstrap = Bootstrap {
        broker,
        shell: shell.ok_or("powershell_unavailable")?,
        package,
        build_id,
    };
    prepare_package(
        &mut bootstrap,
        &checkpoint,
        pending,
        build_id,
        package,
        platform,
        &TIERS,
    )
}

fn prepare_package(
    bootstrap: &mut impl Deployment,
    checkpoint: &Checkpoint,
    pending: Option<Attempt>,
    build_id: &str,
    package: &Package,
    platform: &str,
    tiers: &[Tier],
) -> Result<Value, &'static str> {
    let cached = bootstrap.cached()?;
    let mut first = 0;
    if let Some(mut pending) = pending {
        if pending.installing {
            if !cached {
                return Err("deployment_install_unconfirmed");
            }
            bootstrap.cleanup(&pending)?;
            checkpoint.clear()?;
            return bootstrap.launch(pending.evidence("reused"));
        }
        if bootstrap.staged(&pending)? {
            return finish(bootstrap, checkpoint, &mut pending);
        }
        let receipt = bootstrap.transfer_status(&pending)?;
        if receipt["operationId"] == pending.operation_id
            && receipt["state"] == "staged"
            && bootstrap.staged(&pending)?
        {
            return finish(bootstrap, checkpoint, &mut pending);
        }
        if !not_sent(&receipt, &pending) {
            return Err("deployment_pending");
        }
        bootstrap.authorize()?;
        first = tiers
            .iter()
            .position(|tier| *tier == pending.tier)
            .ok_or("deployment_pending")?
            + 1;
        checkpoint.clear()?;
    }
    if cached {
        return bootstrap.launch(json!({"cached":true,"bytes":0,"sha256":package.sha256}));
    }
    let mut source = package.verified_source()?;
    for &tier in tiers.iter().skip(first) {
        let mut stage = Attempt::new(tier, build_id, package, platform)?;
        // Also check the size of the largest fixed command before initiating
        // an upload. An unsupported command never leaves a staged payload.
        bootstrap.preflight(&stage)?;
        bootstrap.authorize()?;
        checkpoint.write(&stage)?;
        let absent = bootstrap.attempt(&stage, &mut source);
        bootstrap.authorize()?;
        if bootstrap.staged(&stage)? {
            return finish(bootstrap, checkpoint, &mut stage);
        }
        if !absent {
            let receipt = bootstrap.transfer_status(&stage)?;
            if receipt["operationId"] == stage.operation_id
                && receipt["state"] == "staged"
                && bootstrap.staged(&stage)?
            {
                return finish(bootstrap, checkpoint, &mut stage);
            }
            if !not_sent(&receipt, &stage) {
                return Err("deployment_pending");
            }
        }
        checkpoint.clear()?;
    }
    Err("deployment_transfer_unavailable")
}

fn finish(
    bootstrap: &mut impl Deployment,
    checkpoint: &Checkpoint,
    stage: &mut Attempt,
) -> Result<Value, &'static str> {
    bootstrap.authorize()?;
    stage.installing = true;
    checkpoint.write(stage)?;
    bootstrap.install(stage)?;
    bootstrap.cleanup(stage)?;
    checkpoint.clear()?;
    bootstrap.launch(stage.evidence("verified"))
}
