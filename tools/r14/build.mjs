// Run on a Windows build target. All external archives are checked before
// extraction. The entry names, timestamps and modes do not depend on the host.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {lstatSync,mkdirSync,mkdtempSync,readdirSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {crc32,deflateRawSync,gzipSync} from 'node:zlib';
import {integrate} from './provider/integrate.mjs';
import {addCommandPatch} from './provider/commands.mjs';
import {addReportWebPatch} from './provider/report-web.mjs';

const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const read=path=>readFileSync(path);
const lf=path=>read(path).toString('utf8').replaceAll('\r\n','\n');
const src=import.meta.dirname;
const inputHashes={
 'base.tgz':'ce06090c9f3fc9ea833339eadb39dd43129bfea1c625a6a0d186e740c90850e1',
 'base.patch':'24b0de2284f7ba2b7ed6187b0aa14609ae1276b9a5d6a3f98bf129559a33187c',
 'coffee-092.zip':'0e3a4744a953e666eb19a26888fee0a4fe9e3dfa6f09d4202a039240f938f5ba'
};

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

// These npm package paths all fit USTAR; fail rather than truncate a path.
function tgz(files){
 const parts=[];
 const oct=(n,width)=>n.toString(8).padStart(width-1,'0')+'\0';
 for(const [entry,data] of files){
  const name='package/'+entry;
  assert(/^[\x20-\x7e]{1,100}$/.test(name),name);
  const h=Buffer.alloc(512);
  h.write(name);
  h.write(oct(0o644,8)+oct(0,8)+oct(0,8)+oct(data.length,12)+oct(499162500,12)+'        0',100);
  h.write('ustar\0'+'00',257);
  h.write(oct(h.reduce((a,b)=>a+b,0),7)+' ',148);
  parts.push(h,data,Buffer.alloc((512-data.length%512)%512));
 }
 return gzipSync(Buffer.concat([...parts,Buffer.alloc(1024)]),{level:9});
}
function tree(root,dir='',files=new Map()){
 for(const item of readdirSync(join(root,dir)).sort()){
  const name=dir?dir+'/'+item:item;
  const path=join(root,name),s=lstatSync(path);
  assert(!s.isSymbolicLink()&&/^[\x20-\x7e]+$/.test(name),name);
  if(s.isDirectory())tree(root,name,files);
  else{assert(s.isFile(),name);files.set(name,read(path))}
 }
 return files;
}
const sorted=files=>new Map([...files.keys()].sort().map(k=>[k,files.get(k)]));
function inventory(files){
 return [...sorted(files)].filter(([k])=>k!=='FILES.sha256').map(([k,data])=>sha(data)+'  '+k+'\n').join('');
}
function patchOnce(source,from,to){
 assert.equal(source.split(from).length,2,'expected exactly one occurrence: '+from);
 return source.replace(from,()=>to);
}
function patchV2(raw,base,archive){
 const vendor=raw.indexOf('diff --git a/vendor/pi-coffee-desktop-provider-0.12.0.tgz ');
 assert(vendor>0&&!raw.slice(vendor+1).includes('\ndiff --git '),'unexpected V2 vendor patch');
 const integrity=data=>'sha512-'+createHash('sha512').update(data).digest('base64');
 let patch=raw.slice(0,vendor).replace(/^\+.*$/gm,line=>line.replaceAll('0.12.0','0.13.1'));
 patch=patchOnce(patch,integrity(base),integrity(archive));
 patch=patchOnce(patch,'+    withConnection:selected.windows?undefined:async open=>','+    withConnection:async open=>');
 // Release only the turn's local gate on a trusted read proving both ledgers agreed.
 patch=patchOnce(patch,'+   // The device cannot attest a disk write. Only the provider\'s positive,',
  "+   if(name==='desktop.inspect'&&reply.status==='ok'&&r.reconciliation&&typeof r.reconciliation==='object'&&'settled' in r.reconciliation&&r.reconciliation.settled===true)this.pending=false;");
 patch=patchOnce(patch,'+   // same-operation verification can settle a pending save-dialog receipt.',
  '+   // Existing save-dialog proof handling stays compatible with earlier providers.');
 patch=patchOnce(patch,"+ Promise<Pick<TurnDecision,'prepareDisplay'|'saveTarget'>>;",
  "+ Promise<Pick<TurnDecision,'prepareDisplay'|'saveTarget'|'documentExecutable'>>;");
 patch=patchOnce(patch,'+   const {prepareDisplay,saveTarget}=windows?',
  '+   const {prepareDisplay,saveTarget,documentExecutable}=windows?');
 patch=patchOnce(patch,'+   return {...grant,prepareDisplay,saveTarget:saveTarget??grant.saveTarget,',
  '+   return {...grant,prepareDisplay,documentExecutable,saveTarget:saveTarget??grant.saveTarget,');
 // Keep reopening on the Host-only Work interface. The executable is set
 // above by initializeTurn, and the original operation fixes the path.
 const reopen=[
  '+   reopen:async(id:string)=>{',
  "+    if(!this.session||this.mode!=='control'||this.busy||this.pending||this.binding.signal.aborted)return;",
  '+    this.busy=true;',
  '+    try{',
  "+     const session:DesktopSession & Pick<ProviderSession,'reopen'>=await this.session;",
  '+     if(!session.reopen||!await this.current()||this.binding.signal.aborted)return;',
  '+     this.view=undefined;this.watchable=false;this.pending=true;',
  '+     const reply=await session.reopen(id);',
  "+     this.pending=reply.status==='effect_unknown'||reply.result.dispatch==='unknown';",
  '+     return reply;',
  '+    }finally{this.busy=false;}',
  '+   },'
 ];
 const verify='+   verifyReopenedText:async(id:string,proof:{openedPath:string;ref:string})=>{';
 patch=patchOnce(patch,verify,[...reopen,verify].join('\n'));
 // The Work methods occupy the last hunk of tool-registry/desktop.ts.
 patch=patchOnce(patch,'@@ -64,6 +93,25 @@ export class DesktopTurn {',
  '@@ -64,6 +93,'+(25+reopen.length)+' @@ export class DesktopTurn {');
 // Omit stale blob ids on edited text hunks. Retain mode lines and /dev/null.
 return patch.replace(/^index [a-f0-9]+\.\.[a-f0-9]+(?: 100644)?\n/gm,'');
}

assert.equal(process.argv.length,4,'node tools/r14/build.mjs <input> <new-output>');
assert.equal(process.platform,'win32','use the Windows build target');
const input=resolve(process.argv[2]),out=resolve(process.argv[3]);
const provider='pi-coffee-desktop-provider-0.13.1.tgz',file='coffee-093.zip';
const pkg=join(out,'package');
const scratch=mkdtempSync(join(tmpdir(),'coffee-r14-'));
const data={};
function extract(name,dest){
 const snapshot=join(scratch,name);
 writeFileSync(snapshot,data[name],{flag:'wx'});
 execFileSync(join(process.env.SystemRoot,'System32','tar.exe'),['-xf',snapshot,'-C',dest]);
}
try{
 for(const [name,digest] of Object.entries(inputHashes)){
  data[name]=read(join(input,name));
  assert.equal(sha(data[name]),digest,'wrong input: '+name);
 }
 const runtime=join(scratch,'runtime');
 mkdirSync(runtime);
 extract('coffee-092.zip',runtime);
 const license=lf(join(runtime,'LICENSE.node'));
 assert(license.length>1000&&/Node\.js/i.test(license),'missing Node license');
 mkdirSync(out);
 extract('base.tgz',out);
 const original=tree(pkg);
 assert.equal(original.get('FILES.sha256').toString(),inventory(original),'R13 inventory');
 const parts=new Map();
 const add=(name,bytes)=>{
  assert(!parts.has(name)&&!name.startsWith('/')&&!name.includes('..')&&/^[\x20-\x7e]+$/.test(name),name);
  parts.set(name,Buffer.from(bytes));
 };
 for(const name of readdirSync(join(src,'windows'))){
  if(!/^[-\w]+\.(mjs|ps1)$/.test(name))continue;
  add(name,lf(join(src,'windows',name)));
 }
 for(const required of ['guard.ps1','guard.mjs','worker.mjs','desktop.mjs','work.mjs','launcher.mjs','launcher.ps1','processes.mjs','executor.mjs'])assert(parts.has(required),required);
 for(const name of ['session.ps1','ssh-pipe.cs'])add(name,lf(join(src,'../../sources/device/packages/desktop-runner',name)));
 add('png.mjs',lf(join(src,'../r13/device/png.mjs')));
 let driver=lf(join(src,'../r13/device/driver.mjs'));
 assert(driver.includes("version='0.84.1'")&&driver.includes('hello.serverInfo?.version!==version'));
 driver=patchOnce(driver,'spawn(command,args,{env,stdio:','spawn(command,args,{env,windowsHide:true,stdio:');
 driver=patchOnce(driver,'return {call,close,current:','return {call,close,supports:name=>tools.has(name)&&actions.has(name),current:');
 add('driver.mjs',driver);
 add('relay.ps1',lf(join(src,'provider/relay.ps1')));
 add('node.exe',read(join(runtime,'node.exe')));
 add('LICENSE.node',license);
 add('LICENSE.cua',original.get('LICENSE.cua'));
 const cua=join(runtime,'cua');
 const entries=tree(cua);
 const roots=[...entries.keys()].filter(k=>/(^|\/)cua-driver\.exe$/.test(k));
 assert.equal(roots.length,1);
 const prefix=roots[0].slice(0,-'cua-driver.exe'.length);
 for(const [name,bytes] of entries)add('cua/'+(name.startsWith(prefix)?name.slice(prefix.length):name),bytes);
 assert.equal(sha(parts.get('cua/cua-driver.exe')),'0501c7247fc07b95ff5c11fe507e807bf3feba3f4757b26e72ffa720b617d102');
 assert.equal(sha(parts.get('cua/cua-driver-uia.exe')),'a4dca7ae1b55aac26bc1e82d6246c4540bea51bbce0a5d2b2a6f9a4392cd8e23');
 const release=sorted(parts);
 const manifest=Buffer.from(JSON.stringify(Object.fromEntries([...release].map(([n,b])=>[n,sha(b)]))));
 release.set('files.json',manifest);
 const archive=zip(release);
 const pins={version:'0.9.3',file,hash:sha(archive),manifest:sha(manifest)};
 const pinData=JSON.stringify(pins,null,2)+'\n';
 writeFileSync(join(out,file),archive,{flag:'wx'});
 writeFileSync(join(out,'pins.json'),pinData,{flag:'wx'});
 for(const name of ['session.mjs','connect.mjs','resources.mjs','history.mjs']){
  const body=lf(join(src,'provider',name)).replaceAll('../../r13/provider/transport.mjs','./transport.mjs');
  writeFileSync(join(pkg,'provider',name),body,{flag:'wx'});
 }
 writeFileSync(join(pkg,'provider/pins.json'),pinData,{flag:'wx'});
 await integrate(pkg);
 const packageFile=join(pkg,'package.json');
 const meta=JSON.parse(lf(packageFile));
 assert.equal(meta.name,'@pi-coffee/desktop-provider');
 assert(['0.12.0','0.13.1'].includes(meta.version));
 meta.version='0.13.1';
 writeFileSync(packageFile,JSON.stringify(meta,null,2)+'\n');
 const files=tree(pkg);
 const list=Buffer.from(inventory(files));
 writeFileSync(join(pkg,'FILES.sha256'),list);
 files.set('FILES.sha256',list);
 const npm=tgz(sorted(files));
 writeFileSync(join(out,provider),npm,{flag:'wx'});
 const patch=addReportWebPatch(addCommandPatch(patchV2(data['base.patch'].toString('utf8'),data['base.tgz'],npm)));
 writeFileSync(join(out,'R14.1-V2.patch'),patch,{flag:'wx'});
 const sums=[file,'pins.json',provider,'R14.1-V2.patch'].map(name=>sha(read(join(out,name)))+'  '+name+'\n').join('');
 writeFileSync(join(out,'SHA256SUMS'),sums,{flag:'wx'});
 console.log(sums.trim());
}finally{
 rmSync(scratch,{recursive:true,force:true,maxRetries:3});
}
