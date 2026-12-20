import {execFileSync} from 'node:child_process';
import {createRequire} from 'node:module';
import {expect,it,onTestFinished} from 'vitest';
import {mkdtemp,mkdir,rm,readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID,createHash} from 'node:crypto';
import {PassThrough} from 'node:stream';
import {DesktopBridge} from '../packages/desktop-runner/bridge.js';
import {DedicatedConsole} from '../packages/desktop-runner/dedicated.js';
import {DesktopOperations} from '../packages/desktop-runner/operations.js';
import {SshWire,packet} from '../packages/desktop-runner/ssh-wire.mjs';
import {ToolSessions} from '../src/host/tool-registry/service.js';
import {HostServer} from '../src/host/server.js';
import {HcuTransport} from '../src/host/tool-registry/providers/hcu.js';
import {desktopRequest} from '../src/host/desktop/client.js';

async function setup(releaseFailure=false){
 const root=await mkdtemp(join(tmpdir(),'desktop-rollback-'));
 const task={scope:'test',task:'task',generation:'g1'};
 const policy={...task,revision:'a'.repeat(64),identity:'dedicated',expiresAt:Date.now()+60000};
 const events:string[]=[];
 const marker=randomUUID(),revoked=new AbortController();
 const managed=new DedicatedConsole(policy,async ticket=>{
  events.push('prepare');
  return {instance:'b'.repeat(64),ticket:ticket.id,revoked:revoked.signal,current:async()=>true,
   release:async()=>{events.push('release');if(releaseFailure)throw Error('missing_release');}};
 });
 const config={root,ssh:'all' as const,manual:false,port:0,bind:'127.0.0.1',managed,operations:new DesktopOperations(root)};
 const desktop=new DesktopBridge({...config,manual:process.platform==='win32'&&!releaseFailure}),hcu=new HcuTransport(config);
 await Promise.all([desktop.start(),hcu.start()]);
 // Exercise the operator method directly. No Linux workspace or model process.
 const host=new HostServer({desktop,hcu,mishuEnabled:false,toolRegistry:()=> 'control',
  factory:{list:async()=>[],create:async()=>{throw Error('unexpected model');},delete:async()=>false}});
 onTestFinished(async()=>{
  revoked.abort();
  await Promise.all([desktop.close(),hcu.close()]);
  await rm(root,{force:true,recursive:true});
 });
 const ctx=desktop.openAgent({...task,registry:true,engine:'codex',current:async()=>true})!;
 ctx.reportToolsReady(true);
 let disconnect=()=>{};
 desktop.select(task.scope,task.task,{revision:policy.revision,windows:true,purpose:'testing',valid:async()=>true,
  match:async token=>{expect(token).toBe(marker);return async()=>true;},
  connectSsh:async({instance})=>{
   if(!instance)throw Error('desktop_login_required');
   const a=new PassThrough(),b=new PassThrough(),wire=new SshWire(b,a,'host'),device=new SshWire(a,b,'device');
   disconnect=()=>wire.terminate();
   device.on('message',raw=>{
    const m=JSON.parse(raw);
    const reply=(type:string,result?:object)=>device.send(JSON.stringify({type,epoch:m.epoch,grant:m.grant,id:m.id,result}));
    if(m.type==='grant')reply('granted');
    if(m.type==='stop'){events.push('stop');reply('stopped');}
    if(m.type==='call'){
     if(m.tool==='run'){events.push('saved');return;}
     if(m.args.image){
      const bytes=Buffer.alloc(24576);
      bytes.writeUInt32BE(0x89504e47);
      b.write(packet({v:1,k:'chunk',id:m.id,total:bytes.length,offset:0,mimeType:'image/png',
       digest:createHash('sha256').update(bytes).digest('hex'),data:bytes.subarray(0,12288).toString('base64')}));
      events.push('partial');return;
     }
     reply('result',{status:'observed',view:randomUUID()});
    }
   });
   setImmediate(()=>device.send(JSON.stringify({v:2,window:'Editor',marker,maxAccess:'control'})));
   return wire;
  }});
 // Model the actual Registry channel teardown separately from task storage.
 const sessions=new ToolSessions();
 sessions.open(ctx.url,{...task,current:async()=>true,mode:'control',target:async()=>undefined,dispose:ctx.dispose});
 onTestFinished(()=>sessions.close());
 const inspect=(image=false)=>desktopRequest(ctx,'inspect',{window:'Editor',requestControl:true,image});
 const pending=()=>desktop.pending(task.scope,task.task);
 const accept=async()=>{
  await expect.poll(()=>pending(),{timeout:3000}).toBeTruthy();
  const request=pending()!;
  await desktop.handle(task.scope,{action:'connect',conversationId:task.task,requestId:request.id,
   ...request.auto,access:'control',confirmed:true},async()=>true);
 };
 return {root,task,events,inspect,pending,accept,disconnect:()=>disconnect(),desktop,
  save:(base:string)=>desktopRequest(ctx,'run',{base,steps:[{op:'menu',value:'save'}]}),
  dispose:()=>sessions.withdraw(task.scope,task.task),
  withdraw:(scope=task.scope)=>host.withdrawToolRegistry(scope,task.task)};
}

it('does not authorize rollback after a lost management release response even with a device stop receipt',async()=>{
 const f=await setup(true);
 const first=f.inspect();
 await f.accept();
 expect((await first).access).toBe('control');
 expect(await f.withdraw()).toMatchObject({confirmed:false});
 expect(f.events).toEqual(['prepare','stop','release']);
});

const sha=(bytes:Buffer)=>createHash('sha256').update(bytes).digest('hex');
async function previous(f:Awaited<ReturnType<typeof setup>>){
 const folder=join(f.root,'previous');
 await mkdir(folder);
 const archive=join('packages','desktop-runner','coffee-032.zip');
 const known='5bc54dc2b0a89bc2c84c74531239475028b8eb7d04fd049318ce8273c29258a9';
 expect(sha(await readFile(archive))).toBe(known);
 execFileSync('tar.exe',['-xf',archive,'-C',folder]);
 const {pair,serve}=createRequire(import.meta.url)(join(folder,'connection.mjs'));
 const {scope,task}=f.task;
 const ticket=await f.desktop.handle(scope,{action:'pair'}) as any;
 const endpoint=(bridge:DesktopBridge)=>'wss://127.0.0.1:'+bridge.port;
 const old=await pair({url:endpoint(f.desktop),fingerprint:ticket.fingerprint,name:'Fixture'},ticket.code);
 const profile=async()=>sha(await readFile(join(f.root,'devices.json')));
 const original=await profile();
 return async(confirmed:boolean)=>{
  expect(await profile()).toBe(original);
  expect(sha(await readFile(archive))).toBe(known);
  if(!confirmed)return;
  await f.desktop.close();
  const legacy=new DesktopBridge({root:f.root,bind:'127.0.0.1',port:0});
  await legacy.start();
  const calls:string[]=[];
  const sharing=serve({...old,url:endpoint(legacy)},{
   maxAccess:'view',grant:(_id:string,access:string)=>access==='view',stop:()=>calls.push('stop'),
   call:async(_grant:string,_id:string,tool:string)=>{
    calls.push(tool);return {status:'observed',view:randomUUID(),controls:[{id:'single-window'}]};
   }
  },'Single window',()=>{},folder);
  try{
   const list=async()=>await legacy.handle(scope,{action:'list',conversationId:task}) as any;
   await expect.poll(async()=>(await list()).devices[0]?.online,{timeout:3000}).toBe(true);
   const state=await list();
   expect(state.active).toBeNull();
   expect(state.devices[0].id).toBe(old.id);
   const ctx=legacy.openAgent({...f.task,engine:'codex',current:async()=>true})!;
   ctx.reportToolsReady(true);
   expect((await desktopRequest(ctx,'run',{base:'stale',steps:[{op:'invoke',ref:'save'}]})).status).toBe('refused');
   const observation=desktopRequest(ctx,'inspect',{});
   await expect.poll(()=>legacy.pending(scope,task),{timeout:3000}).toBeTruthy();
   const grant=await legacy.handle(scope,{action:'connect',conversationId:task,device:old.id,epoch:state.devices[0].epoch,
    requestId:legacy.pending(scope,task)!.id,access:'view'},async()=>true) as any;
   expect(await observation).toMatchObject({access:'view',status:'observed',controls:[{id:'single-window'}]});
   expect(await legacy.handle(scope,{action:'stop',conversationId:task,grant:grant.id})).toMatchObject({confirmed:true});
   expect(calls).toEqual(['inspect','stop']);
   expect(await profile()).toBe(original);
  }finally{sharing.close();await legacy.close();}
 };
}

it.runIf(process.platform==='win32').each(['idle','pending','image','disconnect','saved'])(
 'withdraws a managed registry in %s and preserves the paired legacy WSS client and original receipt',async state=>{
 const f=await setup();
 const restore=await previous(f);
 const first=f.inspect();
 let pending:Promise<any>|undefined;
 if(state==='pending'){
  await expect.poll(()=>f.pending(),{timeout:3000}).toBeTruthy();
  pending=first;
 }else{
  await f.accept();
  const view=await first;
  expect(view.access).toBe('control');
  if(state==='image')pending=f.inspect(true);
  if(state==='saved')pending=f.save(view.view);
  if(pending)await expect.poll(()=>f.events.at(-1),{timeout:3000}).toBe(state==='image'?'partial':'saved');
  if(state==='disconnect')f.disconnect();
 }
 const result=await f.withdraw();
 expect(result).toEqual({confirmed:state!=='disconnect',unknown:state==='saved'});
 expect(f.pending()).toBeUndefined();
 const response=await pending;
 if(response)expect(response.image).toBeUndefined();
 expect((await f.save('stale')).status).toBe('refused');
 expect(f.events.filter(e=>e==='saved')).toHaveLength(state==='saved'?1:0);
 expect(f.events.filter(e=>e==='release')).toHaveLength(result.confirmed?1:0);
 await restore(result.confirmed);
 if(state==='saved'){
  const operations=new DesktopOperations(f.root);
  expect(await operations.last(f.task)).toMatchObject({id:response.id,status:'effect_unknown'});
  expect((await operations.reserve({...f.task,generation:'new'},randomUUID(),randomUUID(),'new',
   {base:'new',steps:[{op:'menu',value:'save'}]})).reason).toBe('effect_unknown');
 }
});

it.runIf(process.platform==='win32'&&!!process.env.COFFEE_ACCEPTANCE_PWSH)(
 'keeps isolated command and file round trips independent of GUI availability with pwsh only',async()=>{
 const {ToolSessions}=await import('../src/host/tool-registry/service.js');
 const {once}=await import('node:events');
 const {createServer}=await import('node:http');
 const {writeFile,copyFile}=await import('node:fs/promises');
 const {relative}=await import('node:path');
 const root=await mkdtemp(join(tmpdir(),'rollback-transfer-'));
 const work=join(root,'work'),remote=join(root,'remote');
 await Promise.all([mkdir(work),mkdir(remote)]);
 const sessions=new ToolSessions();
 const server=createServer((req,res)=>void sessions.handle(req,res));
 server.listen(0,'127.0.0.1');await once(server,'listening');
 onTestFinished(async()=>{sessions.close();server.closeAllConnections();server.close();await rm(root,{recursive:true,force:true});});
 const command="Write-Output 'receipt'";
 let commands=0,launches=0;
 // Substitute only the transport. The real transfer checks run in isolated directories.
 const run=async(op:import('../src/host/runner-ssh.js').RunnerOperation)=>{
  const result={code:0,stdout:'',stderr:''};
  if(op.kind==='exec'){
   if(op.command===command)commands++;
   const script="$ErrorActionPreference='Stop'\n"+op.command;
   result.stdout=execFileSync(process.env.COFFEE_ACCEPTANCE_PWSH!,
    ['-NonInteractive','-NoProfile','-EncodedCommand',Buffer.from(script,'utf16le').toString('base64')],
    {cwd:remote,encoding:'utf8',env:{...process.env,LOCALAPPDATA:remote},timeout:8000});
  }else if(op.kind==='upload'||op.kind==='download'){
   if(relative(remote,op.remote).startsWith('..'))throw Error('outside fixture');
   if(op.kind==='upload')await copyFile(op.local,op.remote);
   else await copyFile(op.remote,op.local);
  }else throw Error('unexpected operation');
  return result;
 };
 const ctx=sessions.open('http://127.0.0.1:'+(server.address() as any).port+'/coffee-tools',{
  scope:'account',task:'task',generation:'one',mode:'control',workspace:work,current:async()=>true,
  target:async()=>({purpose:'testing',revision:'fixture',windows:true,valid:async()=>true,match:async()=>async()=>false,
   connectSsh:async()=>{launches++;throw Error('desktop_session_disconnected');},runner:{stateRoot:root,workdir:remote,run}})});
 const invoke=async(query:string,args:object)=>{
  const entry=(await desktopRequest(ctx,'search',{query})).matches[0];
  return desktopRequest(ctx,'call',{handle:entry.handle,arguments:args});
 };
 expect(await invoke('runner.exec',{command,environment:'windows'})).toMatchObject({status:'verified',code:0});
 const data=Buffer.from(randomUUID());
 await writeFile(join(work,'original.txt'),data);
 for(const [direction,local] of [['upload','original.txt'],['download','returned.txt']]){
  expect(await invoke('runner.transfer',{local,direction,remote:'sample.txt'})).toMatchObject({status:'verified',sha256:sha(data)});
 }
 expect(await readFile(join(work,'returned.txt'))).toEqual(data);
 expect([commands,launches]).toEqual([1,0]);
});


it.each(['return','save'])('rechecks an unresolved %s after the Registry closes its channel',async state=>{
 const f=await setup(state==='return');
 const first=f.inspect();
 await f.accept();
 const observed=await first;
 const saving=state==='save'?f.save(observed.view):undefined;
 if(saving)await expect.poll(()=>f.events.at(-1),{timeout:3000}).toBe('saved');
 const expected={confirmed:state!=='return',unknown:state==='save'};
 const initial=f.withdraw();
 f.dispose();
 expect(await initial).toEqual(expected);
 await saving;
 expect(f.desktop.live(f.task.scope,f.task.task)).toBe(false);
 expect(await f.withdraw()).toEqual(expected);
 expect(await f.withdraw('other')).toEqual({confirmed:true,unknown:false});
 expect(f.events.filter(e=>e==='release')).toHaveLength(1);
});

it.each(['return','save'])('preserves a lost %s when Registry disposal precedes the first withdrawal',async state=>{
 const f=await setup(state==='return');
 const first=f.inspect();
 await f.accept();
 const observed=await first;
 const saving=state==='save'?f.save(observed.view):undefined;
 if(saving)await expect.poll(()=>f.events.at(-1),{timeout:3000}).toBe('saved');
 f.dispose();
 await expect.poll(()=>f.events.includes('stop'),{timeout:3000}).toBe(true);
 await saving;
 expect(f.desktop.live(f.task.scope,f.task.task)).toBe(false);
 expect(await f.withdraw()).toEqual({confirmed:state!=='return',unknown:state==='save'});
 expect(await f.withdraw('other')).toEqual({confirmed:true,unknown:false});
 expect(f.events.filter(e=>e==='release')).toHaveLength(1);
});

it.each(['saved','unconfirmed-stop','stopped'])('checks a prior %s after restart before reopening any Agent channel',async state=>{
 const f=await setup();
 const first=f.inspect();
 await f.accept();
 const observed=await first;
 const saving=state==='saved'?f.save(observed.view):undefined;
 if(saving)await expect.poll(()=>f.events.at(-1),{timeout:3000}).toBe('saved');
 if(state==='unconfirmed-stop')f.disconnect();
 f.dispose();
 await saving;
 if(state!=='unconfirmed-stop')await expect.poll(()=>f.events.includes('release'),{timeout:3000}).toBe(true);
 await f.desktop.close();
 const replacement=new DesktopBridge({root:f.root,manual:false,ssh:'all',port:0,bind:'127.0.0.1'});
 try{
  await replacement.start();
  const other=await replacement.withdraw('other',f.task.task);
  expect(other.confirmed).toBe(true);
  expect(other.lastOperation).toBeUndefined();
  const result=await replacement.withdraw(f.task.scope,f.task.task);
  expect(result.confirmed).toBe(state!=='unconfirmed-stop');
  if(state==='saved')expect(result.lastOperation).toEqual({status:'effect_unknown'});
  else expect(result.lastOperation).toBeUndefined();
  expect(f.events.filter(event=>event==='saved')).toHaveLength(state==='saved'?1:0);
 }finally{await replacement.close();}
});
