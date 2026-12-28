import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createComputerUse} from '../provider/index.mjs';
import {fixture,binding} from '../examples/standalone.mjs';

async function consumer(t,extensions={},respond){
 const root=await mkdtemp(join(tmpdir(),'cu-diag-'));
 t.after(()=>rm(root,{recursive:true,force:true}));
 const {sent,options,control}=fixture(respond);
 const provider=createComputerUse({...options,root,extensions});
 t.after(()=>provider.shutdown());
 const session=await provider.open(binding('control'));
 return {provider,session,sent,control};
}

test('REPORT persists a redacted failure and appends notes without another device call',async t=>{
 const events=[];
 const {session,sent,provider}=await consumer(t,{onEvent:(_,event)=>events.push(event)});
 const result=await session.inspect({});
 assert.ok(result.result.eventId);
 const filter={eventId:result.result.eventId};
 const [event]=await session.events(filter);
 assert.equal(event.system.code,'window_required');
 assert.deepEqual(event.notes,[]);
 await session.report({...filter,cause:'possible stale selector',evidence:'password=secret'});
 const [after]=await session.events(filter);
 assert.deepEqual(after.system,event.system);
 assert.equal(after.notes[0].cause,'possible stale selector');
 assert.equal(after.notes[0].evidence,'[redacted]');
 assert.equal(events.length,2);
 for(const changed of [{task:'another'},{generation:2},{target:{revision:'other'}},{target:{domain:'another',revision:'local-v1'}}]){
  const other=await provider.open({...binding('control'),...changed});
  assert.deepEqual(await other.events(filter),[]);
  await assert.rejects(other.report({...filter,actual:'not observed'}),/report_not_found/);
 }
 assert.equal(sent.length,0);
});

test('business failure for an observed window leaves the original successful observation unchanged',async t=>{
 const {session,sent}=await consumer(t);
 const view=await session.inspect({window:'Doc'});
 const before=structuredClone(view);
 const filter={eventId:view.result.eventId};
 assert.ok(filter.eventId);
 assert.deepEqual(await session.events(),[]);
 await session.report({...filter,expected:'text visible',actual:'no controls'});
 const [event]=await session.events(filter);
 assert.equal(event.kind,'business');
 assert.equal(event.system.status,'ok');
 assert.deepEqual(view,before);
 assert.deepEqual(sent.map(m=>m.name),['open','inspect']);
});
