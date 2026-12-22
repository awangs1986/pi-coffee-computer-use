import test from 'node:test';
import assert from 'node:assert/strict';
import {createDesktop} from './preview.mjs';
import {OnDemand} from './pi/on-demand.mjs';
import {randomUUID} from 'node:crypto';
import {tmpdir} from 'node:os';
import {mkdtemp,rm} from 'node:fs/promises';
import {join} from 'node:path';
const row={app:'Editor',title:'Demo',handle:'113',identity:'113/512/1234567/2',owner:null};
async function harness(t){
 const log=[],state={live:row};
 const dir=await mkdtemp(join(tmpdir(),'window-choice-'));
 t.after(()=>rm(dir,{force:true,recursive:true}));
 const open=()=>({
  close:()=>true,
  async scan(){log.push('native');return {identity:row.identity,provider:'windows',display:'available',controls:[{id:'live',name:'Edit',role:'edit',enabled:true,actions:['set'],value:'fresh'}]}}
 });
 const connect=async signal=>{
  if(state.missing)throw Error('driver_unavailable');
  log.push('start');
  return {close:async()=>{log.push('stop');return !state.lost},
   async call(n,args){
    assert.equal(n,'get_window_state');assert.equal(args.include_screenshot,false);
    assert.equal(args.pid,512);assert.equal(args.window_id,113);
    if(signal.aborted)throw Error('stopped');
    log.push('read');if(state.changed)state.live={...row,identity:'113/512/9999999/2'};
    if(state.blocked)await state.blocked;
    return {pid:512,window_id:113,elements:[
     {label:'Edit',value:'ABC',is_password:false,role:'Edit',element_token:'secret-token',enabled:true,actions:['set_value']},
     {label:'NeverReturn',value:'secret-value',role:'Edit',is_password:true}
    ],observations:[{label:'Label',role:'Text'}]};
   }};
 };
 const d=createDesktop(OnDemand,{dir,list:async()=>[state.live],open,report:()=>{}},connect);
 const inspect=()=>d.call('read',randomUUID(),'inspect',{window:'Demo'});
 return {d,log,state,inspect};
}
test('one scoped read driver, fresh controls, no input authority or protected values',async t=>{
 const {d,log,inspect}=await harness(t);assert.ok(d.grant('read','view'));
 const a=await inspect(),b=await inspect();
 assert.equal(a.executor,'cua');assert.equal(a.windowId,b.windowId);
 assert.equal(a.controls.length,2);assert.equal(a.controls[0].value,'ABC');
 assert.deepEqual(a.controls[0].actions,[]);
 assert.doesNotMatch(JSON.stringify(a),/secret|NeverReturn/);
 assert.equal((await d.call('read',randomUUID(),'run',{base:a.view,steps:[]})).reason,'view_only');
 assert.ok(await d.stop());assert.deepEqual(log,['start','read','read','stop']);
 assert.ok(d.grant('edit','control',true));
 const c=await d.call('edit',randomUUID(),'inspect',{window:a.windowId});
 assert.equal(c.executor,'windows');assert.equal(c.controls[0].value,'fresh');
 assert.notEqual(c.view,a.view);assert.equal(log.at(-1),'native');
 assert.ok(await d.stop());
});
test('missing driver retains the original route for the whole read grant',async t=>{
 const {d,state,log,inspect}=await harness(t);state.missing=true;
 assert.ok(d.grant('read','view'));
 assert.equal((await inspect()).executor,'windows');assert.deepEqual(log,['native']);await d.stop();
});
test('replaced window never receives old controls or an automatic fallback',async t=>{
 const {d,state,log,inspect}=await harness(t);state.changed=true;
 assert.ok(d.grant('read','view'));const a=await inspect();
 assert.notEqual(a.status,'observed');assert.equal(a.controls,undefined);assert.ok(!log.includes('native'));
 await d.stop();
});
test('unconfirmed stop blocks promotion to control',async t=>{
 const {d,state,inspect}=await harness(t);state.lost=true;
 d.grant('read','view');await inspect();assert.equal(await d.stop(),false);assert.equal(d.grant('edit','control',true),false);
});
test('cancellation invalidates pending observations',async t=>{
 const {d,state,log,inspect}=await harness(t);let release;
 state.blocked=new Promise(r=>{release=r});d.grant('read','view');const pending=inspect();
 await new Promise(r=>setImmediate(r));assert.ok(log.includes('read'));
 const cleanup=d.stop();release();assert.notEqual((await pending).status,'observed');await cleanup;
 assert.ok(!log.includes('native'));
});

test('unavailable preview never triggers a native write, subsequent read stays native',async t=>{
 const {d,state,inspect,log}=await harness(t);
 state.missing=true;d.grant('read','view');
 const a=await inspect();state.missing=false;
 const b=await inspect();assert.equal(b.executor,'windows');
 assert.equal((await d.call('read',randomUUID(),'run',{base:a.view,steps:[]})).reason,'view_only');
 assert.deepEqual(log,['native','native']);assert.ok(await d.stop());
});
test('a direct control grant never starts Cua',async t=>{
 const {d,log}=await harness(t);
 assert.ok(d.grant('control','control',true));
 const r=await d.call('control',randomUUID(),'inspect',{window:'Demo'});
 assert.equal(r.executor,'windows');assert.deepEqual(log,['native']);assert.ok(await d.stop());
});
