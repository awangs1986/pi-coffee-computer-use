import {it,expect} from 'vitest';
import {join,resolve} from 'node:path';
import {randomUUID} from 'node:crypto';
import {tmpdir} from 'node:os';
import {mkdtemp,rm,writeFile} from 'node:fs/promises';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {sshPackages} from '../src/host/desktop/ssh-packages.js';
import {configuredConsole} from '../packages/desktop-runner/console-broker.js';
import {listenVmConsole,checkVmConsole} from '../src/host/desktop/vm-console.js';
import {SshWire} from '../packages/desktop-runner/ssh-wire.mjs';
import {PassThrough} from 'node:stream';

const retained={login:'a'.repeat(64),instance:'b'.repeat(64)};
const who={scope:'s',task:'t',generation:'g',engine:'codex' as const,current:async()=>true};
const policy={scope:'s',task:'t',generation:'g',identity:'dedicated',revision:'c'.repeat(64),expiresAt:Date.now()+120000};
const sample={Reason:'desktop_session_active',Ownership:'matched',Connection:'active',Lock:'unlocked',
 Display:'unknown',Console:true,Instance:retained.instance,Login:retained.login};
function vm(read:()=>Promise<string>){
 return {revision:policy.revision,purpose:'testing' as const,windows:true,valid:async()=>true,match:async()=>async()=>true,
  runner:{stateRoot:'fixture',workdir:'',run:async()=>({code:0,stdout:await read(),stderr:''})}};
}
it('keeps the VM reservation tied to a physical console, independently rechecks and releases only its lease',async()=>{
 let current=true,reads=0;
 const target=vm(async()=>{reads++;return JSON.stringify({...sample,Console:current});});
 const root=await mkdtemp(join(tmpdir(),'vm-display-'));
 const socket=process.platform==='win32'?'\\\\.\\pipe\\'+randomUUID():join(root,'test.sock');
 const states:string[]=[];
 const server=await listenVmConsole(socket,{permit:policy,retained,target,journal:join(root,'lease.db'),
  authorize:()=>true,report:r=>states.push(r.event)});
 try{
  const host=()=>configuredConsole(JSON.stringify({...policy,retained}),socket,{requestRoot:root})!;
  const client=host();
  expect(reads).toBe(0);
  const wire=await client.recover(who,target,()=>true,async()=>new SshWire(new PassThrough(),new PassThrough(),'host'),retained);
  expect(await host().reconcile(who)).toBe('held');
  current=false;
  expect(await client.inputAllowed(wire)).toBe(false);
  wire.terminate();
  await expect.poll(()=>states.includes('released')).toBe(true);
  expect(await host().reconcile(who)).toBe('released');
  expect(await client.returned(who,'primary')).toBe(true);
  expect(client.blocked({...who,task:'independent'},target)).toBe(false);
  expect(states.filter(s=>s==='released')).toHaveLength(1);
 }finally{await new Promise<void>(done=>server.close(()=>done()));await rm(root,{recursive:true,force:true});}
});

it.each([{Lock:'locked'},{Lock:'unknown'},{Display:'unavailable'},{Login:'9'.repeat(64)},
 {Instance:null},{Console:false},{Connection:'disconnected'},{Ownership:'unknown'}])('rejects unusable physical console %o',async patch=>{
 const result=await checkVmConsole(vm(async()=>JSON.stringify({...sample,...patch})),policy,retained);
 expect(result.available).toBe(false);
 expect(JSON.stringify(result)).not.toContain(retained.login);
});
it('does not query an SSHME target or changed revision for a dedicated job',async()=>{
 let reads=0;
 const target=vm(async()=>{reads++;return JSON.stringify(sample);});
 for(const patch of [{purpose:'sshme' as const},{revision:'d'.repeat(64)},{blocked:true}])
  expect((await checkVmConsole({...target,...patch},policy,retained)).available).toBe(false);
 expect(reads).toBe(0);
});
it.runIf(process.platform==='win32')('checks the live Windows console without desktop input or an enrollment',async()=>{
 const root=await mkdtemp(join(tmpdir(),'vm-console-'));
 const exec=promisify(execFile);
 try{
  const [name,checksum]=sshPackages.primary;
  const dir=join(root,'.coffee-desktop','assistant-'+checksum.slice(0,16));
  const {mkdir}=await import('node:fs/promises');
  await mkdir(dir,{recursive:true});
  await exec(join(process.env.SystemRoot!,'System32','tar.exe'),['-xf',resolve('packages/desktop-runner',name),'-C',dir]);
  const ps=join(root,'readonly.ps1');
  const result=await checkVmConsole({...vm(async()=>''),runner:{stateRoot:root,workdir:'',run:async op=>{
   if(op.kind!=='exec')throw Error();
   await writeFile(ps,op.command);
   const {stdout}=await exec(process.env.COFFEE_ACCEPTANCE_PWSH??'powershell.exe',
    ['-NoProfile','-NonInteractive','-ExecutionPolicy','RemoteSigned','-File',ps],{windowsHide:true,env:{...process.env,LOCALAPPDATA:root}});
   return {code:0,stdout,stderr:''};
  }}},policy,retained);
  expect(result.available).toBe(false);
  expect(['desktop_session_locked','desktop_login_required','desktop_session_disconnected','desktop_session_unknown','desktop_console_mismatch']).toContain(result.reason);
  console.log('Live VM eligibility',result.reason);
 }finally{await rm(root,{recursive:true,force:true});}
},30000);

it('a retained job cannot drift to a different testing target or enroll as a cold login',async()=>{
 const c=configuredConsole(JSON.stringify({...policy,retained}))!;
 const other=vm(async()=>'');
 other.revision='d'.repeat(64);
 expect(c.blocked(who,other)).toBe(true);
 expect(c.blocked({...who,task:'unrelated'},other)).toBe(false);
 expect(()=>configuredConsole(JSON.stringify({...policy,retained,rdp:'connect'}))).toThrow();
 expect(()=>configuredConsole(JSON.stringify({...policy,retained:{...retained,extra:true}}))).toThrow();
 expect(()=>configuredConsole(JSON.stringify({...policy,retained:{...retained,login:''}}))).toThrow();
});

it('holds only an attested job display and releases it once on loss of ownership',async()=>{
 const {listenJobDisplay}=await import('../src/host/desktop/job-display.js');
 const root=await mkdtemp(join(tmpdir(),'job-display-'));
 const socket=process.platform==='win32'?'\\\\.\\pipe\\'+randomUUID():join(root,'job.sock');
 let starts=0,ends=0,client='',changed=false,probes=0;
 const events:string[]=[];
 const target=vm(async()=>{
  probes++;
  return JSON.stringify(client?{...sample,Console:false,Client:changed?'other':client}:
   {...sample,Console:false,Reason:'desktop_session_disconnected',Connection:'disconnected',Lock:'locked'});
 });
 const server=await listenJobDisplay(socket,{permit:policy,retained,target,journal:join(root,'lease.db'),
  authorize:()=>true,approvedExit:async()=>true,report:e=>events.push(e.event),
  start:async name=>{client=name;starts++;return {active:()=>true,close:async()=>{ends++;client='';}};}});
 try{
  const config={...policy,retained,display:'managed'};
  const broker=configuredConsole(JSON.stringify(config),socket,{requestRoot:root})!;
  expect(broker.displayFor({...who,registry:true},target)).toEqual(retained);
  expect(broker.displayFor({...who,registry:false},target)).toBeUndefined();
  expect(broker.displayFor({...who,registry:true},{...target,purpose:'sshme'})).toBeUndefined();
  expect(probes).toBe(0);
  const wire=await broker.recover({...who,registry:true},target,()=>true,async()=>new SshWire(new PassThrough(),new PassThrough(),'host'),retained);
  expect(starts).toBe(1);
  expect(await broker.inputAllowed(wire)).toBe(true);
  changed=true;
  expect(await broker.inputAllowed(wire)).toBe(false);
  wire.terminate();
  await expect.poll(()=>events.includes('released')).toBe(true);
  expect(ends).toBe(1);
  expect(await configuredConsole(JSON.stringify(config),socket,{requestRoot:root})!.reconcile(who)).toBe('released');
  expect(starts).toBe(1);
 }finally{server.close();await rm(root,{recursive:true,force:true});}
});

it.each(['physical','active-rdp','no-proof','wrong-shell','unknown-lock','vacant','denied','expired'] as const)(
 'job display avoids creating a connection when %s',async mode=>{
 const {prepareJobDisplay}=await import('../src/host/desktop/job-display.js');
 let starts=0;
 const target=vm(async()=>JSON.stringify({...sample,Console:mode==='physical',
  ...(['physical','active-rdp'].includes(mode)?{}:{Connection:'disconnected',Reason:'desktop_session_disconnected'}),
  ...(mode==='unknown-lock'?{Lock:'unknown'}:{}),...(mode==='vacant'?{Ownership:'vacant'}:{}),
  ...(mode==='wrong-shell'?{Instance:'e'.repeat(64)}:{})}));
 const cancel=new AbortController();
 if(mode==='denied')cancel.abort();
 const operation=prepareJobDisplay({permit:mode==='expired'?{...policy,expiresAt:0}:policy,
   retained,target,approvedExit:async()=>mode!=='no-proof',start:async()=>{starts++;throw Error();}},cancel.signal);
 if(mode==='physical'){
  const borrowed=await operation;
  expect(await borrowed.current()).toBe(true);await borrowed.release('reservation');
 }else await expect(operation).rejects.toThrow();
 expect(starts).toBe(0);
});

it('requires both an explicit managed mode and original registration',()=>{
 for(const patch of [{display:'managed'},{display:true,retained},{display:'managed',rdp:'connect',retained}])
  expect(()=>configuredConsole(JSON.stringify({...policy,...patch}))).toThrow();
});

it.each(['proof-denied','probe-failed','launch-unknown'] as const)(
 'releases a never-started reservation, but keeps an uncertain launch fenced (%s)',async mode=>{
 const {listenJobDisplay}=await import('../src/host/desktop/job-display.js');
 const root=await mkdtemp(join(tmpdir(),'job-retry-'));
 const journal=join(root,'lease.db');
 const socket=process.platform==='win32'?'\\\\.\\pipe\\'+randomUUID():join(root,'job.sock');
 const first={...who,registry:true},next={...first,task:'next'};
 let active=false,starts=0,grants=0;
 const target=vm(async()=>{
  if(active)return JSON.stringify(sample);
  if(mode==='probe-failed')throw Error('private details');
  return JSON.stringify({...sample,Connection:'disconnected',Reason:'desktop_session_disconnected',
   Console:false,Lock:'locked'});
 });
 const options={retained,target,journal,authorize:()=>true,approvedExit:async()=>mode!=='proof-denied',
  start:async()=>{starts++;throw Error('unknown after dispatch');}};
 const open=async()=>{grants++;return new SshWire(new PassThrough(),new PassThrough(),'host');};
 const prior={...policy,expiresAt:Date.now()+60000};
 const broker=(permit:typeof prior)=>configuredConsole(JSON.stringify({...permit,retained,display:'managed'}),
  socket,{requestRoot:root})!;
 let service=await listenJobDisplay(socket,{...options,permit:prior});
 const stop=()=>new Promise<void>(resolve=>service.close(()=>resolve()));
 try{
  const old=broker(prior);
  const ambiguous=mode==='launch-unknown';
  const failure=await old.recover(first,target,()=>true,open,retained).catch(e=>e.message);
  const lookup=await broker(prior).reconcile(first);
  const blocked=old.blocked(next,target);
  await stop();
  active=true;
  const second={...prior,task:next.task};
  service=await listenJobDisplay(socket,{...options,permit:second});
  const fresh=broker(second);
  const wire=await fresh.recover(next,target,()=>true,open,retained).catch(()=>undefined);
  wire?.terminate();
  expect({lookup,blocked,starts,grants}).toEqual(ambiguous?
   {lookup:'unknown',blocked:true,starts:1,grants:0}:
   {lookup:'released',blocked:false,starts:0,grants:1});
  expect(failure).toBe(ambiguous?'desktop_rdp_unconfirmed':mode==='proof-denied'?'desktop_rdp_denied':'desktop_rdp_unavailable');
  if(wire)await expect.poll(()=>fresh.returned(next,'primary')).toBe(true);
 }finally{
  if(service.listening)await stop();
  await rm(root,{recursive:true,force:true});
 }
});
