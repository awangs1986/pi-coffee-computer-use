import {expect,it,onTestFinished} from 'vitest';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {randomUUID} from 'node:crypto';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {PassThrough} from 'node:stream';
import {configuredConsole} from '../packages/desktop-runner/console-broker.js';
import {listenConsole} from '../packages/desktop-runner/console-service.js';
import {DesktopBridge} from '../packages/desktop-runner/bridge.js';
import {DesktopOperations} from '../packages/desktop-runner/operations.js';
import {SshWire} from '../packages/desktop-runner/ssh-wire.mjs';
import {desktopRequest} from '../src/host/desktop/client.js';
import {desktopCapabilities} from '../src/host/tool-registry/desktop.js';
import {ToolSessions} from '../src/host/tool-registry/service.js';
import {HcuTransport} from '../src/host/tool-registry/providers/hcu.js';

async function setup(firstUnavailable=false){
 const root=await mkdtemp(join(tmpdir(),'coffee-switch-'));
 const name='coffee-'+randomUUID();
 const socket=process.platform==='win32'?'\\\\.\\pipe\\'+name:join(tmpdir(),name);
 const task={scope:'account',task:'work',generation:'one'};
 const permit={...task,identity:'dedicated',revision:'b'.repeat(64),expiresAt:Date.now()+60000};
 const instance='a'.repeat(64),events:string[]=[];
 let healthy=true,unavailable=false,lost=false,drop=()=>{};
 const service=await listenConsole(socket,{permit,purpose:'testing',authorize:()=>true,
  prepare:async()=>{events.push('prepare');return {instance,current:async()=>healthy,release:async()=>{events.push('release');}};}});
 const managed=configuredConsole(JSON.stringify(permit),socket)!;
 const options={root,bind:'127.0.0.1',port:0,ssh:'all' as const,manual:false,operations:new DesktopOperations(root),managed};
 const primary=new DesktopBridge(options),backup=new HcuTransport(options);
 await Promise.all([primary.start(),backup.start()]);
 const marker=randomUUID(),sessions=new ToolSessions();
 const server=createServer((req,res)=>void sessions.handle(req,res));
 server.listen(0,'127.0.0.1');await once(server,'listening');
 onTestFinished(async()=>{
  sessions.close();server.closeAllConnections();server.close();
  await Promise.all([primary.close(),backup.close()]);service.close();
  await rm(root,{recursive:true,force:true});
 });
 const target={revision:permit.revision,purpose:'testing' as const,windows:true,valid:async()=>true,
  match:async(m:string)=>{expect(m).toBe(marker);return async()=>true;},
  connectSsh:async({provider,instance:expected}:{provider:string;instance?:string})=>{
   if(!expected)throw Error('desktop_login_required');
   if(expected!==instance)throw Error('desktop_session_unknown');
   events.push(provider+'.open');
   if(provider==='primary'&&firstUnavailable)throw Error('desktop_component_unavailable');
   const a=new PassThrough(),b=new PassThrough(),device=new SshWire(a,b,'device'),wire=new SshWire(b,a,'host');
   drop=()=>wire.terminate();
   device.on('message',data=>{
    const m=JSON.parse(data);
    const reply=(type:string,result?:object)=>device.send(JSON.stringify({epoch:m.epoch,grant:m.grant,id:m.id,type,result}));
    if(m.type==='grant'){events.push(provider+'.grant');reply('granted');}
    if(m.type==='stop'){events.push(provider+'.stop');reply('stopped');wire.terminate();}
    if(m.type==='call'){
     if(m.tool==='inspect'){
      events.push(provider+'.read.'+m.args.window);
      reply('result',{status:'observed',windowId:'pinned',view:randomUUID(),controls:[{id:provider+'-go'}]});
     }else{
      events.push(provider+'.click.'+m.args.steps[0].ref);
      if(lost)return wire.terminate();
      reply('result',{status:'verified',verifiedThrough:1});
     }
    }
   });
   setImmediate(()=>device.send(JSON.stringify({v:2,window:'Counter',maxAccess:'control',marker})));
   return wire;
  }};
 const access=(bridge:DesktopBridge)=>({
  status:async()=>bridge===primary&&unavailable?{state:'disabled'}:bridge.status(task.scope,task.task),
  retire:()=>bridge.retireForSwitch(task),
  open:async()=>{
   const ctx=bridge.openAgent({...task,engine:'codex',registry:true,current:async()=>true,changed:ticket=>{
    if(ticket?.auto)void bridge.handle(task.scope,{action:'connect',conversationId:task.task,requestId:ticket.id,
      access:ticket.access,confirmed:true,...ticket.auto},async()=>true);
   }})!;
   bridge.select(task.scope,task.task,target);
   return ctx;
  }});
 const route=desktopCapabilities('control',access(primary),access(backup));
 const url='http://127.0.0.1:'+(server.address() as any).port+'/coffee-tools';
 const ctx=sessions.open(url,{...task,mode:'control',target:async()=>target,current:async()=>true,
  extensions:route.capabilities,dispose:route.dispose});
 const invoke=async(name:string,args:object)=>{
  const handle=(await desktopRequest(ctx,'search',{query:'desktop.'+name})).matches[0].handle;
  return desktopRequest(ctx,'call',{handle,arguments:args});
 };
 return {events,primary,backup,task,inspect:(requestControl=true)=>invoke('inspect',{window:'Counter',requestControl}),
  drop:()=>drop(),loseReply:()=>{lost=true;},
  click:(view:any)=>invoke('run',{base:view.view,steps:[{op:'invoke',ref:view.controls[0].id}]}),
  fail:()=>{unavailable=true;},loseHealth:()=>{healthy=false;},
  next:()=>{sessions.begin(task.scope,task.task);unavailable=false;}};
}

it('hands one supervised reservation to HCU and back only after acknowledged stop and fresh observation',async()=>{
 const h=await setup();
 const first=await h.inspect();
 expect(first).toMatchObject({status:'observed',provider:'desktop-runner'});
 expect((await h.click(first)).status).toBe('verified');
 h.fail();
 const fresh=await h.inspect();
 expect(fresh).toMatchObject({status:'observed',provider:'hcu',windowId:'pinned'});
 expect((await h.click(first)).status).toBe('refused');
 expect((await h.click(fresh)).status).toBe('verified');
 h.next();
 expect(await h.inspect()).toMatchObject({provider:'desktop-runner',status:'observed'});
 expect(h.events).toEqual(['prepare','primary.open','primary.grant','primary.read.Counter','primary.click.primary-go',
  'primary.stop','hcu.open','hcu.grant','hcu.read.pinned','hcu.click.hcu-go','hcu.stop',
  'primary.open','primary.grant','primary.read.Counter']);
 expect(await h.primary.withdraw(h.task.scope,h.task.task)).toMatchObject({confirmed:true});
 await expect.poll(()=>h.events.at(-1),{timeout:2000}).toBe('release');
 expect(h.events.filter(e=>e==='release')).toHaveLength(1);
});

it('retains the authenticated reservation on a pre-dispatch primary component failure',async()=>{
 const h=await setup(true);
 expect(await h.inspect()).toMatchObject({status:'observed',provider:'hcu'});
 expect(h.events).toEqual(['prepare','primary.open','hcu.open','hcu.grant','hcu.read.Counter']);
 expect(await h.backup.withdraw(h.task.scope,h.task.task)).toMatchObject({confirmed:true});
 await expect.poll(()=>h.events.at(-1),{timeout:2000}).toBe('release');
});

it('rechecks a shared console after a short read channel loss and releases once on Web stop',async()=>{
 const h=await setup();
 const first=await h.inspect(false);
 expect(first).toMatchObject({status:'observed',access:'view'});
 h.drop();
 const second=await h.inspect(false);
 expect(second).toMatchObject({status:'observed',access:'view'});
 expect(second.view).not.toBe(first.view);
 expect(h.events.filter(e=>e==='prepare')).toHaveLength(1);
 expect(h.events).not.toContain('release');
 const active=(await h.primary.handle(h.task.scope,{action:'list',conversationId:h.task.task}) as any).active;
 expect(await h.primary.handle(h.task.scope,{action:'stop',conversationId:h.task.task,grant:active.id})).toMatchObject({confirmed:true});
 await expect.poll(()=>h.events.at(-1),{timeout:2000}).toBe('release');
});

it('never opens HCU on lost input acknowledgement, even if primary health fails afterwards',async()=>{
 const h=await setup();
 const first=await h.inspect();
 h.loseReply();
 expect(await h.click(first)).toMatchObject({status:'effect_unknown'});
 h.fail();
 expect((await h.inspect()).status).toBe('refused');
 expect(h.events.filter(e=>e.includes('.click.'))).toEqual(['primary.click.primary-go']);
 expect(h.events).not.toContain('hcu.open');
});

it('fails closed when the supervisor cannot re-attest the same login during handoff',async()=>{
 const h=await setup();
 const first=await h.inspect();
 h.fail();h.loseHealth();
 expect((await h.inspect()).status).toBe('refused');
 expect((await h.click(first)).status).toBe('refused');
 expect(h.events).not.toContain('hcu.open');
 expect(h.events.filter(e=>e.includes('.click.'))).toHaveLength(0);
});
