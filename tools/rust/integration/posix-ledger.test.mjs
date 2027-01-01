import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createInterface} from 'node:readline';
import {pathToFileURL} from 'node:url';
import test from 'node:test';

const binary = process.env.CU_TEST_RUST_PROVIDER;
const legacySource = process.env.CU_TEST_R13_JOURNAL;
const options = {skip:!binary || !legacySource,timeout:12000};
const binding = {scope:'isolated',task:'跨版本账本',generation:1,
  target:{purpose:'testing',revision:'fixture-154'}};
const release = {assistant:'0.17.0',driver:'0.84.1',profile:'business',protocol:1,buildId:'b'.repeat(64)};
const original = 'original-1';
const action = {operationId:original,base:'editor',steps:[{op:'set',ref:'text',value:'original'}]};
const instance = 'a'.repeat(64);
const proof = {outcome:'verified',evidenceId:'381fa057-22a6-4bbb-9f6c-d265461e51b7'};
const otherProof = {...proof,evidenceId:'cb2aa0c1-279e-49bd-bae5-4dc5f75a6d68'};

async function fixture(t) {
  const dir = await mkdtemp(join(tmpdir(),'cu-r13-ledger-'));
  const workers = [];
  t.after(async () => {
    for (const {child,exit} of workers) { child.kill(); await exit; }
    await rm(dir,{recursive:true,force:true});
  });
  const {journal} = await import(pathToFileURL(legacySource).href);
  const legacy = journal(dir,binding);
  let writes = 0;
  let recoveries = 0;
  let settlements = 0;
  let loseSettlementReply = false;
  let missingReceipt = false;
  let evidence;
  let reportedInstance = instance;
  const answer = ({method,args}) => {
    if (method==='current' || method==='device.connect') return true;
    assert.equal(method,'device.request');
    let result;
    switch (args.name) {
      case 'open':
        result = {platform:'linux',assistantVersion:release.assistant,driverVersion:release.driver,
          buildId:release.buildId,profile:release.profile,instance:reportedInstance,workerId:'fixture',
          executor:'cua',scheduler:{engine:'rust',protocol:1,version:release.assistant},
          capabilities:{input:{background:true}}};
        break;
      case 'inspect': result = {status:'observed',access:'control',view:action.base}; break;
      case 'run':
        assert.equal(args.args.operationId,original);
        writes++;
        return undefined;
      case 'receipt':
        assert.equal(args.args.operationId,original);
        recoveries++;
        result = missingReceipt ? {operationId:original,status:'effect_unknown',dispatch:'unknown'} :
          {operationId:original,status:'verified',dispatch:'sent'};
        break;
      case 'settleReceipt':
        assert.equal(args.args.operationId,original);
        result = {operationId:original,status:'verified',dispatch:'sent',effect:'value_readback'};
        break;
      case 'resolveUncertain':
        assert.equal(args.args.operationId,original);
        assert.equal(args.args.outcome,'verified');
        assert.match(args.args.attestation,/^[a-f0-9]{64}$/);
        assert.equal(JSON.stringify(args.args).includes(proof.evidenceId),false);
        assert.equal(args.args.attestation,evidence ?? args.args.attestation);
        evidence = args.args.attestation;
        settlements++;
        if (loseSettlementReply) {
          loseSettlementReply = false;
          return undefined;
        }
        result = {operationId:original,settled:true,attestation:evidence};
        break;
      case 'close': result = {confirmed:true}; break;
      default: assert.fail(`Unexpected device request ${args.name}`);
    }
    return {id:args.id,result};
  };
  async function open() {
    const child = spawn(binary,['--stdio',dir],{stdio:['pipe','pipe','ignore']});
    const exit = once(child,'exit');
    workers.push({child,exit});
    const lines = createInterface({input:child.stdout})[Symbol.asyncIterator]();
    let id = 0;
    async function send(name,args) {
      const requestId = ++id;
      child.stdin.write(JSON.stringify({id:requestId,name,args})+'\n');
      for (;;) {
        const line = await lines.next();
        assert.equal(line.done,false);
        const message = JSON.parse(line.value);
        if (!message.callback) {
          assert.equal(message.id,requestId);
          return message.result ?? {reason:message.error};
        }
        const callback = message.callback;
        const result = callback.method==='device.release' ? {confirmed:true} : answer(callback);
        if (result===undefined) {
          child.kill();
          await exit;
          return;
        }
        child.stdin.write(JSON.stringify({answer:{id:callback.id,result}})+'\n');
      }
    }
    assert.equal((await send('open',{binding,platform:'linux',mode:'background',release})).status,'open');
    return send;
  }
  return {legacy,open,writes:()=>writes,recoveries:()=>recoveries,settlements:()=>settlements,
    interceptSettlement:()=>{missingReceipt=true;loseSettlementReply=true;},
    changeLogin:()=>{reportedInstance='c'.repeat(64);},
    restoreLogin:()=>{reportedInstance=instance;}};
}

test('an unresolved R13 operation blocks Rust without a login witness',options,async t => {
  const f = await fixture(t);
  const req = {operationId:original,arguments:action};
  assert.equal((await f.legacy.write(req,()=>{throw Error('original reply lost');})).status,'effect_unknown');
  const send = await f.open();
  assert.equal((await send('inspect',{window:'editor',requestControl:true})).reason,'pending_receipt');
  assert.equal((await send('run',{...action,operationId:'new'})).reason,'pending_receipt');
  const reply = await send('receipt',{operationId:original});
  assert.equal(reply.status,'effect_unknown');
  assert.equal(reply.result.operationId,original);
  assert.equal((await send('cliOpen',{})).bound,true);
  assert.equal((await send('cli',{name:'receipt',args:{}})).reason,'no_operation');
  assert.ok(await f.legacy.pending());
  assert.equal(f.recoveries(),0);
  assert.equal(f.writes(),0);
});

test('Rust preserves an R13 acknowledgement of dispatch without settling the operation',options,async t => {
  const f = await fixture(t);
  await f.legacy.write({operationId:original,arguments:action},()=>({
    status:'effect_unknown',reason:'save_unconfirmed',
    result:{status:'effect_unknown',dispatch:'sent',progress:'verify_only'}
  }));
  const pending = await f.legacy.pending();
  assert.ok(pending);
  const send = await f.open();
  const receipt = await send('receipt',{operationId:original});
  assert.equal(receipt.result.operationId,original);
  assert.equal(receipt.result.status,'effect_unknown');
  assert.equal(receipt.result.dispatch,'sent');
  assert.equal(receipt.result.progress,'verify_only');
  assert.equal(receipt.reason,'save_unconfirmed');
  assert.equal(receipt.result.canReplay,false);
  assert.equal((await send('reconcile',{operationId:original})).settled,false);
  assert.equal((await send('inspect',{window:'editor',requestControl:true})).reason,'pending_receipt');
  assert.equal(await f.legacy.pending(),pending);
  assert.equal(f.recoveries(),0);
  assert.equal(f.writes(),0);
});

test('Host attestation settles only the original operation and never replaces the lost reply',options,async t => {
  const f = await fixture(t);
  const writer = await f.open();
  await writer('inspect',{window:'editor'});
  assert.equal((await writer('inspect',{window:'editor',requestControl:true})).status,'ok');
  await writer('run',action);
  f.interceptSettlement();
  const resolve = (send,attestation=proof,operationId=original) =>
    send('resolveUncertain',{operationId,proof:attestation});
  const restarted = await f.open();
  assert.equal((await restarted('receipt',{operationId:original})).status,'effect_unknown');
  assert.equal((await resolve(restarted,proof,'other-operation')).settled,false);
  f.changeLogin();
  assert.equal((await resolve(await f.open())).settled,false);
  assert.equal(f.settlements(),0);
  f.restoreLogin();
  assert.equal(await resolve(await f.open()),undefined);
  assert.equal(f.settlements(),1);
  assert.notEqual(await f.legacy.pending(),null);
  const retry = await f.open();
  assert.equal((await resolve(retry,otherProof)).settled,false);
  assert.equal(f.settlements(),1);
  assert.equal((await resolve(retry)).settled,true);
  assert.equal(f.settlements(),2);
  assert.equal(await f.legacy.pending(),null);
  assert.equal((await f.legacy.lookup(original)).status,'effect_unknown');
  await retry('inspect',{window:'editor'});
  assert.equal((await retry('inspect',{window:'editor',requestControl:true})).status,'ok');
  assert.equal((await retry('run',action)).reason,'operation_already_recorded');
  assert.equal(f.writes(),1);
});

test('a lost Rust POSIX reply fences rollback and is recovered only on the original login',options,async t => {
  const f = await fixture(t);
  const send = await f.open();
  await send('inspect',{window:'editor'});
  assert.equal((await send('inspect',{window:'editor',requestControl:true})).status,'ok');
  assert.equal(await send('run',action),undefined);
  assert.equal(f.writes(),1);
  let rollbackWrites = 0;
  for (const operationId of [original,'another']) {
    const reply = await f.legacy.write({operationId,arguments:action},()=>{rollbackWrites++;});
    assert.equal(reply.status,'effect_unknown');
  }
  assert.equal(rollbackWrites,0);
  const restarted = await f.open();
  assert.equal((await restarted('receipt',{operationId:original})).result.status,'verified');
  assert.equal((await restarted('run',action)).reason,'pending_receipt');
  assert.equal(f.recoveries(),1);
  f.changeLogin();
  const afterLoginChange = await f.open();
  assert.equal((await afterLoginChange('receipt',{operationId:original})).status,'effect_unknown');
  assert.equal(f.recoveries(),1);
  f.restoreLogin();
  const reconcile = await f.open();
  assert.equal((await reconcile('reconcile',{operationId:original})).settled,true);
  assert.equal(await f.legacy.pending(),null);
  assert.equal((await f.legacy.lookup(original)).result.status,'verified');
  const replay = await f.legacy.write({operationId:original,arguments:action},()=>{rollbackWrites++;});
  assert.equal(replay.result.dispatch,'not_sent');
  assert.equal(rollbackWrites,0);
  assert.equal(f.writes(),1);
});
