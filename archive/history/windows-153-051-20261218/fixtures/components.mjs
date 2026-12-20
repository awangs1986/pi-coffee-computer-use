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
const dir=process.env.COFFEE_FIXTURE_DEVICE,assets=process.env.COFFEE_ACCEPTANCE_OFFLINE_ROOT;
assert(dir&&assets);
const get=f=>import(pathToFileURL(join(process.cwd(),'dist',f)).href);
const {stageComponents}=await get('src/host/desktop/components.js');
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
 const code='const d=await import('+JSON.stringify(source)+');console.log(JSON.stringify({binding:typeof d.createDesktopSession,abi:process.versions.napi,modules:process.versions.modules,arch:process.arch,bun:process.versions.bun}));';
 const loaded=await exec(join(cold.path,'bin/bin/bun.exe'),['--no-install','-e',code],{cwd:cold.path,timeout:12000});
 const binary=JSON.parse(loaded.stdout);
 assert.equal(binary.binding,'function');assert.equal(binary.arch,'x64');assert.equal(binary.bun,'1.4.4');assert(binary.abi);
 const archived=[];
 for(const [zip,pin] of [['coffee-041.zip','10bfa1173177a4ebaa0529fd2937485992bf9fafb6c03ed7ea11eef05b367a7a'],['coffee-051.zip','812252866a6fc1be60f4c95358bb2b089b2a1c06df11c637ecaecfdd610e7098']]){
  const archive=join(process.cwd(),'packages/desktop-runner',zip);
  assert.equal(createHash('sha256').update(await readFile(archive)).digest('hex'),pin);
  const base=join(root,'component-'+zip.slice(7,10));await mkdir(base);
  await exec(join(process.env.SystemRoot,'System32','tar.exe'),['-xzf',archive,'-C',base]);
  const {OnDemand}=await import(pathToFileURL(join(base,'on-demand.mjs')).href);
  let launches=0,windows=0;
  const candidate=new OnDemand({dir:base,list:async()=>[],open:()=>{windows++;throw Error('no actual window permitted');},
    launch:async()=>{launches++;},report:()=>{}});
  const g=randomUUID();assert(candidate.grant(g,'control',true));
  const probe=async window=>candidate.call(g,randomUUID(),'inspect',{window});
  const editor=await probe('Notepad'),calc=await probe('Calculator');
  candidate.stop();
  assert.equal(editor.reason,zip==='coffee-041.zip'?'window_not_found':'app_not_running');
  assert.equal(!!editor.launchRef,zip==='coffee-051.zip');assert.equal(!!calc.launchRef,true);
  assert.deepEqual([launches,windows],[0,0]);
  archived.push({zip,pin,notepadLaunch:!!editor.launchRef,calculatorLaunch:!!calc.launchRef,launches,windows});
 }
 const place=join(root,'temporary-runtime');
 const dest=join(place,'.coffee-desktop','assets');
 const nodeFile='0d0f5e39f9f3d9587bc19f73eab3c2c9c4903fd02d6dbf9c853dd81b3d95fad4.exe';
 const winner=join(dest,nodeFile);
 await mkdir(dest,{recursive:true});
 await copyFile(join(assets,'node-22.23.2.exe'),winner);
 let faults=0,uploads=0;
 async function remote(op){
  if(op.kind==='upload'){
   assert(op.local.endsWith('bun.tgz'));uploads++;return {code:1,stdout:'',stderr:'injected interruption'};
  }
  assert.equal(op.kind,'exec');assert(op.desktopSetup);assert(!/https?:|Invoke-WebRequest/.test(op.command));
  const cmd="$ErrorActionPreference='Stop'\n"+op.command;
  const p=exec('powershell.exe',['-NoProfile','-NonInteractive','-EncodedCommand',Buffer.from(cmd,'utf16le').toString('base64')],
    {timeout:22000,env:{...process.env,LOCALAPPDATA:place}});
  if(op.desktopInput){
    faults++;p.child.stdin.end(op.desktopInput.subarray(0,31));
  }
  const {stdout,stderr}=await p;
  return {code:0,stdout,stderr};
 }
 await assert.rejects(stageComponents(assets,remote,()=>true,'primary',true),e=>e.stderr?.includes('Incomplete block')===true);
 assert.equal(faults,1);assert.equal(uploads,1);
 assert.deepEqual(await readdir(dest),[nodeFile]);
 assert.equal(createHash('sha256').update(await readFile(winner)).digest('hex'),nodeFile.slice(0,-4));
 await appendFile(join(cold.path,'bin/package.json'),' ');
 await assert.rejects(prepareOmp(root),/corrupt_asset/);
 engine={version:ompPin.version,binary,archived,partialTransferRejected:true,partialUploads:faults,originalNodeIntact:true,coldMs:cold.ms,cachedMs:cached.ms,build:cold.build,previousPreserved:true,damageRejected:true,
  missingRejected:true,interruptedUnpublished:true,incompatibleArchitectureRejected:true,incompatibleRuntimeRejected:incompatible,
  desktopEntryImported:true,guiCalls:0};
 console.log(JSON.stringify({transfer,engine}));
}finally{await rm(root,{recursive:true,force:true});}
