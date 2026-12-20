import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {Desktop} from '../desktop.mjs';

async function rig(t,mutate){
 const dir=await mkdtemp(join(tmpdir(),'coffee-receiver-'));
 const records=[];
 const driver={
  async scan(){
   const state={identity:'mock',provider:'windows',focused:true,commands:['type','key'],
    activity:{lastInput:10,foreground:'1'},controls:[
     {id:'send',role:'button',name:'Send',actions:['invoke']},
     {id:'receipt',role:'text',name:'Receipt',actions:[],value:records.includes('invoke')?'accepted':'pending'},
     {id:'flag',role:'checkbox',name:'Enable',actions:['set'],value:records.includes('set')},
     {id:'box',role:'edit',name:'Editor',actions:[],focused:true,value:'sample'}
   ]};
   return mutate(state,records)??state;
  },
  async act(step){records.push(step.op);},
  async command(step){records.push(step.op);return {effect:'queued'};}
 };
 const client=new Desktop({dir,identity:'mock',driver,maxAccess:'control'});
 client.grant('test','control');
 t.after(async()=>{client.stop();await rm(dir,{recursive:true,force:true});});
 const first=await client.call('test',randomUUID(),'inspect',{});
 assert.equal(first.status,'observed');
 return {records,run:steps=>client.call('test',randomUUID(),'run',{base:first.view,steps})};
}
const submit={op:'invoke',ref:'send'},flag={op:'set',ref:'flag',value:true};
for(const op of ['check','wait'])for(const field of ['name','role']){
 test(op+' cannot confirm an input using a replacement '+field+' under the same control id',async t=>{
  const f=await rig(t,(s,r)=>{if(r.length)s.controls[1][field]='different';});
  const result=await f.run([submit,{op,ref:'receipt',value:'accepted'},flag]);
  assert.deepEqual(f.records,['invoke']);
  assert.equal(result.status,'effect_unknown');
  assert.equal(result.verifiedThrough,0);
 });
}
test('a post-action readback must refer to the same named subject',async t=>{
 const f=await rig(t,(s,r)=>{if(r.length)s.controls[2].name='Other setting';});
 const result=await f.run([flag,submit]);
 assert.deepEqual(f.records,['set']);assert.equal(result.status,'effect_unknown');
});
test('a previously unknown ref in a later condition refuses the batch before input',async t=>{
 const f=await rig(t,()=>{});
 const result=await f.run([submit,{op:'check',ref:'never-observed',value:'ok'},flag]);
 assert.deepEqual(f.records,[]);assert.equal(result.status,'refused');
});
test('a command cannot select the first match when the receiver id is ambiguous',async t=>{
 let scans=0;
 const f=await rig(t,s=>{if(++scans>1)s.controls.push({...s.controls[3]});});
 const result=await f.run([{op:'key',ref:'box',key:'Enter'}]);
 assert.deepEqual(f.records,[]);assert.equal(result.status,'refused');
});
for(const field of ['lastInput','foreground']){
 test('a change to '+field+' after one verified step prevents further inputs',async t=>{
  const f=await rig(t,(s,r)=>{if(r.length)s.activity[field]=field==='lastInput'?11:'2';});
  const result=await f.run([flag,submit]);
  assert.deepEqual(f.records,['set']);assert.equal(result.reason,'control_lost');assert.equal(result.verifiedThrough,1);
 });
}
test('a new confirmation may still be found by its explicit semantic selector',async t=>{
 const f=await rig(t,(s,r)=>{if(!r.length)s.controls.splice(1,1);});
 const result=await f.run([submit,{op:'wait',find:{role:'text',name:'Receipt'},value:'accepted'},flag]);
 assert.deepEqual(f.records,['invoke','set']);assert.equal(result.status,'verified');
});
