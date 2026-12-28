import test from 'node:test';
import assert from 'node:assert/strict';
import {createComputerUse} from '../provider/index.mjs';
import {binding,fixture,hello} from '../examples/standalone.mjs';

const read=s=>s.inspect({window:'Review'});
const control=(s,window)=>s.inspect({window,requestControl:true});
const edit=(s,base,id='original')=>s.run({base,steps:[{op:'activate'}]},id);
async function acquire(s){
 const observed=await read(s);
 assert.equal(observed.status,'ok');
 const access=await control(s,observed.result.windowId);
 assert.equal(access.result.access,'control');
 return access.result;
}

test('R13 reconnect rejects a changed login, an authorized new login starts without the prior view',async t=>{
 const seat={state:'active',instance:'original',client:'console'};
 const starts=[],releases=[];
 const display={allowReconnect:true,allowLogin:true,probe:async()=>({...seat}),
  async start({client,newLogin}){
   starts.push(newLogin);
   Object.assign(seat,{state:'active',client,instance:'replacement',locked:false});
   return {active:()=>true,close:async()=>{
    releases.push(seat.instance);
    Object.assign(seat,{state:'disconnected',locked:true});
   }};
  }};
 const f=fixture(({name,args})=>{
  if(name==='open')return {...hello,instance:seat.instance};
  if(name==='inspect')return {status:'observed',windowId:'window-'+seat.instance,
   view:'view-'+seat.instance,access:args.requestControl?'control':'view',controls:[]};
 });
 const p=createComputerUse({...f.options,extensions:{display}});
 t.after(()=>p.shutdown());
 const original=await p.open(binding('control'));
 const old=await acquire(original);
 await original.close();
 Object.assign(seat,{state:'disconnected',locked:true});
 const reconnect=await p.open(binding('control'));
 const denied=await read(reconnect);
 assert.equal(denied.status,'refused');
 assert.equal(denied.phase,'display');
 assert.deepEqual(starts,[false]);
 assert.deepEqual(releases,['replacement']);
 assert.equal(f.sent.filter(m=>m.name==='open').length,1);
 assert.equal((await edit(reconnect,old.view)).result.dispatch,'not_sent');
 // A separate, explicitly vacant fixture has an independent login policy.
 const vacant=fixture(({name})=>{
  if(name==='open')return {...hello,instance:'new-login'};
  if(name==='inspect')return {status:'observed',windowId:'new-id',view:'new-view',access:'view',controls:[]};
 });
 Object.assign(seat,{state:'vacant',instance:undefined,client:undefined,locked:false});
 const login={...display,async start(request){
  const lease=await display.start(request);
  seat.instance='new-login';
  return lease;
 }};
 const next=createComputerUse({...vacant.options,extensions:{display:login}});
 t.after(()=>next.shutdown());
 const fresh=await next.open(binding('control'));
 assert.equal((await control(fresh,old.windowId)).reason,'inspect_first');
 assert.equal((await edit(fresh,old.view)).reason,'inspect_first');
 assert.deepEqual(vacant.sent,[]);
 const observed=await read(fresh);
 assert.equal(observed.status,'ok');
 assert.equal(observed.result.access,'view');
 assert.notEqual(observed.result.windowId,old.windowId);
 assert.equal((await fresh.status()).result.newLogin,true);
 assert.deepEqual(starts,[false,true]);
 assert.equal((await fresh.close()).displayReturned,true);
 assert.deepEqual(releases,['replacement','new-login']);
 assert.equal([...f.sent,...vacant.sent].filter(m=>m.name==='run').length,0);
});
