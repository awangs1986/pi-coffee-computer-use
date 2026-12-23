import test from 'node:test';
import assert from 'node:assert/strict';
import {openWindows} from './session.mjs';

async function fixture(mode='control'){
 const controller=new AbortController(),calls=[],reminders=[],stops=[];
 const binding={scope:'self',task:'work',generation:'g',engine:'codex',runtimeId:'r',turn:'t',
  target:{purpose:'testing',alias:'win',revision:'original'},current:async()=>true,signal:controller.signal};
 const spec={path:'C:\\Temp\\sample.txt',expectedText:'写入中文'};
 const grant={mode,grantId:'grant',platform:'windows',current:async()=>true,documentExecutable:'C:\\Tools\\editor.exe',
  prepareDisplay:async()=>({ready:true,release:async()=>{calls.push(['release']);return true}}),
  saveTarget:async(owner,id)=>owner===binding&&id==='save'?spec:undefined};
 const connect=async()=>({
  async request(name,args){
   calls.push([name,args]);
   switch(name){
    case 'open':return {platform:'windows',instance:'sample',assistantVersion:'0.9.3',driverVersion:'0.84.1',executor:'cua'};
    case 'inspect':return {status:'observed',access:args.requestControl?'control':'view',view:'v',windowId:'w',
      controls:[{enabled:true,actions:['set','invoke']}]};
    case 'run':return {status:'verified',dispatch:'sent'};
    case 'verifyReopenedText':return true;
    case 'resources':return {reminder:'one app still running'};
    case 'close':return {confirmed:true};
    default:throw Error('unexpected_request');
   }
  },
  destroy(){}
 });
 const session=await openWindows({binding,grant,connect,work:{record:async()=>{}},
  options:{onStop:(_,receipt)=>stops.push(receipt),onReminder:(_,message)=>reminders.push(message)}});
 const invoke=(name,args,operationId)=>session.invoke({name:'desktop.'+name,arguments:args,operationId,
  signal:new AbortController().signal});
 return {binding,controller,session,invoke,calls,reminders,stops,spec};
}

test('Host connects on inspect only and owns the program, save witness and reopened path',async()=>{
 const {session,invoke,calls,reminders,spec}=await fixture();
 assert.equal((await invoke('status',{})).result.state,'unverified');
 assert.equal((await invoke('inspect',{window:'app',requestControl:true})).reason,'inspect_first');
 assert.deepEqual(calls,[]);
 const view=await invoke('inspect',{window:'app'});
 assert.equal(calls[0][1].documentExecutable,'C:\\Tools\\editor.exe');
 assert.equal(JSON.stringify(view).includes('editor.exe'),false);
 await invoke('inspect',{window:'w',requestControl:true});
 const input={base:'v',steps:[{op:'keys',keys:['Ctrl+S']}]};
 assert.equal((await invoke('run',{...input,spec},'forged')).status,'refused');
 assert.equal((await invoke('reopen',{id:'save'})).status,'refused');
 assert.equal((await invoke('run',input,'save')).status,'ok');
 assert.deepEqual(calls.filter(([name])=>name==='run'),[['run',{...input,operationId:'save',spec}]]);
 assert.equal(await session.verifyReopenedText('save',{openedPath:'unrelated',ref:'body'}),false);
 assert.equal(await session.verifyReopenedText('save',{openedPath:spec.path,ref:'body'}),true);
 assert.equal(calls.filter(([name])=>name==='verifyReopenedText').length,1);
 await session.close();
 assert.deepEqual(reminders,['one app still running']);
});

test('Background grants admit semantic controls, reject foreground input and retire once on cancellation',async()=>{
 const {binding,controller,session,invoke,calls,stops}=await fixture('background');
 await invoke('inspect',{window:'app'});
 const edit=await invoke('inspect',{window:'w',requestControl:true});
 assert.deepEqual(edit.result.guidance.actions,['set','invoke']);
 assert.equal((await invoke('run',{base:'v',steps:[{op:'invoke',ref:'submit'}]},'click')).status,'ok');
 assert.equal((await invoke('run',{base:'v',steps:[{op:'activate'}]},'activate')).reason,'background_only');
 binding.target.revision='other';
 assert.equal((await invoke('inspect',{window:'app'})).reason,'binding_changed');
 controller.abort();
 await session.close();
 assert.deepEqual(calls.map(([name])=>name),['open','inspect','inspect','run','close','release']);
 assert.equal(stops.length,1);
 assert.equal(stops[0].confirmed,true);
 assert.equal(stops[0].displayReturned,true);
});
