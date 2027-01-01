import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createInterface} from 'node:readline';
import {PassThrough} from 'node:stream';
import test from 'node:test';
import {createComputerUse} from '../../../crates/cu-provider/host/index.mjs';

const binary = process.env.CU_TEST_RUST_PROVIDER;
const binding = {scope:'fixture',task:'resource-test',generation:1,mode:'background',
  target:{domain:'testing',revision:'test-153'}};
const release = {assistant:'0.17.0',driver:'0.84.1',profile:'business',protocol:1,buildId:'b'.repeat(64)};
const processIdentity = {pid:120,sessionId:2,createdAt:'639000000000000000'};

test('an authorized Work reminds about its live process, retains unsaved work, and verifies actual exit',
  {skip:!binary,timeout:10000},async t => {
    const root = await mkdtemp(join(tmpdir(),'cu-resources-'));
    let observed = {...processIdentity,workingSetMB:70};
    let probeIds = [];
    const reminders = [];
    const provider = createComputerUse({
      root,binary,release,signal:new AbortController().signal,current:() => true,
      extensions:{allowProcesses:true,onReminder(_context,summary,stage) { reminders.push({summary,stage}); }},
      channel() {
        const stdin = new PassThrough();
        const stdout = new PassThrough();
        const child = Object.assign(new EventEmitter(),{stdin,stdout});
        stdout.once('end',() => child.emit('close',0));
        createInterface({input:stdin}).on('line',line => {
          const {id,name,args} = JSON.parse(line);
          if (!id) return;
          let result;
          switch (name) {
            case 'open':
              result = {platform:'windows',profile:release.profile,assistantVersion:release.assistant,
                driverVersion:release.driver,buildId:release.buildId,instance:'a'.repeat(64),workerId:'fixture',
                executor:'cua',scheduler:{engine:'rust',version:release.assistant,protocol:1},
                capabilities:{input:{background:true},resources:true}};
              break;
            case 'inspect': result = {status:'observed',access:'view',windowId:'editor'}; break;
            case 'resources':
              probeIds = args.pids;
              result = {complete:true,queried:args.pids,observedAt:Date.now(),availableMB:500,totalMB:8000,
                processes:observed ? [observed] : []};
              break;
            case 'close': result = {confirmed:true}; break;
            default: assert.fail(`Unexpected device request ${name}`);
          }
          stdout.write(JSON.stringify({id,result})+'\n');
          if (name === 'close') stdout.end();
        }).on('close',() => stdout.end());
        return child;
      }
    });
    t.after(async () => {
      await provider.shutdown();
      await rm(root,{recursive:true,force:true});
    });
    const session = await provider.open(binding);
    const launched = {source:'runner',launchId:'fixture-application',label:'Editor',...processIdentity};
    const {ref} = await session.registerProcess(launched);
    assert.deepEqual(await session.registerProcess(launched),{ref});
    await assert.rejects(session.registerProcess({...launched,source:'desktop'}),/invalid_launch/);
    assert.equal((await session.inspect({window:'Editor'})).status,'ok');
    const busy = await session.checkResources('before_batch');
    assert.deepEqual(probeIds,[120]);
    assert.equal(busy.counts.running,1);
    assert.equal(busy.items[0]?.ref,ref);
    assert.equal(busy.items[0]?.pid,undefined);
    assert.match(busy.reminder,/Editor \(70 MB\)/);
    assert.equal(reminders.length,1);
    assert.equal((await session.checkResources('before_batch')).reminder,undefined);

    await session.retainProcess(ref,'unsaved');
    const retained = await session.checkResources('verify');
    assert.equal(retained.items[0]?.reason,'unsaved');
    assert.equal(retained.counts.retained,1);
    assert.equal(retained.reminder,undefined);

    observed = {...observed,createdAt:'639000000000000001'};
    const reused = await session.checkResources('verify');
    assert.equal(reused.counts.exited,1);
    assert.equal(reused.items[0]?.workingSetMB,undefined);
    const releaseReply = await session.close();
    assert.equal(releaseReply.confirmed,true);
    assert.equal(releaseReply.resources.items.length,0);
  }
);
