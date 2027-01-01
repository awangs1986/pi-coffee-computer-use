import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {createComputerUse,createReports,freeRdpConnector} from '../../../crates/cu-provider/host/index.mjs';
import {createReports as createLegacyReports} from '../../r16/provider/reports.mjs';

const binary = process.env.CU_TEST_RUST_PROVIDER;
const binding = {scope:'fixture',task:'report-test',generation:1,mode:'view',
  target:{domain:'testing',revision:'test-153'}};
const release = {assistant:'0.17.0',driver:'0.84.1',profile:'read',protocol:1,buildId:'b'.repeat(64)};

async function setup(t) {
  const root = await mkdtemp(join(tmpdir(),'cu-reports-'));
  const providers = [];
  t.after(async () => {
    await Promise.all(providers.map(provider => provider.shutdown()));
    await rm(root,{recursive:true,force:true});
  });
  const notifications = [];
  let authorized = true;
  return {
    notifications,
    revoke() { authorized = false; },
    async open(owner = binding) {
      const provider = createComputerUse({
        root,binary,release,signal:new AbortController().signal,current:() => authorized,
        channel() { assert.fail('REPORT must not connect to the device'); },
        extensions:{onEvent(context,event) { notifications.push({context,event}); }}
      });
      providers.push(provider);
      return provider.open(owner);
    },
    legacy:createLegacyReports(root),
    legacyOwner:{task:binding.task,scope:createHash('sha256').update(JSON.stringify([
      binding.scope,binding.generation,binding.target.domain,binding.target.revision
    ])).digest('hex')}
  };
}

test('the public Provider records a failure and keeps separate, sanitized agent notes across restart',
  {skip:!binary,timeout:10000},async t => {
    const f = await setup(t);
    const first = await f.open();
    const failed = await first.inspect({window:''});
    assert.equal(failed.reason,'window_required');
    const eventId = failed.result.eventId;
    assert.equal(typeof eventId,'string');
    assert.equal(f.notifications[0]?.event.eventId,eventId);
    const note = {eventId,cause:'未指定目标窗口',evidence:'C:\\fixture\\PRIVATE_NAME'};
    assert.deepEqual(await first.report(note),{eventId});
    assert.deepEqual(await first.report(note),{eventId});
    await first.close();

    const restarted = await f.open();
    const [saved] = await restarted.events({eventId});
    assert.equal(saved.system.code,'window_required');
    assert.equal(saved.system.dispatch,'not_sent');
    assert.equal(saved.system.tool,'desktop.inspect');
    assert.match(saved.system.at,/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/);
    assert.equal(saved.notes.length,1);
    assert.equal(saved.notes[0].cause,note.cause);
    assert.equal(saved.notes[0].confidence,'suspected');
    assert.equal(saved.notes[0].evidence,'[redacted]');
    const other = await f.open({...binding,generation:2});
    assert.deepEqual(await other.events({eventId}),[]);
    await assert.rejects(other.report(note),/report_not_found/);
    f.revoke();
    await assert.rejects(restarted.events({eventId}),/binding_changed/);
  }
);

test('Host-only Rust reports read the original account store and persist new transport events',
  {skip:!binary,timeout:10000},async t => {
    const root = await mkdtemp(join(tmpdir(),'cu-host-reports-'));
    t.after(()=>rm(root,{recursive:true,force:true}));
    const owner = {scope:'account',task:'work'};
    const legacy = createLegacyReports(root);
    const store = createReports(binary,root);
    const {eventId:existing} = await legacy.record(owner,{name:'runner.exec',operationId:'prior'},
      {status:'error',reason:'runner_offline',result:{dispatch:'not_sent'}});
    assert.equal((await store.list(owner,{eventId:existing}))[0].system.code,'runner_offline');
    const {eventId} = await store.record(owner,{name:'runner.transfer',operationId:'transport'},
      {status:'error',reason:'transfer_unknown',phase:'upload',result:{dispatch:'unknown'}});
    assert.deepEqual(await store.report(owner,{eventId,cause:'等待原号回执'}),{eventId});
    assert.deepEqual(await store.list({...owner,scope:'other'},{eventId}),[]);
    const [saved] = await legacy.list(owner,{eventId});
    assert.equal(saved.system.phase,'upload');
    assert.equal(saved.system.dispatch,'unknown');
    assert.equal(saved.notes[0].cause,'等待原号回执');
  }
);

test('the paired native FreeRDP connector rejects an unverified runtime before starting a display',
  {skip:!binary,timeout:10000},async t => {
    const root = await mkdtemp(join(tmpdir(),'cu-rdp-reject-'));
    t.after(()=>rm(root,{recursive:true,force:true}));
    const signal = new AbortController().signal;
    let requests = 0;
    const start = freeRdpConnector(binary,{
      host:'192.0.2.44',user:'fixture',domain:'fixture',fingerprint:'a'.repeat(64),
      runtimeRoot:join(root,'missing-runtime'),password:async original=>{
        assert.equal(original,signal);
        requests++;
        return 'fixture private secret';
      }
    });
    await assert.rejects(start('PC012345abcdef',signal),error=>!error.message.includes('fixture private secret'));
    assert.equal(requests,1);
  }
);

test('a pre-migration report remains editable and readable by both versions',
  {skip:!binary,timeout:10000},async t => {
    const f = await setup(t);
    const operationId = 'original-report';
    const {eventId} = await f.legacy.record(f.legacyOwner,{name:'desktop.run',operationId},
      {status:'refused',reason:'stale_view',result:{dispatch:'not_sent'}});
    const first = await f.open();
    const second = await f.open();
    await Promise.all([
      first.report({operationId,cause:'视图已过期'}),
      second.report({eventId,outcome:'已经刷新视图'})
    ]);
    const [row] = await f.legacy.list(f.legacyOwner,{eventId});
    assert.equal(row.system.version,'0.16.0-rc.1');
    assert.equal(row.system.code,'stale_view');
    assert.equal(row.notes.length,2);
    assert.ok(row.notes.some(note => note.cause === '视图已过期'));
    assert.ok(row.notes.some(note => note.outcome === '已经刷新视图'));
    assert.deepEqual(await second.events({operationId}),[row]);
  }
);
