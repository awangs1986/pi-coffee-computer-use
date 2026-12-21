import {it,expect} from 'vitest';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {mkdir,mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {ExitObserver,currentProof,readTransition,transitionProbe,type Seat} from '../src/host/desktop/exit-evidence.js';
import {prepareJobDisplay} from '../src/host/desktop/job-display.js';
import {runnerInvocation} from '../src/host/runner-ssh.js';
import {sshPackages} from '../src/host/desktop/ssh-packages.js';
import {socketFor,routing} from '../src/host/desktop/operator-job.js';
import {displayFiles} from '../src/host/desktop/display-runtime.js';

function sample(){
 const t=Date.now();
 const b={registeredRecord:176,job:'a'.repeat(32),client:'DESK1',retained:{login:'1'.repeat(64),instance:'2'.repeat(64)},
  permit:{scope:'work',task:'case',generation:'g',identity:'fixture',revision:'b'.repeat(64),expiresAt:t+120000}};
 const authority={...b,source:'operator',complete:true,allowReconnect:true,userLocked:false,revoked:false,takenOver:false};
 const w=new ExitObserver(b);
 const active:Seat & {Display:string}={Display:'unknown',Login:b.retained.login,Instance:b.retained.instance,Ownership:'matched',Connection:'active',
  Lock:'unlocked',Client:b.client,Reason:'desktop_session_active',Console:false,Event:25,Record:176,Previous:171,EventAt:t-5000};
 const detached:Seat={...active,Connection:'disconnected',Lock:'locked',Reason:'desktop_session_disconnected',
  Event:24,Record:180,Previous:176,EventAt:t+400};
 const pulse=(seq:number,state:'connected'|'closed',at:number)=>w.heartbeat({job:b.job,client:b.client,seq,state,at},at);
 const arm=()=>{pulse(1,'connected',t);expect(w.observe(active,t+100)).toBe('armed');};
 const exit=()=>{
  arm();pulse(2,'closed',t+500);
  expect(w.observe(detached,t+550)).toBe('waiting');pulse(3,'closed',t+1350);
  expect(w.observe(detached,t+1350)).toBe('confirmed');
  return w.snapshot(authority,t+1350);
 };
 return {t,w,b,authority,active,detached,pulse,arm,exit};
}
it('admits only a fresh matching exit and never refreshes the 30s admission time',()=>{
 const {t,w,exit,authority,b,pulse}=sample();
 const proof=exit();
 expect(currentProof(proof,b,t+1350)).toBe(true);
 expect(currentProof(proof,b,t+1349)).toBe(false);
 expect(currentProof(proof,b,t+6400)).toBe(false);
 for(let i=4;i<=35;i++)pulse(i,'closed',t+1350+(i-3)*1000);
 const later=w.snapshot(authority,t+33350);
 expect(later.confirmedAt).toBe(proof.confirmedAt);
 expect(currentProof(later,b,t+33350)).toBe(false);
 expect(currentProof(later,b,t+33350,false)).toBe(true);
 expect(currentProof(later,{...b,job:'c'.repeat(32)},t+33350,false)).toBe(false);
});
it.each([{revoked:true},{userLocked:true},{complete:false},{takenOver:true},{source:'agent'},
 {allowReconnect:false},{client:'other'},{permit:null},{retained:null},{extra:1}])('stops after invalid operator input %j',patch=>{
 const {t,w,exit,authority}=sample();exit();
 expect(()=>w.snapshot({...authority,...patch},t+1400)).toThrow();
 expect(()=>w.snapshot(authority,t+1401)).toThrow();
});
it.each([{Previous:99},{Record:176},{Event:25},{Login:'3'.repeat(64)},{Instance:'4'.repeat(64)},
 {Lock:'unknown'},{Ownership:'unknown'},{Console:true},{EventAt:0},{EventAt:Number.MAX_SAFE_INTEGER}])(
 'rejects a discontinuous or changed Windows transition %j',patch=>{
 const {arm,w,t,detached,pulse}=sample();arm();pulse(2,'closed',t+600);
 expect(()=>w.observe({...detached,...patch},t+650)).toThrow();
});
it('rejects an already disconnected login without an active client observation',()=>{
 const {pulse,t,detached,w}=sample();
 pulse(1,'connected',t);expect(()=>w.observe(detached,t+600)).toThrow();
});
it('will not treat a living or minimized client as closed',()=>{
 const {arm,t,detached,w,authority,pulse}=sample();arm();
 pulse(2,'connected',t+600);expect(w.observe(detached,t+700)).toBe('waiting');
 expect(()=>w.snapshot(authority,t+800)).toThrow();
});
it('stops on heartbeat loss, duplicated evidence, a missing pulse or a client return',()=>{
 for(const cause of ['lost','duplicate','gap','returned','stopped']){
  const {exit,t,w,pulse,authority}=sample();exit();
  if(cause==='lost')expect(()=>w.live(t+7000)).toThrow();
  if(cause==='duplicate')expect(()=>pulse(3,'closed',t+2100)).toThrow();
  if(cause==='gap')expect(()=>pulse(5,'closed',t+2200)).toThrow();
  if(cause==='returned')expect(()=>pulse(4,'connected',t+2100)).toThrow();
  if(cause==='stopped')w.stop();
  expect(()=>w.snapshot(authority,t+2400)).toThrow();
 }
});
it('revocation between independent checks prevents display start',async()=>{
 const {b,detached}=sample();let allowed=true,starts=0,checks=0;
 const target={purpose:'testing' as const,windows:true,revision:b.permit.revision,valid:async()=>true,match:async()=>async()=>true,
   runner:{stateRoot:'',workdir:'',run:async()=>({code:0,stdout:JSON.stringify(detached),stderr:''})}};
 await expect(prepareJobDisplay({...b,target,authority:async()=>allowed,
   approvedExit:async()=>{if(++checks===2)allowed=false;return true;},
   start:async()=>{starts++;throw Error();}},new AbortController().signal)).rejects.toThrow();
 expect([checks,starts]).toEqual([2,0]);
});
it('checks service ownership before continuing and verifies the original seat on release',async()=>{
 const {b,active,detached}=sample();let client='',allowed=true,closed=0,final=0;
 const target={purpose:'testing' as const,windows:true,revision:b.permit.revision,valid:async()=>true,match:async()=>async()=>true,
   runner:{stateRoot:'',workdir:'',run:async()=>{
    if(closed)final++;
    return {code:0,stdout:JSON.stringify(client?{...active,Client:client}:detached),stderr:''};
   }}};
 const display=await prepareJobDisplay({...b,target,authority:async()=>allowed,approvedExit:async()=>true,
  start:async name=>{client=name;return {active:()=>!!client,close:async()=>{closed++;client='';}};}},new AbortController().signal);
 expect(await display.current()).toBe(true);allowed=false;
 expect(await display.current()).toBe(false);
 await display.release('reservation');expect([closed,final]).toEqual([1,1]);
});
it('keeps the event query within Windows launcher limits and binds the local IPC path',()=>{
 const row={platform:'windows' as const,workdir:'',id:'fixture',name:'fixture',host:'192.0.2.10',username:'fixture',port:22};
 const cmd=runnerInvocation(row,'hosts',{kind:'exec',environment:'windows',desktopSetup:true,command:transitionProbe},false);
 expect(cmd.args.at(-1)!.length).toBeLessThan(8191);
 expect(()=>socketFor('relative')).toThrow();expect(()=>socketFor(join(tmpdir(),'a'.repeat(130)))).toThrow();
 expect(Object.keys(displayFiles)).toHaveLength(4);
});
it.runIf(process.platform==='win32')('reads real Windows metadata without creating a display or a permit',async()=>{
 const exec=promisify(execFile);
 const folder=await mkdtemp(join(tmpdir(),'r17-wts-'));
 try{
  const [name,hash]=sshPackages.primary;
  const dir=join(folder,'.coffee-desktop','assistant-'+hash.slice(0,16));
  await mkdir(dir,{recursive:true});
  await exec(join(process.env.SystemRoot!,'System32','tar.exe'),['-xf',resolve('packages/desktop-runner',name),'-C',dir]);
  const target={purpose:'testing' as const,revision:'fixture',windows:true,valid:async()=>true,match:async()=>async()=>true,
    runner:{stateRoot:folder,workdir:'',run:async(op:any)=>{
     const {stdout}=await exec('powershell.exe',['-NoProfile','-NonInteractive','-EncodedCommand',Buffer.from(op.command,'utf16le').toString('base64')],
       {env:{...process.env,LOCALAPPDATA:folder},windowsHide:true,timeout:8500});
     return {code:0,stdout,stderr:''};
    }}};
  const row=await readTransition(target,AbortSignal.timeout(9500));
  expect(row.Ownership).toBe('matched');expect(row.Record).toBeGreaterThan(0);
  expect([21,24,25]).toContain(row.Event);
  expect(['active','disconnected']).toContain(row.Connection);
  console.log('Windows metadata',row.Connection,row.Lock,row.Event);
 }finally{await rm(folder,{recursive:true,force:true});}
},15000);

it('requires a matching observation before a real IPC reservation and returns it once',async()=>{
 const {listenJobDisplay}=await import('../src/host/desktop/job-display.js');
 const {configuredConsole}=await import('../packages/desktop-runner/console-broker.js');
 const {SshWire}=await import('../packages/desktop-runner/ssh-wire.mjs');
 const {PassThrough}=await import('node:stream');
 const {randomUUID}=await import('node:crypto');
 const root=await mkdtemp(join(tmpdir(),'display-observer-'));
 const socket=process.platform==='win32'?'\\\\.\\pipe\\'+randomUUID():join(root,'ipc');
 const {b,active,detached,exit,t}=sample();
 const proof=exit();
 const events:string[]=[];
 let client='',starts=0,ends=0,checks=0,revoked=false;
 const target={purpose:'testing' as const,windows:true,revision:b.permit.revision,valid:async()=>true,match:async()=>async()=>true,
   runner:{stateRoot:root,workdir:'',run:async()=>({code:0,stdout:JSON.stringify(client?{...active,Client:client}:detached),stderr:''})}};
 const service=await listenJobDisplay(socket,{permit:b.permit,retained:b.retained,target,verifyDisconnect:true,journal:join(root,'lease.db'),
  report:row=>events.push(row.event),authorize:()=>true,
  approvedExit:async(_,seat)=>{checks++;return !!seat&&currentProof(proof,b,t+1400,true,seat);},
  authority:async()=>!revoked,
  start:async name=>{client=name;starts++;return {active:()=>!!client,close:async()=>{ends++;client='';}};}});
 const config=JSON.stringify({...b.permit,display:'managed',retained:b.retained});
 const make=()=>configuredConsole(config,socket,{requestRoot:root})!;
 const holder={scope:b.permit.scope,task:b.permit.task,generation:b.permit.generation,engine:'codex' as const,registry:true,current:async()=>true};
 try{
  const broker=make();
  const wire=await broker.recover(holder,target,()=>true,async()=>new SshWire(new PassThrough(),new PassThrough(),'host'),b.retained);
  expect(await make().reconcile(holder)).toBe('held');
  expect(await broker.inputAllowed(wire)).toBe(true);
  revoked=true;
  expect(await broker.inputAllowed(wire)).toBe(false);
  await expect.poll(()=>events.includes('released')).toBe(true);
  expect(await make().reconcile(holder)).toBe('released');
  expect([checks,starts,ends]).toEqual([2,1,1]);
  wire.terminate();
 }finally{
  await new Promise<void>(resolve=>service.close(()=>resolve()));
  await rm(root,{recursive:true,force:true});
 }
});
it('does not grant a healthy console an exception to the independent approval requirement',async()=>{
 const {b,active}=sample();let calls=0;
 const target={purpose:'testing' as const,windows:true,revision:b.permit.revision,valid:async()=>true,match:async()=>async()=>true,
  runner:{stateRoot:'',workdir:'',run:async()=>({code:0,stdout:JSON.stringify({...active,Console:true}),stderr:''})}};
 await expect(prepareJobDisplay({...b,target,authority:async()=>true,approvedExit:async()=>false,
  start:async()=>{calls++;throw Error();}},new AbortController().signal)).rejects.toThrow();
 expect(calls).toBe(0);
});
it('rejects a different active client epoch between registration and arming',()=>{
 const {active,w,pulse,t}=sample();
 pulse(1,'connected',t);
 expect(()=>w.observe({...active,Record:178},t+10)).toThrow();
});
it('will not resume after a local gap even when the arriving pulse is fresh',()=>{
 const {w,t,arm,b}=sample();
 arm();
 expect(()=>w.heartbeat({job:b.job,client:b.client,state:'connected',seq:2,at:t+4500},t+5500)).toThrow();
});
it('admits a single named observed Work task and no default, alias or extra rule',()=>{
 const {b}=sample(),root=resolve(tmpdir(),'named');
 const job={...b,runnerRoot:join(root,'work','runners')};
 expect(()=>routing(job,root,'work/case=observe')).not.toThrow();
 for(const value of ['default/case=observe','work/case=control','work/case=observe,other/test=observe',undefined])
  expect(()=>routing(job,root,value)).toThrow();
 expect(()=>routing(job,join(root,'other'),'work/case=observe')).toThrow();
 for(const scope of ['default','.','..','', 'work/../other'])
  expect(()=>routing({...job,runnerRoot:join(root,scope,'runners'),permit:{...b.permit,scope}},root,scope+'/case=observe')).toThrow();
});
it.each(['otherDisconnect','changedParent','userReturn','unprotectedRelease','protectedRelease'])(
 'checks the independent event on both preflight reads and confirms protection at the end: %s',async mode=>{
 const {b,exit,t,active,detached}=sample(),proof=exit();
 let client='',starts=0,checks=0,closed=0;
 const target={purpose:'testing' as const,revision:b.permit.revision,windows:true,valid:async()=>true,match:async()=>async()=>true,
  runner:{stateRoot:'',workdir:'',run:async(op:any)=>{
   let row:Seat=detached;
   if(closed)row={...detached,Lock:mode==='unprotectedRelease'?'unlocked':'locked'};
   else if(client)row={...active,Client:client};
   else{
    expect(op.command).toBe(transitionProbe);
    if(++checks===2){
     if(mode==='otherDisconnect')row={...detached,Record:184};
     if(mode==='changedParent')row={...detached,Previous:182};
     if(mode==='userReturn')row=active;
    }
   }
   return {code:0,stdout:JSON.stringify(row),stderr:''};
  }}};
 const pending=prepareJobDisplay({...b,target,verifyDisconnect:true,authority:async()=>true,
  approvedExit:async(_,seat)=>!!seat&&currentProof(proof,b,t+1400,true,seat),
  start:async name=>{starts++;client=name;return {active:()=>!!client,close:async()=>{closed++;client='';}};}
 },new AbortController().signal);
 if(mode.endsWith('Release')){
  const display=await pending;
  if(mode==='protectedRelease')await display.release('reservation');
  else await expect(display.release('reservation')).rejects.toThrow();
  expect([starts,closed]).toEqual([1,1]);
 }else{
  await expect(pending).rejects.toThrow();
  expect(starts).toBe(0);
 }
 expect(checks).toBe(2);
});

it('joins the original Host claim without taking ownership or treating an old held row as proof',async()=>{
 const {inspectClaim}=await import('../src/host/desktop/job-receipt.js');
 const {ConsoleJournal}=await import('../packages/desktop-runner/console-journal.js');
 const {randomUUID}=await import('node:crypto');
 const root=await mkdtemp(join(tmpdir(),'claim-history-'));
 const file=join(root,'lease.sqlite'),id=randomUUID();
 const {b}=sample(),journal=new ConsoleJournal(file,b.permit);
 const lookup=()=>inspectClaim(file,b.permit,b.retained,id);
 try{
  expect(lookup().state).toBe('unknown');
  expect(journal.claim(id,b.permit.expiresAt)).toBe(true);
  journal.set('held',b.retained.instance,'borrowed');
  expect(lookup()).toMatchObject({state:'unknown',recordedPhase:'held'});
  expect(journal.current()).toBe(true);
  journal.set('releasing',b.retained.instance);
  expect(lookup().state).toBe('unknown');
  journal.set('released',b.retained.instance);
  const receipt=lookup();
  expect(receipt.state).toBe('returned');
  expect(JSON.stringify(receipt)).not.toContain(id);
  expect(JSON.stringify(receipt)).not.toContain(b.retained.instance);
  expect(journal.current()).toBe(true);
  expect(inspectClaim(file,b.permit,b.retained,randomUUID()).state).toBe('unknown');
  expect(inspectClaim(file,b.permit,{...b.retained,instance:'a'.repeat(64)},id).state).toBe('unknown');
  expect(inspectClaim(file,{...b.permit,task:'other'},b.retained,id).state).toBe('unknown');
  expect(inspectClaim(file,b.permit,b.retained,id,id).state).toBe('unknown');
 }finally{journal.close();await rm(root,{recursive:true,force:true});}
});
it('separates pre-connect failure and explicit preflight refusal even after expiry',async()=>{
 const {inspectClaim}=await import('../src/host/desktop/job-receipt.js');
 const {ConsoleJournal}=await import('../packages/desktop-runner/console-journal.js');
 const {randomUUID}=await import('node:crypto');
 const root=await mkdtemp(join(tmpdir(),'claim-declined-'));
 const file=join(root,'lease.sqlite'),id=randomUUID();
 const {b}=sample(),permit={...b.permit,expiresAt:Date.now()-5000};
 const journal=new ConsoleJournal(file,permit);
 try{
  expect(inspectClaim(undefined,permit,b.retained,id).state).toBe('unknown');
  expect(inspectClaim(undefined,permit,b.retained,id,id).state).toBe('not_sent');
  expect(inspectClaim(undefined,permit,b.retained,id,randomUUID()).state).toBe('unknown');
  expect(journal.claim(id,permit.expiresAt)).toBe(true);
  journal.set('released','');
  expect(inspectClaim(file,permit,b.retained,id).state).toBe('not_started');
 }finally{journal.close();await rm(root,{recursive:true,force:true});}
});
