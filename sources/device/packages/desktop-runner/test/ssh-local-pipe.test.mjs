import {powerShellExecutable} from '../windows.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {randomUUID} from 'node:crypto';
import {join} from 'node:path';
import {openPipe} from '../ssh-client.mjs';
const dir=join(import.meta.dirname,'..');
const shell=process.env.COFFEE_ACCEPTANCE_PWSH??(process.platform==='win32'?powerShellExecutable():'');
test('local IPC restricts both the logon and the client session', {skip:process.platform!=='win32',timeout:30000},async t=>{
 for(const correct of [true,false]){
  const name=randomUUID().replaceAll('-','');
  const script=`$ErrorActionPreference='Stop';$ProgressPreference='SilentlyContinue'
Add-Type -Path (Resolve-Path ./ssh-pipe.cs)
$p=[CoffeePipe]::Listen('coffee-desktop-${name}')
try{
 [Console]::WriteLine('listening')
 [CoffeePipe]::Validate($p,${correct?'[Diagnostics.Process]::GetCurrentProcess().SessionId':'-1'},5000)
 [Console]::WriteLine('connected')
} finally {$p.Dispose()}`;
  const child=spawn(shell,['-NoProfile','-NonInteractive','-EncodedCommand',Buffer.from(script,'utf16le').toString('base64')],{cwd:dir,windowsHide:true});
  t.after(()=>child.kill());
  const done=once(child,'close');
  const [first]=await once(child.stdout,'data');
  assert.equal(String(first).trim(),'listening');
  const {config}=await openPipe(dir,'a'.repeat(64),name);
  const [exit]=await done;
  config.wire.terminate();
  assert.equal(exit===0,correct);
 }
});

test('Windows relay also reads a delayed first frame after the SSH handshake', {skip:process.platform!=='win32',timeout:30000},async t=>{
 const {SshWire}=await import('../ssh-wire.mjs');
 const name=randomUUID().replaceAll('-','');
 const script=`$ErrorActionPreference='Stop';$ProgressPreference='SilentlyContinue'
Add-Type -Path (Resolve-Path ./ssh-pipe.cs)
$p=[CoffeePipe]::Listen('coffee-desktop-${name}')
try{
 [Console]::Error.WriteLine('ready')
 [CoffeePipe]::Validate($p,[Diagnostics.Process]::GetCurrentProcess().SessionId,5000)
 [CoffeePipe]::Relay($p)
} finally {$p.Dispose()}`;
 const proc=spawn(shell,['-NoProfile','-NonInteractive','-EncodedCommand',Buffer.from(script,'utf16le').toString('base64')],{cwd:dir,windowsHide:true});
 t.after(()=>proc.kill());
 await new Promise((resolve,reject)=>{
  let text='';
  proc.stderr.on('data',chunk=>{text+=String(chunk);if(text.includes('ready'))resolve();});
  proc.once('close',()=>reject(Error('pipe listener closed')));
 });
 const host=new SshWire(proc.stdout,proc.stdin,'host');
 const {config:{wire}}=await openPipe(dir,'b'.repeat(64),name);
 t.after(()=>{host.terminate();wire.terminate();});
 // A local write immediately after connecting can prefill stdin. In the real
 // deployment the assistant speaks first, then the Host responds to its hello.
 const hello=once(host,'message');
 wire.send(JSON.stringify({v:2,marker:randomUUID(),window:'synthetic',maxAccess:'view'}));
 assert.equal(JSON.parse((await hello)[0].toString()).window,'synthetic');
 await new Promise(resolve=>setTimeout(resolve,400));
 const call=once(wire,'message'),id=randomUUID();
 host.send(JSON.stringify({id,type:'call',tool:'inspect',args:{query:'咖啡'}}));
 const deadline=new Promise((_,reject)=>{
  const timer=setTimeout(()=>reject(Error('RELAY_STALLED_AFTER_HELLO')),4000);
  timer.unref();
  t.after(()=>clearTimeout(timer));
 });
 const incoming=await Promise.race([call,deadline]);
 assert.equal(JSON.parse(incoming[0].toString()).args.query,'咖啡');
 const image=once(host,'image');
 const data=Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),Buffer.alloc(180000,93)]);
 await wire.upload(id,{data,mimeType:'image/png'},new AbortController().signal);
 assert.deepEqual((await image)[0].data,data);
 const end=once(proc,'close');
 wire.terminate();await end;
});
