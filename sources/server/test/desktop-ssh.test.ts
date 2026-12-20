import {requestTool} from '../src/host/tool-registry/client.js';
import {desktopCapabilities} from '../src/host/tool-registry/desktop.js';
import {ToolSessions} from '../src/host/tool-registry/service.js';
import {expect,it,afterEach,vi} from 'vitest';
import {mkdtemp,rm} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {PassThrough} from 'node:stream';
import {DesktopOperations} from '../packages/desktop-runner/operations.js';
import {DesktopBridge} from '../packages/desktop-runner/bridge.js';
import {SshWire} from '../packages/desktop-runner/ssh-wire.mjs';
import {desktopRequest} from '../src/host/desktop/client.js';

const cleanup:Array<()=>Promise<void>>=[];
afterEach(async()=>{for(const f of cleanup.splice(0).reverse())await f();});
async function fixture(engine:'codex'|'pi'='codex',managed?:import('../packages/desktop-runner/dedicated.js').DedicatedConsole,
 assistant?:import('./desktop-notepad-fixture.js').Assistant){
 const root=await mkdtemp(join(tmpdir(),'ssh153-'));
 const operations=new DesktopOperations(root);
 const bridge=new DesktopBridge({root,operations,bind:'127.0.0.1',port:0,ssh:'all',manual:false,managed});
 cleanup.push(()=>rm(root,{recursive:true,force:true}),()=>bridge.close());
 await bridge.start();
 let opens=0,valid=true,reads=0,calls=0;
 let loseReceipt=false,lockDuringRun=false;
 const receipts:string[]=[];
 let interruptions=0;const observations:Record<string,unknown>[]=[];
 let last:SshWire,remote:SshWire;
 const id='scope',task='t',marker=randomUUID();
 // Simulate the visible Web client's automatic read-only acceptance.
 // Writes must still wait for explicit confirmation.
 const visible=async(ticket:any)=>{
  if(!ticket?.auto||ticket.access!=='view')return;
  await bridge.handle(id,{action:'connect',conversationId:task,requestId:ticket.id,access:'view',...ticket.auto},async()=>true);
 };
 const ctx=bridge.openAgent({scope:id,task,registry:true,generation:'g',engine,
   changed:ticket=>{void visible(ticket);},current:async()=>true})!;
 ctx.reportToolsReady(true);
 const target={
  purpose:'testing' as const,revision:'protected-153',alias:'abcde153',windows:true,
  valid:async()=>valid,match:async(m:string)=>{expect(m).toBe(marker);return async()=>valid;},
  pair:async()=>{throw Error('unexpected WSS pairing');},
  launch:async()=>{throw Error('unexpected WSS launch');},
  connectSsh:async()=>{
   opens++;
   const a=new PassThrough(),b=new PassThrough();
   const device=new SshWire(a,b,'device');remote=device;
   device.on('message',async body=>{
    const m=JSON.parse(body);
    const reply=(result:object)=>device.send(JSON.stringify({epoch:m.epoch,grant:m.grant,...result}));
    if(m.type==='receipt'){
     receipts.push(m.id);
     reply({type:'receipt',id:m.id,query:m.query,result:{status:'effect_unknown'}});
    }
    if(m.type==='grant'){
     if(assistant&&!assistant.grant(m.grant,m.access,m.foreground))throw Error('simulated grant denied');
     reply({type:'granted'});
    }
    if(m.type==='stop'){assistant?.stop();reply({type:'stopped'});}
    if(m.type==='call'){
     calls++;
     if(m.tool==='run'&&lockDuringRun)
      return reply({type:'result',id:m.id,result:{status:'effect_unknown',reason:'desktop_session_locked'}});
     if(m.tool==='run'&&loseReceipt){last.terminate();return;}
     if(m.tool==='inspect'){reads++;observations.push(m.args);if(interruptions>0){interruptions--;last.terminate();return;}}
     if(assistant)return reply({type:'result',id:m.id,result:await assistant.call(m.grant,m.id,m.tool,m.args)});
     if(m.args.image)await device.upload(m.id,{mimeType:'image/png',data:Buffer.from('89504e470d0a1a0a','hex')},new AbortController().signal);
     reply({type:'result',id:m.id,result:{status:m.tool==='inspect'?'observed':'verified',view:'test-view'}});
    }
   });
   const wire=new SshWire(b,a,'host');last=wire;
   setImmediate(()=>device.send(JSON.stringify({v:2,window:'Mock',marker,maxAccess:'control',receiptLookup:true})));
   return wire;
  }
 };
 bridge.select(id,task,target);
 const act=async(confirmed=false,foreground=false)=>{
  await expect.poll(()=>!!bridge.pending(id,task)).toBe(true);
  const {auto,id:requestId,access}=bridge.pending(id,task)!;
  expect(auto).toBeDefined();
  return bridge.handle(id,{action:'connect',conversationId:task,requestId,access,confirmed,foreground,...auto},async()=>true);
 };
 return {bridge,operations,receipts,ctx,act,target,id,task,lockWrite:()=>{lockDuringRun=true;},interruptWrite:()=>{loseReceipt=true;},interruptRead:(n=1)=>{interruptions=n;},readArguments:()=>observations,lost:()=>last.terminate(),retire:(reason:string)=>remote.retire(reason),counts:()=>[opens,reads,calls],change:()=>{valid=false;}};
}
it('reads a real framed response through the public task HTTP channel without a WSS listener',async()=>{
 const f=await fixture();
 expect(f.bridge.port).toBe(0);
 await desktopRequest(f.ctx,'status',{});
 expect(f.counts()).toEqual([0,0,0]);
 const result=desktopRequest(f.ctx,'inspect',{window:'Notepad',image:true});
 expect(await result).toMatchObject({status:'observed',image:{mimeType:'image/png',data:'iVBORw0KGgo='}});
 expect(f.bridge.pending(f.id,f.task)).toBeUndefined();
 expect(f.counts()).toEqual([1,1,1]);
 expect(await desktopRequest(f.ctx,'inspect',{window:'Notepad'})).toMatchObject({status:'observed'});
 expect(f.counts()).toEqual([1,2,2]);
 f.change();
 expect(await desktopRequest(f.ctx,'inspect',{window:'Notepad'})).toMatchObject({status:'refused',reason:'target_changed'});
 expect(f.counts()).toEqual([1,2,2]);
});
it('reports a disconnected session without a picker, and never submits a write',async()=>{
 const f=await fixture();
 f.target.connectSsh=async()=>{throw Error('desktop_session_disconnected');};
 expect(await desktopRequest(f.ctx,'inspect',{window:'Notepad'})).toMatchObject({status:'refused',reason:'desktop_session_disconnected',dispatch:'not_sent'});
 expect(f.bridge.pending(f.id,f.task)).toBeUndefined();
 expect(f.counts()).toEqual([0,0,0]);
});

it('uses the selected port and a pinned no-PTY channel without port forwarding or a shell payload',async()=>{
 const {sshDesktopInvocation}=await import('../src/host/desktop/ssh-stream.js');
 const id=randomUUID();
 const runner={id,name:'153',platform:'windows' as const,workdir:'D:\\not-used',port:2222,username:'runner',host:'test.invalid'};
 const cfg={id,slot:'d'.repeat(64),provider:'primary' as const,current:()=>true};
 const {args}=sshDesktopInvocation(runner,'trusted-hosts',cfg,true);
 expect(args).toContain('-T');
 expect(args).toContain('2222');
 expect(args).toContain('ClearAllForwardings=yes');
 expect(args).toContain('StrictHostKeyChecking=yes');
 expect(args).not.toContain('-R');
 const script=Buffer.from(args.at(-1)!.match(/-EncodedCommand ([A-Za-z0-9+/=]+)/)![1],'base64').toString('utf16le');
 expect(args.at(-1)).toContain('pwsh.exe');
 expect(args.at(-1)!.match(/-EncodedCommand /g)).toHaveLength(1);
 expect(script).toMatch(/assistant-[0-9a-f]{16}\/ssh-start\.ps1/);
 expect(script).not.toContain('not-used');
 expect(()=>sshDesktopInvocation(runner,'hosts',{...cfg,slot:'bad'},false)).toThrow();
});

it('does not auto-approve control, revokes on user stop and never replays the write',async()=>{
 const f=await fixture();
 const result=desktopRequest(f.ctx,'inspect',{window:'Notepad',requestControl:true});
 await f.act(true);
 expect(await result).toMatchObject({access:'control',status:'observed'});
 const active=(await f.bridge.handle(f.id,{action:'list',conversationId:f.task}) as any).active;
 expect((await f.bridge.handle(f.id,{action:'stop',conversationId:f.task,grant:active.id}) as any).confirmed).toBe(true);
 expect((await desktopRequest(f.ctx,'run',{base:'test-view',steps:[]})).status).toBe('refused');
 expect(f.counts()).toEqual([1,1,1]);
});

it('drops stale online state and reopens only a fresh observation after losing the read worker',async()=>{
 const f=await fixture();
 expect((await desktopRequest(f.ctx,'inspect',{window:'Notepad'})).status).toBe('observed');
 f.lost();
 const state=await desktopRequest(f.ctx,'status',{});
 expect(state.access).toBe('none');
 expect(state.availability.assistant).not.toBe('online');
 expect((await desktopRequest(f.ctx,'inspect',{window:'Notepad'})).status).toBe('observed');
 expect(f.counts()).toEqual([2,2,2]);
});
it('retries one interrupted handshake only, never a session refusal or a changed target',async()=>{
 const f=await fixture();
 const original=f.target.connectSsh;let attempts=0;
 f.target.connectSsh=async()=>{
  if(!attempts++)throw Error('desktop_ssh_closed');
  return original();
 };
 expect((await desktopRequest(f.ctx,'inspect',{window:'Notepad'})).status).toBe('observed');
 expect(attempts).toBe(2);
 expect(f.counts()).toEqual([1,1,1]);
});

it('keeps SSH rollout limited to registry tasks if manual sharing is off',async()=>{
 const root=await mkdtemp(join(tmpdir(),'coffee-registry-only-'));
 const bridge=new DesktopBridge({root,bind:'127.0.0.1',port:0,manual:false,ssh:'registry'});
 cleanup.push(()=>rm(root,{recursive:true,force:true}),()=>bridge.close());
 await bridge.start();
 const identity={scope:'test',task:'unselected',generation:'g',engine:'codex' as const,current:async()=>true};
 expect(bridge.openAgent(identity)).toBeUndefined();
 expect(bridge.openAgent({...identity,registry:true,task:'selected'})).toBeDefined();
 await expect(bridge.handle('test',{action:'pair'})).rejects.toThrow();
});
it('keeps SSH-only tasks independent of a failed legacy listener',async()=>{
 const root=await mkdtemp(join(tmpdir(),'coffee-share-'));
 const bridge=new DesktopBridge({root,bind:'127.0.0.1',port:0,manual:true,ssh:'registry'});
 cleanup.push(()=>rm(root,{recursive:true,force:true}),()=>bridge.close());
 const fs=await import('node:fs/promises');
 await fs.writeFile(join(root,'devices.json'),'{invalid legacy config');
 await bridge.start();
 expect(bridge.port).toBe(0);
 expect(bridge.enabled).toBe(true);
 expect(await fs.readFile(join(root,'devices.json'),'utf8')).toBe('{invalid legacy config');
});
it('does not issue the same operation twice across lost result and duplicate delivery',async()=>{
 const f=await fixture();
 const waiting=desktopRequest(f.ctx,'inspect',{window:'Notepad',requestControl:true});
 await f.act(true);
 const obs=await waiting;
 const plan={base:obs.view,steps:[{op:'menu',value:'save'}]};
 const once=await desktopRequest(f.ctx,'run',plan);
 // The device only verified controls. Acknowledgement cannot prove disk persistence.
 expect(once).toMatchObject({status:'effect_unknown',progress:'save_requested',canReplay:false});
 const again=await desktopRequest(f.ctx,'run',plan);
 expect(again).toMatchObject({id:once.id,replay:true,status:'effect_unknown'});
 expect(f.counts()).toEqual([1,1,2]);
 f.lost();
 const next=await desktopRequest(f.ctx,'run',plan);
 expect(next.status).not.toBe('verified');
 expect(f.counts()).toEqual([1,1,2]);
});

it('revalidates the same SSH binding across ten turns and refuses a conflicting synthetic endpoint',async()=>{
 const f=await fixture();
 for(let turn=0;turn<10;turn++){
  const result=await desktopRequest(f.ctx,'inspect',{window:'Notepad'});
  expect(result.status).toBe('observed');
  expect(result.target.alias).toBe('abcde153');
  if(turn<9)f.bridge.select(f.id,f.task,f.target);
 }
 const before=f.counts();
 f.change();
 expect(await desktopRequest(f.ctx,'inspect',{window:'Notepad'})).toMatchObject({reason:'target_changed'});
 expect(f.counts()).toEqual(before);
});

it('diagnoses an unavailable interactive session without asking for an installation or a new login',async()=>{
 const f=await fixture();
 f.target.connectSsh=async()=>{throw Error('desktop_session_disconnected');};
 const reply=await desktopRequest(f.ctx,'inspect',{window:'Notepad'});
 expect(reply).toMatchObject({transport:'ssh',sessionAction:'existing_console_required',
  phase:'session',availability:{ssh:'available',session:'disconnected',assistant:'offline',access:'none'}});
 expect((await desktopRequest(f.ctx,'status',{})).correlation).toBe(reply.correlation);
 expect(f.counts()).toEqual([0,0,0]);
});

it.each(['codex','pi'] as const)('discovers and reads via the same registry with both dedicated listeners absent (%s)',async engine=>{
 const {createServer}=await import('node:http');
 const {once}=await import('node:events');
 const f=await fixture(engine);
 const service=new ToolSessions();
 const api=createServer((req,res)=>{void service.handle(req,res);});
 api.listen(0,'127.0.0.1');await once(api,'listening');
 try{
  const routes=desktopCapabilities('observe',{open:async()=>f.ctx,status:()=>f.bridge.status(f.id,f.task)});
  const url='http://127.0.0.1:'+(api.address() as any).port+'/coffee-tools';
  const ctx=service.open(url,{scope:f.id,task:f.task,mode:'observe',target:async()=>f.target,
    current:async()=>true,extensions:routes.capabilities,dispose:routes.dispose});
  const search=await requestTool(ctx,'search',{query:engine==='codex'?'open notepad':'打开记事本'});
  const matches=JSON.parse(search.content[0].text!).matches;
  const entry=matches.find((m:any)=>m.name==='desktop.inspect');
  expect(entry).toBeTruthy();
  expect(f.counts()).toEqual([0,0,0]);
  const observation=await requestTool(ctx,'call',{handle:entry.handle,arguments:{window:'Notepad',image:true}});
  expect(JSON.parse(observation.content[0].text!)).toMatchObject({status:'observed',access:'view',transport:'ssh'});
  expect(observation.content.filter(v=>v.type==='image')).toHaveLength(1);
  expect(f.counts()).toEqual([1,1,1]);
  const refused=await requestTool(ctx,'call',{handle:entry.handle,arguments:{window:'Notepad',requestControl:true}});
  expect(refused.isError).toBe(true);
  expect(f.counts()).toEqual([1,1,1]);
 }finally{service.close();api.closeAllConnections();api.close();}
});

it('distinguishes loss of the desktop from failure of SSH during an active grant',async()=>{
 const f=await fixture();
 expect((await desktopRequest(f.ctx,'inspect',{window:'Notepad'})).status).toBe('observed');
 await f.retire('desktop_session_disconnected');
 expect(await desktopRequest(f.ctx,'status',{})).toMatchObject({reason:'desktop_session_disconnected',access:'none',
  availability:{ssh:'available',session:'disconnected',assistant:'offline'}});
});

const permit=()=>({scope:'scope',task:'t',generation:'g',revision:'protected-153',
  identity:'test-account',expiresAt:Date.now()+60000});
it('can request one authorized dedicated desktop, freshly rechecks SSH and retires only its own session',async()=>{
 const {DedicatedConsole}=await import('../packages/desktop-runner/dedicated.js');
 let provisions=0,releases=0,attempts=0;
 const lost=new AbortController();
 const managed=new DedicatedConsole(permit(),async ticket=>{
  provisions++;
  return {ticket:ticket.id,revoked:lost.signal,current:async()=>true,
   release:async()=>{releases++;}};
 });
 const f=await fixture('codex',managed);
 const connect=f.target.connectSsh;
 f.target.connectSsh=async()=>{if(++attempts===1)throw Error('desktop_login_required');return connect();};
 await desktopRequest(f.ctx,'status',{});
 expect([attempts,provisions]).toEqual([0,0]);
 const seen=await desktopRequest(f.ctx,'inspect',{window:'Notepad'});
 expect(seen).toMatchObject({status:'observed',access:'view'});
 expect([attempts,provisions,releases]).toEqual([2,1,0]);
 const other=f.bridge.openAgent({scope:f.id,task:'other',engine:'pi',generation:'two',registry:true,current:async()=>true})!;
 other.reportToolsReady(true);
 f.bridge.select(f.id,'other',f.target);
 expect(await desktopRequest(other,'inspect',{window:'Notepad'})).toMatchObject({status:'refused',reason:'desktop_busy'});
 lost.abort();
 await expect.poll(()=>releases).toBe(1);
 expect((await desktopRequest(f.ctx,'status',{})).access).toBe('none');
 expect((await desktopRequest(f.ctx,'run',{base:seen.view,steps:[]})).status).toBe('refused');
 expect(f.counts()).toEqual([1,1,1]);
 f.lost();
 expect([attempts,provisions,releases]).toEqual([2,1,1]);
 // The one-use permit has been consumed. It must not prevent ordinary
 // diagnostics or ongoing work on an existing console after release.
 f.bridge.select(f.id,f.task,f.target);
 f.target.connectSsh=async()=>{throw Error('desktop_login_required');};
 expect(await desktopRequest(f.ctx,'inspect',{window:'Notepad'})).toMatchObject({reason:'desktop_login_required'});
 expect(provisions).toBe(1);
 f.target.connectSsh=connect;
 expect(await desktopRequest(f.ctx,'inspect',{window:'Notepad'})).toMatchObject({access:'view',status:'observed'});
 expect(provisions).toBe(1);
});
it.each(['sshme','wrong-task','stale-binding','expired','locked','disconnected','no-permission'])(
 'never calls a dedicated session provider for %s',async mode=>{
 const {DedicatedConsole}=await import('../packages/desktop-runner/dedicated.js');
 const policy=permit();
 if(mode==='wrong-task')policy.task='other';
 if(mode==='expired')policy.expiresAt=Date.now()-10;
 if(mode==='stale-binding')policy.revision='stale';
 let provisions=0;
 const f=await fixture('codex',mode==='no-permission'?undefined:new DedicatedConsole(policy,async()=>{
   provisions++;throw Error('unexpected provider');
 }));
 const reason=mode==='locked'||mode==='disconnected'?'desktop_session_'+mode:'desktop_login_required';
 f.target.connectSsh=async()=>{throw Error(reason);};
 if(mode==='sshme')f.bridge.select(f.id,f.task,{...f.target,purpose:'sshme'});
 expect(await desktopRequest(f.ctx,'inspect',{window:'Notepad'})).toMatchObject({reason,status:'refused',dispatch:'not_sent'});
 expect(provisions).toBe(0);
 expect(f.counts()).toEqual([0,0,0]);
});
it.each(['revoked','stale-target','foreign-ticket','second-probe','cancelled','expired-while-preparing'])(
 'relinquishes the dedicated reservation without retrying or writing after %s',async mode=>{
 const {DedicatedConsole}=await import('../packages/desktop-runner/dedicated.js');
 const lost=new AbortController();
 const policy=permit();
 if(mode==='expired-while-preparing')policy.expiresAt=Date.now()+500;
 let releases=0,provisions=0,attempts=0;
 const f=await fixture('pi',new DedicatedConsole(policy,async ticket=>{
  provisions++;
  if(mode==='stale-target')f.change();
  if(mode==='revoked')lost.abort();
  if(mode==='cancelled')await f.bridge.withdraw(f.id,f.task);
  if(mode==='expired-while-preparing')await new Promise(done=>setTimeout(done,700));
  return {ticket:mode==='foreign-ticket'?'other':ticket.id,revoked:lost.signal,
    current:async()=>true,release:async()=>{releases++;}};
 }));
 f.target.connectSsh=async()=>{attempts++;throw Error('desktop_login_required');};
 const first=await desktopRequest(f.ctx,'inspect',{window:'Notepad'});
 expect(first.status).toBe('refused');
 expect(provisions).toBe(1);
 expect(attempts).toBe(mode==='second-probe'?2:1);
 // Never issue a destructive cleanup request for a foreign reservation.
 await expect.poll(()=>releases).toBe(mode==='foreign-ticket'?0:1);
 expect(f.counts()).toEqual([0,0,0]);
});

it.each([
 ['desktop_session_locked','locked','wait_for_user'],
 ['desktop_display_unavailable','display_unavailable','check_display'],
 ['desktop_shell_pending','shell_pending','wait_for_shell'],
 ['desktop_session_disconnected','disconnected','existing_console_required'],
 ['desktop_rdp_disabled','login_required','manual_login_required'],
 ['desktop_rdp_denied','login_required','manual_login_required'],
 ['desktop_rdp_unavailable','login_required','manual_login_required'],
 ['desktop_rdp_unconfirmed','login_required','verify_session'],
 ['desktop_session_unknown','unknown','verify_session']
])('keeps %s distinct, never negotiates a new login or starts a picker',async(reason,session,sessionAction)=>{
 let provisions=0;
 const {DedicatedConsole}=await import('../packages/desktop-runner/dedicated.js');
 const f=await fixture('codex',new DedicatedConsole(permit(),async()=>{provisions++;throw Error();}));
 f.target.connectSsh=async()=>{throw Error(reason);};
 expect(await desktopRequest(f.ctx,'inspect',{window:'Editor'})).toMatchObject({
  phase:'session',reason,sessionAction,availability:{session,access:'none',ssh:'available'},dispatch:'not_sent'
 });
 expect(f.bridge.pending(f.id,f.task)).toBeUndefined();
 expect(provisions).toBe(0);
});
it('restores an interrupted read once without reusing the previous delta or granting control',async()=>{
 const f=await fixture();
 f.interruptRead();
 const result=await desktopRequest(f.ctx,'inspect',{window:'Editor',since:'old-view'});
 expect(result).toMatchObject({status:'observed',access:'view',recovered:true});
 expect(f.counts()).toEqual([2,2,2]);
 expect(f.readArguments().map(v=>v.since)).toEqual(['old-view',undefined]);
});
it('never loops on an unhealthy worker or replays the request after lock',async()=>{
 const f=await fixture();
 f.interruptRead(3);
 expect((await desktopRequest(f.ctx,'inspect',{window:'Editor'})).status).toBe('refused');
 expect(f.counts()).toEqual([2,2,2]);
 const l=await fixture();
 await desktopRequest(l.ctx,'inspect',{window:'Editor'});
 await l.retire('desktop_session_locked');
 expect((await desktopRequest(l.ctx,'inspect',{window:'Editor'})).status).toBe('refused');
 expect((await desktopRequest(l.ctx,'status',{})).reason).toBe('desktop_session_locked');
 expect(l.counts()).toEqual([1,1,1]);
});

it('retains one immediate greeting while the broker confirms the exact login instance',async()=>{
 const {DedicatedConsole}=await import('../packages/desktop-runner/dedicated.js');
 const f=await fixture('codex',new DedicatedConsole(permit(),async ticket=>{
  let checks=0;
  return {ticket:ticket.id,revoked:new AbortController().signal,release:async()=>{},
   current:async()=>{if(++checks===2)await new Promise(done=>setTimeout(done,70));return true;}};
 }));
 const original=f.target.connectSsh;
 let first=true;
 f.target.connectSsh=async()=>{if(first){first=false;throw Error('desktop_login_required');}return original();};
 expect(await desktopRequest(f.ctx,'inspect',{window:'Editor'})).toMatchObject({status:'observed',access:'view'});
 expect(f.counts()).toEqual([1,1,1]);
});

it.each([{}, {window:'Editor',offset:30}])('does not restart an implicit window or old page after a read interruption',async args=>{
 const f=await fixture();
 f.interruptRead();
 expect((await desktopRequest(f.ctx,'inspect',args)).status).toBe('refused');
 expect(f.counts()).toEqual([1,1,1]);
});

it('does not restore control if the assistant exits while observing with a write grant',async()=>{
 const f=await fixture();
 f.interruptRead();
 const pending=desktopRequest(f.ctx,'inspect',{window:'Editor',requestControl:true});
 await f.act(true);
 expect((await pending).status).not.toBe('observed');
 expect((await desktopRequest(f.ctx,'status',{})).access).toBe('none');
 expect(f.counts()).toEqual([1,1,1]);
});

it('fences a write interrupted by a lock and reports the original reason only as context on later inspection',async()=>{
 const f=await fixture();
 const waiting=desktopRequest(f.ctx,'inspect',{window:'Editor',requestControl:true});
 await f.act(true);
 const view=await waiting;
 f.lockWrite();
 const plan={base:view.view,steps:[{op:'invoke',ref:'save'}]};
 const result=await desktopRequest(f.ctx,'run',plan);
 expect(result).toMatchObject({status:'effect_unknown',reason:'desktop_session_locked',dispatch:'unknown',canReplay:false});
 const again=()=>desktopRequest(f.ctx,'inspect',{window:'Editor',requestControl:true});
 expect(await again()).toMatchObject({status:'refused',reason:'desktop_stopped',sessionReason:'desktop_session_locked',
  correlation:result.correlation,dispatch:'not_sent',canReplay:false,availability:{access:'none'}});
 expect(await desktopRequest(f.ctx,'status',{})).toMatchObject({access:'none',reason:'desktop_session_locked',
  correlation:result.correlation,lastOperation:{id:result.id,status:'effect_unknown'}});
 await f.bridge.handle(f.id,{action:'clear_diagnostics',conversationId:f.task},async()=>true);
 expect((await again()).reason).toBe('desktop_stopped');
 expect((await desktopRequest(f.ctx,'run',plan)).status).toBe('refused');
 expect(f.bridge.pending(f.id,f.task)).toBeUndefined();
 expect(f.counts()).toEqual([1,1,2]);
 f.bridge.select(f.id,f.task,f.target);
 expect((await desktopRequest(f.ctx,'inspect',{window:'Editor'})).status).toBe('observed');
});

it('keeps a lost in-flight save unknown across status and duplicate requests without repeating input',async()=>{
 const f=await fixture();
 const waiting=desktopRequest(f.ctx,'inspect',{window:'Editor',requestControl:true});
 await f.act(true);
 const view=await waiting;
 const plan={base:view.view,steps:[{op:'menu',value:'save'}]};
 f.interruptWrite();
 const sent=await desktopRequest(f.ctx,'run',plan);
 expect(sent).toMatchObject({status:'effect_unknown',dispatch:'unknown',canReplay:false});
 expect(sent.id).toBeTruthy();
 expect(await desktopRequest(f.ctx,'status',{})).toMatchObject({access:'none',lastOperation:{id:sent.id,status:'effect_unknown'}});
 expect((await desktopRequest(f.ctx,'run',plan)).status).not.toBe('verified');
 expect(f.counts()).toEqual([1,1,2]);
});

it.each(['desktop_session_locked','desktop_session_disconnected','desktop_display_unavailable','desktop_input_unavailable','desktop_login_required'])(
 'revokes control on %s, keeps the old view fenced and never provisions a login in the same turn',async reason=>{
 const {DedicatedConsole}=await import('../packages/desktop-runner/dedicated.js');
 let requested=0;
 const f=await fixture('codex',new DedicatedConsole(permit(),async()=>{requested++;throw Error();}));
 const waiting=desktopRequest(f.ctx,'inspect',{window:'Editor',requestControl:true});
 await f.act(true);
 const view=await waiting;
 expect(view.access).toBe('control');
 await f.retire(reason);
 const status=await desktopRequest(f.ctx,'status',{});
 expect(status).toMatchObject({reason,access:'none',phase:'session'});
 expect((await desktopRequest(f.ctx,'run',{base:view.view,steps:[{op:'invoke',ref:'save'}]})).status).toBe('refused');
 expect((await desktopRequest(f.ctx,'inspect',{window:'Editor'})).status).toBe('refused');
 expect(f.counts()).toEqual([1,1,1]);
 expect(requested).toBe(0);
 expect(f.bridge.pending(f.id,f.task)).toBeUndefined();
});

it.runIf(process.platform==='win32')('reads, saves, closes and reopens the isolated Notepad document through the packaged assistant and owned dialogs',async()=>{
 const {notepadApp}=await import('./desktop-notepad-fixture.js');
 const root=await mkdtemp(join(tmpdir(),'first-save-'));
 cleanup.push(()=>rm(root,{recursive:true,force:true}));
 const expected='测试，标点！\n核对码 '+randomUUID();
 const app=await notepadApp(root,expected);
 const {firstSaveObserver}=await import('../scripts/lib/desktop-notepad.mjs');
 const observer=await firstSaveObserver(app.output,app.decoy,expected);
 const f=await fixture('codex',undefined,app.assistant);
 const inspect=(window:string,requestControl=false)=>desktopRequest(f.ctx,'inspect',{window,requestControl});
 const run=(base:string,step:object)=>desktopRequest(f.ctx,'run',{base,steps:[step]});
 const ambiguous=await inspect('Check');
 expect(ambiguous.reason).toBe('ambiguous_window');
 const check=await inspect(ambiguous.windows.find((w:any)=>w.app==='Challenge').id);
 expect(check).toMatchObject({status:'observed',access:'view'});
 const text=check.controls[0].value;
 const cold=inspect('Notepad',true);
 const lease=await f.act(true,true) as {device:string;id:string};
 const start=await cold;
 expect(start).toMatchObject({status:'observed',reason:'app_not_running',access:'control'});
 expect(await run(start.view,{op:'launch',ref:start.launchRef})).toMatchObject({status:'delivered',effect:'launch_requested'});
 expect(app.launches()).toBe(1);
 const blank=await inspect('Notepad');
 expect(blank).toMatchObject({access:'control',controls:[{value:'',role:'document'}]});
 const entered=await run(blank.view,{op:'set',ref:blank.controls[0].id,value:text});
 expect(entered).toMatchObject({status:'verified',verifiedThrough:1});
 const read=await inspect(blank.windowId);
 expect(read.controls[0].value===text).toBe(true);
 expect(await run(read.view,{op:'menu',value:'saveAs'})).toMatchObject({status:'delivered',effect:'dialog_requested'});
 const modal=await inspect('Save As');
 expect(modal).toMatchObject({status:'observed',access:'control'});
 const named=await run(modal.view,{op:'set',ref:modal.controls[0].id,value:observer.path});
 expect(named).toMatchObject({status:'verified',verifiedThrough:1});
 expect(await observer.available()).toBe(true);
 const invoke={op:'invoke',ref:modal.controls[1].id};
 const receipt=await run(named.nextView,invoke);
 expect(receipt.status).toBe('delivered');
 const status=async()=>(await desktopRequest(f.ctx,'status',{})).lastOperation;
 expect(await status()).toMatchObject({id:receipt.id,status:'effect_unknown',progress:'save_requested'});
 await f.bridge.handle(f.id,{action:'clear_diagnostics',conversationId:f.task},async()=>true);
 const retry=await inspect(modal.windowId);
 expect((await run(retry.view,invoke)).status).toBe('effect_unknown');
 expect(app.events).toHaveLength(1);
 const {bindNotepadTrial}=await import('../scripts/lib/desktop-notepad.mjs');
 const audit=bindNotepadTrial({observer,operations:f.operations,task:{scope:f.id,task:f.task,generation:'g'},
  device:lease.device,grant:lease.id,active:()=>f.target.valid()});
 const result=await audit.acceptSave(receipt,{document:app.note.identity,events:app.events,readback:read.controls[0].value,
  decoyUnchanged:app.decoyReads()===0,saves:1,freshDocument:blank.controls[0].value==='',
  view:read.view,instance:app.initialDocument,sequence:1});
 expect(result).toMatchObject({status:'SAVED',sha256:expect.stringMatching(/^[a-f0-9]{64}$/)});
 expect(JSON.stringify(result)).not.toContain(expected.split(' ')[1]);
 expect(await status()).toMatchObject({id:receipt.id,status:'verified',progress:'waiting_reopen'});
 app.bindSavedDocument(observer.path);
 const saved=await inspect(blank.windowId);
 expect(saved.documentMenu).toBe('closeTestDocument');
 expect(await run(saved.view,{op:'menu',value:saved.documentMenu})).toMatchObject({status:'delivered',effect:'close_requested'});
 const closed=await inspect(blank.windowId);
 expect(closed.controls[0].value).toBe('');
 expect(closed.documentMenu).toBe('openTestDocument');
 expect(await run(closed.view,{op:'menu',value:closed.documentMenu})).toMatchObject({status:'delivered',effect:'dialog_requested'});
 const open=await inspect('Open');
 const filename=await run(open.view,{op:'set',ref:open.controls[0].id,value:observer.path});
 expect(filename.status).toBe('verified');
 expect(await run(filename.nextView,{op:'invoke',ref:open.controls[1].id})).toMatchObject({status:'delivered'});
 expect(await status()).toMatchObject({status:'delivered'});
 const reopened=await inspect(blank.windowId);
 expect(reopened.view).not.toBe(saved.view);
 expect(reopened.controls[0].value===text).toBe(true);
 const reportedCode=reopened.controls[0].value.split(' ').at(-1);
 const proof=await audit.acceptReopen({events:app.documentEvents,reportedCode,decoyUnchanged:app.decoyReads()===0});
 expect(proof).toEqual({status:'REOPENED',sha256:result.sha256});
 expect(app.events).toHaveLength(1);
 expect(f.readArguments().some(r=>r.image)).toBe(false);
});

it.runIf(process.platform==='win32')('withholds Notepad launch without foreground permission and stops at an unowned save dialog',async()=>{
 const {notepadApp}=await import('./desktop-notepad-fixture.js');
 for(const foreground of [false,true]){
  const root=await mkdtemp(join(tmpdir(),'invalid-save-'));
  cleanup.push(()=>rm(root,{recursive:true,force:true}));
  const app=await notepadApp(root,'示例\n二');
  const f=await fixture('codex',undefined,app.assistant);
  const inspect=()=>desktopRequest(f.ctx,'inspect',{window:'Notepad',requestControl:true});
  const pending=inspect();
  await f.act(true,foreground);
  const start=await pending;
  if(!foreground){
   expect(start).toMatchObject({status:'refused',reason:'window_not_found'});
   expect(start.launchRef).toBeUndefined();
   expect(app.launches()).toBe(0);
   continue;
  }
  const launch={base:start.view,steps:[{op:'launch',ref:start.launchRef}]};
  expect((await desktopRequest(f.ctx,'run',launch)).status).toBe('delivered');
  await desktopRequest(f.ctx,'run',launch);
  expect(app.launches()).toBe(1);
  const view=await inspect();
  app.dialog.owner='other';
  expect(await desktopRequest(f.ctx,'run',{base:view.view,steps:[{op:'menu',value:'saveAs'}]}))
   .toMatchObject({status:'delivered',effect:'dialog_requested'});
  expect(await desktopRequest(f.ctx,'inspect',{window:'Save As'}))
   .toMatchObject({status:'refused',reason:'modal_owner_unverified'});
  expect(app.events).toHaveLength(0);
 }
});

const login='1'.repeat(64),instance='2'.repeat(64);
const disconnected={Reason:'desktop_session_disconnected',Connection:'disconnected',Lock:'unlocked',
 Ownership:'matched',Display:'unknown',Login:login,Instance:instance};

async function sample(channel:import('../packages/desktop-runner/ssh-session.js').RemoteChannel,facts:object,start?:()=>Promise<SshWire>){
 const {launchWindows}=await import('../src/host/desktop/launch.js');
 const reason=await launchWindows(channel.id,async op=>{
  if(op.kind!=='exec')throw Error('unexpected upload');
  if(op.command.includes("Write-Output 'installed'"))return {code:0,stdout:'installed',stderr:''};
  if(op.command.includes("Write-Output 'cached'"))return {code:0,stdout:'cached',stderr:''};
  if(op.command.includes('-Probe'))return {code:0,stdout:JSON.stringify(facts),stderr:''};
  throw Error('unexpected command');
 },channel.current,undefined,channel.slot,channel.provider,true,channel);
 if(reason)throw Error(reason);
 if(start)return start();
 throw Error('unexpected start');
}

it.each(['testing','sshme'] as const)('preserves a simultaneous disconnect and lock without exposing identities on %s',async purpose=>{
 const {DedicatedConsole}=await import('../packages/desktop-runner/dedicated.js');
 let attempts=0,logins=0;
 const f=await fixture('codex',new DedicatedConsole(permit(),async()=>{logins++;throw Error();}));
 f.bridge.select(f.id,f.task,{...f.target,purpose,connectSsh:async channel=>{
  attempts++;
  return sample(channel,{...disconnected,Lock:'locked',title:'sensitive-marker'});
 }});
 const observed=await desktopRequest(f.ctx,'inspect',{window:'Editor'});
 const state=await desktopRequest(f.ctx,'status',{});
 const web=f.bridge.route(f.id,f.task);
 for(const result of [observed,state,web]){
  expect(result).toMatchObject({phase:'session',purpose,sessionAction:'wait_for_user',
   observedAt:observed.observedAt,correlation:observed.correlation,target:observed.target,
   next:expect.stringMatching(/disconnected.*locked.*wait/i),reason:'desktop_session_locked',availability:{session:'locked',
   connection:'disconnected',lock:'locked',ownership:'matched',display:'unknown',access:'none'}});
  expect(JSON.stringify(result)).not.toMatch(/sensitive-marker|1{64}|2{64}/);
 }
 expect(observed.sessionAction).toBe('wait_for_user');
 expect(await desktopRequest(f.ctx,'inspect',{window:'Editor'})).toMatchObject({
  reason:'desktop_session_locked',sessionAction:'wait_for_user',correlation:observed.correlation,dispatch:'not_sent'});
 expect([attempts,logins,...f.counts()]).toEqual([1,0,0,0,0]);
});

const vacant={Reason:'desktop_login_required',Connection:'unknown',Lock:'unknown',Ownership:'vacant',
 Login:null,Instance:null,Display:'unknown'};
it.each(['approved','personal','unverified','inconsistent'] as const)('limits managed login to confirmed vacancy with %s evidence',async mode=>{
 const {listenConsole}=await import('../packages/desktop-runner/console-service.js');
 const {configuredConsole}=await import('../packages/desktop-runner/console-broker.js');
 const name='coffee-'+randomUUID();
 const socket=process.platform==='win32'?'\\\\.\\pipe\\'+name:join(tmpdir(),name);
 const policy={...permit(),revision:'b'.repeat(64)};
 const actions:string[]=[];
 const service=await listenConsole(socket,{
  permit:policy,purpose:'testing',authorize:()=>true,
  rdp:{policy:'connect',verify:async(_ticket,step)=>{actions.push(step);return 'enabled';}},
  prepare:async()=>{
   actions.push('prepare');
   return {instance,current:async()=>true,release:async()=>{actions.push('release');}};
  }
 });
 cleanup.push(async()=>{service.close();});
 const managed=configuredConsole(JSON.stringify({...policy,rdp:'connect'}),socket)!;
 const f=await fixture('codex',managed);
 const facts=mode==='unverified'?{...vacant,Ownership:'unknown'}:mode==='inconsistent'?{...vacant,Login:login}:vacant;
 f.bridge.select(f.id,f.task,{...f.target,revision:policy.revision,purpose:mode==='personal'?'sshme':'testing',
  connectSsh:async channel=>{
   if(!channel.instance)return sample(channel,facts);
   if(channel.instance!==instance)throw Error('desktop_session_unknown');
   return f.target.connectSsh();
  }});
 await desktopRequest(f.ctx,'status',{});
 expect(actions).toEqual([]);
 const reply=await desktopRequest(f.ctx,'inspect',{window:'Editor'});
 if(mode==='approved'){
  expect(reply).toMatchObject({status:'observed',access:'view'});
  expect(actions).toEqual(['probe','connect','prepare']);
  f.lost();
  await expect.poll(()=>actions.at(-1)).toBe('release');
 }else{
  expect(reply).toMatchObject({status:'refused',reason:mode==='personal'?'desktop_login_required':'desktop_session_unknown'});
  expect(actions).toEqual([]);
 }
});

it.each(['approved','personal','wrong-login','wrong-shell','unknown-lock','unknown-owner','changed-proof'] as const)(
 'requires registered login and shell proofs to resume a disconnected session with %s evidence',async mode=>{
 const {DedicatedConsole}=await import('../packages/desktop-runner/dedicated.js');
 const actions:string[]=[];
 const managed=new DedicatedConsole(permit(),async()=>{actions.push('login');throw Error();},{
  login,instance,acquire:async ticket=>{
   actions.push('resume');
   return {ticket:ticket.id,login,instance:mode==='changed-proof'?'3'.repeat(64):instance,
    revoked:new AbortController().signal,current:async()=>true,release:async()=>{actions.push('release');}};
  }
 });
 const facts={...disconnected};
 if(mode==='wrong-login')facts.Login='3'.repeat(64);
 if(mode==='wrong-shell')facts.Instance='3'.repeat(64);
 if(mode==='unknown-lock')facts.Lock='unknown';
 if(mode==='unknown-owner')facts.Ownership='unknown';
 const f=await fixture('codex',managed);
 f.bridge.select(f.id,f.task,{...f.target,purpose:mode==='personal'?'sshme':'testing',connectSsh:async channel=>{
  if(!channel.instance)return sample(channel,facts);
  if(channel.instance!==instance)throw Error('desktop_session_unknown');
  actions.push('assistant');
  return f.target.connectSsh();
 }});
 const reply=await desktopRequest(f.ctx,'inspect',{window:'Editor'});
 if(mode==='approved'){
  expect(reply).toMatchObject({status:'observed',access:'view'});
  expect(actions).toEqual(['resume','assistant']);
  f.lost();
  await expect.poll(()=>actions.at(-1)).toBe('release');
 }else{
  expect(reply.status).toBe('refused');
  if(mode==='changed-proof')await expect.poll(()=>actions,{timeout:1000}).toEqual(['resume','release']);
  else expect(actions).toEqual([]);
  if(mode==='personal'||mode==='wrong-shell'||mode==='wrong-login')expect(reply.reason).toBe('desktop_session_disconnected');
  expect(f.counts()).toEqual([0,0,0]);
 }
});

const active={...disconnected,Reason:'desktop_session_active',Connection:'active'};
it('pins the healthy instance before a single concurrent assistant start and reads again after exit',async()=>{
 vi.stubEnv('COFFEE_DESKTOP_ASSETS','synthetic-cache');
 cleanup.push(async()=>{vi.unstubAllEnvs();});
 const f=await fixture();
 const pin:string[]=[];
 f.bridge.select(f.id,f.task,{...f.target,connectSsh:async channel=>sample(channel,active,async()=>{
  pin.push(channel.instance!);
  return f.target.connectSsh();
 })});
 const inspect=()=>desktopRequest(f.ctx,'inspect',{window:'Editor'});
 const pair=await Promise.all([inspect(),inspect()]);
 expect(pair.map(r=>r.status).sort()).toEqual(['observed','refused']);
 expect((await inspect()).status).toBe('observed');
 expect(pin).toEqual([instance]);
 f.lost();
 expect((await inspect()).status).toBe('observed');
 expect(pin).toEqual([instance,instance]);
 expect(f.counts()).toEqual([2,3,3]);
});
it.each([
 [{...active,Reason:'desktop_shell_pending',Instance:null},'desktop_shell_pending'],
 [{...active,Reason:'desktop_display_unavailable',Display:'unavailable'},'desktop_display_unavailable'],
 [{...active,Login:null},'desktop_session_unknown'],[{...active,Lock:'unknown'},'desktop_session_unknown'],
 [{...active,Display:'unavailable'},'desktop_session_unknown']
] as const)('does not start an assistant with contradictory or incomplete probe facts %#',async(facts,reason)=>{
 const f=await fixture();
 f.bridge.select(f.id,f.task,{...f.target,connectSsh:async channel=>sample(channel,facts)});
 expect(await desktopRequest(f.ctx,'inspect',{window:'Editor'})).toMatchObject({reason,dispatch:'not_sent'});
 expect(f.counts()).toEqual([0,0,0]);
});

it('keeps Windows commands and digest-checked transfers on the same target after GUI refusal',async()=>{
 const {createHash}=await import('node:crypto');
 const {createServer}=await import('node:http');
 const {once}=await import('node:events');
 const {readFile,writeFile}=await import('node:fs/promises');
 const workspace=await mkdtemp(join(tmpdir(),'coffee-independent-'));
 cleanup.push(()=>rm(workspace,{recursive:true,force:true}));
 const f=await fixture();
 let probes=0;
 let bytes=Buffer.alloc(0);
 const target={...f.target,connectSsh:async()=>{probes++;throw Error('desktop_session_locked');},
  runner:{stateRoot:workspace,workdir:'',run:async(op:import('../src/host/runner-ssh.js').RunnerOperation)=>{
   if(op.kind==='exec'&&op.command==='fixture')return {code:0,stdout:'approved',stderr:''};
   if(op.kind==='upload')bytes=await readFile(op.local);
   if(op.kind==='download')await writeFile(op.local,bytes);
   const sha256=createHash('sha256').update(bytes).digest('hex');
   return {code:0,stdout:JSON.stringify({root:'C:/isolated',bytes:bytes.length,sha256}),stderr:''};
  }}};
 f.bridge.select(f.id,f.task,target);
 const service=new ToolSessions();
 const api=createServer((req,res)=>{void service.handle(req,res);});
 api.listen(0,'127.0.0.1');await once(api,'listening');
 try{
  const access=desktopCapabilities('control',{open:async()=>f.ctx,status:()=>f.bridge.status(f.id,f.task)});
  const url='http://127.0.0.1:'+(api.address() as any).port+'/coffee-tools';
  const ctx=service.open(url,{scope:f.id,task:f.task,workspace,mode:'control',target:async()=>target,
   current:async()=>true,extensions:access.capabilities,dispose:access.dispose});
  const invoke=async(query:string,args:object)=>{
   const {matches}=await desktopRequest(ctx,'search',{query});
   return desktopRequest(ctx,'call',{handle:matches[0].handle,arguments:args});
  };
  await invoke('desktop.status',{});
  expect(probes).toBe(0);
  expect(await invoke('desktop.inspect',{window:'Editor'})).toMatchObject({reason:'desktop_session_locked'});
  expect(await invoke('runner.exec',{environment:'windows',command:'fixture'})).toMatchObject({stdout:'approved',alias:target.alias});
  const value=randomUUID(),sha256=createHash('sha256').update(value).digest('hex');
  await writeFile(join(workspace,'sample.txt'),value);
  for(const [direction,local] of [['upload','sample.txt'],['download','copy.txt']]){
   expect(await invoke('runner.transfer',{direction,local,remote:'sample.txt'})).toMatchObject({status:'verified',alias:target.alias,sha256});
  }
  expect(await readFile(join(workspace,'copy.txt'),'utf8')).toBe(value);
  expect([probes,...f.counts()]).toEqual([1,0,0,0]);
 }finally{service.close();api.closeAllConnections();api.close();}
});

it('blocks a managed write when the console authority fails between observation and input',async()=>{
 const {DedicatedConsole}=await import('../packages/desktop-runner/dedicated.js');
 let reachable=true;
 const managed=new DedicatedConsole(permit(),async ticket=>({
  ticket:ticket.id,revoked:new AbortController().signal,
  current:async()=>{if(!reachable)throw Error('offline');return true;},release:async()=>{}
 }));
 const f=await fixture('codex',managed);
 const connect=f.target.connectSsh;
 let first=true;
 f.target.connectSsh=async()=>{if(first){first=false;throw Error('desktop_login_required');}return connect();};
 const waiting=desktopRequest(f.ctx,'inspect',{window:'Counter',requestControl:true});
 await f.act(true);
 const observation=await waiting;
 expect(observation.access).toBe('control');
 reachable=false;
 expect((await desktopRequest(f.ctx,'run',{base:observation.view,steps:[{op:'invoke',ref:'one'}]})).status).toBe('refused');
 expect(f.counts()).toEqual([1,1,1]);
});

it('does not query a receipt from another login, even for the same SSH device and scope',async()=>{
 const f=await fixture();
 const read=desktopRequest(f.ctx,'inspect',{window:'Notepad',requestControl:true});
 const lease=await f.act(true) as {device:string};
 await read;
 const t={scope:f.id,task:f.task,generation:'g'};
 const old=await f.operations.reserve(t,lease.device,randomUUID(),'old',
  {base:'old',steps:[{op:'menu',value:'save'}]},'other-login');
 const state=await desktopRequest(f.ctx,'status',{});
 expect(state.lastOperation?.status).toBe('effect_unknown');
 expect(state.lastOperation?.id).not.toBe(old.operation!.id);
 expect(f.receipts).toHaveLength(0);
});

it('restores only the selected task receipt on a Web refresh, without contacting the previous desktop',async()=>{
 const f=await fixture('codex',undefined,{grant:()=>true,stop(){},call:async(_g,_id,tool)=>
  tool==='inspect'?{status:'observed',view:'fresh'}:{status:'delivered',effect:'save_requested'}});
 const start=desktopRequest(f.ctx,'inspect',{window:'Editor',requestControl:true});
 await f.act(true);
 const seen=await start;
 const sent=await desktopRequest(f.ctx,'run',{base:seen.view,steps:[{op:'menu',value:'save'}]});
 const refresh=()=>f.bridge.lastOperation(f.id,f.task);
 const counts=f.counts();
 const last=await refresh();
 expect(last).toMatchObject({id:sent.id,progress:'save_requested',status:'effect_unknown'});
 expect(await f.bridge.lastOperation('other',f.task)).toBeUndefined();
 expect(await f.bridge.lastOperation(f.id,'other')).toBeUndefined();
 expect((await f.bridge.handle('other',{action:'diagnostics',conversationId:f.task}))).toEqual({entries:[]});
 await f.bridge.handle(f.id,{action:'clear_diagnostics',conversationId:f.task});
 expect(await refresh()).toEqual(last);
 expect(f.receipts).toEqual([]);
 expect(f.counts()).toEqual(counts);
});

it.each(['desktop_rdp_denied','desktop_rdp_unconfirmed'])('keeps the existing disconnected login visible on %s',async reason=>{
 const f=await fixture();
 f.bridge.select(f.id,f.task,{...f.target,connectSsh:async channel=>{
  try{await sample(channel,disconnected);}catch{throw Error(reason);}
  throw Error('unexpected connection');
 }});
 const observed=await desktopRequest(f.ctx,'inspect',{window:'Editor'});
 for(const result of [observed,await desktopRequest(f.ctx,'status',{}),f.bridge.route(f.id,f.task)]){
  expect(result).toMatchObject({reason,correlation:observed.correlation,availability:{session:'disconnected'},
   sessionAction:reason==='desktop_rdp_unconfirmed'?'verify_session':'existing_console_required',
   next:expect.stringMatching(/original|existing/i)});
 }
 expect(f.counts()).toEqual([0,0,0]);
});

it.each(['cancel','save','unknown'])('uses device-observed Save As buttons for %s, never a model supplied label',async mode=>{
 let modal=false,n=0,clicks=0;
 const f=await fixture('codex',undefined,{grant:()=>true,stop(){},async call(_g,_id,tool,args:any){
  if(tool==='inspect')return {status:'observed',view:'v'+(++n),windowId:modal?'dialog':'document',
   controls:modal?[{role:'button',id:'save',name:mode==='cancel'?'Cancel':mode==='save'?'Save':'Other',actions:['invoke'],enabled:true}]:[]};
  if(args.steps[0].op==='menu'){modal=true;return {status:'delivered',effect:'dialog_requested'};}
  clicks++;return {status:'verified',verifiedThrough:1};
 }});
 const start=desktopRequest(f.ctx,'inspect',{window:'Editor',requestControl:true});
 await f.act(true);
 const first=await start;
 const run=(base:string,step:object)=>desktopRequest(f.ctx,'run',{base,steps:[step]});
 await run(first.view,{op:'menu',value:'saveAs'});
 const dialog=await desktopRequest(f.ctx,'inspect',{window:'Save As'});
 await run(dialog.view,{op:'invoke',ref:'save'});
 const receipt=await f.bridge.lastOperation(f.id,f.task);
 if(mode==='cancel'){
  expect(receipt).toMatchObject({status:'verified',progress:'not_sent'});
  const next=await desktopRequest(f.ctx,'inspect',{window:'Editor'});
  expect((await run(next.view,{op:'invoke',ref:'normal'})).status).toBe('verified');
  expect(clicks).toBe(2);
 }else{
  expect(receipt).toMatchObject({status:'effect_unknown',progress:mode==='save'?'save_requested':'dialog_action'});
  const fresh=await desktopRequest(f.ctx,'inspect',{window:'Save As'});
  expect((await run(fresh.view,{op:'invoke',ref:'save'})).status).toBe('effect_unknown');
  expect(clicks).toBe(1);
 }
});

it('permits observed tab navigation but fences delivery of an opaque submit even after changing views',async()=>{
 let reads=0,actions=0;
 const f=await fixture('codex',undefined,{grant:()=>true,stop(){},async call(_g,_id,tool){
  if(tool==='inspect')return {status:'observed',view:'v'+(++reads),windowId:'form',controls:[
   {role:reads===1?'tabitem':'button',id:'same',name:'Open',enabled:true,actions:['invoke']}]};
  actions++;
  return {status:'delivered'};
 }});
 const inspect=()=>desktopRequest(f.ctx,'inspect',{window:'Form',requestControl:true});
 const first=inspect();
 await f.act(true);
 const run=(base:string)=>desktopRequest(f.ctx,'run',{base,steps:[{op:'invoke',ref:'same'}]});
 expect((await run((await first).view)).status).toBe('delivered');
 expect((await run((await inspect()).view)).status).toBe('delivered');
 expect(await f.bridge.lastOperation(f.id,f.task)).toMatchObject({status:'effect_unknown'});
 expect(await run((await inspect()).view)).toMatchObject({status:'effect_unknown',reason:'pending_receipt',canReplay:false});
 expect(actions).toBe(2);
});

it.each(['retained','locked','foreign','vacant','different-service','lost','active','active-other','changed-after'] as const)(
 'uses only the registered display through configured Host and local IPC (%s)',async mode=>{
 const {listenConsole}=await import('../packages/desktop-runner/console-service.js');
 const {configuredConsole}=await import('../packages/desktop-runner/console-broker.js');
 const socket=process.platform==='win32'?'\\\\.\\pipe\\coffee-'+randomUUID():join(tmpdir(),randomUUID());
 const policy={...permit(),revision:'b'.repeat(64)},retained={login,instance};
 const events:string[]=[];
 let healthy=true;
 const service=await listenConsole(socket,{
  permit:policy,purpose:'testing',authorize:()=>true,
  retained:{...retained,login:mode==='different-service'?'4'.repeat(64):login},
  prepare:async()=>{
   events.push('borrow');
   return {instance,login,ownership:'borrowed',current:async()=>healthy,release:async(action:string)=>{events.push(action);}};
  }
 });
 cleanup.push(async()=>{service.close();});
 const managed=configuredConsole(JSON.stringify({...policy,retained}),socket)!;
 const f=await fixture('codex',managed);
 const facts=mode==='active'?active:mode==='active-other'?{...active,Login:'3'.repeat(64)}:
  mode==='vacant'?vacant:{...disconnected,...(mode==='locked'?{Lock:'locked'}:mode==='foreign'?{Login:'3'.repeat(64)}:{})};
 f.bridge.select(f.id,f.task,{...f.target,revision:policy.revision,connectSsh:async channel=>{
  if(!channel.instance)return sample(channel,facts,()=>f.target.connectSsh());
  if(mode==='changed-after')return sample(channel,{...active,Login:'3'.repeat(64)});
  expect(channel.expectedLogin).toBe(login);
  expect(channel.instance).toBe(instance);
  events.push('observe');
  return f.target.connectSsh();
 }});
 await desktopRequest(f.ctx,'status',{});
 expect(events).toEqual([]);
 const reply=await desktopRequest(f.ctx,'inspect',{window:'Editor'});
 expect(JSON.stringify(reply)).not.toContain(login);
 if(mode==='retained'||mode==='lost'||mode==='active'){
  expect(reply).toMatchObject({status:'observed',access:'view'});
  expect(events).toEqual(['borrow','observe']);
  if(mode==='lost')healthy=false;else f.lost();
  await expect.poll(()=>events,{timeout:4000}).toEqual(['borrow','observe','reservation']);
 }else{
  expect(reply.status).toBe('refused');
  if(mode==='changed-after')await expect.poll(()=>events).toEqual(['borrow','reservation']);
  else expect(events).toEqual([]);
 }
});

it('only the registered first observation requests a job display, never a status check or a retry',async()=>{
 const {DedicatedConsole}=await import('../packages/desktop-runner/dedicated.js');
 const events:string[]=[];
 const broker=new DedicatedConsole(permit(),async()=>{throw Error('unexpected cold login');},{
  login,instance,managed:true,only:true,acquire:async ticket=>{
   events.push('display');
   return {ticket:ticket.id,login,instance,revoked:new AbortController().signal,current:async()=>true,
    release:async()=>{events.push('release');}};
  }
 });
 const f=await fixture('codex',broker);
 f.bridge.select(f.id,f.task,{...f.target,connectSsh:async channel=>{
  expect(channel.expectedLogin).toBe(login);
  expect(channel.instance).toBe(instance);
  events.push('assistant');
  return f.target.connectSsh();
 }});
 await desktopRequest(f.ctx,'status',{});
 expect(events).toEqual([]);
 for(let i=0;i<2;i++)expect(await desktopRequest(f.ctx,'inspect',{window:'Editor'})).toMatchObject({status:'observed',access:'view'});
 expect(events).toEqual(['display','assistant']);
 f.lost();
 await expect.poll(()=>events).toEqual(['display','assistant','release']);
});
