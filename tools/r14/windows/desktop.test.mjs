import test from 'node:test';
import assert from 'node:assert/strict';
import {createDesktop} from './desktop.mjs';

function fixture(mode='background'){
 const windows=[1,2].map(window_id=>({pid:42,window_id,title:'Draft',app_name:'Editor'}));
 const state={windows,birth:'original',foreground:2,writes:[],text:'',serial:0};
 const guard=async({window_id})=>state.windows.some(w=>w.window_id===window_id)?
  {birth:state.birth,owner:0,focused:window_id===state.foreground,foreground:state.foreground,layout:'100%'}:null;
 async function call(name,args){
  if(name==='list_windows')return {windows:state.windows};
  if(name==='get_window_state')return {pid:42,window_id:args.window_id,truncated:!!state.partial,elements:[
   ...(state.tabs??[]),
   {role:state.document?'Document':'edit',enabled:true,element_token:'private-'+(++state.serial),
    label:'Note',value:state.text,is_password:state.document?undefined:false},
   ...(state.button?[{role:'button',enabled:true,element_token:'do',label:'Confirm'}]:[]),
   {role:'edit',enabled:true,element_token:'secret',label:'secret',value:'secret',is_password:true}
  ],...(args.include_screenshot?{capture_id:'cap',screenshot_frame_valid:true,
    image:{data:state.picture,mimeType:'image/png'}}:{})};
  state.writes.push({name,...args});
  if(state.failure)return state.failure;
  if(name==='set_value')state.text=args.value;
  if(name==='click'&&args.element_token==='do')state.text='Updated';
  if(name==='type_text')state.text+=args.text;
  if(name==='click'&&args.capture_id||name==='drag'||name==='scroll')state.picture='green';
  if(name==='hotkey'&&args.keys.join('+')==='alt+f4')state.windows=state.windows.filter(w=>w.window_id!==args.window_id);
  if(name==='hotkey'&&args.keys.join('+')==='ctrl+w'){
   state.tabs=state.tabs.filter(t=>!t.selected);
   state.text='unrelated content';
  }
  return {effect:'unverifiable'};
 }
 const d=createDesktop({call,guard,mode,current:async()=>true,supports:()=>true,crop:image=>image});
 return {...d,state};
}

test('Only a new control view of the selected window can write Unicode in background',async()=>{
 const {inspect,run,state}=fixture();
 const choices=await inspect({window:'Draft'});
 assert.equal(choices.reason,'ambiguous_window');
 const window=choices.windows[0].id;
 assert.equal((await inspect({window,requestControl:true})).dispatch,'not_sent');
 const seen=await inspect({window});
 assert.equal(seen.access,'view');
 assert.deepEqual(seen.controls[0].actions,[]);
 const edit=await inspect({window,requestControl:true});
 assert.equal(edit.executor,'cua');
 assert.equal(edit.access,'control');
 assert.equal(edit.controls.length,1);
 assert.doesNotMatch(JSON.stringify(edit),/private-|secret/);
 const cmd={base:edit.view,steps:[{op:'set',ref:edit.controls[0].id,value:'中文'}]};
 assert.equal((await run(cmd)).effect,'value_readback');
 assert.equal((await run(cmd)).dispatch,'not_sent');
 const next=await inspect({window,requestControl:true});
 assert.equal((await run({base:next.view,steps:[{op:'activate'}]})).dispatch,'not_sent');
 assert.deepEqual(state.writes,[{name:'set_value',value:'中文',element_token:'private-2',delivery_mode:'background'}]);
});

test('Background invocation must satisfy its postcondition. A replacement cannot inherit access',async()=>{
 const {inspect,run,state}=fixture();
 state.button=true;
 const {windows}=await inspect({window:'Editor'});
 const window=windows[0].id;
 await inspect({window});
 const control=await inspect({window,requestControl:true});
 const steps=[{op:'invoke',ref:control.controls[1].id},{op:'check',ref:control.controls[0].id,value:'Updated'}];
 assert.equal((await run({base:control.view,steps})).effect,'postcondition');
 state.birth='replacement';
 assert.equal((await inspect({window,requestControl:true})).reason,'window_changed');
 assert.equal(state.writes.length,1);
});

test('Treat save as a request, then independently verify the selected window disappeared',async()=>{
 const {inspect,run,state}=fixture('control');
 state.windows[1].title='file.txt - Editor';
 const {windowId:window}=await inspect({window:'file.txt'});
 const save=await inspect({window,requestControl:true});
 const saved=await run({base:save.view,steps:[{op:'keys',keys:['Ctrl+S']}]});
 assert.equal(saved.effect,'save_requested');
 assert.notEqual(saved.status,'verified');
 const close=await inspect({window,requestControl:true});
 assert.equal((await run({base:close.view,steps:[{op:'keys',keys:['Alt+F4']}]})).effect,'window_closed');
 assert.equal(state.windows.length,1);
 assert.equal(state.windows[0].window_id,1);
});

test('A focused local frame maps to the window once and loses its authority on focus change',async()=>{
 const {inspect,run,state}=fixture('control');
 state.picture='orange';
 const window=(await inspect({window:'Draft'})).windows[1].id;
 await inspect({window});
 const request={window,requestControl:true,region:{x:22,y:18,width:90,height:60}};
 const click=({view,frame})=>run({base:view,steps:[{op:'click',frame,x:5,y:3},{op:'waitChange'}]});
 assert.equal((await click(await inspect(request))).effect,'region_changed');
 const next=await inspect(request);
 state.foreground=1;
 assert.equal((await click(next)).dispatch,'not_sent');
 assert.deepEqual(state.writes,[{name:'click',pid:42,window_id:2,count:1,capture_id:'cap',delivery_mode:'foreground',x:27,y:21}]);
});

test('Only foreground controls can type into a Document and perform frame-bound gestures',async()=>{
 const {inspect,run,state}=fixture('control');
 state.document=true;
 const window=(await inspect({window:'Draft'})).windows[1].id;
 await inspect({window});
 const view=await inspect({window,requestControl:true});
 assert.equal((await run({base:view.view,steps:[{op:'type',ref:view.controls[0].id,value:'音符'}]})).effect,'value_readback');
 const request={window,requestControl:true,region:{x:22,y:18,width:90,height:60}};
 const send=({view,frame},step)=>run({base:view,steps:[{...step,frame,x:5,y:3},{op:'waitChange'}]});
 for(const step of [{op:'doubleClick'},{op:'drag',toX:22,toY:16},{op:'scroll',value:'down'}]){
  state.picture='orange';
  const fresh=await inspect(request);
  assert.ok(fresh.commands.includes(step.op));
  assert.equal((await send(fresh,step)).effect,'region_changed');
 }
 const stale=await inspect(request);
 state.picture='changed';
 assert.equal((await send(stale,{op:'drag',toX:10,toY:4})).dispatch,'not_sent');
 assert.deepEqual(state.writes.map(x=>x.name),['type_text','click','drag','scroll']);
 assert.equal(state.writes[1].count,2);
 assert.equal(state.writes[2].to_x,44);
 assert.equal(state.writes[3].direction,'down');
});

test('A strict Cua refusal without committed differs from an interrupted attempt',async()=>{
 const {inspect,run,state}=fixture('control');
 const window=(await inspect({window:'Draft'})).windows[0].id;
 await inspect({window});
 for(const [effect,dispatch] of [['refused','not_sent'],['unverifiable','unknown']]){
  state.failure={error:true,effect,code:'background_unavailable'};
  const {view,controls}=await inspect({window,requestControl:true});
  const result=await run({base:view,steps:[{op:'set',ref:controls[0].id,value:'草稿'}]});
  assert.equal(result.dispatch,dispatch);
 }
 assert.ok(state.writes.every(x=>x.delivery_mode==='background'));
});

test('Close only the selected document and preserve restored tabs',async()=>{
 const {inspect,run,state}=fixture('control');
 const window=(await inspect({window:'Draft'})).windows[1].id;
 const tab=(label,selected)=>({role:'TabItem',label,selected});
 state.tabs=[tab('work',true),tab('unrelated',false)];
 const seen=await inspect({window});
 assert.equal(seen.documents.tabs,2);
 assert.doesNotMatch(JSON.stringify(seen),/unrelated/);
 const control=()=>inspect({window,requestControl:true});
 const close=({view},key)=>run({base:view,steps:[{op:'key',key}]});
 assert.equal((await close(await control(),'Alt+F4')).reason,'multiple_tabs');
 const stale=await control();
 state.tabs[0].label='different';
 assert.equal((await close(stale,'Ctrl+W')).dispatch,'not_sent');
 state.tabs[0].label='work';
 const result=await close(await control(),'Ctrl+W');
 assert.equal(result.effect,'document_closed');
 assert.doesNotMatch(JSON.stringify(result),/unrelated/);
 assert.equal(state.tabs.length,1);
 state.partial=true;
 assert.equal((await close(await control(),'Alt+F4')).reason,'multiple_tabs');
 assert.equal(state.writes.length,1);
});
