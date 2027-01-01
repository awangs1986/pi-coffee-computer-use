use cu_core::posix_apps::Program;
use std::collections::BTreeMap;
use std::os::unix::fs::PermissionsExt;
use std::process::{Child, Command, Stdio};

pub fn start(
    program: &Program,
    environment: Option<&BTreeMap<String, String>>,
    current: impl FnOnce() -> bool,
) -> Result<Child, &'static str> {
    if !program
        .executable
        .metadata()
        .is_ok_and(|item| item.is_file() && item.permissions().mode() & 0o111 != 0)
    {
        return Err("program_unavailable");
    }
    let mut command = Command::new(&program.executable);
    command
        .args(&program.args)
        .env_clear()
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    if let Some(environment) = environment {
        command.envs(environment);
    } else {
        command.env("PATH", "/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin");
        for key in ["HOME", "USER", "LOGNAME", "LANG", "TMPDIR"] {
            if let Some(value) = std::env::var_os(key) {
                command.env(key, value);
            }
        }
    }
    let default = environment
        .and_then(|env| env.get("HOME"))
        .map(std::path::PathBuf::from)
        .or_else(std::env::home_dir);
    if let Some(cwd) = program.cwd.as_ref().or(default.as_ref()) {
        command.current_dir(cwd);
    }
    if !current() {
        return Err("binding_changed");
    }
    command.spawn().map_err(|_| "launch_unavailable")
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::posix_processes::{snapshot, Started};
    use serde_json::json;

    #[test]
    fn configured_application_and_resource_probe_agree_on_the_native_process() {
        let program = Program {
            executable: "/bin/sleep".into(),
            args: vec!["2".into()],
            cwd: None,
        };
        let mut child = start(&program, None, || true).unwrap();
        let pid = child.id();
        let started = Started::identify(pid);
        let view = snapshot(&"a".repeat(64), &json!([pid]));
        child.kill().unwrap();
        child.wait().unwrap();
        let receipt = started
            .unwrap()
            .receipt(&"a".repeat(64), "example", "Wait")
            .unwrap();
        assert_eq!(
            view.unwrap()["processes"][0]["createdAt"],
            receipt["createdAt"]
        );
        assert_eq!(receipt["pid"], pid);
    }
}
