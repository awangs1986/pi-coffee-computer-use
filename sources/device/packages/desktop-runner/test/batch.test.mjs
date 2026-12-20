import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {Desktop} from '../desktop.mjs';

const plan = {base:'',steps:[
  {op:'set',ref:'sync',value:true},
  {op:'wait',ref:'sync',value:true,timeoutMs:500},
  {op:'invoke',ref:'apply'},
  {op:'check',ref:'result',value:'Applied'}
]};
async function fixture(t) {
  const dir=await mkdtemp(join(tmpdir(),'coffee-actions-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const ui={checked:false,done:false,images:0,clicks:0,identity:'one',async scan(){
    return {identity:this.identity,controls:[
      {id:'sync',role:'check',name:'Vertical sync',value:this.checked,actions:['set']},
      {id:'apply',role:'button',name:'Apply',actions:['invoke']},
      {id:'result',role:'text',name:'Status',value:this.done?'Applied':'Ready',actions:[]}]};
    }, async act(step){if(step.op==='set')this.checked=step.value;else{this.clicks++;this.done=true;}},
    async capture(){this.images++;throw Error('unexpected image');}};
  const make=()=>new Desktop({driver:ui,dir,identity:'one',maxAccess:'control'});
  const client=make();client.grant('lease1','control');
  const inspect=await client.call('lease1','op-1','inspect',{});
  return {client,ui,make,body:{...plan,base:inspect.view}};
}
test('inspect and run use one verified batch, no screenshots; repeated delivery has one effect',async t=>{
 const {client,ui,body,make}=await fixture(t);
 const result=await client.call('lease1','op-2','run',body);
 assert.equal(result.status,'verified');
 assert.equal(result.verifiedThrough,4);
 assert.deepEqual(result.changes.map(c=>c.id).sort(),['result','sync']);
 assert.equal((await client.call('lease1','op-2','run',body)).status,'verified');
 const restarted=make();restarted.grant('lease1','control');
 assert.equal((await restarted.call('lease1','op-2','run',body)).status,'verified');
 assert.equal(ui.clicks,1);
 assert.equal(ui.images,0);
});
test('access and whole-plan validation precede input; stale views never click',async t=>{
 const {client,ui,body}=await fixture(t);
 const invalid={...body,steps:[...body.steps,{op:'eval',script:'anything'}]};
 assert.equal((await client.call('lease1','bad','run',invalid)).status,'refused');
 assert.equal(ui.checked,false);
 client.stop();client.grant('view','view');
 assert.equal((await client.call('view','viewop','run',body)).status,'refused');
 client.stop();client.grant('lease2','control');
 assert.equal((await client.call('lease2','stale','run',body)).status,'refused');
 ui.identity='another';
 assert.equal((await client.call('lease2','wrong','inspect',{})).status,'refused');
 assert.equal(ui.clicks,0);
});
test('an input with uncertain result cannot be retried, even with a fresh id',async t=>{
 const {client,ui,body}=await fixture(t);
 ui.act=async()=>{ui.clicks++;throw Error('broken pipe')};
 for (const id of ['a','a','b']) assert.equal((await client.call('lease1',id,'run',body)).status,'effect_unknown');
 assert.equal(ui.clicks,1);
});
test('stop cancels local waits without executing subsequent steps',async t=>{
 const {client,ui,body}=await fixture(t);
 const waiting=client.call('lease1','wait','run',{...body,steps:body.steps.slice(1)});
 setTimeout(()=>client.stop(),25);
 const result=await waiting;
 assert.equal(result.status,'stopped');
 assert.equal(ui.clicks,0);
});
test('a changed dialog does not silently accept inputs aimed at the old window',async t=>{
 const {client,ui,body}=await fixture(t);
 ui.identity='two';
 assert.equal((await client.call('lease1','dialog','run',body)).status,'refused');
 assert.equal(ui.checked,false);
});
test('a previously enabled option is never toggled off',async t=>{
 const {client,ui,body}=await fixture(t);ui.checked=true;
 ui.act=async step=>{assert.equal(step.op,'invoke');ui.done=true;};
 assert.equal((await client.call('lease1','noop','run',body)).status,'verified');
});
test('an unchanged condition cannot verify an invocation, or authorize another write',async t=>{
 const {client,ui,body}=await fixture(t);
 const result=await client.call('lease1','no-effect','run',{...body,steps:[
   {op:'invoke',ref:'apply'},{op:'check',ref:'sync',value:false},{op:'set',ref:'sync',value:true}
 ]});
 assert.equal(result.status,'effect_unknown');
 assert.equal(result.verifiedThrough,0);
 assert.equal(ui.checked,false);
});
test('readback must match the same unique control, not its replacement',async t=>{
 const {client,ui,body}=await fixture(t);
 const scan=ui.scan.bind(ui);
 ui.scan=async()=>{const state=await scan();if(ui.checked)state.controls[0].id='replaced';return state;};
 const result=await client.call('lease1','changed-id','run',{...body,steps:[
   {op:'set',find:{role:'check',name:'Vertical sync'},value:true}
 ]});
 assert.equal(result.status,'effect_unknown');
 assert.equal(result.verifiedThrough,0);
});
test('a screenshot failure still returns controls, and long lists can be read in pages',async t=>{
 const {client,ui}=await fixture(t);
 ui.scan=async()=>({identity:'one',controls:Array.from({length:82},(_,i)=>({id:String(i),role:'text',name:'Item '+i,value:i,actions:[]}))});
 const first=await client.call('lease1','long1','inspect',{image:true});
 assert.equal(first.status,'observed');
 assert.equal(first.capture,'unavailable');
 assert.equal(first.controls.length,60);
 assert.equal(first.nextOffset,60);
 const rest=await client.call('lease1','long2','inspect',{offset:first.nextOffset});
 assert.equal(rest.controls[0].id,'60');assert.equal(rest.controls.length,22);
 assert.equal(rest.nextOffset,undefined);
});
test('a fresh frame permits only the first click and is never reused',async t=>{
 const {client,ui}=await fixture(t);
 ui.capture=async()=>({identity:'one',data:Buffer.alloc(80),clickable:true,width:10,height:10});
 ui.click=async()=>{ui.clicks++;ui.done=true;};
 const {view,frame}=await client.call('lease1','capture','inspect',{image:true});
 const click={op:'click',frame,x:5,y:8};
 const result=await client.call('lease1','point','run',{base:view,steps:[click,{op:'check',ref:'result',value:'Applied'}]});
 assert.equal(result.status,'verified');
 assert.equal((await client.call('lease1','old','run',{base:result.nextView,steps:[click]})).status,'refused');
 assert.equal(ui.clicks,1);
});
test('OCR is explicit, bounded, text-only and cannot produce a mouse frame',async t=>{
 const {client,ui}=await fixture(t);
 let calls=0;
 ui.readText=async()=>{calls++;return {identity:'one',text:'测试窗口'.repeat(3000)};};
 const read=await client.call('lease1','read','inspect',{});
 assert.equal(read.ocrAvailable,true);assert.equal(calls,0);
 const text=await client.call('lease1','ocr','inspect',{ocr:true});
 assert.equal(text.status,'observed');assert.equal(calls,1);
 assert.ok(text.ocr.startsWith('测试窗口'));
 assert.ok(Buffer.byteLength(text.ocr)<=3072);
 assert.equal(text.ocrTruncated,true);
 assert.equal(text.frame,undefined);
 assert.equal(text.image,undefined);assert.equal(ui.images,0);
 ui.readText=async()=>({identity:'another',text:'wrong window'});
 const changed=await client.call('lease1','wrong-ocr','inspect',{ocr:true});
 assert.equal(changed.ocr,undefined);
 assert.equal(changed.status,'refused');
});
test('a newer view is required after an unverified write and a second write is never implicit',async t=>{
 const {client,ui,body}=await fixture(t);
 const result=await client.call('lease1','two-writes','run',{...body,steps:[
  {op:'invoke',ref:'apply'},{op:'set',ref:'sync',value:true}
 ]});
 assert.equal(ui.checked,false);
 assert.equal(result.status,'effect_unknown');assert.equal(result.reason,'verify_before_next_input');
 assert.equal(ui.clicks,1);
});
test('select, expand and scroll each require the selected control to confirm its state',async t=>{
 const {client,ui}=await fixture(t);
 let selected=false,expanded=false,vertical=0;
 ui.scan=async()=>({identity:'one',controls:[
   {id:'a',role:'item',name:'A',actions:['select'],selected},
   {id:'tree',role:'treeitem',name:'Options',actions:['expand'],expanded},
   {id:'list',role:'list',name:'Logs',actions:['scroll'],vertical}
 ]});
 ui.act=async step=>{
   if(step.op==='select')selected=true;
   if(step.op==='expand')expanded=step.value;
   if(step.op==='scroll'&&step.value==='down')vertical=15;
 };
 const {view}=await client.call('lease1','inspect2','inspect',{});
 const result=await client.call('lease1','ops','run',{base:view,steps:[
  {op:'select',ref:'a'},{op:'expand',ref:'tree',value:true},{op:'scroll',ref:'list',value:'down'}
 ]});
 assert.equal(result.status,'verified');assert.equal(result.verifiedThrough,3);
 const unchanged=await client.call('lease1','no-scroll','run',{base:result.nextView,steps:[{op:'scroll',ref:'list',value:'down'}]});
 assert.equal(unchanged.status,'effect_unknown');
});
test('a stop during receipt reservation prevents the input and never reuses the old view',async t=>{
 const {client,ui,body}=await fixture(t);
 const pending=client.call('lease1','reservation','run',body);
 client.stop();
 const result=await pending;
 assert.equal(ui.checked,false);
 assert.equal(ui.clicks,0);
 assert.equal(result.status,'stopped');
 assert.equal(client.grant('new','control'),true);
 assert.equal((await client.call('new','old','run',body)).status,'refused');
});
test('truncated control trees do not imply selector uniqueness',async t=>{
 const {client,ui,body}=await fixture(t);
 const scan=ui.scan.bind(ui);
 ui.scan=async()=>({...await scan(),truncated:true});
 const result=await client.call('lease1','partial','run',{...body,steps:[{op:'invoke',find:{role:'button',name:'Apply'}}]});
 assert.equal(result.status,'refused');assert.equal(result.reason,'ambiguous');
 assert.equal(ui.clicks,0);
});
test('a fresh assistant can confirm a lost receipt without a grant or another input',async t=>{
 const {client,ui,body,make}=await fixture(t);
 await client.call('lease1','op-2','run',body);
 client.stop();
 const restarted=make();
 const {createHash}=await import('node:crypto');
 const digest=createHash('sha256').update(JSON.stringify(body)).digest('hex');
 assert.deepEqual(await restarted.receipt('lease1','op-2',digest),{status:'verified',verifiedThrough:4});
 assert.deepEqual(await restarted.receipt('lease1','op-2','0'.repeat(64)),{status:'effect_unknown'});
 assert.deepEqual(await restarted.receipt('other','op-2',digest),{status:'effect_unknown'});
 assert.equal((await restarted.call('lease1','op-2','run',body)).status,'refused');
 assert.equal(ui.clicks,1);
});
test('expired outcomes become unknown without a new write',async t=>{
 const {client,ui,body}=await fixture(t);
 const {createHash}=await import('node:crypto');
 const digest=createHash('sha256').update(JSON.stringify(body)).digest('hex');
 await client.call('lease1','past','run',body);
 client.stop();
 t.mock.timers.enable({apis:['Date'],now:Date.now()+86401000});
 assert.deepEqual(await client.receipt('lease1','past',digest),{status:'effect_unknown'});
 assert.equal(ui.clicks,1);
});

test('the companion CLI describes inline confirmation for Codex and Pi without a special chat command',async()=>{
 const {execFileSync}=await import('node:child_process');
 const {fileURLToPath}=await import('node:url');
 const help=execFileSync(process.execPath,[fileURLToPath(new URL('../device.mjs',import.meta.url)),'--help'],{encoding:'utf8'});
 assert.match(help,/Codex and Pi/);
 assert.match(help,/confirm.*conversation/i);
 assert.doesNotMatch(help,/\/desktop\b/);
});

test('a wait budget violation anywhere in a batch refuses the entire plan before dispatch',async t=>{
 const {client,ui,body}=await fixture(t);
 const steps=[{op:'invoke',ref:'apply'},{op:'wait',ref:'result',value:'Applied',timeoutMs:5000}];
 const result=await client.call('lease1','over','run',{...body,steps,deadlineMs:4500});
 assert.equal(result.status,'refused');assert.equal(ui.clicks,0);
});
test('slow submissions are read back without another button press',async t=>{
 const {client,ui,body}=await fixture(t);
 ui.act=async()=>{ui.clicks++;setTimeout(()=>{ui.done=true;},120);};
 const steps=[{op:'invoke',ref:'apply'},{op:'wait',ref:'result',value:'Applied',timeoutMs:1000}];
 const result=await client.call('lease1','slow','run',{...body,steps});
 assert.equal(result.status,'verified');assert.equal(ui.clicks,1);
});

test('physical activity after inspect stops a focus batch before dispatch and remains private',async t=>{
 const {client,ui}=await fixture(t);
 const scan=ui.scan.bind(ui);
 let input=100,issued=0;
 ui.scan=async()=>({...await scan(),provider:'omp',commands:['focus'],canSwitch:true,
  activity:{foreground:'39',idleMs:2000,lastInput:input}});
 ui.command=async()=>{issued++;return {effect:'focused'};};
 const first=await client.call('lease1','a','inspect',{});
 assert.equal(first.canSwitch,true);
 assert.equal(JSON.stringify(first).includes('lastInput'),false);
 input++;
 const steps=[{op:'focus',ref:'sync'}];
 const result=await client.call('lease1','b','run',{base:first.view,steps});
 assert.equal(issued,0);
 assert.equal(result.reason,'control_lost');
 assert.equal(result.status,'refused');
});

test('inspect distinguishes readable controls, possible setters and permission without trying any input',async t=>{
 const {client,ui}=await fixture(t);
 const scan=ui.scan.bind(ui);
 ui.scan=async()=>({...await scan(),provider:'omp',commands:['menu','focus'],canSwitch:false,focused:false});
 ui.command=async()=>{ui.clicks++;};
 client.grant('readonly','view');
 const read=await client.call('readonly','read','inspect',{});
 assert.deepEqual(read.capabilities,{
  controls:'verified',writeCandidate:true,write:'not_authorized',menu:'not_authorized',
  ocr:'untested',foreground:'not_authorized',region:'untested',window:'untested',
  click:'not_authorized',display:'unknown'
 });
 client.grant('new','control');
 const fresh=await client.call('new','observe','inspect',{since:read.view});
 assert.equal(fresh.delta,false);
 assert.equal(fresh.capabilities.write,'untested');
 assert.equal(fresh.capabilities.menu,'untested');
 assert.equal(fresh.capabilities.foreground,'not_authorized');
 assert.deepEqual([ui.images,ui.clicks,ui.checked],[0,0,false]);
});

test('each requested visual channel reports its own evidence and a failed frame preserves only fresh controls',async t=>{
 const {client,ui}=await fixture(t);
 let mode='dark-monitor';
 const scan=ui.scan.bind(ui);
 ui.scan=async()=>({...await scan(),display:mode==='no-display'?'unavailable':'available'});
 ui.readText=async()=>({identity:'one',text:'local marker'});
 ui.capture=async(_signal,region)=>{
  ui.images++;
  if(mode==='black')throw Error('blank_frame');
  return {identity:'one',data:Buffer.from(mode),width:8,height:8,region,windowWidth:80,windowHeight:80,
    source:'print',dpi:96,seq:ui.images,ageMs:mode==='old'?15001:0,clickable:mode!=='covered'};
 };
 const see=(id,args)=>client.call('lease1',id,'inspect',args);
 const local=await see('local',{ocr:true});
 assert.equal(local.capabilities.ocr,'verified');
 assert.equal(local.observation.images,0);
 assert.equal(local.capabilities.window,'untested');
 const first=await see('region',{image:true,region:{x:2,y:3,width:10,height:10}});
 assert.equal(first.capabilities.region,'verified');
 assert.equal(first.capabilities.window,'untested');
 assert.equal(first.image.data.toString(),'dark-monitor');
 assert.ok(first.frame);
 for(const [kind,reason] of [['no-display','desktop_display_unavailable'],['black','blank_frame'],['old','stale_frame']]){
  mode=kind;
  ui.done=true;
  const result=await see(kind,{image:true});
  assert.equal(result.controls.at(-1).value,'Applied');
  assert.equal(result.capabilities.display,kind==='no-display'?'unavailable':'verified');
  assert.equal(result.capabilities.window,'unavailable');
  assert.equal(result.captureReason,reason);
  assert.equal(result.frame,undefined);
  assert.equal(result.image,undefined);
  assert.equal(result.observation.images,0);
 }
 assert.equal(ui.images,3);
 mode='covered';
 const latest=await see('covered',{image:true});
 assert.equal(latest.capabilities.window,'verified');
 assert.equal(latest.capabilities.click,'unavailable');
 assert.equal(latest.image.data.toString(),'covered');
 assert.equal(latest.frame,undefined);
 const click=await client.call('lease1','stale','run',{base:latest.view,steps:[{op:'click',frame:first.frame,x:1,y:1}]});
 assert.equal(click.reason,'stale_frame');
});

test('a session fence during OCR or image capture retires access before another content read',async t=>{
 const {client,ui}=await fixture(t);
 const scan=ui.scan.bind(ui);
 let reads=0;
 ui.scan=async()=>{reads++;return scan();};
 for(const reason of ['desktop_session_locked','desktop_session_unknown','desktop_session_disconnected']){
  for(const kind of ['ocr','image']){
   ui.capture=ui.readText=async()=>{throw Error(reason);};
   reads=0;
   client.grant('new','control');
   const answer=await client.call('new',kind,'inspect',{[kind]:true});
   assert.deepEqual(answer,{status:'refused',reason});
   assert.equal((await client.call('new','later','inspect',{})).reason,'grant');
   assert.equal(reads,1);
  }
 }
});

test('moving or scaling a canvas invalidates coordinate input and image reuse even for identical bytes',async t=>{
 const {client,ui}=await fixture(t);
 let layout='private-origin/96';
 ui.scan=async()=>({identity:'one',controls:[],layout,display:'available'});
 ui.capture=async()=>({identity:'one',data:Buffer.from('same'),width:8,height:8,clickable:true});
 ui.click=async()=>{ui.clicks++;};
 const observe=since=>client.call('lease1','canvas','inspect',{image:true,since});
 const first=await observe();
 assert.equal(first.capabilities.controls,'unavailable');
 assert.equal(first.capabilities.window,'verified');
 assert.doesNotMatch(JSON.stringify(first),/private-origin/);
 layout='moved/96';
 const moved=await observe(first.view);
 assert.ok(moved.image);
 assert.equal(moved.delta,false);
 layout='moved/144';
 const result=await client.call('lease1','changed-scale','run',{base:moved.view,steps:[{op:'click',frame:moved.frame,x:1,y:1}]});
 assert.equal(result.reason,'stale_frame');
 assert.equal(ui.clicks,0);
});

test('partial control readback never claims that unseen fields were removed',async t=>{
 const {client,ui,body}=await fixture(t);
 const scan=ui.scan.bind(ui);
 ui.scan=async()=>{
  const state=await scan();
  return ui.checked?{...state,controls:state.controls.slice(0,1),truncated:true}:state;
 };
 const result=await client.call('lease1','partial-read','run',{base:body.base,steps:[body.steps[0]]});
 assert.deepEqual(result.changes.map(c=>c.id),['sync']);
 assert.equal(result.truncated,true);
 const page=await client.call('lease1','partial-inspect','inspect',{since:body.base});
 assert.equal(page.delta,false);
 assert.equal(page.reset,'partial');
});
