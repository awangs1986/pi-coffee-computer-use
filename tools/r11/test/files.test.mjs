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
