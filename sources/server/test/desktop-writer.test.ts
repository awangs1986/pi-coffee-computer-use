import {afterEach,expect,it,vi} from 'vitest';
import {mkdtemp,rm} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {PassThrough} from 'node:stream';
import {DesktopBridge} from '../packages/desktop-runner/bridge.js';
import {DesktopOperations} from '../packages/desktop-runner/operations.js';
import {SshWire} from '../packages/desktop-runner/ssh-wire.mjs';
import {desktopRequest} from '../src/host/desktop/client.js';

const clean:Array<()=>Promise<void>>=[];
afterEach(async()=>{vi.useRealTimers();for(const fn of clean.splice(0).reverse())await fn();});
async function setup(){
 const root=await mkdtemp(join(tmpdir(),'writers-'));
 clean.push(()=>rm(root,{recursive:true,force:true}));
 const operations=new DesktopOperations(root);
 const desktop=randomUUID(),inputs:string[]=[];
 async function client(scope:string,provider?:'hcu',task=scope+'-private',restart=false){
  const purpose=provider?'sshme' as const:'testing' as const;
  const bridge=new DesktopBridge({root,manual:false,ssh:'all',provider,operations:restart?new DesktopOperations(root):operations,bind:'127.0.0.1',port:0});
  await bridge.start();
  clean.push(()=>bridge.close());
  const pushes:ReturnType<typeof bridge.route>[]=[];
  const ctx=bridge.openAgent({scope,task,changed:()=>pushes.push(bridge.route(scope,task)),registry:true,engine:'codex',generation:'g-'+scope,current:async()=>true})!;
  ctx.reportToolsReady(true);
  let allowed=true,ack:boolean|undefined=true,reads=0,stopDevice=()=>{};
  const marker=randomUUID();
  let withhold=false;
  const target={purpose,revision:randomUUID(),windows:true,launch:async()=>undefined,valid:async()=>true,
   match:async(token:string)=>{
    expect(token).toBe(marker);
    return Object.assign(async()=>allowed,{desktop});
   },connectSsh:async()=>{
    const a=new PassThrough(),b=new PassThrough(),wire=new SshWire(b,a,'host'),device=new SshWire(a,b,'device');
    device.on('message',raw=>{
     const m=JSON.parse(raw);
     const reply=(type:string,result?:object)=>device.send(JSON.stringify({epoch:m.epoch,grant:m.grant,id:m.id,type,result}));
     if(m.type==='grant'){stopDevice=()=>reply('stopped');reply('granted');}
     if(m.type==='stop'){if(ack)reply('stopped');else if(ack===false)wire.terminate();}
     if(m.type==='call'){
      if(m.tool==='run'){inputs.push(scope);if(withhold)return;}else reads++;
      reply('result',m.tool==='run'?{status:'verified'}:{status:'observed',view:randomUUID()});
     }
    });
    setImmediate(()=>device.send(JSON.stringify({v:2,window:'fixture',marker,maxAccess:'control'})));
    return wire;
   }};
  bridge.select(scope,task,target);
  const inspect=(control=true)=>desktopRequest(ctx,'inspect',{window:'app',requestControl:control});
  const grant=async(control=true)=>{
   const start=Date.now();
   const observed=inspect(control);
   await expect.poll(()=>!!bridge.pending(scope,task)).toBe(true);
   const {auto,id,access,until}=bridge.pending(scope,task)!;
   if(control){
    expect(until).toBeGreaterThanOrEqual(start+60000);
    expect(until).toBeLessThanOrEqual(Date.now()+60000);
   }
   const result=await bridge.handle(scope,{action:'connect',conversationId:task,requestId:id,access,confirmed:true,...auto},async()=>true)
    .catch((e:Error)=>({error:e.message}));
   if('error' in result&&bridge.pending(scope,task))await bridge.handle(scope,{action:'decline',conversationId:task,requestId:id},async()=>true);
   return {...await observed,...result};
  };
  return {grant,inspect,pushes,holdInput:()=>{withhold=true;},holdStop:()=>{ack=undefined;pushes.length=0;},
   route:()=>bridge.route(scope,task),select:()=>bridge.select(scope,task,target),
   webStop:(grant:string)=>bridge.handle(scope,{action:'stop',conversationId:task,grant},async()=>true),
   emergency:()=>stopDevice(),reads:()=>reads,revoke:()=>{allowed=false;},loseStop:()=>{ack=false;},
   withdraw:()=>bridge.withdraw(scope,task),status:()=>bridge.status(scope,task),
   handoff:()=>bridge.retireForSwitch({scope,task,generation:'g-'+scope}),
   run:(base:string)=>desktopRequest(ctx,'run',{base,steps:[{op:'invoke',ref:'save'}]})};
 }
 return {client,inputs};
}

it('grants one physical desktop across two authenticated users, purposes, task generations and providers',async()=>{
 const {client,inputs}=await setup();
 const actors=await Promise.all([client('alpha'),client('beta','hcu')]);
 const results=await Promise.all(actors.map(a=>a.grant()));
 const winner=results.findIndex(r=>r.status==='observed');
 expect(results.filter(r=>r.status==='observed')).toHaveLength(1);
 expect(JSON.stringify(results[1-winner])).not.toContain('-private');
 const owner=actors[winner],other=actors[1-winner];
 const base=results[winner].view;
 expect((await other.run(base)).status).toBe('refused');
 expect((await owner.run(base)).status).toBe('verified');
 expect(await owner.withdraw()).toMatchObject({confirmed:true});
 expect((await owner.run(base)).status).toBe('refused');
 expect(inputs).toHaveLength(1);
});

it('separates observer departure from writer withdrawal and quarantines both providers after an unconfirmed stop',async()=>{
 const {client,inputs}=await setup();
 const owner=await client('owner'),observer=await client('viewer','hcu');
 const current=await owner.grant();
 expect(current.access).toBe('control');
 expect((await observer.grant(false)).access).toBe('view');
 expect(await observer.withdraw()).toMatchObject({confirmed:true});
 expect((await owner.run(current.view)).status).toBe('verified');
 owner.loseStop();
 expect(await owner.withdraw()).toMatchObject({confirmed:false});
 expect((await owner.status()).state).toBe('stop_unknown');
 const late=await client('other','hcu');
 expect((await late.grant(false)).reason).toBe('stop_unknown');
 expect(late.reads()).toBe(0);
 expect(inputs).toEqual(['owner']);
});

it.each(['device','web','expired','takeover'])('revokes control at %s before a new writer may act',async reason=>{
 const {client,inputs}=await setup();
 const first=await client('one');
 const seen=await first.grant();
 if(reason==='device')first.emergency();
 if(reason==='web')expect((await first.withdraw()).confirmed).toBe(true);
 if(reason==='takeover')first.revoke();
 if(reason==='expired'){
  expect(seen.expires-Date.now()).toBeLessThanOrEqual(15000);
  vi.useFakeTimers({toFake:['Date']});
  vi.setSystemTime(seen.expires);
 }
 await expect.poll(async()=>(await first.status()).state).not.toBe('control');
 expect((await first.run(seen.view)).status).toBe('refused');
 const next=await client('two','hcu');
 const fresh=await next.grant();
 expect(fresh.access).toBe('control');
 expect((await next.run(seen.view)).status).toBe('refused');
 expect((await next.run(fresh.view)).status).toBe('verified');
 expect(inputs).toEqual(['two']);
});


it('keeps a missing stop unresolved for that account and task beyond the socket watchdog on both providers',async()=>{
 vi.useFakeTimers({toFake:['Date','setInterval','clearInterval']});
 const {client,inputs}=await setup();
 const owner=await client('alpha');
 const fallback=await client('alpha','hcu');
 const other=await client('beta','hcu','alpha-private');
 expect((await owner.grant()).access).toBe('control');
 owner.loseStop();
 expect((await owner.withdraw()).confirmed).toBe(false);
 await vi.advanceTimersByTimeAsync(21_000);
 for(const channel of [owner,fallback]){
  expect((await channel.withdraw()).confirmed).toBe(false);
  expect((await channel.status()).state).toBe('stop_unknown');
  expect(await channel.handoff()).toBe(false);
 }
 const unrelated=await other.status();
 expect(unrelated.state).not.toBe('stop_unknown');
 expect(JSON.stringify(unrelated)).not.toContain('alpha-private');
 expect((await other.withdraw()).confirmed).toBe(true);
 expect(inputs).toHaveLength(0);
});

it('keeps another account off a physical desktop while the previous Host lacks a stop receipt',async()=>{
 const {client}=await setup();
 const first=await client('original');
 expect((await first.grant()).access).toBe('control');
 first.loseStop();
 expect((await first.withdraw()).confirmed).toBe(false);
 const replacement=await client('other','hcu','another-task',true);
 const result=await replacement.grant(false);
 expect(result.reason).toBe('stop_unknown');
 expect(JSON.stringify(result)).not.toContain('original');
 expect(replacement.reads()).toBe(0);
});

it.each(['ack','timeout','new-turn'])('publishes stop_unknown from the first Web push until a matching receipt (%s)',async mode=>{
 const {client}=await setup();
 const owner=await client('owner');
 const {id}=await owner.grant();
 owner.holdStop();
 const pending=owner.webStop(id);
 const unresolved={reason:'stop_unknown',state:'stop_unknown',access:'none'};
 expect(owner.pushes[0]).toMatchObject(unresolved);
 expect(owner.route()).toMatchObject(unresolved);
 expect(await owner.status()).toMatchObject(unresolved);
 if(mode==='new-turn')owner.select();
 const before=owner.pushes.length;
 if(mode!=='timeout')owner.emergency();
 expect(await pending).toMatchObject({confirmed:mode!=='timeout'});
 if(mode==='new-turn'){
  expect(owner.pushes).toHaveLength(before);
  expect(owner.route()?.reason).toBeUndefined();
 }else{
  const result=mode==='ack'?{reason:'desktop_stopped',access:'none'}:unresolved;
  expect(owner.pushes.at(-1)).toMatchObject(result);
  expect(owner.route()).toMatchObject(result);
  expect(await owner.status()).toMatchObject(result);
 }
});

it('returns the fenced route when status itself discovers a withdrawn grant',async()=>{
 const {client}=await setup();
 const owner=await client('owner');
 await owner.grant();
 owner.holdStop();
 owner.revoke();
 const status=await owner.status();
 owner.emergency();
 expect(status).toMatchObject({reason:'stop_unknown',state:'stop_unknown',access:'none',availability:{access:'none'}});
});

it('does not report a confirmed stop to an interrupted model request before device acknowledgment',async()=>{
 const {client,inputs}=await setup();
 const owner=await client('owner');
 const {view,id}=await owner.grant();
 owner.holdInput();
 const result=owner.run(view);
 await expect.poll(()=>inputs).toEqual(['owner']);
 owner.holdStop();
 const stop=owner.webStop(id);
 const interrupted=await result;
 owner.emergency();
 expect(await stop).toMatchObject({confirmed:true});
 expect(interrupted).toMatchObject({status:'effect_unknown',reason:'stop_unknown',access:'none'});
});
