import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {createWork} from './work.mjs';

const save={operationId:'save',base:'view',steps:[{op:'keys',keys:['Ctrl+S']}]};
const close={operationId:'close',base:'view',steps:[{op:'keys',keys:['Alt+F4']}]};
async function fixture(t){
 const root=await mkdtemp(join(tmpdir(),'coffee-work-'));
 t.after(()=>rm(root,{recursive:true,force:true}));
 const path=join(root,'document.txt'),expectedText='第一行\n第二行';
 await writeFile(path,'');
 const calls=[];
 const desktop={
  async inspect({window}){
   const pid=window==='original'?1:window==='other'?2:3;
   return {status:'observed',access:'control',executor:'cua',view:'view',windowId:window,
    _target:{pid,birth:'instance-'+pid,window_id:pid+4},
    controls:[{id:'body',value:expectedText,valueTruncated:false}]};
  },
  async run({steps}){
   const chord=steps[0].keys[0];
   calls.push(chord);
   if(chord==='Ctrl+S'){
    await writeFile(path,'\ufeff第一行\r\n第二行','utf16le');
    return {status:'effect_unknown',dispatch:'sent',effect:'save_requested'};
   }
   return {status:'verified',dispatch:'sent',effect:'window_closed'};
  }
 };
 const options={root,mode:'control',desktop,current:async()=>true,
  binding:{scope:'account',task:'task',generation:1,target:{purpose:'testing',revision:'device'}},
  saveTarget:async()=>({path,expectedText}),
  openDocument:async file=>{
   assert.equal(file,path);
   calls.push('open');
   return {pid:3,birth:'instance-3'};
  }};
 const work=await createWork(options);
 const first=await work.inspect({window:'original'});
 assert.equal(first._target,undefined);
 return {work,options,calls,path};
}

test('verified disk change permits same-turn close, then only the trusted new instance proves reopen',async t=>{
 const {work,calls}=await fixture(t);
 const result=await work.run(save);
 assert.equal(result.status,'verified');
 assert.equal(result.progress,'waiting_reopen');
 assert.equal(result.fileEvidence.encoding,'utf16le-bom');
 assert.equal((await work.reopen('save')).dispatch,'not_sent');
 await work.inspect({window:'original'});
 assert.equal((await work.run(close)).effect,'window_closed');
 assert.equal((await work.reopen('save')).effect,'launch_requested');
 await work.reopen('save');
 await work.inspect({window:'other'});
 assert.equal(await work.verifyReopenedText('save',{ref:'body'}),false);
 await work.inspect({window:'opened'});
 assert.equal(await work.verifyReopenedText('save',{ref:'body'}),true);
 assert.equal((await work.receipt('save')).progress,'reopened');
 assert.deepEqual(calls,['Ctrl+S','Alt+F4','open']);
});

test('lost delivery receipt freezes writes across reconnect even if the file later matches',async t=>{
 const {work,options,calls}=await fixture(t);
 const action=options.desktop.run;
 options.desktop.run=async args=>{
  await action(args);
  throw Error('reply lost');
 };
 assert.equal((await work.run(save)).status,'effect_unknown');
 const next=await createWork(options);
 await next.inspect({window:'original'});
 assert.equal((await next.run(save)).status,'effect_unknown');
 assert.equal((await next.run(close)).dispatch,'not_sent');
 assert.equal((await next.reopen('save')).dispatch,'not_sent');
 assert.deepEqual(calls,['Ctrl+S']);
});

test('Closing another tab cannot attest the saved document, the matching tab can',async t=>{
 const {work,options}=await fixture(t);
 const base=options.desktop.inspect;
 let label='test';
 options.desktop.inspect=async q=>{
  const v=await base(q);
  v._target.document=label;
  return v;
 };
 await work.inspect({window:'original'});
 assert.equal((await work.run(save)).progress,'waiting_reopen');
 options.desktop.run=async()=>({status:'verified',dispatch:'sent',effect:'document_closed'});
 const tab={...close,steps:[{op:'key',key:'Ctrl+W'}]};
 label='unrelated';
 await work.inspect({window:'original'});
 await work.run(tab);
 assert.equal((await work.reopen('save')).dispatch,'not_sent');
 label='test';
 await work.inspect({window:'original'});
 await work.run({...tab,operationId:'selected-tab'});
 assert.equal((await work.reopen('save')).effect,'launch_requested');
});
