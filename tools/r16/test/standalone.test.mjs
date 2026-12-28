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
