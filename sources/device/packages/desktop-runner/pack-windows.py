"""Produce a deterministic portable assistant from this package and the locked ws install."""
import hashlib, json, pathlib, sys, zipfile
base = pathlib.Path(__file__).resolve().parent
ws = base/'node_modules/ws'
meta=json.loads((base/'package.json').read_text())
assert json.loads((ws/'package.json').read_text())['version']==meta['dependencies']['ws']
names=['package.json','THIRD-PARTY.md','README.md']
for suffix in ['*.mjs','*.ps1','*.cs']:
    names.extend(f.name for f in base.glob(suffix))
fallback = sys.argv[2:] == ['--hcu']
if fallback:
    names=[name for name in names if not name.startswith(('omp-','native-driver.','automatic.','device.','engines.','v4.'))]
else:
    names=[name for name in names if not name.startswith('hcu-')]
with zipfile.ZipFile(sys.argv[1],'w') as out:
    hashes={}
    def add(name, source):
        info=zipfile.ZipInfo(name)
        info.compress_type=zipfile.ZIP_DEFLATED
        data=source.read_bytes()
        if fallback and name in ('start-interactive.ps1','ssh-start.ps1'):
            data=data.replace(b"'device.mjs'",b"'hcu-assist.mjs'")
        out.writestr(info,data)
        hashes[name]=hashlib.sha256(data).hexdigest()
    for name in sorted(names):
        add(name,base/name)
    for item in sorted(ws.rglob('*')):
        if item.is_file():
            add('node_modules/ws/'+item.relative_to(ws).as_posix(),item)
    manifest=json.dumps(hashes,sort_keys=True,separators=(',',':')).encode()
    out.writestr(zipfile.ZipInfo('files.json'),manifest)
    print(hashlib.sha256(manifest).hexdigest())
