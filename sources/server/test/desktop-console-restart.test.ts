import {randomUUID} from 'node:crypto';
import {once} from 'node:events';
import {mkdtemp,rm} from 'node:fs/promises';
import {createServer} from 'node:http';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {expect,it} from 'vitest';
import {configuredConsole} from '../packages/desktop-runner/console-broker.js';

const who={scope:'test',task:'work',generation:'g1',engine:'codex' as const,current:async()=>true};
const target={revision:'b'.repeat(64),purpose:'testing' as const,windows:true,valid:async()=>true,match:async()=>async()=>true};
const permit=()=>({scope:who.scope,task:who.task,generation:who.generation,revision:target.revision,
 identity:'dedicated',expiresAt:Date.now()+60000});
const path=(root:string)=>process.platform==='win32'?'\\\\.\\pipe\\coffee-'+randomUUID():join(root,'service.sock');

it.each(['prepare','rdp-enable'])('a replacement Host only looks up the original id after losing the %s reply',async lost=>{
 const requestRoot=await mkdtemp(join(tmpdir(),'host-restart-'));
 const socket=path(requestRoot);
 const requests:{path:string;id:string}[]=[];
 let opened=0;
 const server=createServer(async(req,res)=>{
  let data='';for await(const chunk of req)data+=chunk;
  const {id}=JSON.parse(data);
  requests.push({path:req.url!,id});
  if(req.url==='/'+lost){res.destroy();return;}
  res.end(JSON.stringify({id,instance:'',state:req.url==='/rdp-probe'?'disabled':'unknown'}));
 });
 server.listen(socket);await once(server,'listening');
 try{
  const approved={...permit(),rdp:lost==='rdp-enable'?'enable-and-connect':undefined};
  const client=()=>configuredConsole(JSON.stringify(approved),socket,{requestRoot})!;
  const open=async()=>{opened++;throw Error('no input');};
  await expect(client().recover(who,target,()=>true,open)).rejects.toThrow();
  const count=requests.length;
  const restarted=client();
  expect(restarted.blocked(who,target)).toBe(true);
  expect(await restarted.reconcile({...who,task:'other'})).toBe('unknown');
  expect(requests).toHaveLength(count);
  expect(await restarted.reconcile(who)).toBe('unknown');
  await expect(restarted.recover(who,target,()=>true,open)).rejects.toThrow();
  expect(await restarted.returned(who,'primary')).toBe(false);
  expect(requests.slice(count).map(r=>r.path)).toEqual(['/lookup','/lookup']);
  expect(new Set(requests.map(r=>r.id)).size).toBe(1);
  expect(opened).toBe(0);
 }finally{server.close();await rm(requestRoot,{recursive:true,force:true});}
});

it('reports a prior reservation to its owning Host status without refreshing it or inheriting input',async()=>{
 const {DesktopBridge}=await import('../packages/desktop-runner/bridge.js');
 const {listenConsole}=await import('../packages/desktop-runner/console-service.js');
 const {SshWire}=await import('../packages/desktop-runner/ssh-wire.mjs');
 const {PassThrough}=await import('node:stream');
 const root=await mkdtemp(join(tmpdir(),'host-status-'));
 const socket=path(root),policy=permit(),instance='e'.repeat(64);
 const events:string[]=[];
 const server=await listenConsole(socket,{permit:policy,purpose:'testing',authorize:()=>true,prepare:async()=>{
  events.push('prepare');
  return {instance,current:async()=>{events.push('current');return true;},release:async()=>{events.push('release');}};
 }});
 const create=()=>configuredConsole(JSON.stringify(policy),socket,{requestRoot:join(root,'requests')})!;
 const original=create(),racer=create();
 const wire=await original.recover(who,target,()=>true,async()=>new SshWire(new PassThrough(),new PassThrough(),'host'));
 const replacement=create();
 const bridge=new DesktopBridge({root,bind:'127.0.0.1',port:0,manual:false,ssh:'all',managed:replacement});
 try{
  await bridge.start();
  const previous=events.slice();
  await expect(racer.recover(who,target,()=>true,async()=>wire)).rejects.toThrow();
  const agent=bridge.openAgent(who)!;
  agent.reportToolsReady(true);
  bridge.select(who.scope,who.task,target);
  const status=()=>bridge.status(who.scope,who.task);
  expect(await status()).toMatchObject({reservation:'held',access:'none'});
  expect(JSON.stringify(await status())).not.toContain(instance);
  expect(replacement.blocked(who,target)).toBe(true);
  bridge.select(who.scope,who.task,{...target,purpose:'sshme'});
  expect(await status()).not.toHaveProperty('reservation');
  expect(events).toEqual(previous);
  bridge.select(who.scope,who.task,target);
  wire.terminate();
  await expect.poll(status,{timeout:2000}).toMatchObject({reservation:'released',access:'none'});
  expect(events).toEqual([...previous,'release']);
  expect(await replacement.returned(who,'primary')).toBe(true);
 }finally{wire.terminate();await bridge.close();server.close();await rm(root,{recursive:true,force:true});}
});

it('keeps the original release unknown through Host replacement without a second return request',async()=>{
 const {PassThrough}=await import('node:stream');
 const {SshWire}=await import('../packages/desktop-runner/ssh-wire.mjs');
 const requestRoot=await mkdtemp(join(tmpdir(),'lost-release-'));
 const socket=path(requestRoot),policy=permit();
 const paths:string[]=[],ids=new Set<string>();
 const server=createServer(async(req,res)=>{
  let body='';for await(const chunk of req)body+=chunk;
  const {id}=JSON.parse(body);
  ids.add(id);paths.push(req.url!);
  if(req.url==='/release'){res.destroy();return;}
  const state=req.url==='/lookup'?'unknown':'ready';
  res.end(JSON.stringify({id,state,instance:state==='ready'?'f'.repeat(64):''}));
 });
 server.listen(socket);await once(server,'listening');
 const create=()=>configuredConsole(JSON.stringify(policy),socket,{requestRoot})!;
 try{
  const first=create();
  await first.recover(who,target,()=>true,async()=>new SshWire(new PassThrough(),new PassThrough(),'host'));
  expect(await first.returned(who,'primary')).toBe(false);
  expect(await create().returned(who,'primary')).toBe(false);
  const {DesktopBridge}=await import('../packages/desktop-runner/bridge.js');
  const after=new DesktopBridge({root:requestRoot,bind:'127.0.0.1',port:0,manual:false,ssh:'all',managed:create()});
  try{
   await after.start();
   expect(await after.withdraw('other',who.task)).toMatchObject({confirmed:true});
   expect(await after.withdraw(who.scope,who.task)).toMatchObject({confirmed:false});
  }finally{await after.close();}
  expect(paths).toEqual(['/prepare','/current','/current','/release','/lookup','/lookup']);
  expect(ids.size).toBe(1);
 }finally{server.close();await rm(requestRoot,{recursive:true,force:true});}
});

it.each(['restart','same-process'])('a new task generation can only reconcile the old reservation during withdrawal (%s)',async mode=>{
 const {DesktopBridge}=await import('../packages/desktop-runner/bridge.js');
 const {SshWire}=await import('../packages/desktop-runner/ssh-wire.mjs');
 const {PassThrough}=await import('node:stream');
 const root=await mkdtemp(join(tmpdir(),'console-generation-'));
 const socket=path(root),policy=permit();
 const requests:{path:string;id:string;generation:string}[]=[];
 let evidence='held';
 const server=createServer(async(req,res)=>{
  let data='';for await(const chunk of req)data+=chunk;
  const {id,generation}=JSON.parse(data);
  requests.push({path:req.url!,id,generation});
  if(req.url==='/release'){res.destroy();return;}
  const lookup=req.url==='/lookup';
  res.end(JSON.stringify({id,instance:lookup?'':'e'.repeat(64),state:lookup?evidence:'ready'}));
 });
 server.listen(socket);await once(server,'listening');
 const create=()=>configuredConsole(JSON.stringify(policy),socket,{requestRoot:join(root,'requests')})!;
 const original=create();
 const wire=await original.recover(who,target,()=>true,async()=>new SshWire(new PassThrough(),new PassThrough(),'host'));
 const managed=mode==='restart'?create():original;
 const bridge=new DesktopBridge({root,bind:'127.0.0.1',port:0,manual:false,ssh:'all',managed});
 try{
  await bridge.start();
  const fresh={...who,generation:'g2',registry:true};
  bridge.openAgent(fresh)!.reportToolsReady(true);
  bridge.select(who.scope,who.task,target);
  expect(managed.blocked(fresh,target,wire)).toBe(true);
  expect(await bridge.status(who.scope,who.task)).not.toHaveProperty('reservation');
  const count=requests.length;
  await bridge.withdraw('other',who.task);
  await bridge.withdraw(who.scope,'other');
  expect(requests).toHaveLength(count);
  expect((await bridge.withdraw(who.scope,who.task)).confirmed).toBe(false);
  expect(wire.readyState).toBe(1);
  expect(requests.at(-1)).toEqual({path:'/lookup',id:requests[0].id,generation:who.generation});
  expect(await original.returned(who,'primary')).toBe(false);
  evidence='unknown';
  expect((await bridge.withdraw(who.scope,who.task)).confirmed).toBe(false);
  evidence='released';
  expect((await bridge.withdraw(who.scope,who.task)).confirmed).toBe(true);
  expect(requests.filter(e=>e.path==='/release')).toHaveLength(1);
  expect(requests.filter(e=>e.path==='/prepare')).toHaveLength(1);
  expect(requests.filter(e=>e.path==='/lookup')).toEqual(Array(3).fill({path:'/lookup',id:requests[0].id,generation:who.generation}));
 }finally{wire.terminate();await bridge.close();server.close();await rm(root,{recursive:true,force:true});}
});

const retained={login:'a'.repeat(64),instance:'c'.repeat(64)};
const managedWho={...who,registry:true};
it('records a pre-connect failure without leaving the managed desktop occupied across Host replacement',async()=>{
 const requestRoot=await mkdtemp(join(tmpdir(),'absent-broker-'));
 const socket=path(requestRoot),config=JSON.stringify({...permit(),retained,display:'managed'});
 const host=()=>configuredConsole(config,socket,{requestRoot})!;
 const client=host(),open=async()=>{throw Error('unexpected input');};
 const other={...who,task:'next'};
 try{
  await expect(client.recover(managedWho,target,()=>true,open,retained)).rejects.toThrow('desktop_rdp_unavailable');
  expect(client.blocked(other,target)).toBe(false);
  const restarted=host();
  expect(await restarted.reconcile(who)).toBe('released');
  expect(restarted.blocked(other,target)).toBe(false);
  expect(restarted.displayFor(managedWho,target)).toBeUndefined();
 }finally{await rm(requestRoot,{recursive:true,force:true});}
});
it.each(['wrong-id','dropped','malformed'])('keeps the managed reservation fenced after a %s display reply',async fault=>{
 const requestRoot=await mkdtemp(join(tmpdir(),'unconfirmed-display-'));
 const socket=path(requestRoot),config=JSON.stringify({...permit(),retained,display:'managed'});
 const calls:string[]=[];
 const server=createServer(async(req,res)=>{
  let raw='';for await(const chunk of req)raw+=chunk;
  const {id}=JSON.parse(raw);
  calls.push(req.url!);
  if(req.url==='/lookup'){res.end(JSON.stringify({id,instance:'',state:'unknown'}));return;}
  if(fault==='dropped'){res.destroy();return;}
  res.end(JSON.stringify({id:fault==='wrong-id'?randomUUID():id,instance:fault==='malformed'?retained.instance:'',
   state:'not_started',reason:'desktop_rdp_denied'}));
 });
 server.listen(socket);await once(server,'listening');
 const host=()=>configuredConsole(config,socket,{requestRoot})!;
 try{
  const client=host();
  await expect(client.recover(managedWho,target,()=>true,async()=>{throw Error();},retained)).rejects.toThrow('desktop_rdp_unconfirmed');
  expect(client.blocked({...who,task:'next'},target)).toBe(true);
  const restarted=host();
  expect(await restarted.reconcile(who)).toBe('unknown');
  expect(restarted.blocked(who,target)).toBe(true);
  expect(calls).toEqual(['/display','/lookup']);
 }finally{server.close();await rm(requestRoot,{recursive:true,force:true});}
});
