import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createReports} from '../provider/reports.mjs';

const owner={scope:'private-account',task:'private-task',
  target:{purpose:'testing',alias:'private-alias',revision:'private-revision'}};

async function fixture(t){
  const {createInsights}=await import('../provider/insights.mjs');
  const root=await mkdtemp(join(tmpdir(),'coffee-insights-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  return {root,insights:createInsights(root),reports:createReports(root)};
}

test('repeated system errors are grouped by code and stage, never by Agent guesses or event text',async t=>{
  const {reports,insights}=await fixture(t);
  for(const [operationId,phase] of [['a','prepare'],['b','prepare'],['c','invoke']]){
    const {eventId}=await reports.record(owner,{name:'desktop.run',operationId},
      {status:'error',reason:'driver_error',phase});
    await reports.report(owner,{eventId,cause:'private diagnosis'});
  }
  await reports.record(owner,{name:'desktop.run',operationId:'d'},{status:'refused',reason:'view_only'});
  const result=await insights.summary(owner,await reports.list(owner));
  assert.deepEqual(result.errors,[
    {kind:'failure',code:'driver_error',phase:'prepare',count:2},
    {kind:'failure',code:'driver_error',phase:'invoke',count:1},
    {kind:'permission',code:'view_only',phase:'unknown',count:1}
  ]);
  assert.doesNotMatch(JSON.stringify(result),/private|desktop.run|eventId/);
});

function snapshot(availableMB,...workingSets){
  return {availableMB,pressure:'normal',counts:{running:workingSets.length,retained:0,unknown:0,exited:0},
    items:workingSets.map(mb=>({ref:'private-ref',label:'private window',status:'running',workingSetMB:mb}))};
}

test('a fresh Host sees only numerical trends for its own account and selected device',async t=>{
  const {root,insights}=await fixture(t);
  await insights.sample(owner,snapshot(500,400,250),'before_batch');
  await insights.sample(owner,snapshot(230,730),'pressure');
  await insights.sample(owner,{...snapshot(920),counts:{running:0,retained:0,unknown:0,exited:1}},'verify');
  const later={...owner,task:'private-second'};
  await insights.sample(later,snapshot(700,300),'finish');
  const {createInsights}=await import('../provider/insights.mjs');
  const reopened=createInsights(root);
  const {recentTasks}=await reopened.summary(later,[]);
  assert.equal(recentTasks.length,2);
  const [done,active]=recentTasks;
  assert.equal(done.current,false);
  assert.equal(done.first.workingSetMB,650);
  assert.equal(done.peakWorkingSetMB,730);
  assert.equal(done.lowestAvailableMB,230);
  assert.equal(done.last.stage,'verify');
  assert.equal(done.last.exited,1);
  assert.equal(done.last.running,0);
  assert.equal(done.last.workingSetMB,0);
  assert.equal(active.current,true);
  assert.equal(active.last.running,1);
  assert.doesNotMatch(JSON.stringify(recentTasks),/private|ref|label/);
  for(const changed of [{scope:'another'},{target:{...owner.target,revision:'another'}},
      {target:{...owner.target,purpose:'sshme'}},{target:{...owner.target,alias:'another'}}]){
    assert.deepEqual((await reopened.summary({...owner,...changed},[])).recentTasks,[]);
  }
});

test('32 most recently sampled tasks survive concurrent updates from multiple sessions',async t=>{
  const {insights,root}=await fixture(t);
  const {createInsights}=await import('../provider/insights.mjs');
  const other=createInsights(root);
  const task=i=>({...owner,task:'task-'+i});
  await Promise.all(Array.from({length:35},(_,i)=>(i%2?insights:other)
    .sample(task(i),snapshot(1000,i),'before_batch')));
  const {recentTasks}=await insights.summary(task(2));
  assert.equal(recentTasks.length,32);
  assert.equal(recentTasks[0].first.workingSetMB,3);
  assert.equal(recentTasks[31].first.workingSetMB,34);
  assert.ok(recentTasks.every(row=>!row.current));
});

test('a malformed sample cannot persist labels, free text or a bogus pressure reading',async t=>{
  const {insights}=await fixture(t);
  const good=snapshot(600,12);
  for(const corrupt of [
    {counts:{...good.counts,retained:'private'}},
    {availableMB:-1},
    {items:[{workingSetMB:'private'}]},
  ])await assert.rejects(insights.sample(owner,{...good,...corrupt},'verify'),/invalid_insight_sample/);
  await assert.rejects(insights.sample(owner,good,'private'),/invalid_insight_sample/);
  await assert.rejects(insights.summary({...owner,scope:''}),/invalid_insight_binding/);
  const result=await insights.summary(owner,[{kind:'private',system:{phase:'private note',code:'private note'}}]);
  assert.equal(result.recentTasks.length,0);
  assert.doesNotMatch(JSON.stringify(result),/private/);
});

test('a redundant empty close check does not erase the verified exit or invent a zero-memory task',async t=>{
  const {insights}=await fixture(t);
  const exited={...snapshot(600),counts:{running:0,retained:0,unknown:0,exited:1}};
  await insights.sample(owner,exited,'verify');
  await insights.sample(owner,snapshot(undefined),'finish');
  await insights.sample({...owner,task:'empty'},snapshot(undefined),'before_batch');
  const {recentTasks}=await insights.summary(owner);
  assert.equal(recentTasks.length,1);
  assert.equal(recentTasks[0].last.exited,1);
});
