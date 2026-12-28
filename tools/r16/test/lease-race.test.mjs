import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createComputerUse} from '../provider/index.mjs';
import {fixture,binding} from '../examples/standalone.mjs';

async function setup(t){
 const root=await mkdtemp(join(tmpdir(),'cu-lease-'));
 const seat={state:'active',instance:'test-login',client:'console'};
 const f=fixture(({name})=>['run','reopen'].includes(name)?{status:'verified',dispatch:'sent'}:undefined);
 const hooks={};
 const p=createComputerUse({...f.options,root,extensions:{
  allowLaunch:true,display:{probe:async()=>({...seat})},
  saveTarget:async(_,id)=>hooks.lookup?.(id)
 }});
 t.after(async()=>{await p.shutdown();await rm(root,{recursive:true,force:true})});
 const s=await p.open(binding('control'));
 await s.inspect({window:'Doc'});
 const ctrl=await s.inspect({window:'w1',requestControl:true});
 return {s,seat,hooks,sent:f.sent,base:ctrl.result.view};
}

test('losing the borrowed display during document lookup refuses input before dispatch',async t=>{
 const {s,hooks,seat,base,sent}=await setup(t);
 hooks.lookup=async()=>{seat.state='taken-over'};
 const answer=await s.run({base,steps:[{op:'activate'}]},'pending');
 assert.equal(answer.status,'refused');
 assert.equal(answer.result.dispatch,'not_sent');
 assert.equal(sent.some(m=>m.name==='run'),false);
 assert.equal((await s.inspect({window:'w1',requestControl:true})).status,'refused');
});
