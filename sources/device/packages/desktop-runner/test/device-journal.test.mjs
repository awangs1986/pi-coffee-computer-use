// Windows only. Uses temporary fixture storage, never a real account's receipt directory.
import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {copyFile,link,mkdtemp,readdir,rm,utimes} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {Journal} from '../receipts.mjs';

const day=86_400_000;
const plan={base:'v',steps:[{op:'invoke',ref:'fixture'}]};
const digest=createHash('sha256').update(JSON.stringify(plan)).digest('hex');
const windows={skip:process.platform!=='win32',timeout:60_000};

test('device R08: 4096th reservation, overflow refusal, restart and expired completed slot reclamation',windows,async()=>{
 const root=await mkdtemp(join(tmpdir(),'coffee-journal-r08-'));
 try{
  const dir=join(root,'receipts');
  const first=new Journal(root);
  const seed=await first.lookup('g','seed',plan);
  await seed.save('verified',1);
  const [seedName]=await readdir(dir);
  // Count real NTFS entries without 4096 durable actions. Each copy has at most 256 names.
  const filler=n=>join(dir,n.toString(16).padStart(64,'0'));
  for(let start=0;start<4094;start+=256){
   await copyFile(join(dir,seedName),filler(start));
   const end=Math.min(4094,start+256);
   for(let i=start+1;i<end;i+=8)
    await Promise.all(Array.from({length:Math.min(8,end-i)},(_,n)=>link(filler(start),filler(i+n))));
  }
  assert.equal((await readdir(dir)).length,4095);
  const last=await first.lookup('g','last',plan);
  assert.equal(typeof last.save,'function');
  await last.save('verified',1);
  assert.equal((await readdir(dir)).length,4096);
  const full=new Journal(root);
  const blocked=await full.lookup('g','extra',plan);
  assert.deepEqual(blocked,{result:{status:'refused',reason:'receipt_limit'}});
  assert.deepEqual(await full.read('g','seed',digest),{status:'verified',verifiedThrough:1});
  assert.deepEqual((await full.lookup('g','last',plan)).result,{status:'verified',verifiedThrough:1,replay:true});
  assert.equal((await readdir(dir)).length,4096);
  const old=new Date(Date.now()-day-10000);
  await utimes(join(dir,seedName),old,old);
  assert.deepEqual(await full.read('g','seed',digest),{status:'effect_unknown'});
  const swept=new Journal(root);
  const next=await swept.lookup('g','extra',plan);
  assert.equal(typeof next.save,'function');
  assert.equal((await readdir(dir)).length,4096);
  assert.deepEqual(await swept.read('g','seed',digest),{status:'effect_unknown'});
 }finally{await rm(root,{recursive:true,force:true});}
});

test('device R08: exact 24-hour read boundary and independent grant, id and plan checks',windows,async t=>{
 const root=await mkdtemp(join(tmpdir(),'coffee-journal-ttl-'));
 try{
  const receipt=await new Journal(root).lookup('g','original',plan);
  await receipt.save('verified',1);
  const dir=join(root,'receipts');
  const [file]=await readdir(dir);
  const written=Date.UTC(2026,0,1);
  await utimes(join(dir,file),new Date(written),new Date(written));
  t.mock.timers.enable({apis:['Date'],now:written+day-1});
  const current=new Journal(root);
  const unknown={status:'effect_unknown'};
  assert.deepEqual(await current.read('g','original',digest),{status:'verified',verifiedThrough:1});
  assert.deepEqual(await current.read('other','original',digest),unknown);
  assert.deepEqual(await current.read('g','other',digest),unknown);
  assert.deepEqual(await current.read('g','original','0'.repeat(64)),unknown);
  assert.equal((await current.lookup('g','original',{...plan,base:'wrong'})).result.reason,'operation_id_conflict');
  t.mock.timers.tick(1);
  assert.deepEqual(await current.read('g','original',digest),unknown);
  assert.deepEqual(await current.lookup('g','original',plan),{result:unknown});
  t.mock.timers.tick(1);
  assert.deepEqual(await current.read('g','original',digest),unknown);
  assert.deepEqual(await current.lookup('g','original',plan),{result:unknown});
  assert.deepEqual(await readdir(dir),[file]);
 }finally{await rm(root,{recursive:true,force:true});}
});

test('device U06: a pending action cannot be reserved twice before expiry even after restart',windows,async()=>{
 const root=await mkdtemp(join(tmpdir(),'coffee-journal-pending-'));
 try{
  const original=await new Journal(root).lookup('g','pending',plan);
  assert.equal(typeof original.save,'function');
  const fresh=new Journal(root);
  assert.deepEqual(await fresh.read('g','pending',digest),{status:'effect_unknown',verifiedThrough:0});
  assert.deepEqual(await fresh.lookup('g','pending',plan),{result:{status:'effect_unknown',verifiedThrough:0,replay:true}});
 }finally{await rm(root,{recursive:true,force:true});}
});

for(const state of ['effect_unknown','delivered']){
 test('device U06: a sweep never reissues an expired '+state+' reservation',windows,async()=>{
  const root=await mkdtemp(join(tmpdir(),'coffee-journal-expired-'));
  try{
   const receipt=await new Journal(root).lookup('g','old',plan);
   if(state==='delivered')await receipt.save(state,0);
   const dir=join(root,'receipts');
   const [file]=await readdir(dir);
   const before=new Date(Date.now()-day-10000);
   await utimes(join(dir,file),before,before);
   const journal=new Journal(root);
   const unknown={status:'effect_unknown'};
   assert.deepEqual(await journal.read('g','old',digest),unknown);
   assert.equal(typeof (await journal.lookup('g','another',plan)).save,'function');
   const restart=new Journal(root);
   assert.deepEqual(await restart.lookup('g','old',plan),{result:unknown});
   assert.deepEqual(await restart.lookup('g','old',{...plan,base:'changed'}),{result:unknown});
   assert.deepEqual(await restart.read('g','old',digest),unknown);
  }finally{await rm(root,{recursive:true,force:true});}
 });
}
