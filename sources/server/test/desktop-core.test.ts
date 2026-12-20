import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import {mkdir,mkdtemp,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {HostServer} from '../src/host/server.js';
import {DesktopBridge} from '../packages/desktop-runner/bridge.js';
import {TaskPreparation} from '../src/host/task-preparation.js';
import {Workspaces,type Conversation,type Project} from '../src/host/workspaces.js';
import {desktopRequest} from '../src/host/desktop/client.js';
import {X509Certificate,generateKeyPairSync,randomUUID} from 'node:crypto';
import {WebSocket} from 'ws';
import {once} from 'node:events';
import {execFileSync} from 'node:child_process';
import {RunnerManager} from '../src/host/runners.js';
import * as transport from '../src/host/runner-ssh.js';
import {remoteGuidance} from '../src/host/desktop/routing.js';
import {preparationExecution} from '../src/host/preparation-execution.js';

const cleanup:Array<()=>Promise<unknown>>=[];
afterEach(async()=>{for(const fn of cleanup.splice(0).reverse())await fn();});
const factory={list:async()=>[],delete:async()=>false,create:async()=>{throw Error('No model should run');}};
// Additional, opt-in Windows transport run. The default integration run
// still includes Linux Host creation and task-preparation ownership.
const existingOnly=process.platform==='win32'&&process.env.COFFEE_WINDOWS_DESKTOP_FIXTURE==='existing-tasks';
if(existingOnly)describe('windows-existing-tasks-diagnostic',registerTests);
else registerTests();

function registerTests(){
beforeEach(()=>{
 if(!existingOnly)return;
 // No preparation jobs exist in the private fixture. Do not replace any
 // lease, recovery, claim or execution routine with a successful result.
 const ready=vi.spyOn(TaskPreparation.prototype,'ready').mockImplementation(async()=>{});
 return ()=>ready.mockRestore();
});
// The production workspace writer uses Linux flock. On Windows exercise the
// same Host against an already committed registry, without substituting a
// lease or changing the runtime checks. Linux still exercises task creation.
async function existingRegistry(root:string,engine:'codex'|'pi',repo?:string,other=false){
 const projects:Project[]=repo?[{id:'demo',name:'Demo',path:repo,branch:'main',repoUrl:repo}]:[];
 const conversations:Conversation[]=[];
 for(const id of other?['task','other']:['task']){
  const taskRoot=join(root,'tasks',id),cwd=join(taskRoot,'workspace');
  await mkdir(taskRoot,{recursive:true});
  if(repo)execFileSync('git',['clone','--quiet','--branch','main',repo,cwd]);
  else await mkdir(cwd);
  conversations.push({id,engine:id==='other'?'codex':engine,taskRoot,cwd,archived:false,
   creationState:'ready',directoryCreated:true,createdAt:new Date().toISOString(),
   ...(repo?{projectId:'demo',branch:'main',workspaceKind:'project' as const}:
    {branch:'',workspaceKind:'chat' as const})});
 }
 const config=join(root,'projects','.coffee');
 await mkdir(config,{recursive:true});
 await writeFile(join(config,'state.json'),JSON.stringify({version:2,projects,conversations}),{flag:'wx'});
}
async function setup(engine:'codex'|'pi'='codex',project=false,registry=false,other=false){
 const root=await mkdtemp(join(tmpdir(),'coffee-desktop-core-'));
 cleanup.push(()=>rm(root,{recursive:true,force:true}));
 const workspaces=new Workspaces(join(root,'projects'),{taskRoot:join(root,'tasks')});
 const sshme=new RunnerManager(join(root,'sshme'),'sshme'),runners=new RunnerManager(join(root,'runners'));
 if(project){
  const repo=join(root,'demo');
  execFileSync('git',['init','-q','-b','main',repo]);
  execFileSync('git',['-C',repo,'-c','user.name=Fixture','-c','user.email=test@example.invalid','commit','--allow-empty','-m','test']);
  if(existingOnly)await existingRegistry(root,engine,repo);
  else{
   const p=await workspaces.registerProject('Demo',repo);
   await workspaces.createConversation(p.id,'main','task',engine);
  }
 }else if(existingOnly)await existingRegistry(root,engine,undefined,other);
 else await workspaces.createChatConversation('task',engine);
 expect(await workspaces.lookup('task')).toMatchObject({id:'task',engine,workspaceKind:project?'project':'chat'});
 const desktop=new DesktopBridge({root:join(root,'desktop'),bind:'127.0.0.1',port:0});
 const host=new HostServer({port:0,token:'fixture',desktop,factory,workspaces,runners,sshme,toolRegistry:registry?()=> 'control':undefined});
 await host.start();cleanup.push(()=>host.close());
 const api=async(action:string,more:object={},endpoint='desktop')=>{
  const r=await fetch('http://127.0.0.1:'+host.address().port+'/api/'+endpoint,{method:'POST',
   headers:{authorization:'Bearer fixture','content-type':'application/json'},body:JSON.stringify({action,conversationId:'task',...more})});
  return {status:r.status,data:await r.json()};
 };
 return {root,workspaces,host,api,desktop,runners,sshme};
}
it('discovers the current task without granting desktop access, including on a resumed CLI',async()=>{
 const {host,api}=await setup();
 const first=await host.desktopAgent(undefined,'task');
 expect(first).toBeDefined();
 first!.reportToolsReady(true);
 expect(await desktopRequest(first!,'status',{})).toMatchObject({state:'unpaired',ready:true});
 const next=await host.desktopAgent(undefined,'task');
 expect(await desktopRequest(next!,'status',{})).toMatchObject({state:'unpaired',ready:false});
 await expect(desktopRequest(first!,'status',{})).rejects.toThrow();
 expect(await host.desktopAgent(undefined,'missing')).toBeUndefined();
 expect((await api('list')).data.active).toBeNull();
});

it('a desktop request is scoped to one conversation and can be declined without consuming the prompt again',async()=>{
 const {host,api}=await setup('pi');
 const endpoint=(await host.desktopAgent(undefined,'task'))!;
 const registration=await desktopRequest(endpoint,'registered',['inspect','run','status']);
 expect(registration.status).toBe('ready');
 const abort=new AbortController();
 const observation=desktopRequest(endpoint,'inspect',{requestControl:true},abort.signal).catch(()=>({status:'failed'}));
 try{
  await expect.poll(async()=>(await api('list')).data.request?.purpose,{timeout:1500}).toBe('standalone');
  const request=(await api('list')).data.request;
  expect(request.access).toBe('control');
  expect((await api('list',{conversationId:'other'})).data.request).toBeFalsy();
  expect((await api('decline',{requestId:'unrelated'})).status).toBe(409);
  expect((await api('decline',{requestId:request.id})).status).toBe(200);
  expect(await observation).toMatchObject({status:'refused',reason:'declined'});
  expect((await api('list')).data.request).toBeFalsy();
 }finally{abort.abort();await observation;}
});

type Rig=Awaited<ReturnType<typeof setup>>;
async function share({api}:Rig,marker=randomUUID()){
 const {data:ticket}=await api('pair');
 const {publicKey,privateKey}=generateKeyPairSync('ec',{namedCurve:'prime256v1',
  privateKeyEncoding:{type:'pkcs8',format:'pem'},publicKeyEncoding:{type:'spki',format:'pem'}});
 const url='wss://127.0.0.1:'+ticket.port;
 const pair=new WebSocket(url+'/pair',{rejectUnauthorized:false});
 await once(pair,'open');
 pair.send(JSON.stringify({v:2,code:ticket.code,name:'Fixture',publicKey}));
 const enrolled=JSON.parse(String((await once(pair,'message'))[0]));
 const ws=new WebSocket(url+'/device',{cert:enrolled.certificate,key:privateKey,rejectUnauthorized:false});
 cleanup.push(async()=>ws.terminate());
 await once(ws,'open');
 ws.send(JSON.stringify({v:2,window:'Private title',maxAccess:'control',marker}));
 const {epoch}=JSON.parse(String((await once(ws,'message'))[0]));
 const calls:string[]=[];
 ws.on('message',raw=>{
  const m=JSON.parse(String(raw));
  const reply=(type:string,result?:object)=>ws.send(JSON.stringify({type,grant:m.grant,id:m.id,epoch,result}));
  if(m.type==='grant')reply('granted');
  if(m.type==='stop')reply('stopped');
  if(m.type==='call'){
   calls.push(m.tool);
   reply('result',m.tool==='inspect'?{status:'observed',view:randomUUID()}:{status:'verified',verifiedThrough:1});
  }
 });
 return {select:{device:enrolled.id,epoch},calls,ws,marker,certificate:new X509Certificate(enrolled.certificate).fingerprint256,server:ticket.fingerprint};
}
it('approves a live observation once, reuses the same view grant, and declines stale or write requests',async()=>{
 const rig=await setup(),{api,host}=rig;
 const {select,calls}=await share(rig);
 const ctx=(await host.desktopAgent(undefined,'task'))!;ctx.reportToolsReady(true);
 const first=desktopRequest(ctx,'inspect',{}).catch(()=>({status:'failed'}));
 await expect.poll(async()=>(await api('list')).data.request?.id).toBeTruthy();
 const requestId=(await api('list')).data.request.id;
 expect(calls).toEqual([]);
 expect((await api('connect',{...select,requestId:'stale',access:'view'})).status).toBe(409);
 const grant=await api('connect',{...select,requestId,access:'view'});
 expect(grant.status).toBe(200);
 expect(await first).toMatchObject({status:'observed',access:'view'});
 const second=await desktopRequest(ctx,'inspect',{});
 expect(second).toMatchObject({status:'observed',access:'view'});
 expect(await desktopRequest(ctx,'run',{base:second.view,steps:[{op:'invoke',ref:'a'}]})).toMatchObject({status:'refused'});
 expect(calls).toEqual(['inspect','inspect']);
 expect((await api('stop',{grant:grant.data.id})).data.confirmed).toBe(true);
 expect((await desktopRequest(ctx,'status',{})).state).toBe('disconnected');
});

it('a preparation-only client cannot take over an interactive desktop channel',async()=>{
 const {host}=await setup();
 const ctx=(await host.desktopAgent(undefined,'task'))!;
 ctx.reportToolsReady(true);
 const phase={operationId:'fork',signal:AbortSignal.timeout(3000),deadline:Date.now()+3000};
 expect(await preparationExecution.run(phase,()=>host.desktopAgent(undefined,'task'))).toBeUndefined();
 expect(await desktopRequest(ctx,'status',{})).toMatchObject({ready:true});
});

async function control(rig:Rig){
 const {select,calls,ws}=await share(rig);
 const agent=(await rig.host.desktopAgent(undefined,'task'))!;
 agent.reportToolsReady(true);
 const first=desktopRequest(agent,'inspect',{requestControl:true}).catch(()=>({status:'failed'}));
 await expect.poll(async()=>(await rig.api('list')).data.request?.id).toBeTruthy();
 const requestId=(await rig.api('list')).data.request.id;
 expect((await rig.api('connect',{...select,requestId,access:'control'})).status).toBe(200);
 const {view}=await first;
 return {agent,select,calls,ws,plan:{base:view,steps:[{op:'set',ref:'x',value:'PRIVATE'}]}};
}
it('prevents replay of a completed batch and remembers only its outcome on Host restart',async()=>{
 const rig=await setup('codex',false,false,true),{root,workspaces}=rig;
 const {agent,calls,plan}=await control(rig);
 const a=await desktopRequest(agent,'run',plan);
 expect(a).toMatchObject({status:'verified',verifiedThrough:1});
 expect(await desktopRequest(agent,'run',plan)).toMatchObject({status:'verified',id:a.id,replay:true});
 expect((await desktopRequest(agent,'run',{...plan,steps:[{op:'invoke',ref:'different'}]})).status).toBe('refused');
 expect(calls).toEqual(['inspect','run']);
 await rig.host.close();cleanup.splice(1,1);
 const desktop=new DesktopBridge({root:join(root,'desktop'),bind:'127.0.0.1',port:0});
 const host=new HostServer({port:0,token:'fixture',desktop,factory,workspaces});
 await host.start();cleanup.push(()=>host.close());
 const next=(await host.desktopAgent(undefined,'task'))!;
 next.reportToolsReady(true);
 const report=await desktopRequest(next,'status',{});
 expect(report.lastOperation).toEqual({status:'verified',id:a.id,verifiedThrough:1});
 expect(JSON.stringify(report)).not.toMatch(/PRIVATE|Private title|digest|grant/);
 expect((await desktopRequest(next,'run',plan)).status).toBe('refused');
 if(!existingOnly)await workspaces.createChatConversation('other','codex');
 expect((await workspaces.lookup('other'))?.id).toBe('other');
 const other=(await host.desktopAgent(undefined,'other'))!;
 expect((await desktopRequest(other,'status',{})).lastOperation).toBeUndefined();
});

it('offers control on a read-only share only after confirmation and observes anew before any write',async()=>{
 const rig=await setup(),{api,host}=rig;
 const {select,calls}=await share(rig);
 const ctx=(await host.desktopAgent(undefined,'task'))!;ctx.reportToolsReady(true);
 const grant=await api('connect',{...select,access:'view'});
 const first=await desktopRequest(ctx,'inspect',{});
 expect(first.access).toBe('view');
 const pending=desktopRequest(ctx,'inspect',{requestControl:true}).catch(()=>({status:'failed'}));
 await expect.poll(async()=>(await api('list')).data.request?.access,{timeout:2000}).toBe('control');
 const requestId=(await api('list')).data.request.id;
 expect(calls).toEqual(['inspect']);
 const replacement=await api('connect',{...select,requestId,access:'control'});
 expect(replacement.status).toBe(200);
 expect(replacement.data.id).not.toBe(grant.data.id);
 const next=await pending;
 expect(next.access).toBe('control');
 expect((await desktopRequest(ctx,'run',{base:first.view,steps:[{op:'invoke',ref:'go'}]})).status).toBe('refused');
 expect(calls).toEqual(['inspect','inspect']);
 expect((await desktopRequest(ctx,'run',{base:next.view,steps:[{op:'invoke',ref:'go'}]})).status).toBe('verified');
 expect((await api('list')).data.lastOperation).toMatchObject({status:'verified',verifiedThrough:1});
});

it('withdraws a task window immediately when the owning native channel closes, even on a quick resume',async()=>{
 const rig=await setup();
 const {agent,calls,plan}=await control(rig);
 const resumed=(await rig.host.desktopAgent(undefined,'task'))!;
 resumed.reportToolsReady(true);
 agent.dispose();
 expect((await rig.api('list')).data.active).toBeNull();
 expect((await desktopRequest(resumed,'run',plan)).status).toBe('refused');
 expect(calls).toEqual(['inspect']);
 const next=desktopRequest(resumed,'inspect',{}).catch(()=>({status:'failed'}));
 await expect.poll(async()=>(await rig.api('list')).data.request?.id).toBeTruthy();
 resumed.dispose();
 expect(await next).toMatchObject({status:'refused',reason:'cancelled'});
 expect((await rig.api('list')).data.request).toBeFalsy();
});

it.each(['codex','pi'] as const)('keeps an idle share prepared before %s starts and marks it ready only after tool registration',async engine=>{
 const rig=await setup(engine),{select,calls}=await share(rig);
 const saved=await rig.api('connect',{...select,access:'view'});
 expect(saved.status).toBe(200);
 const agent=(await rig.host.desktopAgent(undefined,'task'))!;
 expect((await rig.api('list')).data.active.ready).toBe(false);
 if(engine==='pi')await desktopRequest(agent,'registered',['inspect','run','status']);
 else agent.reportToolsReady(true);
 expect((await rig.api('list')).data.active).toMatchObject({id:saved.data.id,ready:true});
 expect(await desktopRequest(agent,'inspect',{})).toMatchObject({status:'observed',access:'view'});
 expect(calls).toEqual(['inspect']);
});

it('never substitutes an unverified standalone window for the current remote task after a cancelled request',async()=>{
 const rig=await setup();
 const {host,desktop,api}=rig;
 const {select,calls}=await share(rig);
 const agent=(await host.desktopAgent(undefined,'task'))!;
 agent.reportToolsReady(true);
 desktop.select('','task',{purpose:'sshme',windows:true,revision:'mine',match:async()=>{throw Error('wrong computer');}});
 const read=desktopRequest(agent,'inspect',{}).catch(()=>({status:'failed'}));
 await expect.poll(async()=>(await api('list')).data.request?.purpose).toBe('sshme');
 const {request}= (await api('list')).data;
 await api('decline',{requestId:request.id});
 expect(await read).toMatchObject({reason:'declined'});
 expect((await api('connect',{...select,access:'view'})).status).toBe(409);
 expect((await api('connect',{...select,access:'view',purpose:'sshme'})).status).toBe(409);
 expect((await api('list')).data.active).toBeNull();
 expect(calls).toEqual([]);
});

it('cancels a pending upgrade immediately when the user stops the matching view grant',async()=>{
 const rig=await setup(),{host,api}=rig;
 const {select,calls}=await share(rig);
 const agent=(await host.desktopAgent(undefined,'task'))!;
 agent.reportToolsReady(true);
 const view=await api('connect',{...select,access:'view'});
 const pending=desktopRequest(agent,'inspect',{requestControl:true}).catch(()=>({status:'failed'}));
 try{
  await expect.poll(async()=>(await api('list')).data.request?.upgrade).toBe(view.data.id);
  expect((await api('stop',{grant:'old'})).data.confirmed).toBe(false);
  const requestId=(await api('list')).data.request.id;
  expect((await api('stop',{grant:view.data.id})).data.confirmed).toBe(true);
  expect((await api('list')).data.request).toBeFalsy();
  expect(await pending).toMatchObject({status:'refused',reason:'cancelled'});
  expect((await api('connect',{...select,requestId,access:'control'})).status).toBe(409);
  expect(calls).toEqual([]);
 }finally{agent.dispose();await pending;}
});

it('distinguishes failed tool admission from device availability, then accepts a fresh inventory',async()=>{
 const {host,desktop}=await setup();
 const agent=(await host.desktopAgent(undefined,'task'))!;
 agent.reportToolsReady(false);
 expect(desktop.live('','task')).toBe(false);
 expect(await host.desktopStatus(undefined,'task')).toMatchObject({state:'tools_unavailable'});
 expect(await desktopRequest(agent,'inspect',{})).toMatchObject({status:'refused',reason:'tools_not_ready'});
 agent.reportToolsReady(true);
 expect(await host.desktopStatus(undefined,'task')).toMatchObject({state:'unpaired'});
});

it.each(['testing','sshme'] as const)('binds an automatic %s request to the exact paired device and shared window',async purpose=>{
 const rig=await setup();
 const {select}=await share(rig);
 const other=await share(rig);
 const agent=(await rig.host.desktopAgent(undefined,'task'))!;
 agent.reportToolsReady(true);
 rig.desktop.select('','task',{purpose,revision:'a',windows:true,launch:async()=>undefined,...(purpose==='testing'?{pair:async()=>select.device}:{device:select.device}),match:async()=>async()=>true});
 const reading=desktopRequest(agent,'inspect',{});
 await expect.poll(async()=>(await rig.api('list')).data.request?.id).toBeTruthy();
 const request=(await rig.api('list')).data.request;
 expect(request.auto).toEqual(select);
 expect((await rig.api('connect',{...other.select,purpose,requestId:request.id,access:'view'})).status).toBe(409);
 expect((await rig.api('connect',{...select,purpose,requestId:request.id,access:'view'})).status).toBe(200);
 expect(await reading).toMatchObject({status:'observed',access:'view'});
 const grant=(await rig.api('list')).data.active;
 await rig.api('stop',{grant:grant.id});
 expect(await desktopRequest(agent,'inspect',{})).toMatchObject({reason:'desktop_stopped'});
});

it('pairs on first Work inspect without SSHME, does not wait for a picker when the companion is offline',async()=>{
 const {host,desktop,api}=await setup();
 const agent=(await host.desktopAgent(undefined,'task'))!;
 agent.reportToolsReady(true);
 const {remoteGuidance}=await import('../src/host/desktop/routing.js');
 const {publicKey}=generateKeyPairSync('ec',{namedCurve:'prime256v1',publicKeyEncoding:{type:'spki',format:'pem'}});
 let attempts=0;
 const testing={purpose:'testing',windows:true,revision:'one',match:async()=>async()=>true,
  pair:async(issuer:ReturnType<DesktopBridge['enrollment']>)=>{
   attempts++;
   return issuer.issue(publicKey,'test-pc',async()=>{});
  }};
 const guidance=remoteGuidance('',{workspaces:{lookup:async()=>({workspaceKind:'project',engine:'codex'})} as any,
  runners:{guidance:async()=>({text:'testing'}),desktopTarget:async()=>testing} as any},desktop);
 await guidance('task','check UI');
 expect(attempts).toBe(0);
 expect(await desktopRequest(agent,'inspect',{})).toMatchObject({status:'refused',reason:'desktop_offline'});
 expect(attempts).toBe(1);
 const list=(await api('list')).data;
 expect(list.devices).toHaveLength(1);
 expect(list.request).toBeFalsy();
});

it('never dispatches to a different device when an automatic test target changes while pairing',async()=>{
 const rig=await setup();
 const {select,calls}=await share(rig);
 const agent=(await rig.host.desktopAgent(undefined,'task'))!;
 agent.reportToolsReady(true);
 const target={purpose:'testing' as const,revision:'one',windows:true,match:async()=>async()=>true};
 rig.desktop.select('','task',{...target,pair:async()=>{
  rig.desktop.select('','task',{...target,revision:'two'});
  return select.device;
 }});
 expect(await desktopRequest(agent,'inspect',{})).toMatchObject({reason:'target_changed'});
 expect(calls).toEqual([]);
 expect((await rig.api('list')).data.request).toBeFalsy();
});

it('removes incomplete enrollment if the remote write fails',async()=>{
 const {desktop,api}=await setup();
 const {publicKey}=generateKeyPairSync('ec',{namedCurve:'prime256v1',publicKeyEncoding:{type:'spki',format:'pem'}});
 await expect(desktop.enrollment('').issue(publicKey,'test-pc',async()=>{throw Error('offline');})).rejects.toThrow('offline');
 expect((await api('list')).data.devices).toEqual([]);
});

it.each(['testing','sshme'] as const)('starts a missing assistant on %s only when inspect needs it',async purpose=>{
 const rig=await setup();
 const agent=(await rig.host.desktopAgent(undefined,'task'))!;
 agent.reportToolsReady(true);
 const {publicKey}=generateKeyPairSync('ec',{namedCurve:'prime256v1',publicKeyEncoding:{type:'spki',format:'pem'}});
 const device=await rig.desktop.enrollment('').issue(publicKey,'Fixture',async()=>{});
 let starts=0;
 rig.desktop.select('','task',{purpose,revision:'one',windows:true,device,match:async()=>async()=>true,
  launch:async()=>{starts++;return 'desktop_login_required';}});
 await desktopRequest(agent,'status',{});
 expect(starts).toBe(0);
 expect(await desktopRequest(agent,'inspect',{})).toMatchObject({status:'refused',reason:'desktop_login_required'});
 expect(starts).toBe(1);
 expect((await rig.api('list')).data.request).toBeFalsy();
});

it('shows the selected target before pairing and preserves a redacted failure across status, Web and inspect',async()=>{
 const rig=await setup();
 const {desktop,host,api}=rig;
 await share(rig);
 const agent=(await host.desktopAgent(undefined,'task'))!;
 agent.reportToolsReady(true);
 desktop.select('','task',{purpose:'testing',windows:true,revision:'unprintable-test-generation',
  pair:async()=>{throw Error('desktop_profile_certificate');},match:async()=>async()=>true});
 expect(await desktopRequest(agent,'status',{})).toMatchObject({purpose:'testing',state:'unverified'});
 const refused=await desktopRequest(agent,'inspect',{window:'private-test-title'});
 expect(refused).toMatchObject({status:'refused',reason:'desktop_profile_certificate',target:{purpose:'testing'},phase:'pairing'});
 expect(refused.correlation).toBeTruthy();
 for(let i=0;i<4;i++){
  const again=await desktopRequest(agent,'inspect',{window:'another-title'});
  expect(again.correlation).toBe(refused.correlation);
 }
 expect((await api('diagnostics')).data.entries).toHaveLength(1);
 const status=await desktopRequest(agent,'status',{});
 expect(status).toMatchObject({target:refused.target,reason:refused.reason,correlation:refused.correlation});
 expect((await api('list')).data.route).toMatchObject({target:refused.target,reason:refused.reason});
 expect(JSON.stringify(status)).not.toMatch(/private-test-title|unprintable-test-generation|Private title/);
 const now=Date.now();
 const clock=vi.spyOn(Date,'now').mockReturnValue(now+86400001);
 try{expect((await api('diagnostics')).data.entries).toEqual([]);}finally{clock.mockRestore();}
});

it('keeps both channels on A through reopen, rejects unavailable A and stale input, then explicitly switches to B',async()=>{
 const rig=await setup('codex',true);
 const {host,api,desktop,sshme,workspaces,runners}=rig;
 const a=await share(rig),b=await share(rig);
 const selected:string[]=[];
 let offline=false;
 const probe=vi.spyOn(transport,'runRunner').mockImplementation(async(row,_password,_known,op)=>{
  selected.push(row.host);
  if(row.host==='a.invalid'&&offline)return {code:255,stdout:'',stderr:'sensitive ssh detail'};
  const fixture=row.host==='a.invalid'?a:b;
  if(op.kind==='test')return {code:0,stdout:'coffee-runner-ready',stderr:''};
  if(op.kind!=='exec')throw Error('No uploads expected');
  if(op.command.includes('device.json'))return {code:0,stdout:'scoped '+fixture.select.device+' '+fixture.certificate+' '+fixture.server+' same',stderr:''};
  return {code:0,stdout:op.command.includes(fixture.marker)?'coffee-desktop-match':'',stderr:''};
 });
 cleanup.push(async()=>{probe.mockRestore();});
 const save=async(endpoint:string,host:string)=>(await api('save',{runner:{name:'Fixture',host,platform:'windows',username:'sample',workdir:'',port:22}},endpoint)).data.runner;
 await save('runners','b.invalid');
 const personal=await save('sshme','a.invalid');
 const receipt=(await api('sshme',{id:personal.id,request:'Check the fixture'},'sshme')).data;
 let agent=(await host.desktopAgent(undefined,'task'))!;
 agent.reportToolsReady(true);
 const turn=remoteGuidance('',{workspaces,runners,sshme},desktop);
 const open=async(fixture:typeof a,control=false)=>{
  const inspect=desktopRequest(agent,'inspect',{window:'Same name',requestControl:control});
  await expect.poll(()=>desktop.pending('','task')?.auto?.device).toBe(fixture.select.device);
  const request=desktop.pending('','task')!;
  const ticket={...fixture.select,requestId:request.id,access:request.access,purpose:request.purpose};
  if(control)expect((await api('connect',ticket)).status).toBe(409);
  expect((await api('connect',{...ticket,confirmed:true})).status).toBe(200);
  const view=await inspect;
  expect(view).toMatchObject({status:'observed',purpose:request.purpose});
  return view;
 };
 await turn('task',receipt.prompt,receipt.requestId);
 const view=await open(a,true);
 const action={base:view.view,steps:[{op:'invoke',ref:'go'}]};
 expect((await desktopRequest(agent,'run',action)).status).toBe('verified');
 expect((await desktopRequest(agent,'run',action)).replay).toBe(true);
 for(let i=0;i<10;i++){
  if(i===4){
   agent.dispose?.();
   agent=(await host.desktopAgent(undefined,'task'))!;agent.reportToolsReady(true);
   expect(await desktopRequest(agent,'status',{})).toMatchObject({purpose:'sshme',access:'none'});
  }
  expect((await turn('task',i%2?'yes':'continue'))?.text).toContain(sshme.forConversation('task').configPath);
  expect(await desktopRequest(agent,'run',action)).toMatchObject({status:'refused'});
  await open(a);
 }
 offline=true;
 await turn('task','continue');
 expect(await desktopRequest(agent,'inspect',{device:b.select.device})).toMatchObject({reason:'invalid_target_argument'});
 const failed=await desktopRequest(agent,'inspect',{window:'Same name'});
 expect(failed).toMatchObject({reason:'desktop_ssh_failed',phase:'ssh',purpose:'sshme'});
 expect((await api('target',{},'sshme')).data.route.correlation).toBe(failed.correlation);
 expect(new Set(selected)).toEqual(new Set(['a.invalid']));
 expect(b.calls).toEqual([]);
 expect(a.calls.filter(c=>c==='run')).toHaveLength(1);
 const summary=(await api('diagnostics')).data.entries;
 expect(summary.at(-1)).toMatchObject({correlation:failed.correlation,dispatched:false});
 expect(JSON.stringify(summary)).not.toMatch(/\.invalid|Same name|sensitive|sample|Private title|certificate|[0-9a-f]{64}/);
 expect((await api('diagnostics',{conversationId:'not-the-task'})).data.entries).toEqual([]);
 expect((await api('unbind',{},'sshme')).status).toBe(200);
 selected.length=0;
 expect((await turn('task','continue'))?.text).toContain(runners.configPath);
 await open(b);
 expect(new Set(selected)).toEqual(new Set(['b.invalid']));
 expect(b.calls).toEqual(['inspect']);
 expect((await api('clear_diagnostics')).data.entries).toEqual([]);
 expect((await api('diagnostics')).data.entries).toEqual([]);
},25000);

it('binds the Work test computer even when the runner pointer has been retired',async()=>{
 const root=await mkdtemp(join(tmpdir(),'coffee-guidance-free-'));
 try{
  const runners=new RunnerManager(root);
  const {runner}=await runners.handle({action:'save',runner:{host:'demo.invalid',name:'test',port:22,username:'test',platform:'windows',workdir:''}}) as any;
  const selected:string[]=[];
  const desktop={enabled:true,status:async()=>undefined,select:(_scope:string,_task:string,target:any)=>selected.push(target?.alias??'none')};
  const turn=remoteGuidance('a',{workspaces:{lookup:async(id:string)=>({workspaceKind:id==='chat'?'chat':'project',engine:'codex'})} as any,runners},desktop as any,{registry:true});
  const work=await turn('work','continue');
  expect(work?.text??'').not.toMatch(/runners\.json|coffee_desktop|demo\.invalid/);
  expect(await turn('chat','hello')).toBeUndefined();
  expect(selected).toEqual([runner.id.slice(0,8),'none']);
 }finally{await rm(root,{recursive:true,force:true});}
});

it.each(['codex','pi'] as const)('%s can inspect and write only with a fresh Coffee Tools view',async engine=>{
 const rig=await setup(engine,true,true);
 const {host,api}=rig;
 const {select,calls}=await share(rig);
 const ctx=(await host.desktopAgent(undefined,'task'))!;
 ctx.reportToolsReady(true);
 const query=async(query:string,args:object={})=>{
  const {matches}=await desktopRequest(ctx,'search',{query});
  expect(matches[0]?.name).toBe(query);
  return desktopRequest(ctx,'call',{handle:matches[0].handle,arguments:args});
 };
 expect((await query('desktop.status')).state).toBeDefined();
 expect(calls).toEqual([]);
 expect(await query('desktop.run',{base:'stale',steps:[{op:'invoke',ref:'go'}]})).toMatchObject({status:'refused'});
 const first=query('desktop.inspect',{requestControl:true});
 await expect.poll(async()=>(await api('list')).data.request?.id).toBeTruthy();
 const {id:requestId}=(await api('list')).data.request;
 expect((await api('connect',{...select,requestId,access:'control',confirmed:true})).status).toBe(200);
 const view=await first;
 expect(view).toMatchObject({access:'control',status:'observed'});
 expect(await query('desktop.run',{base:view.view,steps:[{op:'invoke',ref:'go'}]})).toMatchObject({status:'verified'});
 expect(calls).toEqual(['inspect','run']);
});

it('keeps replacement connections fenced after an unacknowledged stop',async()=>{
 const rig=await setup();
 const {agent,select,ws}=await control(rig);
 const grant=(await rig.api('list')).data.active.id;
 ws.removeAllListeners('message');
 const stopping=rig.api('stop',{grant});
 await once(ws,'message');
 const before=(await rig.api('list')).data;
 expect(before.devices.find((d:any)=>d.id===select.device)?.busy).toBe(true);
 expect((await rig.api('connect',{...select,access:'control'})).status).toBe(409);
 ws.terminate();
 expect((await stopping).data.confirmed).toBe(false);
 expect(await desktopRequest(agent,'status',{})).toMatchObject({state:'stop_unknown'});
});

it('withdraws a single pending registry session and reopens through the legacy endpoint without carrying its grant',async()=>{
 const rig=await setup('codex',true,true);
 const {host,api}=rig;
 const ctx=(await host.desktopAgent(undefined,'task'))!;
 ctx.reportToolsReady(true);
 const {matches}=await desktopRequest(ctx,'search',{query:'desktop.inspect'});
 const first=desktopRequest(ctx,'call',{handle:matches[0].handle,arguments:{requestControl:true}}).catch(()=>({status:'cancelled'}));
 await expect.poll(async()=>(await api('list')).data.request?.id).toBeTruthy();
 await host.withdrawToolRegistry(undefined,'task');
 await first;
 expect((await api('list')).data.request).toBeFalsy();
 await expect(desktopRequest(ctx,'search',{query:'desktop.inspect'})).rejects.toThrow();
 const legacy=(await host.desktopAgent(undefined,'task'))!;
 expect(legacy.registry).not.toBe(true);
 legacy.reportToolsReady(true);
 expect((await api('list')).data.active).toBeNull();
 expect((await desktopRequest(legacy,'run',{base:'old',steps:[]})).status).toBe('refused');
});

it.each(['testing','sshme'] as const)('distinguishes a disconnected Windows desktop on %s from a transport failure',async purpose=>{
 const rig=await setup();
 const agent=(await rig.host.desktopAgent(undefined,'task'))!;
 agent.reportToolsReady(true);
 const {publicKey}=generateKeyPairSync('ec',{namedCurve:'prime256v1',publicKeyEncoding:{type:'spki',format:'pem'}});
 const device=await rig.desktop.enrollment('').issue(publicKey,'Fixture',async()=>{});
 let starts=0;
 rig.desktop.select('','task',{purpose,revision:'one',windows:true,device,match:async()=>async()=>true,
  launch:async()=>{starts++;return 'desktop_session_disconnected';}});
 const expected={ssh:'available',assistant:'offline',session:'disconnected',window:'unknown',access:'none'};
 const reply=await desktopRequest(agent,'inspect',{window:'Fixture'});
 expect(reply).toMatchObject({phase:'session',reason:'desktop_session_disconnected',availability:expected});
 expect(await desktopRequest(agent,'status',{})).toMatchObject({state:'refused',correlation:reply.correlation,availability:expected});
 const {data}=await rig.api('diagnostics');
 expect(data.entries.at(-1)).toMatchObject({phase:'session',correlation:reply.correlation,availability:expected});
 expect(starts).toBe(1);
});

it.each(['sshme','testing'] as const)('coalesces %s preparation, keeps a missing session distinct, and never relaunches after a lock',async purpose=>{
 const rig=await setup(),agent=(await rig.host.desktopAgent(undefined,'task'))!;
 agent.reportToolsReady(true);
 const {publicKey}=generateKeyPairSync('ec',{namedCurve:'prime256v1',publicKeyEncoding:{type:'spki',format:'pem'}});
 const device=await rig.desktop.enrollment('').issue(publicKey,'Fixture',async()=>{});
 let pairs=0,starts=0;
 const target={purpose,revision:'one',windows:true,match:async()=>async()=>true,
  pair:async()=>{pairs++;await new Promise(done=>setTimeout(done,50));return device;},
  launch:async()=>{starts++;return starts===1?'desktop_login_required':'desktop_session_locked';}};
 rig.desktop.select('','task',target);
 const observe=()=>desktopRequest(agent,'inspect',{window:'Sample'});
 const [a,b]=await Promise.all([observe(),observe()]);
 expect([a.reason,b.reason]).toContain('desktop_login_required');
 expect(pairs).toBe(1);expect(starts).toBe(1);
 const unavailable=a.reason==='desktop_login_required'?a:b;
 expect(unavailable.sessionAction).toBe(purpose==='sshme'?'existing_session_required':'dedicated_authorization_required');
 rig.desktop.select('','task',{...target});
 expect((await observe()).reason).toBe('desktop_session_locked');
 await rig.api('clear_diagnostics');
 expect((await observe()).reason).toBe('desktop_stopped');
 expect(starts).toBe(2);
});

it.each(['idle','missing receipt'])('withdraws the registry without restoring a grant after %s',async state=>{
 const rig=await setup('codex',true,true);
 const {host,api}=rig;
 const {select,calls,ws}=await share(rig);
 const ctx=(await host.desktopAgent(undefined,'task'))!;
 ctx.reportToolsReady(true);
 const query=async(query:string,args:object={})=>{
  const {matches}=await desktopRequest(ctx,'search',{query});
  return desktopRequest(ctx,'call',{handle:matches[0].handle,arguments:args});
 };
 let pending:Promise<unknown>|undefined;
 if(state==='missing receipt'){
  const first=query('desktop.inspect',{requestControl:true});
  await expect.poll(async()=>(await api('list')).data.request?.id).toBeTruthy();
  const {id:requestId}=(await api('list')).data.request;
  expect((await api('connect',{...select,requestId,access:'control',confirmed:true})).status).toBe(200);
  const view=await first;
  ws.removeAllListeners('message');
  ws.on('message',raw=>{
   const m=JSON.parse(String(raw));
   if(m.type==='call')calls.push(m.tool);
   if(m.type==='stop')ws.send(JSON.stringify({type:'stopped',grant:m.grant,epoch:m.epoch}));
  });
  pending=query('desktop.run',{base:view.view,steps:[{op:'invoke',ref:'submit'}]}).catch(()=>undefined);
  await expect.poll(()=>calls).toEqual(['inspect','run']);
 }
 const result=await host.withdrawToolRegistry(undefined,'task');
 await pending;
 expect(result).toEqual({confirmed:true,unknown:state==='missing receipt'});
 await expect(desktopRequest(ctx,'search',{query:'desktop.inspect'})).rejects.toThrow();
 const old=(await host.desktopAgent(undefined,'task'))!;
 old.reportToolsReady(true);
 expect(old.registry).not.toBe(true);
 const status=await desktopRequest(old,'status',{});
 if(state==='missing receipt')expect(status.lastOperation?.status).toBe('effect_unknown');
 expect((await api('list')).data.active).toBeNull();
 expect((await desktopRequest(old,'run',{base:'old',steps:[]})).status).toBe('refused');
 expect(calls.filter(k=>k==='run')).toHaveLength(state==='missing receipt'?1:0);
},20000);

it('retires the visible grant on a session change during run and preserves the unknown effect',async()=>{
 const rig=await setup();
 const {ws,select}=await share(rig);
 const agent=(await rig.host.desktopAgent(undefined,'task'))!;
 agent.reportToolsReady(true);
 rig.desktop.select('','task',{purpose:'testing',windows:true,revision:'one',
  device:select.device,launch:async()=>undefined,match:async()=>async()=>true});
 const pending=desktopRequest(agent,'inspect',{window:'Fixture',requestControl:true});
 await expect.poll(async()=>(await rig.api('list')).data.request?.id).toBeTruthy();
 const requestId=(await rig.api('list')).data.request.id;
 expect((await rig.api('connect',{...select,requestId,access:'control',purpose:'testing',confirmed:true})).status).toBe(200);
 const view=await pending;
 ws.removeAllListeners('message');
 const dispatched:string[]=[];
 ws.on('message',raw=>{
  const m=JSON.parse(String(raw));
  if(m.type==='stop')ws.send(JSON.stringify({type:'stopped',grant:m.grant,epoch:m.epoch}));
  if(m.type==='call'){
   dispatched.push(m.tool);
   ws.send(JSON.stringify({type:'result',id:m.id,grant:m.grant,epoch:m.epoch,
     result:{status:'effect_unknown',reason:'desktop_session_locked'}}));
  }
 });
 const result=await desktopRequest(agent,'run',{base:view.view,steps:[{op:'invoke',ref:'submit'}]});
 expect(result).toMatchObject({status:'effect_unknown',access:'none',dispatch:'unknown',canReplay:false,phase:'session'});
 await expect.poll(async()=>(await rig.api('list')).data.active).toBeNull();
 const status=await desktopRequest(agent,'status',{});
 expect(status).toMatchObject({reason:'desktop_session_locked',availability:{access:'none',session:'locked'},
   lastOperation:{status:'effect_unknown'}});
 expect(status.correlation).toBe(result.correlation);
 expect((await desktopRequest(agent,'inspect',{})).reason).toBe('desktop_stopped');
 expect(dispatched).toEqual(['run']);
});
}
