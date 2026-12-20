import {randomUUID} from 'node:crypto';
import {caller} from './desktop-console-caller.js';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {PassThrough} from 'node:stream';
import {afterEach,expect,it,vi} from 'vitest';
import {configuredConsole} from '../packages/desktop-runner/console-broker.js';
import {listenConsole} from '../packages/desktop-runner/console-service.js';
import {SshWire} from '../packages/desktop-runner/ssh-wire.mjs';

const cleanup:Array<()=>void>=[];
afterEach(()=>{for(const fn of cleanup.splice(0))fn();vi.useRealTimers();});
const instance='a'.repeat(64);
const permit=()=>({scope:'test',task:'work',generation:'g1',revision:'b'.repeat(64),
 identity:'dedicated',expiresAt:Date.now()+60000});

async function setup({purpose='testing',authorize=()=>true,delay=0,policy=permit(),current=async()=>true,proof=instance,onPrepare}:
 {purpose?:'testing'|'sshme';authorize?:()=>boolean;delay?:number;policy?:ReturnType<typeof permit>;current?:()=>Promise<boolean>;proof?:string;onPrepare?:(signal:AbortSignal)=>Promise<void>}={}){
 const name='coffee-'+randomUUID();
 const socket=process.platform==='win32'?'\\\\.\\pipe\\'+name:join(tmpdir(),name);
 const id=randomUUID(),events:string[]=[];
 const server=await listenConsole(socket,{
  permit:policy,purpose,authorize,
  prepare:async(_ticket,signal)=>{
   events.push('prepare');
   if(onPrepare)await onPrepare(signal);
   if(delay)await new Promise(resolve=>setTimeout(resolve,delay));
   return {instance:proof,current,release:async()=>{
    events.push('release');
    if(delay)await new Promise(resolve=>setTimeout(resolve,delay));
   }};
  }
 });
 cleanup.push(()=>server.close());
 return {socket,events,policy,ticket:{...policy,id},ref:{id,instance}};
}

it('keeps a reservation across disconnected callers until the holder explicitly releases it',async()=>{
 const {socket,events,ticket,ref}=await setup();
 const owner=caller(socket),observer=caller(socket);
 expect(await owner('/prepare',ticket)).toEqual({...ref,state:'ready'});
 expect(await observer('/current',ref)).toEqual({...ref,state:'ready'});
 const output=new PassThrough();
 const wire=new SshWire(new PassThrough(),output,'host');
 wire.send(JSON.stringify({type:'call',tool:'inspect',id:randomUUID()}));
 expect(output.read()).toBeInstanceOf(Buffer);
 wire.terminate();
 wire.send(JSON.stringify({type:'call',tool:'run',id:randomUUID()}));
 expect(output.read()).toBeNull();
 expect(await observer('/current',ref)).toEqual({...ref,state:'ready'});
 expect(events).toEqual(['prepare']);
 expect(await owner('/release',ref)).toEqual({...ref,state:'released'});
 expect(await observer('/current',ref)).toEqual({...ref,state:'released'});
 expect(events).toEqual(['prepare','release']);
});

it('requires a verified local peer and the exact dedicated operator approval on every request',async()=>{
 let trusted=false;
 const {socket,events,ticket,ref}=await setup({authorize:()=>trusted});
 const post=caller(socket);
 const denied={id:'',instance:'',state:'denied'};
 expect(await post('/prepare',ticket)).toEqual(denied);
 trusted=true;
 for(const changed of [{id:'fake'},{scope:'other'},{task:'other'},{generation:'g2'},
  {revision:'c'.repeat(64)},{identity:'other'},{expiresAt:ticket.expiresAt+1},{expiresAt:Date.now()-1},
  {purpose:'testing'},{program:'sensitive-marker'}]){
  expect(await post('/prepare',{...ticket,...changed})).toEqual(denied);
 }
 const personal=await setup({purpose:'sshme'});
 expect(await caller(personal.socket)('/prepare',personal.ticket)).toEqual(denied);
 expect(personal.events).toEqual([]);
 expect(await post('/current',ref)).toEqual(denied);
 expect(events).toEqual([]);
 expect(await post('/prepare',ticket)).toEqual({...ref,state:'ready'});
 expect(await post('/prepare',{...ticket,task:'other'})).toEqual(denied);
 for(const path of ['/current','/release']){
  expect(await post(path,{...ref,id:randomUUID()})).toEqual(denied);
  expect(await post(path,{...ref,instance:'d'.repeat(64)})).toEqual(denied);
  expect(await post(path,{...ref,scope:'test'})).toEqual(denied);
 }
 expect(await post('/unknown',ref)).toEqual(denied);
 trusted=false;
 expect(await post('/current',ref)).toEqual(denied);
 expect(await post('/release',ref)).toEqual(denied);
 expect(events).toEqual(['prepare']);
});

it('coalesces simultaneous retries and never spends the same permit on another job',async()=>{
 const {socket,ticket,ref,events}=await setup({delay:50});
 const post=caller(socket);
 const duplicate=(path:string,body:object)=>Promise.all([post(path,body),post(path,body)]);
 const ready={...ref,state:'ready'},released={...ref,state:'released'};
 expect(await duplicate('/prepare',ticket)).toEqual([ready,ready]);
 expect(events).toEqual(['prepare']);
 expect((await post('/prepare',{...ticket,id:randomUUID()})).state).toBe('denied');
 expect(await duplicate('/release',ref)).toEqual([released,released]);
 expect(await post('/prepare',ticket)).toEqual(released);
 expect(events).toEqual(['prepare','release']);
});

it('limits operator approval to two hours and closes on the original deadline even without a client',async()=>{
 vi.useFakeTimers({toFake:['Date','setTimeout','clearTimeout']});
 const now=Date.now();
 for(const expiresAt of [now-1,now+7200001]){
  await expect(setup({policy:{...permit(),expiresAt}})).rejects.toThrow();
 }
 const {socket,ticket,ref,events}=await setup({policy:{...permit(),expiresAt:now+7200000}});
 const idle=await setup();
 expect((await caller(socket)('/prepare',ticket)).state).toBe('ready');
 await vi.advanceTimersByTimeAsync(7199999);
 expect((await caller(idle.socket)('/prepare',idle.ticket)).state).toBe('denied');
 expect(idle.events).toEqual([]);
 expect((await caller(socket)('/prepare',ticket)).state).toBe('ready');
 await vi.advanceTimersByTimeAsync(1);
 expect(events).toEqual(['prepare','release']);
 expect((await caller(socket)('/current',ref)).state).toBe('released');
 expect((await caller(socket)('/prepare',ticket)).state).toBe('denied');
});

it('never echoes an invalid display proof or revives a session after a failed check',async()=>{
 const invalid=await setup({proof:'sensitive-marker'.repeat(256)});
 const {state,instance:proof}=await caller(invalid.socket)('/prepare',invalid.ticket);
 expect([state,proof]).toEqual(['unknown','']);
 let healthy=true;
 const {socket,ticket,ref,events}=await setup({current:async()=>healthy});
 const post=caller(socket);
 expect((await post('/prepare',ticket)).state).toBe('ready');
 healthy=false;
 expect((await post('/current',ref)).state).toBe('unknown');
 healthy=true;
 expect((await post('/current',ref)).state).toBe('unknown');
 expect((await post('/prepare',ticket)).state).toBe('unknown');
 expect(await post('/release',ref)).toEqual({...ref,state:'released'});
 expect(events).toEqual(['prepare','release']);
});

it('keeps the legacy 30s total budget and releases on a stalled assistant handshake',async()=>{
 vi.useFakeTimers({toFake:['Date','setTimeout','clearTimeout','setInterval','clearInterval']});
 const {socket,policy,events}=await setup();
 const legacy=configuredConsole(JSON.stringify(policy),socket)!;
 const {scope,task,generation,revision}=policy;
 const who={scope,task,generation,current:async()=>true,engine:'codex' as const};
 const target={revision,purpose:'testing' as const,windows:true,valid:async()=>true,match:async()=>async()=>true};
 const opened=Promise.withResolvers<string|undefined>();
 const handshake=Promise.withResolvers<SshWire>();
 const result=legacy.recover(who,target,()=>true,async(_valid,proof)=>{
  opened.resolve(proof);
  return handshake.promise;
 });
 const timeout=expect(result).rejects.toThrow('desktop_session_unknown');
 expect(await opened.promise).toBe(instance);
 await vi.advanceTimersByTimeAsync(29999);
 expect(events).toEqual(['prepare']);
 await vi.advanceTimersByTimeAsync(1);
 await timeout;
 const late=new SshWire(new PassThrough(),new PassThrough(),'host');
 handshake.resolve(late);
 vi.useRealTimers();
 await expect.poll(()=>events).toEqual(['prepare','release']);
 expect(late.readyState).toBe(3);
});

it('stops preparing at the legacy 20s IPC deadline and retires a late display only once',async()=>{
 vi.useFakeTimers({toFake:['Date','setTimeout','clearTimeout']});
 const started=Promise.withResolvers<AbortSignal>(),late=Promise.withResolvers<void>();
 const {socket,events,ticket}=await setup({onPrepare:signal=>{started.resolve(signal);return late.promise;}});
 const post=caller(socket);
 const reply=post('/prepare',ticket);
 const signal=await started.promise;
 await vi.advanceTimersByTimeAsync(20000);
 late.resolve();
 expect(signal.aborted).toBe(true);
 expect((await reply).state).not.toBe('ready');
 expect((await post('/prepare',ticket)).state).not.toBe('ready');
 expect(events).toEqual(['prepare','release']);
});
