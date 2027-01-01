"""Build a reproducible Windows companion ZIP from pinned inputs."""

import argparse
import hashlib
import json
import re
from pathlib import Path
from shutil import copyfile
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo


DRIVER_ARCHIVE = "0e3a4744a953e666eb19a26888fee0a4fe9e3dfa6f09d4202a039240f938f5ba"
DRIVER_FILES = (
    "LICENSE.cua",
    "cua/LICENSE",
    "cua/THIRD_PARTY_NOTICES.md",
    "cua/cua-cursor-theme.exe",
    "cua/cua-driver-uia.exe",
    "cua/cua-driver.exe",
)


def sha256(data):
    return hashlib.sha256(data).hexdigest()


def json_bytes(data):
    return (json.dumps(data, sort_keys=True, separators=(",", ":")) + "\n").encode()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("device", type=Path)
    parser.add_argument("driver_archive", type=Path)
    parser.add_argument("out", type=Path)
    parser.add_argument("--source-commit", required=True)
    parser.add_argument("--dirty-source", action="store_true")
    parser.add_argument("--profile", choices=("read", "business"), default="read")
    parser.add_argument("--host-provider", type=Path)
    parser.add_argument("--host-adapter", type=Path)
    args = parser.parse_args()
    if (args.host_provider is None) != (args.host_adapter is None):
        parser.error("a paired Host build needs both the provider and its adapter")
    if not re.fullmatch("[0-9a-f]{40}", args.source_commit):
        parser.error("source commit must be a full Git commit ID")
    if sha256(args.driver_archive.read_bytes()) != DRIVER_ARCHIVE:
        parser.error("driver reference archive digest mismatch")

    binary = args.device.read_bytes()
    if len(binary) < 64 or binary[:2] != b"MZ":
        parser.error("expected Windows PE executable")
    pe = int.from_bytes(binary[60:64], "little")
    if binary[pe:pe + 6] != b"PE\0\0\x64\x86":
        parser.error("expected Windows x64 executable")
    files = {"cu-device.exe": binary}
    with ZipFile(args.driver_archive) as archive:
        for name in DRIVER_FILES:
            files[name] = archive.read(name)

    release = {
        "assistant": "0.17.0",
        "driver": "0.84.1",
        "protocol": 1,
        "profile": args.profile,
        "target": "x86_64-pc-windows-gnu",
        "sourceCommit": args.source_commit,
        "dirtySource": args.dirty_source,
    }
    manifest = {name: sha256(data) for name, data in files.items()}
    release["buildId"] = sha256(json_bytes({"release": release, "files": manifest}))
    files["release.json"] = json_bytes(release)
    manifest["release.json"] = sha256(files["release.json"])
    files["files.json"] = json_bytes(manifest)

    output = args.out.resolve()
    output.mkdir()
    device_zip = output / "computer-use-windows.zip"
    with ZipFile(device_zip, "x") as archive:
        for name, data in sorted(files.items()):
            entry = ZipInfo(name, (1980, 1, 1, 0, 0, 0))
            entry.external_attr = 0o100644 << 16
            archive.writestr(entry, data, compress_type=ZIP_DEFLATED, compresslevel=9)
    package = {
        "file": device_zip.name,
        "size": device_zip.stat().st_size,
        "sha256": sha256(device_zip.read_bytes()),
        "manifestSha256": sha256(files["files.json"]),
    }
    identity = {"release": release, "package": package}
    (output / "release.json").write_bytes(json_bytes(identity))
    if args.host_provider:
        provider = output / "cu-provider"
        adapter = output / "index.mjs"
        copyfile(args.host_provider, provider)
        provider.chmod(0o755)
        copyfile(args.host_adapter, adapter)
        pair = json_bytes({**identity, "providerSha256": sha256(provider.read_bytes()),
                           "adapterSha256": sha256(adapter.read_bytes())})
        (output / "pair.json").write_bytes(pair)
        print(sha256(pair))


if __name__ == "__main__":
    main()
