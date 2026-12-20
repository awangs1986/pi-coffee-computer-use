import {caller} from './desktop-console-caller.js';
import {randomUUID} from 'node:crypto';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {PassThrough} from 'node:stream';
import {afterEach,expect,it} from 'vitest';
import {configuredConsole} from '../packages/desktop-runner/console-broker.js';
import type {RdpState} from '../packages/desktop-runner/console-rdp.js';
import {listenConsole} from '../packages/desktop-runner/console-service.js';
import {SshWire} from '../packages/desktop-runner/ssh-wire.mjs';

const cleanup:Array<()=>void>=[];
afterEach(()=>{for(const fn of cleanup.splice(0).reverse())fn();});
const instance='a'.repeat(64);
const who={scope:'test',task:'work',generation:'g1',current:async()=>true,engine:'codex' as const};
const target={revision:'b'.repeat(64),purpose:'testing' as const,windows:true,valid:async()=>true,match:async()=>async()=>true};

type Policy='connect'|'enable-and-connect';
async function setup(states:RdpState[]=['enabled'],policy:Policy='connect',client:Policy=policy,fault=''){
 const {scope,task,generation}=who;
 const permit={scope,task,generation,revision:target.revision,identity:'dedicated',expiresAt:Date.now()+60000};
 const name='coffee-'+randomUUID();
 const socket=process.platform==='win32'?'\\\\.\\pipe\\'+name:join(tmpdir(),name);
 let authorized=true;
 const events:string[]=[];
 const server=await listenConsole(socket,{
  permit,purpose:'testing',authorize:()=>authorized,
  rdp:{
   policy,
   verify:async(_ticket,step)=>{events.push(step);if(fault==='revoke-'+step)authorized=false;return states.length>1?states.shift()!:states[0];},
   enable:async()=>{events.push('ssh-enable');if(fault==='enable')throw Error('sensitive-marker');return 'applied';}
  },
  prepare:async()=>{
   events.push('display');
   if(fault==='connect')throw Error('sensitive-marker');
   return {instance,current:async()=>true,release:async()=>{events.push('release');}};
  }
 });
 cleanup.push(()=>server.close());
 const managed=configuredConsole(JSON.stringify({...permit,rdp:client}),socket)!;
 const acquire=()=>managed.recover(who,target,()=>true,async(_valid,proof)=>{
  expect(proof).toBe(instance);
  const wire=new SshWire(new PassThrough(),new PassThrough(),'host');
  cleanup.push(()=>wire.terminate());
  return wire;
 });
 return {acquire,events,post:caller(socket),ticket:{...permit,id:randomUUID()}};
}

it('connects to an enabled service once after independent verification on both steps',async()=>{
 const {acquire,events}=await setup();
 const wire=await acquire();
 expect(events).toEqual(['probe','connect','display']);
 wire.terminate();
 await expect.poll(()=>events).toEqual(['probe','connect','display','release']);
});

it('uses only an approved SSH management adapter, rechecks the change and verifies again before connecting',async()=>{
 const {acquire,events}=await setup(['disabled','disabled','enabled','enabled'],'enable-and-connect');
 const wire=await acquire();
 expect(events).toEqual(['probe','enable','ssh-enable','probe','connect','display']);
 wire.terminate();
 await expect.poll(()=>events.at(-1)).toBe('release');
});

it.each([
 ['disabled','desktop_rdp_disabled'],['busy','desktop_busy'],['denied','desktop_rdp_denied'],
 ['unreachable','desktop_rdp_unavailable'],['unsupported','desktop_rdp_unavailable'],['authentication-failed','desktop_rdp_denied'],['unknown','desktop_rdp_unconfirmed']
] as const)('stops on %s without sending a management action',async(state,error)=>{
 const {acquire,events}=await setup([state],state==='disabled'?'connect':'enable-and-connect');
 await expect(acquire()).rejects.toThrow(error);
 expect(events).toEqual(['probe']);
});

it.each([
 ['service policy', ['disabled'], 'connect','desktop_rdp_denied',['probe']],
 ['new occupant',['disabled','busy'],'enable-and-connect','desktop_busy',['probe','enable']],
 ['lost authorization',['disabled','denied'],'enable-and-connect','desktop_rdp_denied',['probe','enable']],
 ['unchanged readback',['disabled'],'enable-and-connect','desktop_rdp_unconfirmed',['probe','enable','ssh-enable','probe']],
 ['rebound target',['enabled','denied'],'connect','desktop_rdp_denied',['probe','connect']]
] as const)('stops before connecting on %s',async(_reason,states,policy,error,expected)=>{
 const {acquire,events}=await setup([...states],policy,'enable-and-connect');
 await expect(acquire()).rejects.toThrow(error);
 expect(events).toEqual(expected);
});

it.each(['enable','connect'])('fences lost %s results and prevents direct, wrong-id and repeated actions',async step=>{
 const enabling=step==='enable';
 const {ticket,post,events}=await setup([enabling?'disabled':'enabled'],'enable-and-connect','enable-and-connect',step);
 const path='/rdp-'+step;
 expect((await post('/prepare',ticket)).state).toBe('denied');
 expect((await post(path,ticket)).state).toBe('denied');
 await post('/rdp-probe',ticket);
 expect((await post(path,{...ticket,id:randomUUID()})).state).toBe('denied');
 expect((await post(path,{...ticket,revision:'c'.repeat(64)})).state).toBe('denied');
 for(let i=0;i<2;i++)expect(await post(path,ticket)).toEqual({id:ticket.id,instance:'',state:'unknown'});
 expect((await post('/rdp-connect',ticket)).state).not.toBe('ready');
 expect(events).toEqual(['probe',step,enabling?'ssh-enable':'display']);
});

it.each(['enable','connect'])('checks the caller again after policy verification before %s',async step=>{
 const {ticket,post,events}=await setup([step==='enable'?'disabled':'enabled'],'enable-and-connect','enable-and-connect','revoke-'+step);
 await post('/rdp-probe',ticket);
 expect((await post('/rdp-'+step,ticket)).state).toBe('denied');
 expect(events).toEqual(['probe',step]);
});
