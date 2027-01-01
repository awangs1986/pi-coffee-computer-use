import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {EventEmitter} from 'node:events';
import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createInterface} from 'node:readline';
import {PassThrough} from 'node:stream';
import test from 'node:test';
import {bindCli, createComputerUse} from '../../../crates/cu-provider/host/index.mjs';

const binary = process.env.CU_TEST_RUST_PROVIDER;
const cli = process.env.CU_TEST_RUST_CLI;
const target = {domain:'testing',revision:'cli-fixture'};
const release = {assistant:'0.17.0',driver:'0.84.1',profile:'business',protocol:1,buildId:'b'.repeat(64)};

function command(env,name,args = {}) {
  return new Promise((resolve,reject) => {
    const child = execFile(cli,[name],{env:{...process.env,...env},timeout:10000},(error,stdout) => {
      if (error && error.code !== 1) return reject(error);
      try {resolve({code:error?.code ?? 0,reply:JSON.parse(stdout)});}
      catch (parseError) {reject(parseError);}
    });
    child.stdin.on('error',reject);
    child.stdin.end(JSON.stringify(args));
  });
}

async function fixture(t,platform = 'windows') {
    const root = await mkdtemp(join(tmpdir(),'cu-cli-fixture-'));
    const providers = [];
    t.after(async () => {
      await Promise.all(providers.map(provider=>provider.retire()));
      await rm(root,{recursive:true,force:true});
    });
    const device = {connects:0,writes:0,stops:0};
    let value = '', view = 0;
    function channel() {
      device.connects++;
      const stdin = new PassThrough();
      const stdout = new PassThrough();
      const child = Object.assign(new EventEmitter(),{stdin,stdout});
      stdout.once('end',()=>child.emit('close',0));
      createInterface({input:stdin}).on('line',line => {
        const {id,name,args} = JSON.parse(line);
        if (name === 'cancel') device.cancelled = true;
        if (id === undefined) return;
        let result;
        if (name === 'open') {
          result = {platform,profile:release.profile,assistantVersion:release.assistant,
            driverVersion:release.driver,buildId:release.buildId,instance:'a'.repeat(64),workerId:'fixture',
            executor:'cua',scheduler:{engine:'rust',version:release.assistant,protocol:1},
            capabilities:{input:{background:true},resources:true}};
        } else if (name === 'inspect') {
          result = {status:'observed',access:args.requestControl?'control':'view',windowId:'editor',
            value,...(args.requestControl?{view:`view-${++view}`}:{})};
          if (device.child && args.requestControl) result.launchRef = 'launch';
        } else if (name === 'run') {
          device.writes++;
          value = args.steps[0].value;
          result = {operationId:args.operationId,status:'verified',dispatch:'sent',effect:'value_readback'};
          if (args.steps[0].op === 'launch') {
            assert.equal(args.steps[0].ref,'launch');
            result.effect = 'window_opened';
            result._launch = device.child;
          }
          device.receipt = result;
          device.afterWrite?.();
          if (device.dropReply) return stdout.end();
        } else if (name === 'receipt' || name === 'settleReceipt') {
          assert.equal(args.operationId,device.receipt.operationId);
          device.includedLaunch = args.includeLaunch === true;
          result = device.receipt;
        } else if (name === 'resources') {
          assert.deepEqual(args.pids,[120]);
          result = {complete:true,queried:args.pids,observedAt:Date.now(),availableMB:500,totalMB:8000,
            processes:device.running ? [device.running] : []};
        } else if (name === 'close') {
          device.stops++;
          result = {confirmed:true};
        } else {
          assert.fail(`Unexpected device request ${name}`);
        }
        stdout.write(JSON.stringify({id,result})+'\n');
        if (name === 'close') stdout.end();
      }).on('close',()=>stdout.end());
      return child;
    }
    async function open(receiptId,{signal = new AbortController().signal,taskSignal = signal,current = ()=>true,
      task = 'cli-test',generation = 1,extensions} = {}) {
      const provider = createComputerUse({root,binary,platform,release,signal,current,channel,extensions});
      providers.push(provider);
      const mode = extensions?.allowLaunch ? 'control' : 'background';
      const session = await provider.open({scope:'independent-host',task,generation,mode,target});
      const bound = await bindCli(session,{signal:taskSignal,receiptId});
      t.after(()=>bound.close());
      return {...bound,session};
    }

    return {open,device};
}

for (const platform of ['windows','linux']) {
  test(`CLI recovers the pending ID after losing the first reply on ${platform}`,
    {skip:!binary || !cli,timeout:15000},async t => {
      const {open,device} = await fixture(t,platform);
      const task = new AbortController();
      let reminders = 0;
      const extensions = {allowLaunch:true,allowProcesses:true,
        posixPolicy:{apps:{Editor:{executable:'/fixture/editor'}}},
        onReminder() { reminders++; throw Error('notification failed'); }};
      const createdAt = platform === 'windows' ? '639000000000000000' : 'posix:1234567890abcdef';
      device.child = {source:'runner',launchId:'direct-child',label:'Editor',pid:120,sessionId:2,createdAt};
      device.running = {pid:120,sessionId:2,createdAt,workingSetMB:70};
      const first = await open(undefined,{taskSignal:task.signal,extensions});
      await command(first.env,'inspect',{window:'Editor'});
      const {reply} = await command(first.env,'inspect',{window:'editor',requestControl:true});
      device.dropReply = true;
      device.afterWrite = () => task.abort();
      const sent = await command(first.env,'run',{
        base:reply.result.view,steps:[{op:'launch',ref:reply.result.launchRef}]
      });
      assert.equal(sent.reply.result.dispatch,'unknown');
      assert.equal(sent.reply.result.operationId,undefined);
      await first.close();
      for (const foreign of [{task:'other'},{generation:2}]) {
        const other = await open(undefined,foreign);
        assert.equal((await command(other.env,'receipt')).reply.reason,'no_operation');
        await other.close();
      }
      assert.equal(device.connects,1);
      const untracked = await open();
      const plain = await command(untracked.env,'receipt');
      assert.equal(plain.reply.status,'ok');
      assert.equal(device.includedLaunch,false);
      assert.doesNotMatch(JSON.stringify(plain),/_launch|createdAt|direct-child/);
      await untracked.close();
      const restarted = await open(undefined,{extensions});
      // A window owned by a delegate is not evidence of a directly launched child.
      device.receipt._launch = {...device.child,source:'verifier'};
      const external = await command(restarted.env,'receipt');
      assert.equal(external.reply.result.resourceWarning,'registration_failed');
      assert.equal((await restarted.session.checkResources('verify')).items.length,0);
      device.receipt._launch = device.child;
      const receipt = await command(restarted.env,'receipt');
      assert.equal(receipt.reply.status,'ok',receipt.reply.reason);
      assert.equal(receipt.reply.result.operationId,device.receipt.operationId);
      assert.equal(receipt.reply.result.canReplay,false);
      assert.equal(device.includedLaunch,true);
      assert.doesNotMatch(JSON.stringify(receipt),/_launch|createdAt|direct-child/);
      const pending = await restarted.session.checkResources('verify');
      assert.equal(pending.items[0]?.reason,'pending');
      const {reply:resolved} = await command(restarted.env,'reconcile');
      assert.equal(resolved.result.reconciliation.id,device.receipt.operationId);
      assert.equal(resolved.result.reconciliation.settled,true);
      assert.doesNotMatch(JSON.stringify(resolved),/_launch|createdAt|direct-child/);
      const live = await restarted.session.checkResources('before_batch');
      assert.equal(live.counts.running,1);
      assert.equal(live.items[0].ref,pending.items[0].ref);
      assert.equal(live.notificationFailed,true);
      assert.equal((await command(restarted.env,'reconcile')).reply.result.reconciliation.settled,false);
      assert.equal((await restarted.session.checkResources('before_batch')).reminder,undefined);
      assert.equal(reminders,1);
      device.running = platform === 'windows' ? {...device.running,createdAt:'639000000000000001'} : null;
      assert.equal((await restarted.session.checkResources('verify')).counts.exited,1);
      assert.equal((await command(restarted.env,'receipt')).reply.result.operationId,device.receipt.operationId);
      assert.equal(device.writes,1);
    }
  );
}

test('the Rust CLI binds an existing Host session, uses its own fresh view and queries the original receipt',
  {skip:!binary || !cli,timeout:15000},async t => {
    const {open,device} = await fixture(t);
    const {env} = await open();
    assert.equal((await command(env,'status')).reply.result.state,'unverified');
    assert.equal((await command({...env,CU_CLI_TOKEN:'9'.repeat(64)},'status')).reply.reason,'invalid_session');
    assert.equal((await command(env,'inspect',{window:'editor',requestControl:true})).reply.reason,'inspect_first');
    assert.equal(device.connects,0);
    assert.equal((await command(env,'inspect',{window:'Editor'})).reply.result.windowId,'editor');
    const {reply:controlled} = await command(env,'inspect',{window:'editor',requestControl:true});
    const args = {base:controlled.result.view,steps:[{op:'set',ref:'text',value:'独立宿主 ✓'}]};
    assert.equal((await command(env,'run',{...args,operationId:'caller-supplied'})).code,1);
    const {reply:sent,code} = await command(env,'run',args);
    assert.equal(code,0,JSON.stringify(sent));
    const id = sent.result.operationId;
    assert.match(id,/^[a-f0-9-]{36}$/);
    assert.equal((await command(env,'run',args)).reply.reason,'control_required');
    assert.equal(device.writes,1);
    assert.equal((await command(env,'inspect',{window:'editor'})).reply.result.value,'独立宿主 ✓');
    assert.equal((await command(env,'status')).reply.result.lastOperation.id,id);
    assert.equal((await command(env,'receipt')).reply.result.operationId,id);
    assert.equal((await command(env,'stop')).reply.result.confirmed,true);
    assert.equal(device.stops,1);
    assert.equal((await command(env,'status')).code,1);

    const restarted = await open(id);
    const {reply:receipt} = await command(restarted.env,'receipt');
    assert.equal(receipt.result.operationId,id);
    assert.equal(receipt.result.status,'verified');
    assert.equal(device.connects,1);
    assert.equal((await restarted.close()).confirmed,true);
  }
);

test('cancelling just the CLI task blocks writes waiting on authorization and closes the original worker',
  {skip:!binary || !cli,timeout:15000},async t => {
    const {open,device} = await fixture(t);
    const task = new AbortController();
    const host = new AbortController();
    const waiting = Promise.withResolvers(), decision = Promise.withResolvers();
    let hold = false;
    const bound = await open(undefined,{signal:host.signal,taskSignal:task.signal,current:() => {
      if (!hold) return true;
      waiting.resolve();
      return decision.promise;
    }});
    const {env} = bound;
    await command(env,'inspect',{window:'Editor'});
    const {reply} = await command(env,'inspect',{window:'editor',requestControl:true});
    const args = {base:reply.result.view,steps:[{op:'set',ref:'text',value:'cancelled'}]};
    assert.equal((await bound.session.run(args,'parallel')).reason,'cli_already_bound');
    hold = true;
    const run = command(env,'run',args);
    await waiting.promise;
    const queued = command(env,'run',args);
    task.abort();
    const cancelledBeforeGrant = device.cancelled;
    decision.resolve(true);
    assert.equal((await run).code,1);
    assert.equal((await queued).code,1);
    assert.equal((await bound.close()).confirmed,true);
    assert.equal(host.signal.aborted,false);
    assert.equal(cancelledBeforeGrant,true,'the device must receive cancellation before the grant resumes');
    assert.equal(device.writes,0);
    assert.equal(device.stops,1);
    assert.equal((await command(env,'run',args)).code,1);
  }
);

for (const shared of [false,true]) {
  test(`CLI cancellation after dispatch preserves the original receipt (${shared?'shared':'independent'} signal)`,
    {skip:!binary || !cli,timeout:15000},async t => {
      const {open,device} = await fixture(t);
      const task = new AbortController();
      const bound = await open(undefined,{taskSignal:task.signal,signal:shared ? task.signal : undefined});
      await command(bound.env,'inspect',{window:'Editor'});
      const {reply} = await command(bound.env,'inspect',{window:'editor',requestControl:true});
      device.afterWrite = () => task.abort();
      const args = {base:reply.result.view,steps:[{op:'set',ref:'text',value:'sent'}]};
      assert.equal((await command(bound.env,'run',args)).reply.result.dispatch,'unknown');
      assert.equal((await bound.close()).confirmed,true);
      assert.equal(device.stops,1);

      const {operationId} = device.receipt;
      const restarted = await open(operationId);
      assert.equal((await command(restarted.env,'receipt')).reply.result.operationId,operationId);
      const {reply:resolved} = await command(restarted.env,'reconcile');
      assert.equal(resolved.result.reconciliation.id,operationId);
      assert.equal(resolved.result.reconciliation.settled,true);
      assert.equal(device.writes,1);
    }
  );
}
