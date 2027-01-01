// Isolated Host ledger compatibility. The R16 module is taken from the pinned
// source commit. The transport fixture never starts a desktop or sends input.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createInterface} from 'node:readline';
import test from 'node:test';
import {pathToFileURL} from 'node:url';

const binary = process.env.CU_TEST_RUST_PROVIDER;
const historyFile = process.env.CU_TEST_R16_HISTORY;
const binding = {scope:'isolated',task:'ledger-crosscheck',generation:1,
  target:{purpose:'testing',revision:'fixture-153'}};
const release = {assistant:'0.17.0',driver:'0.84.1',profile:'business',protocol:1,buildId:'b'.repeat(64)};
const step = {base:'control-view',steps:[{op:'set',ref:'control',value:'原号验证'}]};
const original = 'original-1';

async function fixture(context) {
  const dir = await mkdtemp(join(tmpdir(),'cu-ledger-crosscheck-'));
  let child, exit;
  context.after(async () => {
    child?.kill();
    await exit;
    await rm(dir,{recursive:true,force:true});
  });
  const {hostHistory} = await import(pathToFileURL(historyFile).href);
  const legacy = hostHistory(dir,binding,{
    envelope:result=>({result}),
    unknown:()=>({status:'effect_unknown'}),
    refused:reason=>({status:'refused',reason})
  });
  child = spawn(binary,['--stdio',dir],{stdio:['pipe','pipe','ignore']});
  exit = once(child,'exit');
  const lines = createInterface({input:child.stdout})[Symbol.asyncIterator]();
  let id = 0;
  const calls = [];
  assert.equal((await send('open',{binding,mode:'background',release})).status,'open');
  return {legacy,calls,send};

  async function send(name,args,respond) {
    const messageId = ++id;
    child.stdin.write(JSON.stringify({id:messageId,name,args})+'\n');
    for (;;) {
      const line = await lines.next();
      assert.equal(line.done,false);
      const message = JSON.parse(line.value);
      const callback = message.callback;
      if (!callback) {
        assert.equal(message.id,messageId);
        assert.ok(!message.error,message.error);
        return message.result;
      }
      calls.push(callback.method);
      const answer = callback.method === 'current' ? true : await respond(callback);
      if (answer === undefined) {
        // The fixture received the original action, but the reply never
        // reaches the Rust Provider. The on-disk reservation must survive.
        child.kill();
        await exit;
        return undefined;
      }
      child.stdin.write(JSON.stringify({answer:{id:callback.id,result:answer}})+'\n');
    }
  }
}

test('a pending R16 operation blocks the Rust Provider on the original target',{
  skip:!binary || !historyFile,timeout:10000
},async context => {
  const {legacy,calls,send} = await fixture(context);
  const first = await legacy.write(original,step,() => {throw Error('reply lost');});
  assert.equal(first.status,'effect_unknown');
  assert.equal((await send('inspect',{window:'fixture',requestControl:true})).reason,'pending_receipt');
  assert.equal((await send('run',{...step,operationId:'different'})).reason,'pending_receipt');
  const lookup = await send('receipt',{operationId:original});
  assert.equal(lookup.result.operationId,original);
  assert.equal(lookup.result.status,'effect_unknown');
  assert.equal((await send('cliOpen',{})).bound,true);
  assert.equal((await send('cli',{name:'receipt',args:{}})).reason,'no_operation');
  assert.ok(calls.every(method=>method==='current'));
  assert.equal((await legacy.pendingOperation()).id,original);
});

test('Rust returns R16 dispatch evidence without trying to recover a missing login',{
  skip:!binary || !historyFile,timeout:10000
},async context => {
  const {legacy,calls,send} = await fixture(context);
  await legacy.write(original,step,()=>({result:{
    status:'effect_unknown',dispatch:'sent',reason:'save_unconfirmed',progress:'verify_only'
  }}));
  const lookup = await send('receipt',{operationId:original});
  assert.equal(lookup.result.operationId,original);
  assert.equal(lookup.result.status,'effect_unknown');
  assert.equal(lookup.result.dispatch,'sent');
  assert.equal(lookup.result.progress,'verify_only');
  assert.equal(lookup.reason,'save_unconfirmed');
  assert.equal(lookup.result.canReplay,false);
  assert.equal((await send('reconcile',{operationId:original})).settled,false);
  assert.equal((await legacy.pendingOperation()).id,original);
  assert.ok(calls.every(method=>method==='current'));
});

test('a lost Rust reply blocks the R16 rollback writer and preserves the original number',{
  skip:!binary || !historyFile,timeout:10000
},async context => {
  const {legacy,send} = await fixture(context);
  let writes = 0;
  function device({method,args}) {
    if (method==='device.connect') return true;
    assert.equal(method,'device.request');
    if (args.name==='open') return {id:args.id,result:{platform:'windows',assistantVersion:release.assistant,
      driverVersion:release.driver,profile:release.profile,buildId:release.buildId,executor:'cua',
      instance:'a'.repeat(64),workerId:'wire-fixture',scheduler:{engine:'rust',protocol:1,version:release.assistant},
      capabilities:{input:{background:true}}}};
    if (args.name==='inspect') return {id:args.id,result:{status:'observed',access:'control',view:step.base}};
    assert.equal(args.name,'run');
    assert.equal(args.args.operationId,original);
    writes++;
  }
  await send('inspect',{window:'fixture'},device);
  assert.equal((await send('inspect',{window:'fixture',requestControl:true},device)).status,'ok');
  assert.equal(await send('run',{...step,operationId:original},device),undefined);
  assert.equal((await legacy.pendingOperation()).id,original);
  const retry = await legacy.write('different',step,() => {writes++;});
  assert.equal(retry.reason,'pending_receipt');
  assert.equal(writes,1);
});
