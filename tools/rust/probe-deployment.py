"""Exercise managed package staging over real SSH with an isolated destination.

This component probe stops before GUI launch. Missing transfer methods return
explicit not-sent results so a particular native transport can be selected.
"""

import argparse
import base64
import json
import os
import re
import subprocess
import sys
import tempfile
import uuid
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path


def frame(pipe, **fields):
    pipe.write(json.dumps(fields, separators=(",", ":")).encode() + b"\n")
    pipe.flush()


class Target:
    def __init__(self, args):
        self.peer = args.peer
        self.flags = [
            "-F", "/dev/null",
            "-o", "StrictHostKeyChecking=yes",
            "-o", "UpdateHostKeys=no",
            "-o", f"UserKnownHostsFile={args.known_hosts.resolve()}",
            "-o", "GlobalKnownHostsFile=/dev/null",
            "-o", "ConnectTimeout=8",
        ]
        self.directory = "cu-rust-probe-" + uuid.uuid4().hex
        self.control = tempfile.TemporaryDirectory(prefix="cu-ssh-")
        self.socket = str(Path(self.control.name) / "master")
        self.direct_exec = False

    def connect(self, sshpass, password):
        self.sshpass = sshpass
        self.password = password
        read, write = os.pipe()
        try:
            os.write(write, password + b"\n")
        finally:
            os.close(write)
        try:
            command = [
                sshpass, "-d", str(read), "ssh", *self.flags,
                "-fNM", "-S", self.socket, self.peer,
            ]
            result = subprocess.run(
                command, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL, timeout=18, pass_fds=(read,),
            )
            if result.returncode:
                raise RuntimeError(f"native_ssh_connect_{result.returncode}")
        finally:
            os.close(read)

    def native(self, program, arguments, data=None):
        try:
            return subprocess.run(
                [program, *self.flags, "-o", f"ControlPath={self.socket}",
                 "-o", "BatchMode=yes", *arguments],
                input=data if data is not None else b"", capture_output=True, timeout=30,
            )
        except subprocess.TimeoutExpired:
            raise RuntimeError(f"{program}_deadline") from None

    def direct(self, command, data):
        read, write = os.pipe()
        try:
            os.write(write, self.password + b"\n")
        finally:
            os.close(write)
        try:
            return subprocess.run(
                [self.sshpass, "-d", str(read), "ssh", *self.flags, "-T", self.peer, command],
                input=data if data is not None else b"", capture_output=True, timeout=30,
                pass_fds=(read,),
            )
        except subprocess.TimeoutExpired:
            raise RuntimeError("ssh_deadline") from None
        finally:
            os.close(read)

    def execute(self, command, data=None, isolated=True):
        if isolated:
            command = f'set "LOCALAPPDATA=%TEMP%\\{self.directory}"&&{command}'
        process = (self.direct(command, data) if self.direct_exec else
                   self.native("ssh", ["-T", self.peer, command], data))
        return {"code": process.returncode, "stdout": process.stdout.decode("utf-8", errors="replace")}

    def scp(self, source, destination):
        location = destination.replace("\\", "/")
        reply = self.native("scp", ["-s", "-q", source, f"{self.peer}:/{location}"])
        if reply.returncode:
            raise RuntimeError(f"native_scp_exit_{reply.returncode}")

    def cleanup(self):
        command = (
            f"$dir=Join-Path $env:TEMP '{self.directory}';"
            "if([IO.Directory]::Exists($dir)){[IO.Directory]::Delete($dir,$true)};"
            "if([IO.Directory]::Exists($dir)){exit 16}"
        )
        encoded = base64.b64encode(command.encode("utf-16-le")).decode()
        try:
            if Path(self.socket).exists():
                result = self.execute(f"powershell.exe -NoProfile -NonInteractive -EncodedCommand {encoded}", isolated=False)
                if result["code"] != 0:
                    raise RuntimeError(f"cleanup_unconfirmed_{self.directory}")
        finally:
            if Path(self.socket).exists():
                self.native("ssh", ["-O", "exit", self.peer])
            self.control.cleanup()


def installed_release(target, package):
    path = f"%TEMP%\\{target.directory}\\ComputerUse\\windows\\rust-{package['sha256'][:16]}"
    reply = target.execute(f'type "{path}\\release.json"', isolated=False)
    assert reply["code"] == 0, reply
    return json.loads(reply["stdout"])


def observe(args, target, pins, root, tier, captures, warm=False, stale_release=None):
    child = subprocess.Popen(
        [args.provider, "--stdio", root],
        stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
    )
    package = pins["package"]
    release = pins["release"]

    def callback(method, data):
        if method == "current":
            return True
        if method == "ssh.execute":
            payload = base64.b64decode(data["input"]) if data["input"] else None
            if payload is not None:
                captures["chunkCommands"] += 1
                if captures["chunkCommands"] % 64 == 0:
                    print(f'PowerShell commands completed: {captures["chunkCommands"]-1}',
                          file=sys.stderr, flush=True)
            output = target.execute(data["command"], payload)
            if output["code"] != 0 and not data["command"].startswith("where.exe"):
                captures.setdefault("systemErrors", []).append(output["code"])
            return output
        if method == "ssh.executeBatch":
            jobs = data["jobs"]
            assert 1 <= len(jobs) <= 4
            captures["chunkBatches"] = captures.get("chunkBatches", 0) + 1
            captures["chunkCommands"] += len(jobs)
            with ThreadPoolExecutor(max_workers=len(jobs)) as pool:
                return list(pool.map(lambda job: target.execute(job["command"],
                                     base64.b64decode(job["input"])), jobs))
        if method == "device.connect":
            evidence = data["deployment"]
            if warm:
                assert evidence == {"cached": True, "bytes": 0, "sha256": package["sha256"]}, evidence
            else:
                assert evidence["method"] == tier and evidence["state"] == "verified", evidence
                assert evidence["sha256"] == package["sha256"] and evidence["bytes"] == package["size"]
            # The file-only probe ends before starting the desktop relay.
            version = target.execute(
                f'"%TEMP%\\{target.directory}\\ComputerUse\\windows\\rust-{package["sha256"][:16]}\\cu-device.exe" --version',
                isolated=False,
            )
            assert version["code"] == 0 and version["stdout"].strip() == release["assistant"], version
            installed = installed_release(target, package)
            assert installed["buildId"] == release["buildId"]
            captures["runningVersion"] = version["stdout"].strip()
            captures["installedBuildId"] = installed["buildId"]
            captures["deployment"] = evidence
            return stale_release is not None
        if method == "device.request" and stale_release is not None:
            if data["name"] == "close":
                return {"id": data["id"], "result": {"confirmed": True}}
            assert data["name"] == "open", data["name"]
            captures["rejectedHandshakeBuildId"] = stale_release["buildId"]
            return {"id": data["id"], "result": {
                "platform":"windows","profile":stale_release["profile"],
                "buildId":stale_release["buildId"],"assistantVersion":stale_release["assistant"],
                "driverVersion":stale_release["driver"],"executor":"cua","instance":"a"*64,
                "workerId":"fixture","capabilities":{},
                "scheduler":{"engine":"rust","protocol":stale_release["protocol"],
                             "version":stale_release["assistant"]},
            }}
        if method == "device.release":
            return {"confirmed": True}
        if method.startswith("transfer."):
            operation = data["operationId"]
            if method == "transfer.status":
                return {"operationId":operation,"state":"unknown"}
            captures["attempts"].append(method)
            if method == "transfer.localSend" and tier == "localSend":
                command = [
                    args.node, str(Path(__file__).with_name("integration") / "probe-v2-localsend.mjs"),
                    args.v2, args.lan_address, args.cert, args.key,
                    target.peer, target.socket, str(args.known_hosts.resolve()),
                ]
                payload = json.dumps({**data, "revision": target.directory}).encode()
                result = subprocess.run(command, input=payload, stdout=subprocess.PIPE,
                                        timeout=135, check=True)
                capture = json.loads(result.stdout)
                assert capture["state"] == "staged", capture
                captures["v2LocalSend"] = capture
                # Simulate a lost Provider acknowledgement after the actual
                # V2 service confirmed the remote bytes. The next action must
                # probe the existing original stage rather than sending again.
                return {"operationId": data["operationId"], "state": "unknown"}
            if method == "transfer.scp" and tier in ("scp", "partial"):
                if tier == "partial":
                    partial = Path(root) / "incomplete.zip"
                    partial.write_bytes(b"incomplete")
                    target.scp(str(partial), data["destination"])
                else:
                    target.scp(data["source"], data["destination"])
                return {"operationId":operation,"state":"unknown"}
            if method == "transfer.stream" and tier == "stream":
                payload = Path(data["source"]).read_bytes()
                result = target.execute(data["command"], payload)
                captures["rawSsh"] = {"bytes": len(payload), "code": result["code"]}
                return {"operationId":operation,"state":"unknown"}
            return {"operationId":operation,"state":"not_sent"}
        return None

    try:
        frame(child.stdin, id=1, name="open", args={
            "binding":{"scope":"deployment-probe","task":"package","generation":1,
                       "target":{"domain":"testing","revision":target.directory}},
            "mode":"view","release":release,"package":package,
        })
        assert json.loads(child.stdout.readline())["result"]["status"] == "open"
        frame(child.stdin, id=2, name="inspect", args={"window":"Package-only probe"})
        while message := child.stdout.readline():
            reply = json.loads(message)
            if reply.get("id") == 2:
                return reply["result"]["reason"]
            request = reply["callback"]
            result = callback(request["method"], request["args"])
            frame(child.stdin, answer={"id":request["id"],"result":result})
        raise RuntimeError("provider_exited")
    finally:
        child.stdin.close()
        try:
            child.wait(timeout=5)
        except subprocess.TimeoutExpired:
            child.kill()
            child.wait()
        child.stdout.close()


def read_pins(release, parallel_chunks):
    pins = json.loads(release.read_text())
    pins["package"]["source"] = str((release.parent / pins["package"]["file"]).resolve())
    pins["package"]["parallelChunks"] = parallel_chunks
    return pins


def compare_builds(args, target, pins, old_pins, root):
    assert old_pins["release"]["buildId"] != pins["release"]["buildId"]
    assert all(old_pins["release"][field] == pins["release"][field]
               for field in ("assistant", "driver", "protocol", "profile"))
    prior = {"attempts": [], "chunkCommands": 0}
    first = observe(args, target, old_pins, root, "scp", prior)
    assert first == "device_connect_unconfirmed" and prior["runningVersion"]
    updated = {"attempts": [], "chunkCommands": 0}
    upgrade = observe(args, target, pins, root, "scp", updated,
                      stale_release=old_pins["release"])
    assert upgrade == "release_mismatch", (upgrade, updated)
    assert updated["rejectedHandshakeBuildId"] == prior["installedBuildId"]
    assert installed_release(target, old_pins["package"])["buildId"] == prior["installedBuildId"]
    warm = {"attempts": [], "chunkCommands": 0}
    after = observe(args, target, pins, root, "scp", warm, warm=True)
    assert after == first and not warm["attempts"]
    rollback = {"attempts": [], "chunkCommands": 0}
    back = observe(args, target, old_pins, root, "scp", rollback, warm=True)
    assert back == first and not rollback["attempts"]
    return {"probe":"update","before":prior,"upgrade":updated,
            "afterRestart":warm,"previousPackage":rollback,"status":"passed"}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("provider", type=Path)
    parser.add_argument("release", type=Path)
    parser.add_argument("known_hosts", type=Path)
    parser.add_argument("peer")
    parser.add_argument("tiers", nargs="+", choices=["localSend","scp","stream","chunks","partial"])
    parser.add_argument("--sshpass", default="sshpass")
    parser.add_argument("--node", default="node")
    parser.add_argument("--v2")
    parser.add_argument("--lan-address")
    parser.add_argument("--cert")
    parser.add_argument("--key")
    parser.add_argument("--parallel-chunks", action="store_true")
    parser.add_argument("--update-from", type=Path,
                        help="stage two distinct matching-profile builds under one isolated target")
    args = parser.parse_args()
    if not re.fullmatch(r"[a-zA-Z0-9_.-]+@[a-zA-Z0-9.]+", args.peer):
        parser.error("expected a previously authorized SSH user and host")
    if "localSend" in args.tiers and not all((args.v2, args.lan_address, args.cert, args.key)):
        parser.error("LocalSend requires an isolated V2 build, LAN address and test TLS files")
    if args.update_from and args.tiers != ["scp"]:
        parser.error("--update-from requires only the scp tier")
    password = sys.stdin.buffer.readline(4096).rstrip(b"\r\n")
    if not password:
        parser.error("an SSH credential must be provided over standard input")
    pins = read_pins(args.release, args.parallel_chunks)
    for tier in args.tiers:
        target = Target(args)
        target.direct_exec = tier == "chunks"
        print(f"{tier} isolated directory: {target.directory}", file=sys.stderr, flush=True)
        try:
            target.connect(args.sshpass, password)
            with tempfile.TemporaryDirectory(prefix="cu-package-probe-") as root:
                if args.update_from:
                    old = read_pins(args.update_from, False)
                    result = compare_builds(args, target, pins, old, root)
                    print(json.dumps(result), flush=True)
                    continue
                cold = {"attempts":[],"chunkCommands":0}
                first = observe(args,target,pins,root,tier,cold)
                later = {"attempts":[],"chunkCommands":0}
                if tier == "partial":
                    assert first == "deployment_pending", (first, cold)
                    second = observe(args,target,pins,root,tier,later)
                    assert second == "deployment_pending" and not later["attempts"], (second,later)
                else:
                    assert first == "device_connect_unconfirmed" and cold.get("runningVersion"), (first, cold)
                    second = observe(args,target,pins,root,tier,later,warm=True)
                    assert second == first and not later["attempts"] and later["runningVersion"], (second,later)
                print(json.dumps({"probe":tier,"initial":cold,"afterRestart":later,"status":"passed"}),flush=True)
        finally:
            target.cleanup()


if __name__ == "__main__":
    main()
