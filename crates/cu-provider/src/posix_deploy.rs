//! Cold deployment to POSIX using the same Host reservation as Windows.
//! The shell only probes, stages, verifies and invokes the pinned binary.
use super::{
    authorized, execute, not_sent, Attempt, Broker, Deployment, Package, Tier, COMMAND_TIMEOUT,
    TRANSFER_TIMEOUT,
};
use serde_json::{json, Value};
use std::fs::File;
use std::io::Write;

pub(super) struct Bootstrap<'a, W> {
    pub broker: &'a mut Broker<W>,
    pub platform: &'a str,
    pub package: &'a Package,
    pub build_id: &'a str,
}

impl<W: Write> Bootstrap<'_, W> {
    fn command(&self, body: &str) -> Result<String, &'static str> {
        self.command_in_base(body, true)
    }

    fn command_in_base(&self, body: &str, create: bool) -> Result<String, &'static str> {
        let (kernel, cpu, stat, hash) = match self.platform {
            "linux" => ("Linux", "x86_64", "stat -c '%u:%a'", "/usr/bin/sha256sum"),
            "macos" => (
                "Darwin",
                "arm64",
                "stat -f '%u:%Lp'",
                "/usr/bin/shasum -a 256",
            ),
            _ => return Err("platform_mismatch"),
        };
        let verify_guide = if self.platform == "macos" {
            r#"[ ! -d "$1/PI Coffee Setup.app" ] ||
 /usr/bin/codesign --verify --strict --deep "$1/PI Coffee Setup.app" >/dev/null 2>&1 || return 1"#
        } else {
            ""
        };
        let prefix = &self.package.sha256[..16];
        let manifest = &self.package.manifest_sha256;
        let base_action = if create {
            r#"mkdir -p "$base""#
        } else {
            r#"if [ ! -e "$base" ] && [ ! -L "$base" ]; then echo '{"state":"not_started"}'; exit 0; fi"#
        };
        let shell = format!(
            r#"umask 077
PATH=/usr/bin:/bin:/usr/sbin:/sbin
LC_ALL=C
export PATH LC_ALL
unset TAR_OPTIONS GZIP BASH_ENV ENV CDPATH
[ "$(uname -s)" = '{kernel}' ] && [ "$(uname -m)" = '{cpu}' ] || exit 11
case "$HOME" in /*) ;; *) exit 12;; esac
base="$HOME/.pi-coffee-computer-use-posix"
dest="$base/rust-{prefix}"
{base_action}
[ ! -L "$base" ] && [ "$({stat} "$base")" = "$(id -u):700" ] || exit 12
checksum() {{ {hash} < "$1" | cut -d ' ' -f 1; }}
valid() {{
 [ -d "$1" ] && [ ! -L "$1" ] && [ "$({stat} "$1")" = "$(id -u):700" ] || return 1
 [ -f "$1/files.sha256" ] && [ ! -L "$1/files.sha256" ] || return 1
 [ "$(checksum "$1/files.sha256")" = '{manifest}' ] || return 1
 [ -z "$(find "$1" ! -type f ! -type d -print)" ] || return 1
 awk 'length($1)!=64 || $1 !~ /^[0-9a-f]+$/ || substr($0,65,2)!="  " ||
     substr($0,67) !~ /^[A-Za-z0-9_.@ ()-]+(\/[A-Za-z0-9_.@ ()-]+)*$/ ||
     substr($0,67) ~ /(^|\/)\.\.?(\/|$)/ {{ exit 1 }}' "$1/files.sha256" || return 1
 expected=$(wc -l < "$1/files.sha256")
 actual=$(find "$1" -type f -print | wc -l)
 [ "$actual" -eq "$((expected+1))" ] || return 1
 [ -x "$1/cu-device" ] && [ -x "$1/cua/cua-driver" ] || return 1
 (cd "$1" && {hash} -c files.sha256 >/dev/null) || return 1
 {verify_guide}
 return 0
}}
{body}"#
        );
        let command = format!("exec /bin/sh -ec '{}'", shell.replace('\'', r#"'\''"#));
        (command.len() <= 8000)
            .then_some(command)
            .ok_or("bootstrap_too_large")
    }

    pub fn setup_status(&mut self) -> Result<Value, &'static str> {
        let command = self.command_in_base(
            r#"if ! valid "$dest"; then echo '{"state":"not_started"}'; exit 0; fi
exec "$dest/cu-device" --mac-setup-status"#,
            false,
        )?;
        super::setup_reply(execute(self.broker, &command, None)?)
    }

    fn send(&mut self, body: &str) -> Result<String, &'static str> {
        let command = self.command(body)?;
        let reply = execute(self.broker, &command, None)?;
        match reply.code {
            0 => Ok(reply.stdout.trim().into()),
            11 => Err("unsupported_architecture"),
            12 => Err("deployment_directory_not_private"),
            13 => Err("desktop_hash_mismatch"),
            14 => Err("desktop_package_invalid"),
            _ => Err("deployment_command_failed"),
        }
    }
}

fn stage(attempt: &Attempt) -> String {
    let id = &attempt.operation_id;
    let size = attempt.size;
    let digest = &attempt.sha256;
    format!(
        r#"archive="$base/{id}.tar.gz"
verified_archive() {{
 [ -f "$archive" ] && [ ! -L "$archive" ] &&
 [ "$(wc -c < "$archive")" -eq {size} ] && [ "$(checksum "$archive")" = '{digest}' ]
}}
"#
    )
}

impl<W: Write> Deployment for Bootstrap<'_, W> {
    fn authorize(&mut self) -> Result<(), &'static str> {
        authorized(self.broker)
    }

    fn preflight(&self, attempt: &Attempt) -> Result<(), &'static str> {
        self.command(&stage(attempt)).map(|_| ())
    }

    fn cached(&mut self) -> Result<bool, &'static str> {
        match self
            .send("if valid \"$dest\"; then echo ready; else echo need; fi")?
            .as_str()
        {
            "ready" => Ok(true),
            "need" => Ok(false),
            _ => Err("deployment_probe_failed"),
        }
    }

    fn staged(&mut self, attempt: &Attempt) -> Result<bool, &'static str> {
        let body = format!(
            "{}if verified_archive; then echo ready; else echo unconfirmed; fi",
            stage(attempt)
        );
        match self.send(&body)?.as_str() {
            "ready" => Ok(true),
            "unconfirmed" => Ok(false),
            _ => Err("deployment_probe_failed"),
        }
    }

    fn transfer_status(&mut self, attempt: &Attempt) -> Result<Value, &'static str> {
        self.authorize()?;
        let status = self.broker.host(
            "transfer.status",
            json!({"operationId":attempt.operation_id,"method":attempt.tier}),
            COMMAND_TIMEOUT,
        );
        self.authorize()?;
        Ok(status.unwrap_or(Value::Null))
    }

    fn attempt(&mut self, attempt: &Attempt, _: &mut File) -> bool {
        let script = stage(attempt);
        let mut args = match attempt.tier {
            Tier::LocalSend | Tier::Scp => {
                let destination = self.send(&format!(r#"{script}printf '%s\n' "$archive""#));
                let Ok(destination) = destination else {
                    return false;
                };
                if !destination.starts_with('/')
                    || !destination.ends_with(&format!(
                        "/.pi-coffee-computer-use-posix/{}.tar.gz",
                        attempt.operation_id
                    ))
                    || destination
                        .split('/')
                        .any(|part| matches!(part, "." | ".."))
                    || !destination
                        .bytes()
                        .all(|byte| byte.is_ascii_alphanumeric() || b"/_.- ".contains(&byte))
                {
                    return false;
                }
                json!({"destination":destination})
            }
            Tier::Stream => {
                let Ok(command) = self.command(&format!(
                    r#"{script}
set -C
/bin/cat > "$archive"
verified_archive || exit 13"#
                )) else {
                    return false;
                };
                json!({"command":command})
            }
            Tier::Chunks => return false,
        };
        args["operationId"] = json!(attempt.operation_id);
        args["source"] = json!(self.package.source);
        args["size"] = json!(attempt.size);
        args["sha256"] = json!(attempt.sha256);
        let method = match attempt.tier {
            Tier::LocalSend => "transfer.localSend",
            Tier::Scp => "transfer.scp",
            Tier::Stream => "transfer.stream",
            Tier::Chunks => unreachable!(),
        };
        if self.authorize().is_err() {
            return false;
        }
        self.broker
            .host(method, args, TRANSFER_TIMEOUT)
            .is_ok_and(|reply| not_sent(&reply, attempt))
    }

    fn install(&mut self, attempt: &Attempt) -> Result<(), &'static str> {
        let id = &attempt.operation_id;
        let body = format!(
            r#"{}
if ! valid "$dest"; then
 verified_archive || exit 13
 unpack=$(mktemp -d "$base/.install.XXXXXXXX")
 backup="$base/.previous-{id}"
 trap 'find "$unpack" -depth -delete 2>/dev/null || true' EXIT
 /usr/bin/tar --no-same-owner --no-same-permissions -xzf "$archive" -C "$unpack" || exit 14
 valid "$unpack" || exit 14
 if [ -e "$dest" ] || [ -L "$dest" ]; then
  [ -d "$dest" ] && [ ! -L "$dest" ] && [ ! -e "$backup" ] && [ ! -L "$backup" ] || exit 14
  mv "$dest" "$backup" || exit 14
 fi
 if ! mv "$unpack" "$dest"; then
  if [ -d "$backup" ] && [ ! -e "$dest" ] && [ ! -L "$dest" ]; then mv "$backup" "$dest"; fi
  exit 14
 fi
fi
valid "$dest" || exit 14
echo ready"#,
            stage(attempt)
        );
        if self.send(&body)? == "ready" {
            Ok(())
        } else {
            Err("deployment_install_unconfirmed")
        }
    }

    fn cleanup(&mut self, attempt: &Attempt) -> Result<(), &'static str> {
        self.send(&format!(
            r#"{}
if [ -e "$archive" ] || [ -L "$archive" ]; then
 verified_archive || exit 13
 /bin/rm "$archive"
fi"#,
            stage(attempt)
        ))
        .map(|_| ())
    }

    fn launch(&self, evidence: Value) -> Result<Value, &'static str> {
        let build_id = self.build_id;
        let command = self.command(&format!(
            r#"
valid "$dest" || exit 14
exec "$dest/cu-device" --stdio '{build_id}' '{build_id}'"#
        ))?;
        let mut prepared = json!({"command":command,"deployment":evidence});
        prepared["receiptCommand"] = json!(self.command_in_base(
            r#"valid "$dest" || exit 14
exec "$dest/cu-device" --receipt-stdio"#,
            false,
        )?);
        if self.platform == "macos" {
            prepared["macSetup"] = json!(self.command(
                r#"valid "$dest" || exit 14
[ -x "$dest/PI Coffee Setup.app/Contents/MacOS/CoffeeSetup" ] || exit 14
exec "$dest/cu-device" --mac-setup-start"#
            )?);
        }
        Ok(prepared)
    }
}
