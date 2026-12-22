import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';

const hash=data=>createHash('sha256').update(data).digest('hex');
const exec=promisify(execFile);
const run=async({command})=>{
  const {stdout}=await exec('powershell.exe',['-NoProfile','-NonInteractive','-EncodedCommand',Buffer.from(command,'utf16le').toString('base64')]);
  return {code:0,stdout};
};
async function fixture(t){
  const dir=await mkdtemp(join(tmpdir(),'coffee-verify-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const path=join(dir,"work's copy.txt");
  return {path,sha256:hash('done')};
}
test('a trusted save target is independently reopened and the expected bytes are checked',async t=>{
  const {watchFile}=await import('../provider/files.mjs');
  const proof=await fixture(t);
  const watch=await watchFile(proof,run);
  await writeFile(proof.path,'done');
  const result=await watch.verify();
  assert.equal(result.state,'disk_verified');
  assert.equal(result.sha256,proof.sha256);
  assert.equal(result.bytes,4);
  assert.doesNotMatch(JSON.stringify(result),/copy.txt|done/);
});

test('a matching old file cannot settle a new write, wrong bytes do not count either',async t=>{
  const {watchFile}=await import('../provider/files.mjs');
  const proof=await fixture(t);
  await writeFile(proof.path,'done');
  const watch=await watchFile(proof,run);
  assert.equal((await watch.verify()).state,'unchanged');
  await writeFile(proof.path,'other');
  assert.equal((await watch.verify()).state,'mismatch');
});

test('remote shares, alternate data streams and invalid expected hashes never start file inspection',async()=>{
  const {watchFile}=await import('../provider/files.mjs');
  const run=async()=>{throw Error('unexpected_command')};
  for(const path of ['relative.txt','//host/doc','C:/folder/file:stream','C:/../other']){
    await assert.rejects(watchFile({path,sha256:hash('ok')},run),/invalid_file_target/);
  }
  await assert.rejects(watchFile({path:'C:/file',sha256:''},run),/invalid_file_target/);
});

test('only a matching independently reopened file can complete the pending R9 save record',async t=>{
  const {settleFile}=await import('../provider/files.mjs');
  const {DesktopOperations}=await import('../provider/dist/packages/desktop-runner/operations.js');
  const {randomUUID}=await import('node:crypto');
  const file=await fixture(t);
  const {watchFile}=await import('../provider/files.mjs');
  const witness=await watchFile(file,run);
  const task={scope:'demo',task:randomUUID(),generation:randomUUID()};
  const device=randomUUID(),grant=randomUUID();
  const ops=new DesktopOperations(tmpdir()+'/' +task.task);
  t.after(()=>rm(join(tmpdir(),task.task),{recursive:true,force:true}));
  const {operation}=await ops.reserve(task,device,grant,'a',{base:'a',steps:[{op:'keys',keys:['Ctrl+S']}]});
  await ops.finish(task,operation,{status:'delivered'});
  const result={id:operation.id,status:'delivered',dispatch:'sent'};
  const before=await ops.last(task);
  assert.equal(before.status,'effect_unknown');
  await writeFile(file.path,'done');
  const confirm=proof=>ops.confirmSave(task,{...proof,device,grant});
  assert.equal(await settleFile({...result,id:randomUUID()},before,witness,confirm),undefined);
  assert.equal((await ops.last(task)).status,'effect_unknown');
  const settled=await settleFile(result,before,witness,confirm);
  assert.equal(settled.state,'disk_verified');
  assert.equal((await ops.last(task)).progress,'waiting_reopen');
});

test('the original Host receipt can record an independently checked reopen without changing device delivery',async t=>{
  const {once,lookup,confirmReopen}=await import('../provider/receipts.mjs');
  const file=await fixture(t);
  const root=join(file.path,'..');
  const binding={scope:'owner',task:'1',generation:'g',target:{revision:'abc',purpose:'testing'}};
  const id='save-foo';
  await once(root,binding,{operationId:id,arguments:{},savePath:file.path},async()=>({
    status:'ok',result:{id:'D',status:'delivered',progress:'waiting_reopen',dispatch:'sent',
      fileEvidence:{state:'disk_verified',bytes:4,sha256:file.sha256}}
  }));
  const proof={...file,closed:true,reopened:true,contentMatches:true};
  for(const change of [{path:'C:/unrelated'},{closed:false},{sha256:'f'.repeat(64)},{contentMatches:false}]){
    assert.equal(await confirmReopen(root,binding,id,{...proof,...change}),false);
  }
  assert.equal((await lookup(root,binding,id)).result.progress,'waiting_reopen');
  assert.equal(await confirmReopen(root,binding,id,proof),true);
  const r=await lookup(root,binding,id);
  assert.equal(r.result.status,'delivered');
  assert.equal(r.result.progress,'reopened');
  assert.equal(r.result.canReplay,false);
  assert.doesNotMatch(JSON.stringify(r),/copy.txt/);
});

test('a two-line Windows text save is verified from trusted content without sending it to the probe',async t=>{
  const {watchFile}=await import('../provider/files.mjs');
  const {path}=await fixture(t);
  const expectedText='设备 37\n报告 第二行';
  const probe=async op=>{
    assert.equal(JSON.stringify(op).includes('设备 37'),false);
    assert.equal(JSON.stringify(op).includes(Buffer.from(expectedText).toString('base64')),false);
    return run(op);
  };
  const watch=await watchFile({path,expectedText},probe);
  const file=Buffer.from('\ufeff设备 37\r\n报告 第二行','utf8');
  await writeFile(path,file);
  const result=await watch.verify();
  assert.equal(result.state,'disk_verified');
  assert.equal(result.encoding,'utf8-bom');
  assert.equal(result.sha256,hash(file));
  assert.equal(result.bytes,file.length);
  assert.doesNotMatch(JSON.stringify(result),/设备|报告|copy.txt/);
});

test('a fresh disk read accepts UTF-16 with an explicit endian BOM, never a guess or partial text',async t=>{
  const {readBackFile}=await import('../provider/files.mjs');
  const {path}=await fixture(t);
  const expectedText='A 绿叶\nB final  ';
  const spec={path,expectedText};
  const le=Buffer.from('\ufeffA 绿叶\r\nB final  ','utf16le');
  for(const [bytes,encoding] of [[le,'utf16le-bom'],[Buffer.from(le).swap16(),'utf16be-bom']]){
    await writeFile(path,bytes);
    const result=await readBackFile(spec,run);
    assert.equal(result.state,'disk_verified');
    assert.equal(result.encoding,encoding);
    assert.equal(result.sha256,hash(bytes));
  }
  for(const bytes of [le.subarray(2),expectedText+'\n',expectedText.trim()]){
    await writeFile(path,bytes);
    assert.equal((await readBackFile(spec,run)).state,'mismatch');
  }
});

test('a path alone distinguishes a changed file from verified content and never confirms a pending save',async t=>{
  const {watchFile,readBackFile,settleFile}=await import('../provider/files.mjs');
  const {path}=await fixture(t);
  const watch=await watchFile({path},run);
  assert.equal((await readBackFile({path},run)).state,'missing');
  await writeFile(path,'opaque');
  const result=await settleFile({id:'d',status:'delivered',dispatch:'sent'},
    {id:'d',status:'effect_unknown',progress:'save_requested'},watch,
    async()=>assert.fail('a changed file is not proof of the requested business result'));
  assert.deepEqual(result,{state:'changed',bytes:6,sha256:hash('opaque')});
  assert.equal((await readBackFile({path},run)).state,'observed');
});

test('a short Windows sharing violation retries the read alone and leaves a persistent lock unconfirmed',async t=>{
  const {watchFile,readBackFile}=await import('../provider/files.mjs');
  const proof=await fixture(t);
  await writeFile(proof.path,'done');
  const path=proof.path.replaceAll("'","''");
  const held=op=>run({...op,command:
    "$hold=[IO.File]::Open('"+path+"','Open','Read','None')\ntry{\n"+op.command+"\n}finally{$hold.Dispose()}"});
  let locked=true;
  const result=await readBackFile(proof,op=>{
    if(!locked)return run(op);
    locked=false;
    return held(op);
  });
  assert.equal(result.state,'disk_verified');
  await assert.rejects(watchFile(proof,held),/file_unavailable/);
});

test('invalid or failed probes never publish transport output, stale paths or untrusted bytes',async t=>{
  const {readBackFile}=await import('../provider/files.mjs');
  const proof=await fixture(t);
  for(const stdout of ['text from private file',JSON.stringify({sha256:proof.sha256,bytes:-3}),
      '{"sha256":"answer","bytes":4}',JSON.stringify({sha256:proof.sha256,bytes:'4'})]){
    await assert.rejects(readBackFile(proof,async()=>({code:0,stdout})),{message:'file_unavailable'});
  }
  await assert.rejects(readBackFile(proof,async()=>{throw Error('private transport error');}),{message:'file_unavailable'});
});

test('post-save verification waits for a delayed file replacement without ever issuing another action',async t=>{
  const {watchFile}=await import('../provider/files.mjs');
  const {path}=await fixture(t);
  const expectedText='final version';
  let saving=false;
  const watch=await watchFile({path,expectedText},async op=>{
    const result=await run(op);
    if(saving){
      saving=false;
      await writeFile(path,expectedText);
    }
    return result;
  });
  saving=true;
  const result=await watch.verify();
  assert.equal(result.state,'disk_verified');
  assert.equal(result.sha256,hash(expectedText));
});

test('an independent matching document can settle a same-ID pending Save As, never an unknown dispatch',async t=>{
  const {watchFile,settleFile}=await import('../provider/files.mjs');
  const {DesktopOperations}=await import('../provider/dist/packages/desktop-runner/operations.js');
  const {randomUUID}=await import('node:crypto');
  const {path}=await fixture(t);
  const owner={scope:'test',task:randomUUID(),generation:randomUUID()};
  const ops=new DesktopOperations(join(path,'..'));
  const device=randomUUID(),grant=randomUUID();
  const {operation:dialog}=await ops.reserve(owner,device,grant,'v1',{base:'v1',steps:[{op:'menu',value:'saveAs'}]});
  await ops.finish(owner,dialog,{status:'delivered'});
  const {operation}=await ops.reserve(owner,device,grant,'v2',{base:'v2',steps:[{op:'invoke',ref:'b'}]});
  const witness=await watchFile({path,expectedText:'item\ncheck'},run);
  await writeFile(path,'item\r\ncheck');
  const provisional=await ops.finish(owner,operation,{status:'verified'});
  const prior=await ops.last(owner);
  assert.equal(prior.progress,'dialog_action');
  const settle=proof=>ops.confirmSave(owner,{...proof,device,grant});
  const receipt={...provisional,reason:'pending_receipt',dispatch:'sent'};
  assert.equal(await settleFile({...receipt,dispatch:'unknown'},prior,witness,settle),undefined);
  assert.equal(await settleFile({...receipt,reason:'input_lost'},prior,witness,settle),undefined);
  const confirmed=await settleFile(receipt,prior,witness,settle);
  assert.equal(confirmed?.state,'disk_verified');
  assert.equal((await ops.last(owner)).progress,'waiting_reopen');
});
