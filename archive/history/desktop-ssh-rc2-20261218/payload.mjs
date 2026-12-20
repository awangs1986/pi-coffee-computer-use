// No real GUI, SSH, or model. Windows-side receiver and actual offline components only.
import assert from 'node:assert/strict';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {randomUUID,randomBytes,createHash} from 'node:crypto';
import {tmpdir} from 'node:os';
import {mkdtemp,rm,mkdir,readFile,writeFile,copyFile,appendFile,readdir} from 'node:fs/promises';
import {once} from 'node:events';
import {spawn,execFile} from 'node:child_process';
import {promisify} from 'node:util';
if(process.platform!=='win32')throw Error('Windows fixture required');
const dir=join(process.cwd(),'..','device'),assets=join(process.cwd(),'..','verified-assets');
const device=file=>import(pathToFileURL(join(dir,file+'.mjs')).href);
const {prepareOmp,resolveEngine,stage}=await device('engines');
const {ompPin}=await device('omp-pin');
const {openPipe}=await device('ssh-client');
const {SshWire}=await import(pathToFileURL(join(process.cwd(),'dist','packages','desktop-runner','ssh-wire.mjs')).href);
const root=await mkdtemp(join(tmpdir(),'coffee-payload-'));
const exec=promisify(execFile);
let transfer,engine;
try{
 const name=randomUUID().replaceAll('-','');
 const script="$ErrorActionPreference='Stop';$ProgressPreference='SilentlyContinue'\n"+
 "Add-Type -Path (Resolve-Path ./ssh-pipe.cs)\n"+
 "$p=[CoffeePipe]::Listen('coffee-desktop-"+name+"')\n"+
 "try{[Console]::Error.WriteLine('ready');[CoffeePipe]::Validate($p,[Diagnostics.Process]::GetCurrentProcess().SessionId,5000);[CoffeePipe]::Relay($p)}finally{$p.Dispose()}";
 const child=spawn('powershell.exe',['-NoProfile','-NonInteractive','-EncodedCommand',Buffer.from(script,'utf16le').toString('base64')],{cwd:dir,windowsHide:true});
 const done=once(child,'close');
 const timer=setTimeout(()=>child.kill(),35000);
 try{
  await new Promise((ok,fail)=>{
   let txt='';child.stderr.on('data',block=>{txt+=String(block);if(txt.includes('ready'))ok();});
   child.once('close',()=>fail(Error('receiver exited early')));
  });
  const host=new SshWire(child.stdout,child.stdin,'host');
  const {config:{wire}}=await openPipe(root,'f'.repeat(64),name);
  let total=0,calls=0,pings=0;
  const start=performance.now();
  try{
   for(let i=0;i<16;i++){
    const id=randomUUID(),req=once(wire,'message'),query='test-'+i;
    host.send(JSON.stringify({type:'call',tool:'inspect',id,args:{query}}));
    const parsed=JSON.parse(String((await req)[0]));
    assert.equal(parsed.id,id);assert.equal(parsed.args.query,query);
    const data=Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),randomBytes(164000)]);
    const image=once(host,'image'),pong=once(host,'pong');
    const send=wire.upload(id,{data,mimeType:'image/png'},AbortSignal.timeout(5000));
    host.ping();
    await pong;pings++;
    const [pic]=await image;await send;
    assert.equal(pic.id,id);assert.deepEqual(data,pic.data);
    total+=pic.data.length;
    const response=once(host,'message');
    wire.send(JSON.stringify({type:'result',id,result:{status:'observed'}}));
    assert.equal(JSON.parse(String((await response)[0])).id,id);calls++;
   }
  }finally{wire.terminate();}
  const [exit]=await done;assert.equal(exit,0);
  transfer={calls,total,pings,oneProcess:true,exit,ms:Math.round(performance.now()-start),path:'local Windows named pipe and binary stdio, synthetic frames, no network'};
 }finally{clearTimeout(timer);if(child.exitCode===null)child.kill();}
 await mkdir(join(root,'assets'));
 await assert.rejects(prepareOmp(root),{code:'ENOENT'});
 const archive=f=>join(root,'assets',f.sha256+'.tgz');
 const first=ompPin.archives[0];
 await writeFile(archive(first),randomBytes(47));
 await assert.rejects(prepareOmp(root),/corrupt_asset/);
 assert.deepEqual(await readdir(join(root,'components')),[]);
 for(const item of ompPin.archives)await copyFile(join(assets,item.name+'.tgz'),archive(item));
 const cold=await prepareOmp(root),cached=await prepareOmp(root);
 assert.equal(cold.cached,false);assert.equal(cached.cached,true);
 assert.equal(cold.path,cached.path);
 const current=()=>resolveEngine(root,ompPin);
 await assert.rejects(stage(root,{...ompPin,version:'interrupted'},async output=>{
  await writeFile(join(output,'incomplete'),'staged');throw Error('interrupted');}),/interrupted/);
 assert.deepEqual(await readdir(join(root,'components')),[cold.path.split(/[\\/]/).at(-1)]);
 assert.equal(await current(),cold.path);
 await assert.rejects(resolveEngine(root,{...ompPin,arch:'arm64'}),/unsupported_arch/);
 // Node cannot run a Bun-only worker. Check the runtime guard before any application session.
 const incompatible=await exec(process.execPath,[join(dir,'omp-worker.mjs'),'test'],{cwd:cold.path,timeout:10000})
  .then(()=>false,error=>error.code!==0&&String(error.stderr).includes('unsupported_runtime'));
 assert.equal(incompatible,true);
 const source=pathToFileURL(join(cold.path,'node_modules/@oh-my-pi/pi-natives/native/desktop.js')).href;
 const code='const d=await import('+JSON.stringify(source)+'); console.log(typeof d.createDesktopSession)';
 const loaded=await exec(join(cold.path,'bin/bin/bun.exe'),['--no-install','-e',code],{cwd:cold.path,timeout:12000});
 assert.equal(loaded.stdout.trim(),'function');
 await appendFile(join(cold.path,'bin/package.json'),' ');
 await assert.rejects(prepareOmp(root),/corrupt_asset/);
 engine={coldMs:cold.ms,cachedMs:cached.ms,build:cold.build,previousPreserved:true,damageRejected:true,
  missingRejected:true,interruptedUnpublished:true,incompatibleArchitectureRejected:true,incompatibleRuntimeRejected:incompatible,
  desktopEntryImported:true,guiCalls:0};
 console.log(JSON.stringify({transfer,engine}));
}finally{await rm(root,{recursive:true,force:true});}
