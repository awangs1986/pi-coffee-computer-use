import test from 'node:test';
import assert from 'node:assert/strict';
import {runBusiness} from '../examples/business.mjs';

test('the reference client checks its handshake, uses one background edit and reads the new value before stopping',async()=>{
 const sample=await runBusiness();
 assert.equal(sample.evidence,'synthetic');
 assert.equal(sample.handshake,true);
 assert.deepEqual(sample.events,['open','inspect','inspect','run','inspect','receipt','close']);
 assert.equal(sample.readback,'Reviewed ✓');
 assert.equal(sample.receipt,'verified');
 assert.equal(sample.resume,'inspect');
 assert.equal(sample.writes,1);
 assert.equal(sample.closed,true);
});
