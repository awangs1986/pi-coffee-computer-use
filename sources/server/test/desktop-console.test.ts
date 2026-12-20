import {createServer} from 'node:http';
import {once} from 'node:events';
import {randomUUID} from 'node:crypto';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {PassThrough} from 'node:stream';
import {it,expect,afterEach} from 'vitest';
import {SshWire} from '../packages/desktop-runner/ssh-wire.mjs';
import {configuredConsole} from '../packages/desktop-runner/console-broker.js';
import {sshDesktopInvocation} from '../src/host/desktop/ssh-stream.js';

const cleanup:Array<()=>void>=[];
afterEach(()=>{for(const fn of cleanup.splice(0).reverse())fn();});
const instance='a'.repeat(64);
const who={scope:'test',task:'work',generation:'g1',current:async()=>true,engine:'codex' as const};
const target={revision:'b'.repeat(64),purpose:'testing' as const,windows:true,valid:async()=>true,match:async()=>async()=>true};
const policy=()=>({scope:who.scope,task:who.task,generation:who.generation,revision:target.revision,
 identity:'dedicated',expiresAt:Date.now()+60000});
async function setup(failure='',rdp?:string){
 const name='coffee-'+randomUUID();
 const socket=process.platform==='win32'?'\\\\.\\pipe\\'+name:join(tmpdir(),name);
 const history:string[]=[];
 let changed=false;
 const server=createServer((req,res)=>{
  let body='';
  req.on('data',d=>body+=d);
  req.on('end',()=>{
   const data=JSON.parse(body);
   history.push(req.url!);
   const reply={id:data.id,instance:changed?'c'.repeat(64):instance,state:req.url==='/release'?'released':'ready'};
   if(failure==='foreign')reply.id=randomUUID();
   if(failure==='unbound')reply.instance='';
   if(failure==='refused')reply.state='refused';
   if(req.url==='/rdp-probe')reply.state=history.length===1?failure:'enabled';
   if(failure==='stays-off'&&req.url==='/rdp-probe')reply.state='disabled';
   if(req.url==='/rdp-enable')reply.state='applied';
   if(req.url==='/rdp-connect'&&failure==='enabled-denied')reply.state='denied';
   if(req.url==='/rdp-probe'&&failure==='enabled-denied')reply.state='enabled';
   res.end(JSON.stringify(reply));
  });
 });
 server.listen(socket);await once(server,'listening');cleanup.push(()=>server.close());
 const managed=configuredConsole(JSON.stringify({...policy(),rdp}),socket)!;
 const acquire=()=>managed.recover(who,target,()=>true,async(_valid,proof)=>{
  expect(proof).toBe(instance);
  const wire=new SshWire(new PassThrough(),new PassThrough(),'host');
  cleanup.push(()=>wire.terminate());return wire;
 });
 return {acquire,history,managed,change:()=>{changed=true;}};
}
it('only accepts a fully scoped operator permit without command or endpoint fields',()=>{
 expect(configuredConsole(undefined)).toBeUndefined();
 for(const extra of [{scope:''},{task:''},{identity:''},{generation:''},{revision:'bad'},{program:'test'},{rdp:'auto'},{rdp:true},{expiresAt:Date.now()-1}]){
  expect(()=>configuredConsole(JSON.stringify({...policy(),...extra}))).toThrow();
 }
});
it('uses an actual local broker pipe to lease and recheck one console before and after transport',async()=>{
 const f=await setup();
 const wire=await f.acquire();
 expect(f.history).toEqual(['/prepare','/current','/current']);
 expect(f.managed.blocked(who,target,wire)).toBe(false);
 expect(f.managed.blocked({...who,task:'another'},target,wire)).toBe(true);
 wire.terminate();
 await expect.poll(()=>f.history.at(-1)).toBe('/release');
 await expect(f.acquire()).rejects.toThrow();
 expect(f.history.filter(op=>op==='/prepare')).toHaveLength(1);
});
it('retires an active connection if the supervised login changes',async()=>{
 const f=await setup();
 const wire=await f.acquire();
 f.change();
 await expect.poll(()=>wire.readyState,{timeout:5000}).toBe(3);
 await expect.poll(()=>f.history.at(-1)).toBe('/release');
 expect(f.history.filter(op=>op==='/release')).toHaveLength(1);
});
it.each(['unbound','foreign','refused'])('refuses %s reservation without opening or releasing someone else’s session',async kind=>{
 const f=await setup(kind);
 await expect(f.acquire()).rejects.toThrow();
 expect(f.history).toEqual(['/prepare']);
});
it('pins the Windows instance at startup without allowing an untrusted command suffix',()=>{
 const id=randomUUID();
 const row={id,name:'Testing',platform:'windows' as const,workdir:'',port:22,host:'test.invalid',username:'user'};
 const channel={id,slot:'c'.repeat(64),provider:'primary' as const,current:()=>true,instance};
 const {args}=sshDesktopInvocation(row,'hosts',channel,false);
 expect(Buffer.from(args.at(-1)!.match(/-EncodedCommand ([A-Za-z0-9+/=]+)/)![1],'base64').toString('utf16le')).toContain("-ExpectedInstance '"+instance+"'");
 expect(()=>sshDesktopInvocation(row,'hosts',{...channel,instance:"other'"},false)).toThrow();
});

it.each([
 ['enabled','connect',['/rdp-probe','/rdp-connect','/current','/current']],
 ['disabled','enable-and-connect',['/rdp-probe','/rdp-enable','/rdp-probe','/rdp-connect','/current','/current']]
] as const)('managed RDP %s verifies before connecting once',async(state,policy,expected)=>{
 const f=await setup(state,policy);
 const wire=await f.acquire();
 expect(f.history).toEqual(expected);
 wire.terminate();
 await expect.poll(()=>f.history.at(-1)).toBe('/release');
});
it.each([
 ['disabled','connect','desktop_rdp_disabled',1],
 ['stays-off','enable-and-connect','desktop_rdp_unconfirmed',3],
 ['enabled-denied','enable-and-connect','desktop_rdp_denied',2],
 ['busy','enable-and-connect','desktop_busy',1],
 ['foreign','enable-and-connect','desktop_session_unknown',1],
 ['unreachable','enable-and-connect','desktop_rdp_unavailable',1]
] as const)('managed RDP stops on %s without retrying or silently enabling',async(state,policy,error,count)=>{
 const f=await setup(state,policy);
 await expect(f.acquire()).rejects.toThrow(error);
 await expect(f.acquire()).rejects.toThrow();
 expect(f.history).toHaveLength(count);
 if(state!=='stays-off')expect(f.history).not.toContain('/rdp-enable');
 // An explicit refusal must allow a fresh probe after manual sign-in.
 expect(f.managed.blocked(who,target)).toBe(['stays-off','foreign','busy'].includes(state));
});
