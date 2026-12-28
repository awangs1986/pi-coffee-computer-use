import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createComputerUse} from '../provider/index.mjs';
import {binding,fixture} from '../examples/standalone.mjs';

test('a prior unconfirmed release blocks version replacement even after explicit close',async()=>{
 const f=fixture(m=>m.name==='close'?{confirmed:false}:undefined);
 const p=createComputerUse(f.options),s=await p.open(binding());
 await s.inspect({window:'doc'});
 assert.equal((await s.close()).confirmed,false);
 const result=await p.retire();
 assert.equal(result.ready,false);
 assert.equal(result.reason,'stop_unknown');
 await assert.rejects(p.open(binding()),/provider_retired/);
 assert.equal(f.sent.filter(m=>m.name==='close').length,1);
});
test('a healthy replacement drains the old stream then admits only a fresh observation',async()=>{
 const f=fixture();
 const p=createComputerUse(f.options),s=await p.open(binding());
 await s.inspect({window:'doc'});
 assert.equal((await p.retire()).ready,true);
 assert.equal((await s.inspect({window:'doc'})).status,'refused');
 const p2=createComputerUse(f.options),fresh=await p2.open(binding());
 assert.equal((await fresh.status()).result.state,'unverified');
 assert.equal((await fresh.inspect({window:'doc'})).status,'ok');
 assert.deepEqual(f.sent.map(m=>m.name),['open','inspect','close','open','inspect']);
 await p2.shutdown();
});
test('invalid protocol and premature EOF are isolated from the next healthy consumer',async()=>{
 for(const fault of ['garbage','eof']){
  const f=fixture((m,child)=>{
   if(m.name!=='open')return;
   if(fault==='garbage')child.stdout.write('noise\n');
   else child.stdout.end();
   return null;
  });
  const s=await createComputerUse(f.options).open(binding());
  const r=await s.inspect({window:'doc'});
  assert.equal(r.phase,'handshake');
  assert.equal(r.status,'refused');
  assert.equal((await s.close()).confirmed,false);
 }
});
