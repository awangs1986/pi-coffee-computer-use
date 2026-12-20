import {randomUUID} from 'node:crypto';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {afterEach,it,expect,vi} from 'vitest';
import {listenConsole,type ConsoleDisplay,type ConsoleServiceOptions} from '../packages/desktop-runner/console-service.js';
import {caller} from './desktop-console-caller.js';

const cleanup:Array<()=>Promise<void>>=[];
afterEach(async()=>{vi.useRealTimers();for(const close of cleanup.splice(0).reverse())await close();});
async function fixture(){
 const dir=await mkdtemp(join(tmpdir(),'console-'));
 cleanup.push(()=>rm(dir,{recursive:true,force:true}));
 const permit={scope:'test',task:'one',generation:'g1',identity:'sensitive-marker',
  revision:'b'.repeat(64),expiresAt:Date.now()+60000};
 const id=randomUUID(),instance='a'.repeat(64),events:string[]=[];
 const display:ConsoleDisplay={instance,ownership:'borrowed',current:async()=>true,
  release:async action=>{events.push('release-'+action);}};
 const options:ConsoleServiceOptions={
  permit,purpose:'testing',authorize:()=>true,
  prepare:async()=>{events.push('prepare');return display;},
  recovery:{file:join(dir,'console.sqlite'),lookup:async ticket=>{
   events.push(ticket.id===id?'lookup':'wrong-id');return display;
  }}
 };
 async function start(task=permit.task){
  const name='coffee-'+randomUUID();
  const socket=process.platform==='win32'?'\\\\.\\pipe\\'+name:join(dir,name);
  const server=await listenConsole(socket,{...options,permit:{...permit,task}});
  cleanup.push(()=>new Promise<void>(resolve=>server.close(()=>resolve())));
  return caller(socket);
 }
 return {start,options,events,display,ticket:{...permit,id},ref:{id,instance}};
}

it('recovers only the original job and prevents a stale service or new task from acquiring the desktop',async()=>{
 const {start,events,ticket,ref}=await fixture();
 const old=await start();
 expect((await old('/prepare',ticket)).state).toBe('ready');
 const next=await start();
 expect(await next('/current',ref)).toEqual({...ref,state:'ready'});
 expect((await old('/current',ref)).state).not.toBe('ready');
 expect((await old('/release',ref)).state).not.toBe('released');
 const other=await start('two');
 expect((await other('/prepare',{...ticket,task:'two',id:randomUUID()})).state).toBe('busy');
 expect((await next('/release',ref)).state).toBe('released');
 const restarted=await start();
 expect((await restarted('/prepare',ticket)).state).toBe('released');
 expect((await restarted('/release',ref)).state).toBe('released');
 expect(events).toEqual(['prepare','lookup','release-reservation']);
});

it.each(['opening','releasing'])('keeps lost %s results isolated through restarts until the provider confirms disposal',async phase=>{
 const {start,events,options,ticket,ref,display}=await fixture();
 if(phase==='opening'){
  options.prepare=async()=>{events.push('prepare');throw Error('sensitive-marker');};
  options.recovery!.lookup=async()=>{events.push('lookup');return 'unknown';};
 }else display.release=async()=>{events.push('release');throw Error('sensitive-marker');};
 const first=await start();
 await first('/prepare',ticket);
 if(phase==='releasing')expect((await first('/release',ref)).state).toBe('unknown');
 const next=await start();
 expect((await next('/prepare',ticket)).state).toBe('unknown');
 expect((await next('/release',ref)).state).toBe('unknown');
 const other=await start('other');
 expect((await other('/prepare',{...ticket,id:randomUUID(),task:'other'})).state).toBe('busy');
 options.recovery!.lookup=async()=>{events.push('disposed');return 'released';};
 const confirmed=await start();
 expect((await confirmed('/prepare',ticket)).state).toBe('released');
 expect(events).toEqual(phase==='opening'?['prepare','lookup','disposed']:['prepare','release','lookup','disposed']);
});

it.each([
 ['borrowed',true,'reservation'],['created',true,'managed'],['created',false,null],['unknown',true,null]
] as const)('limits cleanup for %s with operator policy %s',async(ownership,approved,expected)=>{
 const {start,events,options,ticket,ref,display}=await fixture();
 display.ownership=ownership;
 options.releaseCreated=approved;
 const post=await start();
 const {state}=await post('/prepare',ticket);
 if(ownership==='unknown')expect(state).toBe('unknown');
 expect((await post('/release',ref)).state).toBe(expected?'released':'unknown');
 expect(events).toEqual(expected?['prepare','release-'+expected]:['prepare']);
});

it.each(['heartbeat','revoke','expiry'])('fences late responses on %s and reports only aggregate operator metrics',async mode=>{
 vi.useFakeTimers({toFake:['Date','setTimeout','clearTimeout']});
 const {start,options,display,events,ticket,ref}=await fixture();
 const revoke=new AbortController(),reports:any[]=[];
 options.revoked=revoke.signal;
 options.heartbeatMs=mode==='expiry'?undefined:3000;
 options.report=summary=>reports.push(summary);
 const post=await start();
 expect((await post('/prepare',ticket)).state).toBe('ready');
 const started=Promise.withResolvers<void>(),late=Promise.withResolvers<boolean>();
 display.current=async()=>{started.resolve();return late.promise;};
 const reply=post('/current',ref);
 await started.promise;
 display.current=async()=>true;
 expect((await post('/current',ref)).state).toBe('ready');
 if(mode==='revoke')revoke.abort();
 await vi.advanceTimersByTimeAsync(mode==='expiry'?60000:3000);
 late.resolve(true);
 expect((await reply).state).toBe('released');
 expect((await post('/current',ref)).state).toBe('released');
 expect(events).toEqual(['prepare','release-reservation']);
 expect(reports.map(row=>row.event)).toContain(mode==='heartbeat'?'lost':mode==='expiry'?'expired':'stopped');
 const last=reports.at(-1);
 expect(last).toMatchObject({event:'released',durationMs:expect.any(Number),cpuMicros:expect.any(Number),
  memoryBytes:expect.any(Number),ipcBytes:expect.any(Number)});
 expect(last.ipcBytes).toBeGreaterThan(0);
 expect(JSON.stringify(reports)).not.toContain('sensitive-marker');
});

it('records an approved enable before dispatch and never reissues it after uncertain delivery',async()=>{
 const {options,events,start,ticket}=await fixture();
 options.rdp={policy:'enable-and-connect',verify:async()=>'disabled',
  enable:async()=>{events.push('enable');throw Error('lost reply');}};
 options.recovery!.lookup=async()=>{events.push('lookup');return 'unknown';};
 const first=await start();
 expect((await first('/rdp-probe',ticket)).state).toBe('disabled');
 expect((await first('/rdp-enable',ticket)).state).toBe('unknown');
 const next=await start();
 expect((await next('/rdp-probe',ticket)).state).toBe('unknown');
 expect((await next('/rdp-enable',ticket)).state).toBe('unknown');
 expect((await next('/rdp-connect',ticket)).state).toBe('unknown');
 expect(events).toEqual(['enable','lookup']);
});

it('can settle an expired original job after downtime without reopening it',async()=>{
 vi.useFakeTimers({toFake:['Date','setTimeout','clearTimeout']});
 const {start,events,ticket,ref}=await fixture();
 const first=await start();
 expect((await first('/prepare',ticket)).state).toBe('ready');
 vi.setSystemTime(ticket.expiresAt+1);
 const next=await start();
 expect((await next('/prepare',ticket)).state).toBe('denied');
 expect((await next('/current',ref)).state).toBe('released');
 expect(events).toEqual(['prepare','lookup','release-reservation']);
});

it('does not clear a failed health check or grant control on service replacement',async()=>{
 const {start,ticket,ref,display,events}=await fixture();
 const first=await start();
 expect((await first('/prepare',ticket)).state).toBe('ready');
 display.current=async()=>false;
 expect((await first('/current',ref)).state).toBe('unknown');
 display.current=async()=>true;
 const next=await start();
 expect((await next('/current',ref)).state).toBe('unknown');
 expect((await next('/release',ref)).state).toBe('released');
 expect(events).toEqual(['prepare','lookup','release-reservation']);
});
