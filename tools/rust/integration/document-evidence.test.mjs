import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {EventEmitter} from 'node:events';
import {mkdir, mkdtemp, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createInterface} from 'node:readline';
import {PassThrough} from 'node:stream';
import test from 'node:test';
import {createComputerUse} from '../../../crates/cu-provider/host/index.mjs';

const binary = process.env.CU_TEST_RUST_PROVIDER;
const binding = {scope:'fixture',task:'save-evidence',generation:1,mode:'control',
  target:{domain:'testing',revision:'test-153'}};
const release = {assistant:'0.17.0',driver:'0.84.1',profile:'business',protocol:1,buildId:'b'.repeat(64)};
const target = {path:'C:\\fixture\\note.txt',expectedText:'独立保存验证'};
const bytes = Buffer.from(target.expectedText);
const fileEvidence = {state:'disk_verified',bytes:bytes.length,encoding:'utf8',
  sha256:createHash('sha256').update(bytes).digest('hex')};

for (const loseReply of [false,true]) test('the original save receipt exposes verified bytes without exposing the host file target, lost reopen replies='+loseReply,
  {skip:!binary,timeout:10000},async t => {
    const root = await mkdtemp(join(tmpdir(),'cu-save-evidence-'));
    const providers = [];
    let writes = 0;
    let reopenRequests = 0;
    let proofRequests = 0;
    const childIdentity = {pid:101,sessionId:4,createdAt:'639000000000000000'};
    t.after(async () => {
      await Promise.all(providers.map(provider=>provider.shutdown()));
      await rm(root,{recursive:true,force:true});
    });
    function open() {
      const provider = createComputerUse({root,binary,release,platform:'windows',
        signal:new AbortController().signal,current:()=>true,
        extensions:{allowProcesses:true,allowLaunch:true,documentExecutable:'C:\\fixture\\Editor.exe',saveTarget(context,id) {
          assert.equal(context.task,binding.task);
          assert.equal(context.target.revision,binding.target.revision);
          assert.equal(id,'saved-original');
          return target;
        }},
        channel() {
          const stdin = new PassThrough();
          const stdout = new PassThrough();
          const child = Object.assign(new EventEmitter(),{stdin,stdout});
          stdout.once('end',()=>child.emit('close',0));
          createInterface({input:stdin}).on('line',line => {
            const {id,name,args} = JSON.parse(line);
            if (!id) return;
            let result;
            if (name==='open') {
              result = {platform:'windows',profile:release.profile,assistantVersion:release.assistant,
                driverVersion:release.driver,buildId:release.buildId,instance:'a'.repeat(64),workerId:'fixture',
                executor:'cua',scheduler:{engine:'rust',version:release.assistant,protocol:1},
                capabilities:{input:{background:true},reopen:true,resources:true}};
            } else if (name==='inspect') {
              result = {status:'observed',access:'control',windowId:'editor',view:'prepared'};
            } else if (name==='run') {
              assert.deepEqual(args.spec,target);
              writes++;
              result = {operationId:args.operationId,status:'verified',dispatch:'sent',
                effect:'disk_verified',progress:'waiting_reopen',fileEvidence};
            } else if (name==='reopen') {
              reopenRequests++;
              assert.equal(args.operationId,'saved-original');
              assert.deepEqual(args.spec,target);
              if (loseReply) {stdout.end();return;}
              result = {operationId:args.operationId,status:'verified',dispatch:'sent',effect:'document_opened',requiresVerification:true};
            } else if (name==='settleReceipt' || name==='receipt') {
              assert.equal(args.reopen,true);
              assert.equal(args.operationId,'saved-original');
              result = proofRequests ? {operationId:args.operationId,status:'verified',dispatch:'sent',
                effect:'document_opened',requiresVerification:false,progress:'reopened'} :
                {operationId:args.operationId,status:'effect_unknown',dispatch:'unknown'};
              if (args.includeLaunch) result._launch = {source:'runner',launchId:'child-from-reopen',label:'Editor',...childIdentity};
            } else if (name==='resources') {
              assert.deepEqual(args.pids,[101]);
              result = {complete:true,queried:args.pids,processes:[{...childIdentity,workingSetMB:12}],
                observedAt:Date.now(),availableMB:3000,totalMB:8000};
            } else if (name==='verifyReopenedText') {
              proofRequests++;
              assert.equal(args.operationId,'saved-original');
              assert.deepEqual(args.spec,target);
              assert.equal(args.ref,'new-text');
              if(loseReply) {stdout.end();return;}
              result = {verified:true};
            } else if (name==='close') {
              result = {confirmed:true};
            } else {
              assert.fail(`Unexpected device request ${name}`);
            }
            stdout.write(JSON.stringify({id,result})+'\n');
            if (name==='close') stdout.end();
          }).on('close',()=>stdout.end());
          return child;
        }
      });
      providers.push(provider);
      return provider.open(binding);
    }
    const initial = await open();
    await initial.inspect({window:'editor'});
    await initial.inspect({window:'editor',requestControl:true});
    const action = {base:'prepared',steps:[{op:'key',key:'Ctrl+S'}]};
    const receipt = await initial.run(action,'saved-original');
    assert.equal(receipt.status,'ok');
    assert.equal(receipt.result.progress,'waiting_reopen');
    assert.deepEqual(receipt.result.fileEvidence,fileEvidence);
    assert.equal((await initial.close()).confirmed,true);

    const restarted = await open();
    const original = await restarted.receipt('saved-original');
    assert.deepEqual(original.result.fileEvidence,fileEvidence);
    assert.equal(original.result.operationId,'saved-original');
    assert.equal(original.result.canReplay,false);
    assert.doesNotMatch(JSON.stringify(original),/fixture|独立保存验证/);
    await restarted.inspect({window:'editor'});
    await restarted.inspect({window:'editor',requestControl:true});
    assert.equal((await restarted.run(action,'saved-original')).reason,'operation_already_recorded');
    assert.equal(writes,1);
    if (loseReply) {
      assert.equal((await restarted.reopen('saved-original')).reason,'reopen_unconfirmed');
      await restarted.close();
      const check = await open();
      await check.inspect({window:'editor'});
      assert.equal((await check.reconcile('saved-original')).settled,false);
      const pending = await check.checkResources('verify');
      assert.equal(pending.items[0]?.reason,'pending');
      const uncertain = await check.receipt('saved-original');
      assert.equal(uncertain.reason,'reopen_unconfirmed');
      assert.doesNotMatch(JSON.stringify(uncertain),/_launch|child-from-reopen|createdAt/);
      assert.equal((await check.reopen('saved-original')).reason,'pending_receipt');
      assert.equal(await check.verifyReopenedText('saved-original',{openedPath:target.path,ref:'new-text'}),false);
      await check.close();
      const final = await open();
      assert.equal((await final.reconcile('saved-original')).settled,true);
      assert.equal((await final.receipt('saved-original')).result.progress,'reopened');
      assert.equal((await final.reconcile('saved-original')).settled,false);
      const live = await final.checkResources('before_batch');
      assert.equal(live.counts.running,1);
      assert.equal(live.items[0].ref,pending.items[0].ref);
      assert.match(live.reminder,/Editor/);
      assert.equal((await final.checkResources('before_batch')).reminder,undefined);
      assert.doesNotMatch(JSON.stringify(live),/child-from-reopen|createdAt/);
      assert.equal(reopenRequests,1);
      return;
    }
    assert.equal((await restarted.reopen('saved-original')).result.effect,'document_opened');
    assert.equal((await restarted.reopen('saved-original')).reason,'operation_already_recorded');
    assert.equal(reopenRequests,1);
    assert.equal(await restarted.verifyReopenedText('saved-original',{openedPath:'C:\\fixture\\wrong.txt',ref:'new-text'}),false);
    assert.equal(proofRequests,0);
    await restarted.inspect({window:'editor'});
    assert.equal(await restarted.verifyReopenedText('saved-original',{openedPath:target.path,ref:'new-text'}),true);
    assert.equal(proofRequests,1);
    assert.equal((await restarted.receipt('saved-original')).result.progress,'reopened');
  }
);

for (const platform of ['linux', 'macos']) {
  for (const onlyPath of [true,false]) test(`${platform} reconciles a pending save and its close on the original login, path only=${onlyPath}`,
    {skip:!binary,timeout:10000},async t => {
      const root = await mkdtemp(join(tmpdir(),'cu-posix-save-recovery-'));
      const spec = {...target,path:'/test-work/原文件.txt'};
      if(onlyPath) delete spec.expectedText;
      const lost = {operationId:'posix-save',status:'effect_unknown',dispatch:'unknown',
        reason:'write_unconfirmed'};
      const verified = {operationId:lost.operationId,status:'verified',dispatch:'sent',
        effect:'disk_verified',progress:'waiting_reopen',fileEvidence};
      if(onlyPath){
        verified.effect='file_changed';
        verified.fileEvidence={state:'file_changed',bytes:bytes.length,sha256:fileEvidence.sha256};
      }
      const close = {operationId:'posix-close',status:'effect_unknown',dispatch:'unknown',
        reason:'write_unconfirmed'};
      const attestation = {kind:'documentClose',outcome:'verified',saveId:lost.operationId,
        evidenceId:'1'.repeat(64)};
      let writes = 0;
      let closureProbes = 0;
      const provider = createComputerUse({root,binary,release,platform,
        signal:new AbortController().signal,current:()=>true,
        extensions:{saveTarget(_binding,id){
          assert.ok(id===lost.operationId||id.startsWith('historical-'));
          return spec;
        }},
        channel(){
          const stdin = new PassThrough();
          const stdout = new PassThrough();
          const child = Object.assign(new EventEmitter(),{stdin,stdout});
          stdout.once('end',()=>child.emit('close',0));
          createInterface({input:stdin}).on('line',line=>{
            const {id,name,args} = JSON.parse(line);
            if (!id) return;
            let result;
            if (name==='open') {
              result = {platform,profile:release.profile,assistantVersion:release.assistant,
                driverVersion:release.driver,buildId:release.buildId,instance:'a'.repeat(64),
                workerId:'fixture',executor:'cua',
                scheduler:{engine:'rust',version:release.assistant,protocol:1},
                capabilities:{input:{background:true}}};
            } else if (name==='inspect') {
              result = {status:'observed',access:args.requestControl?'control':'view',windowId:'editor',
                ...(args.requestControl?{view:'prepared'}:{})};
            } else if (name==='run') {
              writes++;
              if (args.operationId === close.operationId) {
                assert.equal(args.spec,undefined);
                result = close;
              } else {
                assert.deepEqual(args.spec,spec);
                result = onlyPath?verified:lost;
              }
            } else if (name==='verifyReopenedText') {
              assert.equal(onlyPath,false);
              assert.equal(args.operationId,lost.operationId);
              result={verified:true};
            } else if (name==='receipt' && onlyPath) {
              result = verified;
            } else if (name==='settleReceipt') {
              if (args.operationId === close.operationId) {
                closureProbes++;
                assert.deepEqual(args.closedDocument,{
                  saveId:lost.operationId,evidenceId:attestation.evidenceId,spec
                });
                result = closureProbes===1 ? close : {...close,status:'verified',dispatch:'sent',
                  reason:undefined,effect:'window_closed'};
              } else {
                assert.equal(args.operationId,lost.operationId);
                result = args.spec?.path===spec.path && args.spec?.expectedText===spec.expectedText
                  ? verified : lost;
              }
            } else if (name==='close') {
              result = {confirmed:true};
            } else {
              assert.fail(`Unexpected device request ${name}`);
            }
            stdout.write(JSON.stringify({id,result})+'\n');
            if (name==='close') stdout.end();
          }).on('close',()=>stdout.end());
          return child;
        }
      });
      t.after(async()=>{
        await provider.shutdown();
        await rm(root,{recursive:true,force:true});
      });
      const session = await provider.open(binding);
      await session.inspect({window:'editor'});
      await session.inspect({window:'editor',requestControl:true});
      const save = {base:'prepared',steps:[{op:'key',key:platform==='macos'?'Cmd+S':'Ctrl+S'}]};
      const action=onlyPath?{base:'prepared',steps:[{op:'invoke',ref:'save'}]}:save;
      assert.equal((await session.run(action,lost.operationId)).status,'effect_unknown');
      assert.equal((await session.close()).confirmed,true);
      const recovered = await provider.open(binding);
      assert.equal((await recovered.inspect({window:'editor'})).result.access,'view');
      if(onlyPath){
        assert.equal((await recovered.receipt(lost.operationId)).status,'effect_unknown');
        assert.equal((await recovered.reconcile(lost.operationId)).settled,false);
        assert.equal((await recovered.inspect({window:'editor',requestControl:true})).reason,'pending_receipt');
        assert.equal(writes,1);
        // Simulate older POSIX rows already marked verified despite only observing file changes.
        const key=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
        const dir=join(root,'provider-receipts');
        await mkdir(dir,{recursive:true});
        for (const progress of ['waiting_reopen','reopened']) {
          const id='historical-'+progress;
          const row={owner:key([binding.generation,binding.target.domain,binding.target.revision]),
            instance:'a'.repeat(64),reply:{status:'ok',result:{...verified,operationId:id,progress}}};
          await writeFile(join(dir,key([binding.scope,binding.task,id])),JSON.stringify(row),{flag:'wx'});
          const resumed=await recovered.resumeReceipt(id);
          assert.equal(resumed.last.result.status,'effect_unknown');
          assert.equal(resumed.next,'verify_only');
          assert.equal((await recovered.receipt(id)).status,'effect_unknown');
          assert.equal(await recovered.verifyReopenedText(id,{openedPath:spec.path,ref:'text'}),false);
        }
        return;
      }
      assert.equal((await recovered.reconcile(lost.operationId)).settled,true);
      const receipt = await recovered.receipt(lost.operationId);
      assert.equal(receipt.result.operationId,lost.operationId);
      assert.equal(receipt.result.progress,'waiting_reopen');
      assert.equal(receipt.result.canReplay,false);
      assert.deepEqual(receipt.result.fileEvidence,fileEvidence);
      assert.equal(writes,1);
      await recovered.inspect({window:'editor',requestControl:true});
      const closeAction = {base:'prepared',steps:[{op:'key',key:platform==='macos'?'Cmd+Q':'Alt+F4'}]};
      assert.equal((await recovered.run(closeAction,close.operationId)).status,'effect_unknown');
      assert.equal((await recovered.close()).confirmed,true);

      const restarted = await provider.open(binding);
      assert.equal(await restarted.resolveUncertain(close.operationId,{...attestation,saveId:'other'}),false);
      assert.equal(closureProbes,0);
      assert.equal(await restarted.resolveUncertain(close.operationId,attestation),false);
      assert.equal(await restarted.resolveUncertain(close.operationId,attestation),true);
      assert.equal(closureProbes,2);
      const closed = await restarted.receipt(close.operationId);
      assert.equal(closed.result.operationId,close.operationId);
      assert.equal(closed.result.effect,'window_closed');
      assert.equal(closed.result.canReplay,false);
      await restarted.inspect({window:'editor'});
      assert.equal(await restarted.verifyReopenedText(lost.operationId,{openedPath:spec.path,ref:'new-text'}),true);
      assert.equal((await restarted.resumeReceipt(lost.operationId)).last.result.progress,'reopened');
      assert.equal((await restarted.receipt(lost.operationId)).result.status,'verified');
      assert.equal(writes,2);
    });
}
