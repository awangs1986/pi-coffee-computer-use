import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createComputerUse} from '../provider/index.mjs';
import {fixture,binding} from '../examples/standalone.mjs';

test('independent caller can search locally and inspect one window without product configuration',async()=>{
 const f=fixture();
 const provider=createComputerUse(f.options);
 assert.deepEqual(provider.describe().tools.map(t=>t.name),['status','inspect','run']);
 const session=await provider.open(binding());
 assert.equal((await session.status()).result.state,'unverified');
 assert.equal((await session.inspect({})).reason,'window_required');
 for(const field of ['account','address','authorization','operationId','spec','mode']){
   assert.equal((await session.inspect({window:'doc',[field]:'foreign'})).status,'refused');
 }
 assert.deepEqual(f.sent,[]);
 assert.equal((await session.inspect({window:'doc'})).result.windowId,'w1');
 assert.equal((await session.run({base:'v1',steps:[{op:'activate'}]})).status,'refused');
 assert.equal((await session.close()).confirmed,true);
 assert.equal((await session.close()).confirmed,true);
 assert.deepEqual(f.sent.map(m=>m.name),['open','inspect','close']);
 assert.deepEqual(f.sent.map(m=>m.id),[1,2,3]);
});

test('malformed observation parameters never start the display or a remote stream',async t=>{
 const f=fixture(),probes=[];
 const p=createComputerUse({...f.options,async channel(request){
  probes.push('connected');
  return f.options.channel(request);
 },extensions:{display:{async probe(){
  probes.push('display');
  return {state:'active',instance:'test-login',client:'console'};
 }}}});
 t.after(()=>p.shutdown());
 const s=await p.open(binding());
 const region={x:0,y:0,width:1,height:1};
 for(const invalid of [{image:'false'},{image:null},{query:1},{query:null},{offset:-1},{offset:0.5},
  {window:'x'.repeat(513)},{region:null},{region:[]},{region:{...region,x:-1}},
  {region:{...region,y:32768}},{region:{...region,width:0}},{region:{...region,height:1.5}},
  {region:{...region,extra:0}},{region:{...region,width:1000,height:321}}]){
  const reply=await s.inspect({window:'Review',...invalid});
  assert.equal(reply.status,'refused');
  assert.equal(reply.result.dispatch,'not_sent');
 }
 assert.deepEqual(probes,[]);
 assert.deepEqual(f.sent,[]);
 const good=await s.inspect({window:'Review',image:true,region,offset:0,query:'text'});
 assert.equal(good.status,'ok');
 assert.ok(probes.includes('display')&&probes.includes('connected'));
});
