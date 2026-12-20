import test from 'node:test';
import assert from 'node:assert/strict';
import {OnDemand} from '../on-demand.mjs';

function setup(){
 const windows=['One','Two'].map((title,i)=>({identity:'identity-'+i,title,app:'Editor',handle:String(i+1)}));
 let actions=0;
 const desktop=new OnDemand({dir:'.',list:async()=>windows,open:row=>({
  async scan(){return {identity:row.identity,controls:[]};},async act(){actions++;},close(){}
 }),report:()=>{}});
 desktop.grant('test','control');
 return {desktop,windows,count:()=>actions};
}
test('ambiguous apps return choices, explicit switching retires the old view',async()=>{
 const {desktop,count}=setup();
 const choices=await desktop.call('test','a','inspect',{window:'Editor'});
 assert.equal(choices.windows.length,2);
 const first=await desktop.call('test','b','inspect',{window:choices.windows[0].id});
 assert.equal(first.status,'observed');
 const second=await desktop.call('test','c','inspect',{window:'Two'});
 assert.equal(second.status,'observed');
 assert.notEqual(first.view,second.view);
 assert.notEqual((await desktop.call('test','d','run',{base:first.view,steps:[{op:'invoke',ref:'x'}]})).status,'verified');
 assert.equal(count(),0);
 desktop.stop();
 assert.equal((await desktop.call('test','e','inspect',{})).status,'refused');
});
test('missing target never falls back to the only visible window',async()=>{
 const {desktop,windows}=setup();windows.pop();
 assert.equal((await desktop.call('test','a','inspect',{window:'wrong'})).reason,'window_not_found');
 assert.equal((await desktop.call('test','b','inspect',{})).status,'observed');
});

test('cold start needs a bounded single-use capability and dispatches Calculator only once',async t=>{
 const {mkdtemp,rm}=await import('node:fs/promises');
 const {tmpdir}=await import('node:os');
 const {join}=await import('node:path');
 const dir=await mkdtemp(join(tmpdir(),'coffee-cold-'));t.after(()=>rm(dir,{recursive:true,force:true}));
 let count=0;
 const service=new OnDemand({dir,list:async()=>[],report:()=>{},launch:async()=>{count++;}});
 service.grant('lease','control');
 const get=()=>service.call('lease','observation','inspect',{window:'Calculator'});
 const view=await get();
 assert.equal(view.reason,'app_not_running');
 const step={op:'launch',ref:view.launchRef};
 const run=(id,action)=>service.call('lease',id,'run',{base:view.view,steps:[action]});
 await run('invalid',{...step,path:'other.exe'});
 assert.equal(count,0);
 assert.equal((await run('once',step)).status,'delivered');
 await run('again',step);
 assert.equal(count,1);
 assert.equal((await get()).launchRef,undefined);
});

test('session failures are distinct from a window mismatch and never echo raw device errors',async()=>{
 for(const reason of ['desktop_session_disconnected','desktop_session_locked','desktop_session_unknown','raw secret']){
  const desktop=new OnDemand({dir:'.',list:async()=>{throw Error(reason);},report:()=>{}});
  assert.equal(desktop.grant('g','control'),true);
  const result=await desktop.call('g','one','inspect',{window:'Editor'});
  assert.equal(result.reason,reason.startsWith('desktop_session_')?reason:'window_unavailable');
  assert.equal(result.view,undefined);
  assert.equal((await desktop.call('g','two','run',{})).status,'refused');
  desktop.stop();
 }
});

test('automatic OCR reports empty, missing and failed reads without uploading pixels',async()=>{
 let images=0;
 for(const [expected,readText] of [
   ['empty',async()=>({identity:'app',text:''})],
   ['read',async()=>({identity:'app',text:'Q42'})],
   ['unavailable',undefined],['failed',async()=>{throw Error('private');}]
 ]){
  const d=new OnDemand({dir:'.',list:async()=>[{identity:'app',title:'Chart',app:'Demo'}],
   report:()=>{},open:()=>({scan:async()=>({identity:'app',controls:[]}),readText,
    capture:async()=>{images++;},close(){}})});
  d.grant('g','view');
  const result=await d.call('g','obs','inspect',{window:'Chart',ocr:true});
  assert.equal(result.ocrStatus,expected);
  assert.equal(result.ocr,expected==='read'?'Q42':expected==='empty'?'':undefined);
  assert.equal(result.frame,undefined);assert.equal(result.image,undefined);
  assert.equal(JSON.stringify(result).includes('private'),false);
  d.stop();
 }
 assert.equal(images,0);
});

test('a lock revokes the device grant even if the same window later reappears',async()=>{
 for(const failAt of ['list','scan']){
  let locked=true;
  const fail=where=>{if(locked&&failAt===where)throw Error('desktop_session_locked');};
  const desktop=new OnDemand({dir:'.',report:()=>{},list:async()=>{
   fail('list');return [{identity:'original',app:'Example',title:'Window'}];
  },open:()=>({close(){},async scan(){fail('scan');return {identity:'original',controls:[]};}})});
  desktop.grant('old','control');
  const read=grant=>desktop.call(grant,'req','inspect',{window:'Window'});
  assert.equal((await read('old')).reason,'desktop_session_locked');
  locked=false;
  assert.equal((await read('old')).reason,'grant');
  assert.equal(desktop.grant('new','view'),true);
  assert.equal((await read('new')).status,'observed');
  desktop.stop();
 }
});

test('classic Notepad gets one app-bound cold launch only after foreground consent',async t=>{
 const {mkdtemp,rm}=await import('node:fs/promises');
 const {tmpdir}=await import('node:os');
 const {join}=await import('node:path');
 const dir=await mkdtemp(join(tmpdir(),'coffee-launch-'));
 t.after(()=>rm(dir,{recursive:true,force:true}));
 const opened=[];
 let rows=[];
 const app=new OnDemand({dir,list:async()=>rows,report:()=>{},launch:async(_signal,name)=>opened.push(name)});
 const inspect=(grant,window='记事本')=>app.call(grant,'ob','inspect',{window});
 const run=(v,id)=>app.call('with-focus',id,'run',{base:v.view,steps:[{op:'launch',ref:v.launchRef}]});
 app.grant('view','view');assert.equal((await inspect('view')).launchRef,undefined);app.stop();
 app.grant('control','control');assert.equal((await inspect('control')).launchRef,undefined);app.stop();
 app.grant('with-focus','control',true);
 assert.equal((await inspect('with-focus','arbitrary.exe')).launchRef,undefined);
 const old=await inspect('with-focus','Notepad');
 assert.equal(old.reason,'app_not_running');
 rows=[{app:'notepad',title:'Other',identity:'other'}];
 assert.equal((await run(old,'raced')).reason,'inspect_first');
 rows=[];
 const v=await inspect('with-focus');
 assert.equal((await run(v,'one')).status,'delivered');
 await run(v,'two');
 assert.deepEqual(opened,['notepad']);
 app.stop();
});

test('only the operator-bound saved Notepad tab may close once, followed by its owned Open dialog',async t=>{
 const {mkdtemp,rm}=await import('node:fs/promises');
 const {tmpdir}=await import('node:os');
 const {join}=await import('node:path');
 const dir=await mkdtemp(join(tmpdir(),'coffee-reopen-'));t.after(()=>rm(dir,{recursive:true,force:true}));
 const note={identity:'9/42/1',app:'Notepad',title:'Saved'};
 const dialog={identity:'10/42/2',owner:note.identity,app:'Notepad',title:'Open'};
 const rows=[note],sent=[];
 let path='',permit;
 const target={grant:'g',owner:note.identity,path:join(dir,'only.txt'),phase:'saved'};
 const app=new OnDemand({dir,list:async()=>rows,report:()=>{},testDocument:()=>permit,
  open:row=>({close(){},async scan(){
   return {identity:row.identity,provider:'omp',commands:['menu'],controls:row===dialog?[
    {role:'edit',id:'name',name:'File name',value:path,actions:['set']},
    {role:'button',id:'ok',name:'Open',actions:['invoke']}]:[]};
  },async command(step){
   sent.push(step.value);
   if(step.value==='openTestDocument'){rows.push(dialog);return {effect:'dialog_requested'};}
   return {effect:'close_requested'};
  },async act(step){sent.push(step.op);if(step.op==='set')path=step.value;}})
 });
 app.grant('g','control',true);
 let n=0;
 const inspect=window=>app.call('g','inspect'+ ++n,'inspect',{window});
 const run=(base,step)=>app.call('g','action'+ ++n,'run',{base,steps:[step]});
 const close={op:'menu',value:'closeTestDocument'},open={op:'menu',value:'openTestDocument'};
 for(permit of [undefined,{...target,owner:'other'},{...target,grant:'old'}])
  assert.equal((await run((await inspect('Saved')).view,close)).status,'refused');
 assert.deepEqual(sent,[]);
 permit=target;
 const saved=await inspect('Saved');
 assert.equal(saved.documentMenu,close.value);
 assert.equal((await run(saved.view,close)).effect,'close_requested');
 assert.equal((await run((await inspect('Saved')).view,close)).status,'refused');
 permit={...target,phase:'closed'};
 const blank=await inspect('Saved');
 assert.equal((await run(saved.view,open)).status,'refused');
 assert.equal((await run(blank.view,open)).effect,'dialog_requested');
 permit={...target,phase:'opening',dialog:dialog.identity,filenameRef:'name',openRef:'ok'};
 const modal=await inspect('Open');
 const set={op:'set',ref:'name',value:target.path},invoke={op:'invoke',ref:'ok'};
 assert.equal((await run(modal.view,{...set,value:join(dir,'decoy.txt')})).status,'refused');
 assert.equal((await run((await inspect('Open')).view,invoke)).status,'refused');
 const entered=await run((await inspect('Open')).view,set);
 assert.equal(entered.status,'verified');
 assert.equal((await run(entered.nextView,invoke)).status,'delivered');
 await run(entered.nextView,invoke);
 assert.deepEqual(sent,['closeTestDocument','openTestDocument','set','invoke']);
 app.stop();
});
