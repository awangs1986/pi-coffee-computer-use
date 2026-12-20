import test from 'node:test';
import assert from 'node:assert/strict';
import {InputArbiter} from '../arbiter.mjs';
import {OnDemand} from '../on-demand.mjs';
test('two providers share one writer and a stale grant stays fenced after stop',async()=>{
 const arbiter=new InputArbiter();
 const create=()=>new OnDemand({dir:'.',list:async()=>[],report:()=>{},arbiter});
 const main=create(),spare=create();
 assert.equal(main.grant('first','control'),true);
 assert.equal(spare.grant('second','control'),false);
 main.stop();
 assert.equal(spare.grant('second','control'),true);
 assert.equal((await main.call('first','late','run',{})).status,'refused');
 arbiter.stop();
 assert.equal((await spare.call('second','late','inspect',{})).status,'refused');
 assert.equal(main.grant('old','control'),false);
});
