"""Reconstruct one candidate from a known Git base into a new directory.

This is a file export. It never installs dependencies, launches a program from
the exported tree, changes the source repositories or pushes commits.
"""
from pathlib import Path, PurePosixPath
import argparse
import csv
import json
import subprocess
import tempfile

ROOT = Path(__file__).resolve().parents[1]
SOURCES = ROOT / "provenance"


def export(role, dest, mirror):
    entry = json.loads((SOURCES / "sources.json").read_text(encoding="utf-8"))[role]
    if dest.exists() or dest.is_symlink():
        raise SystemExit("Choose a new, nonexistent output directory.")
    with tempfile.TemporaryDirectory(prefix="coffee-export-") as tmp:
        repo = Path(tmp) / "base"
        subprocess.run(["git", "clone", "--quiet", "--no-checkout", "--no-tags",
                        "--no-local", "--single-branch", "--branch", "main", "--",
                        mirror or entry["remote"], str(repo)], check=True)

        def git(*args, data=None):
            return subprocess.check_output(["git", "-C", str(repo), *args], input=data).strip()

        git("read-tree", entry["base"])
        updates = bytearray()
        count = 0
        with (SOURCES / (role + ".tsv")).open(encoding="utf-8") as index:
            for record in csv.DictReader(index, delimiter="\t"):
                name, mode = record["path"], record["mode"]
                path = PurePosixPath(name)
                if (str(path) != name or path.is_absolute() or ".." in path.parts
                        or "\\" in name or ":" in name or mode not in ("100644", "100755")):
                    raise SystemExit("Unexpected manifest entry")
                source = ROOT / "sources" / role / path
                if source.is_symlink():
                    raise SystemExit("Unexpected link")
                oid = git("hash-object", "-w", "--stdin", data=source.read_bytes()).decode()
                if oid != record["gitBlob"]:
                    raise SystemExit("Source mismatch: " + name)
                updates.extend(f"{mode} {oid}\t{name}\0".encode())
                count += 1
        if count != entry["included"]:
            raise SystemExit("Incomplete source inventory")
        git("update-index", "-z", "--index-info", data=bytes(updates))
        tree = git("write-tree").decode()
        if tree != entry["tree"]:
            raise SystemExit("The combined tree does not match the pinned candidate.")
        dest.mkdir(parents=True, exist_ok=False)
        prefix = dest.resolve().as_posix().rstrip("/") + "/"
        git("-c", "core.autocrlf=false", "checkout-index", "--all", "--prefix=" + prefix)
        print(role, tree, dest)


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("role", choices=("server", "device", "handoff"))
    cli.add_argument("destination", type=Path)
    cli.add_argument("--mirror", help="Use a trusted source mirror containing the pinned main ancestor")
    args = cli.parse_args()
    export(args.role, args.destination, args.mirror)
