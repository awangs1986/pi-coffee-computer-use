import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {once,lookup} from '../provider/receipts.mjs';
import {desktopReply} from '../provider/reply.mjs';

test('a verified disk witness resolves only the exact sent pending save and preserves the device result',()=>{
 const result={status:'effect_unknown',id:'save-id',reason:'pending_receipt',dispatch:'sent',
    fileEvidence:{state:'disk_verified',bytes:6,sha256:'a'.repeat(64)}};
 const row={id:'save-id',status:'verified',progress:'waiting_reopen'};
 const ok=desktopReply(true,result,row);
 assert.equal(ok.status,'ok');
 assert.equal(ok.result.status,'effect_unknown');
 assert.equal(ok.result.progress,'waiting_reopen');
 assert.equal(ok.reason,undefined);
 assert.equal(desktopReply(true,result,{...row,id:'other'}).status,'effect_unknown');
 assert.equal(desktopReply(true,{...result,dispatch:'unknown'},row).status,'effect_unknown');
 assert.equal(desktopReply(true,{...result,fileEvidence:{state:'changed'}},row).status,'effect_unknown');
});

async function context(t){
 const root=await mkdtemp(join(tmpdir(),'r12-proof-'));
 t.after(()=>rm(root,{recursive:true,force:true}));
 const binding={scope:'owner',task:'task',generation:'1',target:{revision:'rev',purpose:'testing'}};
 const req={operationId:'save1',arguments:{},savePath:'C:/work/new.txt',window:'editor-original'};
 const disk={state:'disk_verified',sha256:'4'.repeat(64),bytes:20};
 await once(root,binding,req,async()=>({status:'ok',result:{status:'delivered',id:'save-id',progress:'waiting_reopen',dispatch:'sent',fileEvidence:disk}}));
 return {root,binding,req,disk};
}
test('a close is recorded only for the exact application window after a verified save',async t=>{
 const {recordClosure,wasClosed}=await import('../provider/receipts.mjs');
 const {root,binding,req}=await context(t);
 const close={status:'verified',dispatch:'sent',effect:'window_closed'};
 assert.equal(await wasClosed(root,binding,'save1','view-2'),false);
 await recordClosure(root,binding,req.window,{...close,status:'effect_unknown'});
 await recordClosure(root,binding,'different',close);
 assert.equal(await wasClosed(root,binding,'save1','view-2'),false);
 await recordClosure(root,binding,req.window,close);
 assert.equal(await wasClosed(root,binding,'save1',req.window),false);
 assert.equal(await wasClosed(root,binding,'save1','view-2'),true);
 assert.equal(await wasClosed(root,{...binding,scope:'other'},'save1','view-2'),false);
});

test('same text in another app is insufficient: require closure, trusted path, fresh control value and disk evidence',async t=>{
 const {recordClosure,verifyReopenedText}=await import('../provider/receipts.mjs');
 const {root,binding,req,disk}=await context(t);
 const spec={path:req.savePath,expectedText:'first\nsecond'};
 const observed={status:'observed',windowId:'window2',controls:[{id:'edit',value:'first\r\nsecond',valueTruncated:false}]};
 const verify=(s=spec,o=observed,d=disk)=>verifyReopenedText(root,binding,'save1',s,o,'edit',d);
 assert.equal(await verify(),false);
 await recordClosure(root,binding,req.window,{status:'verified',dispatch:'sent',effect:'window_closed'});
 assert.equal(await verify({...spec,path:'C:/different.txt'}),false);
 assert.equal(await verify(spec,observed,{...disk,sha256:'f'.repeat(64)}),false);
 assert.equal(await verify(spec,{...observed,controls:[{id:'edit',value:'first',valueTruncated:true}]}),false);
 assert.equal(await verify(),true);
 assert.equal((await lookup(root,binding,'save1')).result.progress,'reopened');
});
