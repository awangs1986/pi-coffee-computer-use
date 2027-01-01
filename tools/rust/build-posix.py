"""Create a pinned Rust POSIX device package and optional Host pair."""

import argparse
import gzip
import hashlib
import io
import json
import re
import shutil
import tarfile
from pathlib import Path


CUA = {
    "linux": (
        "x86_64-unknown-linux-gnu",
        "cua-driver-rs-0.84.1-linux-x86_64",
        "59ce8d6038857b7302a50a76ad61465b016dfe82d57122f0a139bbbe6b01f216",
        "a2c1c2de1b92851b8a90d68b5a36c6731638a1ce0b6b6557e81b4b77a7112e23",
    ),
    "macos": (
        "aarch64-apple-darwin",
        "cua-driver-rs-0.84.1-darwin-universal",
        "bd5d1750cb4e175400a600a9c80ec45e8472e839785a64535923d9fea61f9db1",
        "000aa657665192698111adec176cd84f22cc46c29cf0feedab797609cd4756bf",
    ),
}


def sha(data):
    return hashlib.sha256(data).hexdigest()


def json_bytes(data):
    return (json.dumps(data, sort_keys=True, separators=(",", ":")) + "\n").encode()


def device_data(path, platform):
    data = path.read_bytes()
    linux = data[:6] == b"\x7fELF\x02\x01" and data[18:20] == b"\x3e\x00"
    macos = data[:8] == b"\xcf\xfa\xed\xfe\x0c\x00\x00\x01"
    if not (linux if platform == "linux" else macos):
        raise ValueError("device does not match the target architecture")
    return data


def driver_files(archive, platform):
    _, prefix, archive_hash, cli_hash = CUA[platform]
    if sha(archive.read_bytes()) != archive_hash:
        raise ValueError("Cua release digest mismatch")
    names = {"cua-driver", "cua-cursor-theme", "LICENSE", "THIRD_PARTY_NOTICES.md"}
    output = {}
    with tarfile.open(archive, "r:gz") as source:
        for member in source:
            if not member.name.startswith(prefix + "/"):
                continue
            name = member.name.removeprefix(prefix + "/")
            gnome_helper = platform == "linux" and name in {
                "wayland-helper/winrects@cua/metadata.json",
                "wayland-helper/winrects@cua/extension.js",
            }
            if name not in names and not gnome_helper and not (platform == "macos" and name.startswith("CuaDriver.app/")):
                continue
            if member.isdir():
                continue
            if not member.isfile() or not re.fullmatch(r"[A-Za-z0-9_.@-]+(/[A-Za-z0-9_.@-]+)*", name):
                raise ValueError("unexpected Cua archive member")
            if any(part in (".", "..") for part in name.split("/")):
                raise ValueError("unexpected Cua archive path")
            output["cua/" + name] = (source.extractfile(member).read(), member.mode)
    if sha(output["cua/cua-driver"][0]) != cli_hash:
        raise ValueError("Cua executable digest mismatch")
    return output, archive_hash


def guide_files(bundle):
    if bundle.name != "PI Coffee Setup.app" or not bundle.is_dir() or bundle.is_symlink():
        raise ValueError("expected the signed PI Coffee Setup.app bundle")
    output = {}
    for entry in sorted(bundle.rglob("*")):
        name = entry.relative_to(bundle).as_posix()
        if entry.is_symlink() or not re.fullmatch(r"[A-Za-z0-9_.-]+(/[A-Za-z0-9_.-]+)*", name):
            raise ValueError("unexpected guide bundle path")
        if entry.is_dir():
            continue
        if not entry.is_file():
            raise ValueError("unexpected guide bundle member")
        output[f"{bundle.name}/{name}"] = (entry.read_bytes(), entry.stat().st_mode)
    device_data(bundle / "Contents/MacOS/CoffeeSetup", "macos")
    return output


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("platform", choices=CUA)
    parser.add_argument("device", type=Path)
    parser.add_argument("driver_archive", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--source-commit", required=True)
    parser.add_argument("--dirty-source", action="store_true")
    parser.add_argument("--profile", choices=("read", "business"), default="read")
    parser.add_argument("--host-provider", type=Path)
    parser.add_argument("--host-adapter", type=Path)
    parser.add_argument("--mac-guide", type=Path)
    args = parser.parse_args()
    if (args.host_provider is None) != (args.host_adapter is None):
        parser.error("a paired Host build needs the provider and adapter")
    if not re.fullmatch(r"[0-9a-f]{40}", args.source_commit):
        parser.error("source commit must be a full Git commit ID")
    if args.mac_guide and args.platform != "macos":
        parser.error("the permission guide requires a macOS package")

    files, driver_hash = driver_files(args.driver_archive, args.platform)
    device = device_data(args.device, args.platform)
    files["cu-device"] = (device, 0o700)
    if args.mac_guide:
        files.update(guide_files(args.mac_guide))
    release = {
        "assistant": "0.17.0",
        "driver": "0.84.1",
        "protocol": 1,
        "profile": args.profile,
        "platform": args.platform,
        "target": CUA[args.platform][0],
        "sourceCommit": args.source_commit,
        "dirtySource": args.dirty_source,
        "driverArchiveSha256": driver_hash,
    }
    manifest = {name: sha(data) for name, (data, _) in files.items()}
    release["buildId"] = sha(json_bytes({"release": release, "files": manifest}))
    files["release.json"] = (json_bytes(release), 0o600)
    manifest["release.json"] = sha(files["release.json"][0])
    hashes = "".join(f"{digest}  {name}\n" for name, digest in sorted(manifest.items())).encode()
    files["files.sha256"] = (hashes, 0o600)

    args.output.mkdir(mode=0o700)
    archive = args.output / f"computer-use-{args.platform}.tar.gz"
    with archive.open("xb") as raw, gzip.GzipFile(fileobj=raw, mode="wb", mtime=0) as gzip_file:
        with tarfile.open(fileobj=gzip_file, mode="w", format=tarfile.USTAR_FORMAT) as tar:
            for name, (data, mode) in sorted(files.items()):
                item = tarfile.TarInfo(name)
                item.size = len(data)
                item.mode = 0o700 if mode & 0o111 else 0o600
                tar.addfile(item, io.BytesIO(data))
    package = {
        "file": archive.name,
        "size": archive.stat().st_size,
        "sha256": sha(archive.read_bytes()),
        "manifestSha256": sha(hashes),
    }
    identity = {"release": release, "package": package}
    (args.output / "release.json").write_bytes(json_bytes(identity))
    if args.host_provider:
        provider = args.output / "cu-provider"
        adapter = args.output / "index.mjs"
        shutil.copyfile(args.host_provider, provider)
        provider.chmod(0o700)
        shutil.copyfile(args.host_adapter, adapter)
        identity.update(providerSha256=sha(provider.read_bytes()), adapterSha256=sha(adapter.read_bytes()))
        (args.output / "pair.json").write_bytes(json_bytes(identity))
    print(sha(json_bytes(identity)))


if __name__ == "__main__":
    main()
