// Windows, Node >=22.19. The pinned R9 archive supplies the native DLL,
// third-party license and locked ws distribution. No network or install step.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {lstatSync,mkdirSync,mkdtempSync,readFileSync,readdirSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {crc32,deflateRawSync} from 'node:zlib';

const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const version='0.9.0',file='coffee-090.zip';
const original='a3e07e83ad2b67d06713d05110837d564d2f3190467358560ba98f6d6fff7935';
const originalManifest='03010cf5d1fdac862c079295c1850d7b739be2c0bb0e20a120a61c3e9a7b40c2';
const overlay=join(import.meta.dirname,'device');

// ZIP32 with fixed DOS epoch, ASCII names, no comments or optional fields.
// Each header is followed by the exact bytes referenced by its size fields.
function zip(entries){
  const local=[],central=[];
  let offset=0,directorySize=0;
  assert(entries.size<65535);
  for(const [name,data] of entries){
    const path=Buffer.from(name,'ascii');
    const payload=deflateRawSync(data,{level:6});
    const h=Buffer.alloc(30);
    h.writeUInt32LE(0x04034b50,0);
    h.writeUInt16LE(20,4);
    h.writeUInt16LE(8,8);
    h.writeUInt16LE(0x21,12);
    h.writeUInt32LE(crc32(data),14);
    h.writeUInt32LE(payload.length,18);
    h.writeUInt32LE(data.length,22);
    h.writeUInt16LE(path.length,26);
    const c=Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50,0);
    c.writeUInt16LE(20,4);
    h.copy(c,6,4);
    c.writeUInt32LE(offset,42);
    local.push(h,path,payload);
    central.push(c,path);
    offset+=h.length+path.length+payload.length;
    directorySize+=c.length+path.length;
  }
  const end=Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50,0);
  end.writeUInt16LE(entries.size,8);
  end.writeUInt16LE(entries.size,10);
  end.writeUInt32LE(directorySize,12);
  end.writeUInt32LE(offset,16);
  return Buffer.concat([...local,...central,end]);
}

function loadRelease(archive){
  const source=readFileSync(archive);
  assert.equal(sha(source),original,'wrong R9 Windows archive');
  const scratch=mkdtempSync(join(tmpdir(),'coffee-r11-pack-'));
  try{
    const dir=join(scratch,'base');
    mkdirSync(dir);
    const snapshot=join(scratch,'pinned.zip');
    writeFileSync(snapshot,source,{flag:'wx'});
    execFileSync(join(process.env.SystemRoot,'System32','tar.exe'),['-xf',snapshot,'-C',dir]);
    const raw=readFileSync(join(dir,'files.json'));
    assert.equal(sha(raw),originalManifest,'wrong R9 file manifest');
    const entries=new Map();
    for(const [name,hash] of Object.entries(JSON.parse(raw))){
      assert(/^[\w./-]+$/.test(name)&&!name.includes('..')&&!name.startsWith('/'),name);
      const bytes=readFileSync(join(dir,name));
      assert.equal(sha(bytes),hash,name);
      entries.set(name,bytes);
    }
    return entries;
  }finally{
    rmSync(scratch,{recursive:true,force:true,maxRetries:3});
  }
}

assert.equal(process.argv.length,4,'node pack-device.mjs <coffee-070.zip> <new-output-directory>');
assert.equal(process.platform,'win32','use the Windows build machine');
const input=resolve(process.argv[2]),out=resolve(process.argv[3]);
const entries=loadRelease(input);
const changes=readdirSync(overlay);
assert(changes.length,'missing R12 Windows changes');
const names=new Map([...entries.keys()].map(name=>[name.toLowerCase(),name]));
for(const name of changes){
  const path=join(overlay,name);
  assert(/^[a-zA-Z0-9_][\w.-]*\.(?:mjs|ps1|cs|md)$/.test(name)&&lstatSync(path).isFile(),name);
  const key=name.toLowerCase();
  assert(!names.has(key)||names.get(key)===name,'ambiguous Windows filename '+name);
  names.set(key,name);
  entries.set(name,readFileSync(path));
}
const meta=JSON.parse(entries.get('package.json').toString('utf8'));
assert.equal(meta.name,'pi-coffee-desktop-runner');
assert.equal(meta.version,'0.7.0');
meta.version=version;
entries.set('package.json',Buffer.from(JSON.stringify(meta,null,2)+'\n'));
const sorted=new Map([...entries.keys()].sort().map(name=>[name,entries.get(name)]));
const manifest=Buffer.from(JSON.stringify(Object.fromEntries([...sorted].map(([n,b])=>[n,sha(b)]))));
sorted.set('files.json',manifest);
const archive=zip(sorted);
const pins={version,file,hash:sha(archive),manifest:sha(manifest)};
mkdirSync(out);
writeFileSync(join(out,file),archive,{flag:'wx'});
writeFileSync(join(out,'pins.json'),JSON.stringify(pins,null,2)+'\n',{flag:'wx'});
console.log(JSON.stringify(pins));
