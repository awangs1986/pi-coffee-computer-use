import {randomUUID} from 'node:crypto';
import {once} from 'node:events';
import {mkdtemp,rm} from 'node:fs/promises';
import {createServer} from 'node:http';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {PassThrough} from 'node:stream';
import type {Target} from '../packages/desktop-runner/agents.js';
import {DesktopBridge} from '../packages/desktop-runner/bridge.js';
import {DedicatedConsole} from '../packages/desktop-runner/dedicated.js';
import {SshWire} from '../packages/desktop-runner/ssh-wire.mjs';
import {desktopCapabilities} from '../src/host/tool-registry/desktop.js';
import {ToolSessions} from '../src/host/tool-registry/service.js';

export async function clientFixture(engine:'pi'|'codex'){
 const root=await mkdtemp(join(tmpdir(),'coffee-client-'));
 const task=randomUUID(),scope='test',generation='job',revision='b'.repeat(64),instance='a'.repeat(64);
 const logins:string[]=[],reads:string[]=[],writes:string[]=[],loads:string[]=[];
 const managed=new DedicatedConsole({task,scope,generation,revision,identity:'dedicated',expiresAt:Date.now()+120000},async ticket=>{
  logins.push('testing');
  return {instance,ticket:ticket.id,revoked:new AbortController().signal,current:async()=>true,release:async()=>{}};
 });
 const bridge=new DesktopBridge({root,bind:'127.0.0.1',port:0,manual:false,ssh:'registry',managed});
 await bridge.start();
 const sessions=new ToolSessions();
 const api=createServer((req,res)=>void sessions.handle(req,res));
 api.listen(0,'127.0.0.1');await once(api,'listening');
 const url='http://127.0.0.1:'+(api.address() as any).port+'/coffee-tools';
 let value='',offline=false;
 function device(purpose:Target['purpose']):Target{
  const marker=randomUUID(),editor=randomUUID();
  return {purpose,revision:purpose==='testing'?revision:'c'.repeat(64),windows:true,
   valid:async()=>!offline,match:async actual=>{if(actual!==marker)throw Error();return async()=>!offline;},
   connectSsh:async channel=>{
    if(purpose==='testing'&&channel.instance!==instance)throw Error('desktop_login_required');
    const input=new PassThrough(),output=new PassThrough();
    const wire=new SshWire(input,output,'device');
    wire.on('message',raw=>{
     const m=JSON.parse(raw);
     const send=(body:object)=>wire.send(JSON.stringify({...body,grant:m.grant,epoch:m.epoch}));
     if(m.type==='grant')send({type:'granted'});
     if(m.type==='stop')send({type:'stopped'});
     if(m.type==='call'){
      if(m.tool==='inspect'&&m.args.window==='Duplicate')return send({type:'result',id:m.id,
       result:{status:'refused',reason:'ambiguous_window',windows:[
        {id:randomUUID(),app:'Other',title:'Duplicate'},{id:editor,app:'Editor',title:'Duplicate'}
       ]}});
      if(m.tool==='inspect')reads.push(m.args.window==='Editor'||m.args.window===editor?purpose:'wrong-window');
      else writes.push(purpose);
      send({type:'result',id:m.id,result:{status:'observed',view:randomUUID(),controls:[{value}]}});
     }
    });
    const host=new SshWire(output,input,'host');
    setImmediate(()=>wire.send(JSON.stringify({v:2,window:'Editor',marker,maxAccess:'control'})));
    return host;
   }};
 }
 const devices={testing:device('testing'),sshme:device('sshme')};
 let selected=devices.testing;
 let pending=Promise.withResolvers<void>();
 async function confirm(){
  await pending.promise;
  const request=bridge.pending(scope,task)!;
  if(!request.auto||request.access!=='control')throw Error('Expected an explicit control request');
  await bridge.handle(scope,{action:'connect',conversationId:task,requestId:request.id,
   access:'control',confirmed:true,...request.auto},async()=>true);
  pending=Promise.withResolvers<void>();
 }
 function open(count=0){
  const ctx=bridge.openAgent({task,scope,generation,engine,registry:true,current:async()=>true,changed:ticket=>{
   if(ticket?.access==='control')pending.resolve();
   if(ticket?.access==='view'&&ticket.auto)void bridge.handle(scope,{action:'connect',conversationId:task,
    requestId:ticket.id,access:'view',...ticket.auto},async()=>true);
  }})!;
  ctx.reportToolsReady(true);
  const routes=desktopCapabilities('control',{open:async()=>ctx,status:()=>bridge.status(scope,task)});
  const placeholders=Array.from({length:count},(_,index)=>{
   const name='placeholder.'+index;
   return {definition:{...routes.capabilities[0].definition,entrypointId:name,name,aliases:[],tags:[],scopes:[index===99?'shared' as const:'work' as const]},
    load:async()=>{loads.push(name);throw Error('fixture module unavailable');}};
  });
  return sessions.open(url,{task,scope,generation,mode:'control',current:async()=>true,target:async()=>selected,
   extensions:[...routes.capabilities,...placeholders],dispose:routes.dispose});
 }
 function turn(purpose:keyof typeof devices,missing=false){
  value=randomUUID();offline=missing;selected=devices[purpose];
  sessions.begin(scope,task);
  bridge.select(scope,task,selected);
  return value;
 }
 async function close(){
  sessions.close();api.closeAllConnections();api.close();await bridge.close();
  await rm(root,{recursive:true,force:true,maxRetries:4});
 }
 return {task,root,open,turn,confirm,close,reads,writes,logins,loads};
}
