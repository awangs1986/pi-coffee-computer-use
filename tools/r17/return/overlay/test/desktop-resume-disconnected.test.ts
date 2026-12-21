import {expect,it} from 'vitest';
import {randomUUID} from 'node:crypto';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {PassThrough} from 'node:stream';
import {configuredConsole} from '../packages/desktop-runner/console-broker.js';
import {SshWire} from '../packages/desktop-runner/ssh-wire.mjs';
import {checkAuthority,transitionProbe,type Seat} from '../src/host/desktop/exit-evidence.js';
import {checkResumeAuthority,matchesDisconnectedSeat,type ResumeBinding} from '../src/host/desktop/resume-disconnected.js';
import {listenJobDisplay,prepareJobDisplay} from '../src/host/desktop/job-display.js';

function fixture(){
 const now=Date.now();
 const binding:ResumeBinding={
  mode:'resume-disconnected',job:'a'.repeat(32),registeredRecord:85,
  permit:{scope:'work',task:'case',generation:'g',identity:'fixture',revision:'b'.repeat(64),expiresAt:now+120000},
  retained:{login:'1'.repeat(64),instance:'2'.repeat(64)}
 };
 const access={...binding,source:'operator',allowReconnect:true,revoked:false,takenOver:false};
 const detached:Seat={
  Login:binding.retained.login,Instance:binding.retained.instance,Ownership:'matched',Connection:'disconnected',
  Lock:'locked',Console:false,Client:'',Reason:'desktop_session_disconnected',
  Event:24,Record:85,Previous:76,EventAt:now-86400000
 };
 return {now,binding,access,detached};
}

it('requires a scoped recovery authorization and keeps the original witness contract independent',()=>{
 const {binding,access,detached}=fixture();
 expect(()=>checkResumeAuthority(access,binding)).not.toThrow();
 for(const patch of [{source:'agent'},{revoked:true},{takenOver:true},{allowReconnect:false},
  {registeredRecord:86},{job:'c'.repeat(32)},{permit:{...binding.permit,task:'other'}},
  {retained:{...binding.retained,instance:'3'.repeat(64)}},{mode:'witnessed-exit'}]){
  expect(()=>checkResumeAuthority({...access,...patch},binding)).toThrow();
 }
 const witness={...binding,client:'DESK1'};
 expect(()=>checkAuthority(access,witness)).toThrow();
 const {mode,...record}=binding;
 expect(()=>checkResumeAuthority({...record,client:'DESK1',source:'operator',
  allowReconnect:true,complete:true,revoked:false,userLocked:false,takenOver:false},binding)).toThrow();
 expect(matchesDisconnectedSeat(binding,detached)).toBe(true);
});

it.each([
 {Record:86},{Event:23},{Connection:'active'},{Console:true},{Lock:'unknown'},
 {Ownership:'vacant'},{Instance:'4'.repeat(64)},{Login:'5'.repeat(64)},{EventAt:0},
 {Reason:'desktop_session_unknown'}
])('rejects changed or unknown sessions at the last detached sample %j',async patch=>{
 const {binding,detached,access}=fixture();
 let starts=0,checks=0;
 const target={
  purpose:'testing' as const,windows:true,revision:binding.permit.revision,valid:async()=>true,
  match:async()=>async()=>true,runner:{stateRoot:'',workdir:'',run:async(op:any)=>{
   expect(op.command).toBe(transitionProbe);
   return {code:0,stdout:JSON.stringify(++checks===1?detached:{...detached,...patch}),stderr:''};
  }}
 };
 const admitted=prepareJobDisplay({
  ...binding,target,verifyDisconnect:true,authority:async()=>true,
  approvedExit:async(_,seat)=>{
   checkResumeAuthority(access,binding);
   return !!seat&&matchesDisconnectedSeat(binding,seat);
  },
  start:async()=>{starts++;throw Error('Must not connect');}
 },new AbortController().signal);
 await expect(admitted).rejects.toThrow();
 expect([checks,starts]).toEqual([2,0]);
});

it('uses the configured IPC broker for detached recovery and releases the original reservation on revoke',async()=>{
 const root=await mkdtemp(join(tmpdir(),'detached-display-'));
 const socket=process.platform==='win32'?'\\\\.\\pipe\\'+randomUUID():join(root,'ipc');
 const {binding,access,detached}=fixture();
 const {permit,retained}=binding;
 let launches=0,stops=0,admissions=0,recheck=false,client='';
 let policy:unknown=access;
 function authorized(){
  try{checkResumeAuthority(policy,binding);return true;}catch{return false;}
 }
 const target={purpose:'testing' as const,windows:true,revision:permit.revision,valid:async()=>true,
  match:async()=>async()=>true,runner:{stateRoot:root,workdir:'',run:async(op:any)=>{
   if(stops){recheck=true;expect(op.command).not.toBe(transitionProbe);}
   const current=client?{...detached,Lock:'unlocked',Connection:'active',Reason:'desktop_session_active',
    Display:'unknown',Client:client,Event:25,Record:86}:detached;
   return {code:0,stdout:JSON.stringify(current),stderr:''};
  }}};
 const service=await listenJobDisplay(socket,{
  permit,retained,target,verifyDisconnect:true,journal:join(root,'lease.sqlite'),authorize:()=>true,
  authority:async()=>authorized(),
  approvedExit:async(_,seat)=>{admissions++;return !!seat&&authorized()&&matchesDisconnectedSeat(binding,seat);},
  start:async(name)=>{
   launches++;client=name;
   return {active:()=>!!client,close:async()=>{stops++;client='';}};
  }
 });
 const config=JSON.stringify({...permit,retained,display:'managed'});
 const make=()=>configuredConsole(config,socket,{requestRoot:root})!;
 const holder={scope:permit.scope,task:permit.task,generation:permit.generation,engine:'codex' as const,
  registry:true,current:async()=>true};
 try{
  const broker=make();
  const wire=await broker.recover(holder,target,()=>true,
   async()=>new SshWire(new PassThrough(),new PassThrough(),'host'),
   retained);
  try{
   expect(await broker.inputAllowed(wire)).toBe(true);
   policy={...access,revoked:true};
   expect(await broker.inputAllowed(wire)).toBe(false);
   await expect.poll(()=>make().reconcile(holder)).toBe('released');
   expect([admissions,launches,stops,recheck]).toEqual([2,1,1,true]);
  }finally{wire.terminate();}
 }finally{
  await new Promise<void>(resolve=>service.close(()=>resolve()));
  await rm(root,{recursive:true,force:true});
 }
});

it('checks authority before any probe to a detached session',async()=>{
 const {binding}=fixture();
 let probes=0;
 const target={purpose:'testing' as const,windows:true,revision:binding.permit.revision,valid:async()=>true,
  match:async()=>async()=>true,runner:{stateRoot:'',workdir:'',run:async()=>{probes++;throw Error();}}};
 await expect(prepareJobDisplay({...binding,target,verifyDisconnect:true,authority:async()=>false,
  approvedExit:async()=>true,start:async()=>{throw Error('Must not connect');}},new AbortController().signal)).rejects.toThrow();
 expect(probes).toBe(0);
});

it('waits for Windows to identify its managed client when the seat inventory changes during startup',async()=>{
 const {binding,detached}=fixture();
 let client='',starts=0,reads=0;
 const target={purpose:'testing' as const,windows:true,revision:binding.permit.revision,valid:async()=>true,
  match:async()=>async()=>true,runner:{stateRoot:'',workdir:'',run:async()=>{
   let row:Seat|object=detached;
   if(client){
    switch(++reads){
     case 1:
      row={Ownership:'unknown',Login:null,Instance:null,Connection:'unknown',Lock:'unknown',Console:false,Client:''};
      break;
     case 2:
      row={...detached,Connection:'active',Reason:'desktop_session_locked',Client:client};
      break;
     default:
      row={...detached,Connection:'active',Lock:'unlocked',Reason:'desktop_session_active',Display:'unknown',Client:client};
    }
   }
   return {code:0,stderr:'',stdout:JSON.stringify(row)};
  }}};
 const display=await prepareJobDisplay({...binding,target,verifyDisconnect:true,authority:async()=>true,
  approvedExit:async(_,seat)=>!!seat&&matchesDisconnectedSeat(binding,seat),
  start:async name=>{
   starts++;client=name;
   return {active:()=>!!client,close:async()=>{client='';}};
  }},new AbortController().signal);
 expect([starts,reads]).toEqual([1,3]);
 await expect(display.current()).resolves.toBe(true);
 await display.release('reservation');
});

it.each([true,false])('failed startup has a return receipt only with a confirmed protected seat: %s',async clean=>{
 const {binding,detached}=fixture();
 let live=false,starts=0,closed=0;
 const root=await mkdtemp(join(tmpdir(),'detached-return-'));
 const socket=process.platform==='win32'?'\\\\.\\pipe\\'+randomUUID():join(root,'ipc');
 const target={purpose:'testing' as const,windows:true,revision:binding.permit.revision,valid:async()=>true,
  match:async()=>async()=>true,runner:{stateRoot:root,workdir:'',run:async()=>{
   // A definite original-shell mismatch cannot be used as readiness. Only
   // an independently re-read, unchanged original shell can prove return.
   const row=live||closed&&!clean?{...detached,Instance:'a'.repeat(64)}:detached;
   return {code:0,stderr:'',stdout:JSON.stringify(row)};
  }}};
 const {permit,retained}=binding;
 const service=await listenJobDisplay(socket,{
  permit,retained,target,verifyDisconnect:true,journal:join(root,'lease.sqlite'),authorize:()=>true,
  approvedExit:async(_,seat)=>!!seat&&matchesDisconnectedSeat(binding,seat),
  start:async()=>{
   starts++;live=true;
   return {active:()=>live,close:async()=>{closed++;live=false;}};
  }
 });
 const config=JSON.stringify({...permit,retained,display:'managed'});
 const make=()=>configuredConsole(config,socket,{requestRoot:root})!;
 const holder={scope:permit.scope,task:permit.task,generation:permit.generation,engine:'codex' as const,
  registry:true,current:async()=>true};
 try{
  await expect(make().recover(holder,target,()=>true,async()=>{
   throw Error('No assistant may start');
  },retained)).rejects.toMatchObject({displayStage:'result_unknown'});
  expect(await make().reconcile(holder)).toBe(clean?'released':'unknown');
  expect([starts,closed]).toEqual([1,1]);
 }finally{
  await new Promise<void>(resolve=>service.close(()=>resolve()));
  await rm(root,{recursive:true,force:true});
 }
});
