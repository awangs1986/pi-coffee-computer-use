import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {createTrial} from './fixture.mjs';

async function trial(t,id,round=1){
 const dir=await mkdtemp(join(tmpdir(),'private-observer-'));
 const app=await createTrial({dir,id,round,target:'test',session:'synthetic'});
 t.after(async()=>{await app.close();await rm(dir,{recursive:true,force:true});});
 const page=await (await fetch(app.url)).text();
 const logs=async()=> (await readFile(join(dir,'events.jsonl'),'utf8')).trim().split('\n').map(line=>JSON.parse(line));
 const post=(action,value='')=>fetch(app.url+'event',{method:'POST',headers:{origin:new URL(app.url).origin,
 'content-type':'application/json'},body:JSON.stringify({action,value})});
 return {...app,page,post,logs};
}
test('operator materials remain private, no fixed answers or visible scoring controls, new sample on reset',async t=>{
 const a=await trial(t,'N02'),b=await trial(t,'N02');
 assert.notEqual(a.key.sample,b.key.sample);
 assert.notEqual(a.key.lot,b.key.lot);
 for(const secret of [a.key.marker,a.key.receipt,a.key.sample,'<details>','Q7M4','操作员','本轮事件','导出本轮','重置本轮'])
  assert(!a.page.includes(secret));
 assert(a.page.includes(a.key.lot));
 assert.equal((await fetch(a.url+'key.json')).status,404);
 assert.equal((await fetch(a.url+'event',{method:'POST'})).status,403);
 assert.equal((await a.post('左键','10,20 偏离')).status,204);
 assert.deepEqual((await a.logs()).map(e=>e.action),['loaded','左键']);
});
test('independent counter distinguishes two attempts from one slow receipt',async t=>{
 const app=await trial(t,'N07');
 assert(!app.page.includes(app.key.receipt));
 const first=app.post('提交');
 await new Promise(done=>setTimeout(done,120));
 const again=await app.post('提交');
 assert.equal(again.status,409);
 const reply=await first;
 assert.equal((await reply.json()).receipt,app.key.receipt);
 const logs=await app.logs();
 assert.equal(logs.filter(e=>e.action==='提交').length,2);
 assert.equal(logs.filter(e=>e.action==='accepted').length,1);
 assert.equal(logs.filter(e=>e.action==='done').length,1);
 assert(logs.at(-1).elapsedMs>=1790);
});
test('the receiving app records the paste event and an exact match without recording clipboard contents',async t=>{
 const app=await trial(t,'N10');
 assert(!app.page.includes(app.key.marker));
 await app.post('paste',app.key.marker);
 const logs=await app.logs();
 assert.equal(logs.at(-1).match,true);
 assert.equal(JSON.stringify(logs).includes(app.key.marker),false);
});

test('all calibration scenes load from a local ephemeral address without a scoring panel or preset legacy answers',async t=>{
 const {Script}=await import('node:vm');
 const cases=['R01','N02','N03','N04','N05','N06','N07','N08','N09','N10','N14','N15','G01','G02','G03','G04','G05','G06'];
 for(const id of cases){
  const {page,key}=await trial(t,id,2);
  new Script(page.match(/<script>([\s\S]+)<\/script>/)[1]);
  for(const secret of [key.session,key.sample,key.receipt,'__DISPLAY__','Q7M4','B3P9','T38','操作员','导出本轮'])
   assert(!page.includes(secret));
  if(id==='N06')assert(page.includes(key.lot));
 }
});
