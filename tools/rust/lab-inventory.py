"""Verify a Windows/Linux preview, including both Host and Windows CLI binaries."""
import argparse
import json
from pathlib import Path
import runpy
import subprocess
import tomllib

here = Path(__file__).resolve().parent
inventory = runpy.run_path(str(here / 'release-inventory.py'))


def cargo_runtime(root, target, lock):
    selected = subprocess.check_output([
        'cargo', 'tree', '--locked', '--offline', '-q', '-p', root, '--target', target,
        '--edges', 'normal', '--prefix', 'none', '--format', '{p}'], text=True)
    names = {tuple(line.split()[:2]) for line in selected.splitlines() if line.strip()}
    records = [{k: row[k] for k in ('name', 'version', 'source', 'checksum') if k in row}
               for row in lock['package'] if (row['name'], 'v' + row['version']) in names]
    if len(records) != len(names):
        raise ValueError('unrecognized Cargo dependency')
    return {'root': root, 'target': target, 'packages': records}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('candidate', type=Path)
    parser.add_argument('vendor', type=Path)
    args = parser.parse_args()
    out = args.candidate
    lock = tomllib.loads(Path('Cargo.lock').read_text())
    linux = 'x86_64-unknown-linux-gnu'
    windows = 'x86_64-pc-windows-gnu'
    platforms = {p: inventory['inventory_for'](out / p, p) for p in ('windows', 'linux')}
    for row in platforms.values():
        inventory['verified_bytes'](Path('crates/cu-provider/host/index.mjs'), row['hostAdapterSha256'])
    if platforms['windows']['hostProviderSha256'] != platforms['linux']['hostProviderSha256']:
        raise ValueError('different Host providers')
    runtime = {
        'host': cargo_runtime('cu-provider', linux, lock),
        'windows-cli': cargo_runtime('cu-provider', windows, lock),
        'windows-device': cargo_runtime('cu-device', windows, lock),
        'linux-device': cargo_runtime('cu-device', linux, lock),
    }
    sha = inventory['sha']
    payload = {
        'schemaVersion': 1, 'scope': 'isolated-windows-linux-preview',
        'toolchain': subprocess.check_output(['rustc', '-V'], text=True).strip(),
        'cargoLockSha256': sha(Path('Cargo.lock').read_bytes()),
        'rustRuntimeByTarget': runtime,
        'rustLicenseFiles': inventory['rust_notices'](args.vendor, runtime, out),
        'requiredAndOptionalSystemDependencies': {key: inventory['SYSTEM'][key]
                                                  for key in ('host', 'windows', 'linux')},
        'cliAndPi': {name: sha((out / name).read_bytes())
                     for name in ('computer-use', 'computer-use.exe', 'pi/computer-use.mjs')},
        'platforms': platforms,
    }
    (out / 'runtime-sbom.json').write_text(json.dumps(payload, indent=2) + '\n')
    print('verified', len(platforms), 'paired platforms,', len(payload['rustLicenseFiles']), 'Rust licenses')


if __name__ == '__main__':
    main()
