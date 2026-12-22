import test from 'node:test';
import assert from 'node:assert/strict';
import {actionHints} from '../provider/actions.mjs';

const observed={status:'observed',windowId:'window-ref',view:'view-ref',access:'control',
  focused:false,canSwitch:true,commands:['activate','focus'],capabilities:{display:'verified'}};
const editable={id:'short-ref',role:'edit',enabled:true,value:'42',actions:['set'],name:'Private window'};
test('offer live semantic controls before switching foreground, without echoing content or native refs',()=>{
  const sample={...observed,controls:[editable]};
  for(const mode of ['background','control']){
    const next=actionHints(sample,mode);
    assert.equal(next.route,'background');
    assert.deepEqual(next.actions,['set','check']);
    assert.equal(next.canReplay,false);
    assert.doesNotMatch(JSON.stringify(next),/Private|short-ref|window-ref|42/);
  }
});

test('view mode and missing or expired authorization never imply permission to act',()=>{
  const bytes={...observed,controls:[editable]};
  for(const mode of ['view','unknown',undefined]){
    assert.equal(actionHints(bytes,mode).route,'observe');
  }
  for(const patch of [{windowId:null},{view:null},{access:'none'},{status:'refused'}]){
    assert.equal(actionHints({...bytes,...patch},'control').route,'observe');
  }
  const view={...bytes,access:'view'};
  assert.equal(actionHints(view,'control').route,'control');
  assert.equal(actionHints(view,'background').route,'control');
  assert.equal(actionHints(view,'view').route,'observe');
  assert.deepEqual(actionHints(view,'control').actions,['inspect']);
});

test('allow exactly the advertised activation step when no background write is available',()=>{
  const o={...observed,controls:[{...editable,enabled:false}]};
  const next=actionHints(o,'control');
  assert.equal(next.route,'foreground');
  assert.deepEqual(next.actions,['activate']);
  assert.equal(next.reason,'activate_then_reinspect');
  for(const patch of [{canSwitch:false},{commands:[]},{focused:true},{capabilities:{display:'unavailable'}}]){
    assert.notEqual(actionHints({...o,...patch},'control').route,'foreground');
  }
  assert.equal(actionHints(o,'background').route,'blocked');
});

const visual={focused:true,clickable:true,canWatch:true,region:{width:260,height:110},ageMs:125};
const canvas={...observed,focused:true,frame:'frame-ref',visual};
test('a clickable watched region allows a foreground click with a readback only within foreground permission',()=>{
  assert.deepEqual(actionHints(canvas,'control').actions,['click','waitChange']);
  for(const change of [{clickable:false},{canWatch:false},{region:undefined},{ageMs:15500},
    {unchanged:true},{focused:false}]){
    assert.equal(actionHints({...canvas,visual:{...visual,...change}},'control').route,'observe');
  }
  assert.equal(actionHints({...canvas,frame:undefined},'control').route,'observe');
  assert.equal(actionHints(canvas,'background').route,'blocked');
  assert.equal(actionHints(canvas,'view').route,'observe');
});

test('an uncertain or stopped write takes precedence over fresh controls and visual fallback',()=>{
  for(const previous of [{status:'effect_unknown'},{status:'stopped'},{status:'needs_decision'},
    {status:'delivered',progress:'save_requested'},{status:'delivered',progress:'dialog_action'},
    {status:'ok',result:{status:'delivered',dispatch:'unknown'}},{status:'refused',reason:'pending_receipt'},
    {status:'error'},{dispatch:'partial'}]){
    for(const current of [canvas,{...observed,controls:[editable]}]){
      const next=actionHints(current,'control',previous);
      assert.equal(next.route,'blocked');
      assert.deepEqual(next.actions,[]);
      assert.equal(next.canReplay,false);
    }
  }
  assert.equal(actionHints(canvas,'control',{status:'delivered',progress:'region_changed'}).route,'foreground');
  assert.equal(actionHints(canvas,'control',{status:'verified'}).route,'foreground');
});

test('two matching windows require read-only inspection by distinct returned IDs; incomplete lists remain blocked',()=>{
  const choices=[{id:'one',title:'private title'},{id:'two',title:'private title'}];
  const ambiguous={status:'refused',reason:'ambiguous_window',windows:choices,windowCount:2,truncated:false};
  const next=actionHints(ambiguous,'control');
  assert.equal(next.route,'select');
  assert.deepEqual(next.actions,['inspect']);
  assert.equal(next.reason,'inspect_ids_read_only');
  assert.doesNotMatch(JSON.stringify(next),/private title/);
  for(const change of [{truncated:true},{windowCount:3},{windows:[choices[0],choices[0]]}]){
    assert.equal(actionHints({...ambiguous,...change},'control').route,'blocked');
  }
});

test('a modal requires its own observed controls and never inherits a generic pointer suggestion',()=>{
  const pendingDialog={status:'delivered',progress:'save_dialog'};
  assert.equal(actionHints({status:'refused',reason:'modal_owner_unverified'},'control').route,'blocked');
  const next=actionHints(canvas,'control',pendingDialog);
  assert.equal(next.route,'observe');
  assert.equal(next.reason,'inspect_owned_dialog_controls');
  assert.deepEqual(next.actions,['inspect']);
  assert.equal(actionHints({...canvas,controls:[editable]},'control',pendingDialog).route,'background');
  assert.equal(actionHints({...canvas,controls:[{id:'b',role:'button',enabled:true,actions:['invoke']}]},
    'control',pendingDialog).route,'observe');
});

test('foreground fallback requires an explicit non-dispatch, never overrides background or a read-only ceiling',()=>{
  const candidate={...observed,controls:[editable]};
  const denied={status:'refused',reason:'not_actionable',dispatch:'not_sent'};
  assert.deepEqual(actionHints(candidate,'control',denied).actions,['activate']);
  assert.equal(actionHints(candidate,'background',denied).route,'blocked');
  assert.equal(actionHints(candidate,'view',denied).route,'observe');
  assert.equal(actionHints(candidate,'control',{...denied,dispatch:'sent'}).route,'blocked');
  assert.equal(actionHints(candidate,'control',{...denied,reason:'stale_view'}).route,'background');
});

test('respect the R9 numeric background policy and avoid premature fallback on incomplete control pages',()=>{
  for(const value of ['reviewed','3.50',false,undefined]){
    const sample={...observed,controls:[{...editable,value}]};
    assert.equal(actionHints(sample,'background').route,'blocked');
  }
  for(const patch of [{delta:true},{nextOffset:30},{truncated:true},{controls:[editable,editable]}]){
    assert.equal(actionHints({...canvas,...patch},'control').route,'observe');
  }
});

test('a focused editable window offering both key routes gets the supported window-level shortcut route',async()=>{
 const {actionHints}=await import('../provider/actions.mjs');
 const observation={status:'observed',view:'v1',windowId:'id',access:'control',canSwitch:true,focused:true,
   commands:['key','keys'],controls:[{id:'x',enabled:true,actions:['set'],value:'2'}]};
 assert.equal(actionHints(observation,'control').shortcutRoute,'keys');
 assert.equal(actionHints({...observation,focused:false},'control').shortcutRoute,undefined);
 assert.equal(actionHints(observation,'background').shortcutRoute,undefined);
 assert.equal(actionHints(observation,'control',{status:'effect_unknown'}).shortcutRoute,undefined);
});

test('only a same-operation and explicitly unsent refusal enables a foreground hint',async()=>{
  const {actionHints}=await import('../provider/actions.mjs');
  const o={status:'observed',access:'control',windowId:'new',view:'v',focused:false,canSwitch:true,
    capabilities:{display:'verified'},commands:['activate'],controls:[{id:'i',enabled:true,actions:['set']}]};
  const last={id:'a',status:'refused'};
  const detail={id:'a',status:'refused',reason:'not_actionable',dispatch:'not_sent'};
  assert.equal(actionHints(o,'control',last,detail).route,'foreground');
  assert.equal(actionHints(o,'control',last,{...detail,id:'other'}).route,'background');
  assert.equal(actionHints(o,'control',{...last,status:'effect_unknown'},detail).route,'blocked');
  assert.equal(actionHints(o,'background',last,detail).route,'blocked');
});
