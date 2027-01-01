"""Verify device payloads and record runtime components for a Rust release."""

import argparse
import hashlib
import json
import shutil
import stat
import tarfile
import tomllib
from pathlib import Path, PurePosixPath
from zipfile import ZipFile


SYSTEM = {
    "host": {
        "required": ["Linux x86_64 and glibc", "OpenSSH ssh and scp"],
        "hostCallbacks": ["V2 Node/TypeScript adapter", "V2 LocalSend"],
        "conditional": ["FreeRDP 3, Xvfb and xauth for authorized Windows display recovery"],
    },
    "windows": {
        "required": ["Windows x64 desktop, Task Scheduler and PowerShell"],
        "conditional": ["Remote Desktop Services for an authorized display recovery"],
    },
    "linux": {
        "required": ["Linux x86_64 and glibc", "systemd/logind", "D-Bus", "tar", "sha256sum"],
        "conditional": [
            "Xvfb and xauth for private desktops",
            "GNOME Shell, KDE Plasma or Xfce for the selected desktop",
            "Pinned Cua WinRects extension for GNOME Wayland",
            "Separate KWin/Qt ABI companion for private KDE Wayland capture",
        ],
    },
    "macos": {
        "required": ["macOS arm64", "AppKit and system Accessibility/Screen Recording"],
        "conditional": ["System tar and shasum for managed installation"],
    },
}


def sha(data):
    return hashlib.sha256(data).hexdigest()


def read_json(path):
    return json.loads(path.read_bytes())


def verified_bytes(path, expected):
    data = path.read_bytes()
    if sha(data) != expected:
        raise ValueError(f"digest mismatch: {path}")
    return data


def member_map(path):
    if path.suffix == ".zip":
        with ZipFile(path) as source:
            files = [item for item in source.infolist() if not item.is_dir()]
            if any(stat.S_IFMT(item.external_attr >> 16) not in (0, stat.S_IFREG)
                   for item in files):
                raise ValueError(f"unexpected ZIP entry type: {path}")
            entries = [(item.filename, source.read(item)) for item in files]
    else:
        with tarfile.open(path, "r:gz") as source:
            files = [item for item in source.getmembers() if not item.isdir()]
            if any(not item.isfile() for item in files):
                raise ValueError(f"unexpected TAR entry type: {path}")
            entries = [(item.name, source.extractfile(item).read()) for item in files]
    result = dict(entries)
    if len(result) != len(entries):
        raise ValueError(f"duplicate archive member: {path}")
    return result


def inventory_for(directory, platform):
    meta = read_json(directory / "pair.json")
    package = meta["package"]
    release = meta["release"]
    if release.get("platform", "windows") != platform:
        raise ValueError(f"incorrect platform in {directory}")
    expected = (
        "computer-use-windows.zip" if platform == "windows" else f"computer-use-{platform}.tar.gz"
    )
    if package["file"] != expected:
        raise ValueError(f"unexpected package name in {directory}")
    path = directory / expected
    if path.stat().st_size != package["size"]:
        raise ValueError(f"size mismatch: {path}")
    verified_bytes(path, package["sha256"])
    verified_bytes(directory / "cu-provider", meta["providerSha256"])
    verified_bytes(directory / "index.mjs", meta["adapterSha256"])
    files = member_map(path)
    windows = platform == "windows"
    assistant = "cu-device.exe" if windows else "cu-device"
    manifest = "files.json" if windows else "files.sha256"
    if sha(files[manifest]) != package["manifestSha256"]:
        raise ValueError(f"invalid device manifest: {path}")
    expected_members = json.loads(files[manifest]) if windows else dict(
        (name, digest) for digest, name in
        (line.split("  ", 1) for line in files[manifest].decode().splitlines())
    )
    actual_members = {name: sha(data) for name, data in files.items() if name != manifest}
    if expected_members != actual_members or json.loads(files["release.json"]) != release:
        raise ValueError(f"device archive does not match its pinned release: {path}")
    notices = {"cua/LICENSE", "cua/THIRD_PARTY_NOTICES.md"}
    if windows:
        notices.add("LICENSE.cua")
    if assistant not in files or not notices.issubset(files):
        raise ValueError(f"missing assistant or Cua licensing material in {path}")
    if platform == "macos" and "PI Coffee Setup.app/Contents/MacOS/CoffeeSetup" not in files:
        raise ValueError(f"missing native permission guide in {path}")

    rows = []
    for name, data in sorted(files.items()):
        member = PurePosixPath(name)
        if (member.is_absolute() or ".." in member.parts or name != member.as_posix()
                or "\\" in name or member.name.lower() in ("node", "node.exe")):
            raise ValueError(f"unexpected device path: {platform}/{name}")
        if name == assistant:
            component = "Rust device assistant"
        elif name in (manifest, "release.json"):
            component = "package metadata"
        elif name.startswith("cua/") or name == "LICENSE.cua":
            component = "pinned Cua third-party distribution"
        elif platform == "macos" and name.startswith("PI Coffee Setup.app/"):
            component = "Rust AppKit permission guide"
        else:
            raise ValueError(f"unclassified device payload: {platform}/{name}")
        if member.suffix.lower() in (".js", ".mjs", ".cjs", ".ts", ".ps1") and name != (
            "cua/wayland-helper/winrects@cua/extension.js" if platform == "linux" else None
        ):
            raise ValueError(f"unexpected interpreted device code: {platform}/{name}")
        rows.append({"path": name, "sha256": sha(data), "component": component})
    return {
        "release": release,
        "archiveSha256": package["sha256"],
        "pairSha256": sha((directory / "pair.json").read_bytes()),
        "hostProviderSha256": meta["providerSha256"],
        "hostAdapterSha256": meta["adapterSha256"],
        "licenseFilesInsideDeviceArchive": sorted(notices),
        "deviceFiles": rows,
    }


def rust_notices(vendor, runtime, output):
    used = {(row["name"], row["version"]) for target in runtime.values()
            for row in target["packages"] if row.get("source")}
    notices = {}
    for manifest in sorted(vendor.glob("*/Cargo.toml")):
        package = tomllib.loads(manifest.read_text())["package"]
        name, version = package["name"], package["version"]
        if (name, version) not in used:
            continue
        crate = f"{name}-{version}"
        files = {p for p in manifest.parent.iterdir() if p.is_file() and
                 p.name.upper().startswith(("LICENSE", "LICENCE", "COPYING", "NOTICE", "UNLICENSE"))}
        if package.get("license-file"):
            files.add(manifest.parent / package["license-file"])
        copied = []
        for file in sorted(files):
            file.resolve().relative_to(manifest.parent.resolve())
            if file.is_symlink():
                raise ValueError(f"unexpected license symlink: {file}")
            destination = output / "rust-licenses" / crate / file.name
            destination.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(file, destination)
            copied.append({"path": destination.relative_to(output).as_posix(),
                           "sha256": sha(destination.read_bytes())})
        notices[crate] = {"expression": package.get("license", "NOASSERTION"), "files": copied}
    if len(notices) != len(used):
        raise ValueError("some runtime crates are absent from the locked vendor directory")
    return notices


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("candidate", type=Path)
    parser.add_argument("vendor", type=Path)
    parser.add_argument("--kwin", type=Path, required=True, help="optional KDE Wayland companion archive")
    args = parser.parse_args()
    directory = args.candidate
    cargo = read_json(directory / "candidate-cargo-dependencies.json")
    platforms = {platform: inventory_for(directory / platform, platform)
                 for platform in ("windows", "linux", "macos")}
    kwin_members = member_map(args.kwin)
    kwin = {name: sha(data) for name, data in kwin_members.items()
            if PurePosixPath(name).name in ("abi.lock", "cua_kwin_target_helper.so", "LICENSE.cua")}
    if len(kwin) != 3:
        raise ValueError("optional KWin archive is missing ABI, binary, or upstream license evidence")
    payload = {
        "schemaVersion": 1,
        "toolchain": cargo["toolchain"],
        "cargoLockSha256": sha((directory / "Cargo.lock").read_bytes()),
        "rustRuntimeByTarget": cargo["runtime"],
        "rustLicenseFiles": rust_notices(args.vendor, cargo["runtime"], directory),
        "requiredAndOptionalSystemDependencies": SYSTEM,
        "optionalFreeRdpRuntime": {
            "bundled": False,
            "managedPackages": read_json(Path(__file__).resolve().parents[1] / "r17/managed/freerdp-packages.json"),
        },
        "optionalKwinCompanion": {"archive": args.kwin.name,
                                  "sha256": sha(args.kwin.read_bytes()), "keyFiles": kwin},
        "platforms": platforms,
    }
    (directory / "runtime-sbom.json").write_text(json.dumps(payload, indent=2) + "\n")


if __name__ == "__main__":
    main()
