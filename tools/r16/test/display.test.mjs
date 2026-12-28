import test from 'node:test';
import assert from 'node:assert/strict';
import {createComputerUse} from '../provider/index.mjs';
import {fixture,binding} from '../examples/standalone.mjs';
async function start(state,policy={}){
 const f=fixture();
 const log=[];
 const display={...policy,
  probe:async()=>({...state}),
  async start({client}){
   log.push('rdp');
   Object.assign(state,{state:'active',client,locked:false});
   return {active:()=>true,close:async()=>{
    log.push('close');
    Object.assign(state,{state:'disconnected',locked:true,client:undefined});
   }};
  }};
 const p=createComputerUse({...f.options,extensions:{display}});
 const s=await p.open(binding());
 return {s,log,sent:f.sent,inspect:()=>s.inspect({window:'doc'})};
}
test('active desktop remains borrowed, with zero display starts and no attempt to reclaim after takeover',async()=>{
 const state={state:'active',instance:'test-login',client:'console'};
 const {inspect,s,log}=await start(state,{allowReconnect:true});
 assert.equal((await inspect()).status,'ok');
 state.state='taken-over';
 assert.equal((await inspect()).status,'refused');
 await s.close();
 assert.deepEqual(log,[]);
});
test('locked sessions require delegated recovery and return to the same protected login',async()=>{
 const state={state:'locked',instance:'test-login',locked:true};
 const denied=await start(state);
 assert.equal((await denied.inspect()).phase,'display');
 assert.deepEqual(denied.sent,[]);
 const {s,log,inspect}=await start(state,{allowReconnect:true});
 assert.equal((await inspect()).status,'ok');
 assert.equal((await s.close()).displayReturned,true);
 assert.deepEqual(log,['rdp','close']);
});
test('reconnection cannot imply authority to establish a new login',async()=>{
 const {inspect,log}=await start({state:'vacant'},{allowReconnect:true});
 assert.equal((await inspect()).reason,'desktop_login_required');
 assert.deepEqual(log,[]);
});
