import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,writeFile,mkdir,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {stage,resolveEngine} from '../engines.mjs';
import {scopedSession} from '../omp-session.mjs';
test('immutable runtime cache verifies every file, keeps working build on interruption or corruption',async()=>{
 const root=await mkdtemp(join(tmpdir(),'coffee-engine-'));
 const pin={name:'omp',version:'19.7.1',arch:'x64',files:{'bin/test':createHash('sha256').update('ok').digest('hex')}};
 const prepare=async dir=>{await mkdir(join(dir,'bin'));await writeFile(join(dir,'bin/test'),'ok');};
 try{
  const installed=await stage(root,pin,prepare);
  assert.equal(installed.cached,false);
  assert.equal((await stage(root,pin,()=>assert.fail())).cached,true);
  const update={...pin,version:'19.7.2'};
  await assert.rejects(stage(root,update,async()=>{throw Error('interrupted');}));
  await assert.rejects(stage(root,update,async()=>{}));
  assert.equal(await resolveEngine(root,pin),installed.path);
  await writeFile(join(installed.path,'bin/test'),'bad');
  await assert.rejects(resolveEngine(root,pin));
  await assert.rejects(resolveEngine(root,{...pin,arch:'other'}));
 }finally{await rm(root,{recursive:true,force:true});}
});
test('native control uses one exact window, refuses incorrect process and disallows script evaluation',async()=>{
 let hits=0,pid=42;
 const native={listWindows:async()=>[{id:'9',pid}],axFind:async()=>({nodes:[{title:'Confirm',ref:'e1',role:'button',enabled:true,actions:['press']}],complete:true}),
  acquireControl:async()=>({active:true}),controlState:()=>({active:true}),setRunDeadline(){},
  axPerform:async(ref,action)=>{assert.equal(ref,'e1');assert.equal(action,'press');hits++;}};
 const exec=scopedSession(native,'9/42/1/1');
 const {controls}=await exec({method:'scan'});
 const action={method:'act',op:'invoke',ref:controls[0].id,name:'Confirm'};
 await exec(action);
 await assert.rejects(exec({method:'eval'}));
 pid=72;
 await assert.rejects(exec(action));
 assert.equal(hits,1);
});

test('focused document receives one save, never calls an unscoped key or reports disk state',async()=>{
 const sent=[];
 let focused=true;
 const session={listWindows:async()=>[{id:'9',pid:42,focused}],setRunDeadline(){},
  axFind:async()=>({nodes:[{title:'Doc',value:'ok',role:'edit',ref:'f',focused:true,enabled:true}],complete:true}),
  acquireControl:async()=>({active:true}),controlState:()=>({active:true}),
  axNode:async()=>({ref:'f',focused:true,title:'Doc',role:'edit',enabled:true}),
  axKeyChord:async(ref,keys,options)=>sent.push([ref,keys,options.takeover])};
 const exec=scopedSession(session,'9/42/1/1');
 const ref=(await exec({method:'scan'})).controls[0].id;
 const cmd={method:'command',op:'key',ref,key:'Ctrl+S'};
 assert.equal((await exec(cmd)).effect,'save_requested');
 await assert.rejects(exec({...cmd,key:'Win+R'}));
 focused=false;
 await assert.rejects(exec(cmd));
 assert.deepEqual(sent,[['f',['Control','s'],true]]);
});

test('only fresh File > Save As menu is dispatched, ambiguous or disabled paths cannot be selected',async()=>{
 const paths=[];
 let duplicate=false;
 const session={setRunDeadline(){},listWindows:async()=>[{id:'9',pid:42}],
  acquireControl:async()=>({active:true}),controlState:()=>({active:true}),
  menuItems:async(id,parent)=>{
   const item={path:parent.length?['File','Save As...']:['File'],enabled:true,hasSubmenu:!parent.length};
   return duplicate?[item,item]:[item];
  },menuSelect:async(id,path)=>paths.push(path)};
 const exec=scopedSession(session,'9/42/1/1');
 const step={method:'command',op:'menu',value:'saveAs'};
 assert.equal((await exec(step)).effect,'dialog_requested');
 await assert.rejects(exec({...step,value:'Overwrite'}));
 duplicate=true;
 await assert.rejects(exec(step));
 assert.deepEqual(paths,[['File','Save As...']]);
});

test('requires an exact focused selection and consumes a clipboard generation once even after a lost receipt',async()=>{
 const {CopyState}=await import('../commands.mjs');
 const guard=new CopyState();
 guard.copied('source',4,5);
 assert.throws(()=>guard.consume('dest',6));
 assert.throws(()=>guard.consume('dest',5));
 assert.throws(()=>guard.copied('source',4,4));
 guard.copied('source',8,9);
 assert.throws(()=>guard.consume('source',9));
 guard.copied('source',10,11);
 guard.consume('dest',11);
 assert.throws(()=>guard.consume('dest',11));
 let keys=0;
 const field={title:'marker',enabled:true,role:'edit',focused:true,value:'xx NEW',ref:'f'};
 const session={listWindows:async()=>[{id:'9',pid:42,focused:true}],setRunDeadline(){},
  axFind:async()=>({nodes:[field],complete:true}),axNode:async()=>field,
  acquireControl:async()=>({active:true}),controlState:()=>({active:true}),axKeyChord:async()=>{keys++;},
  axSelectText:async()=>({text:'NEW',focused:true,start:3,length:3})};
 const exec=scopedSession(session,'9/42/1/1');
 const ref=(await exec({method:'scan'})).controls[0].id;
 await assert.rejects(exec({method:'command',op:'copy',ref,value:'bad'}));
 await exec({method:'command',op:'copy',ref,value:'NEW'});
 assert.equal(keys,1);
});

test('return to the original document replaces one placeholder without changing the checksum line',async()=>{
 let body='Total: TBD\nCheck: 495',writes=0;
 const field=()=>({title:'East',ref:'f',role:'edit',value:body,enabled:true,focused:false});
 const exec=scopedSession({listWindows:async()=>[{id:'9',pid:42}],setRunDeadline(){},
  axFind:async()=>({nodes:[field()],complete:true}),axNode:async()=>field(),
  acquireControl:async()=>({active:true}),controlState:()=>({active:true}),
  axSetValue:async(_,v)=>{body=v;writes++;}},'9/42/1/1');
 const ref=(await exec({method:'scan'})).controls[0].id;
 const replace={method:'command',op:'replace',ref,match:'TBD',value:'703'};
 await exec(replace);
 assert.equal(body,'Total: 703\nCheck: 495');
 body='TBD TBD';await exec({method:'scan'});
 await assert.rejects(exec(replace));assert.equal(writes,1);
});

test('uses scoped Windows controls for scroll, expand, select and toggles only when AX lacks readback',async()=>{
 const {withWindowsPatterns}=await import('../native-driver.mjs');
 const id='9/42/1/1',calls=[];
 const ax={identity:id,provider:'omp',controls:[
  {id:'o1',role:'button',name:'OK',actions:['invoke']},
  {id:'o2',role:'listitem',name:'Item 47',actions:['select']}]};
 let base={identity:id,controls:[
  {id:'1.1',role:'button',name:'OK',actions:['invoke']},
  {id:'1.2',role:'list',name:'Rows',actions:['scroll'],vertical:0,horizontal:-1},
  {id:'1.3',role:'treeitem',name:'Preview',actions:['expand'],expanded:false},
  {id:'1.4',role:'listitem',name:'Item 47',actions:['select'],selected:false},
  {id:'1.5',role:'checkbox',name:'FPS',actions:['set'],value:false}]};
 const route=withWindowsPatterns(id,async()=>ax,async step=>calls.push(['omp',step.ref]),{
  scan:async()=>base,act:async(step,c)=>calls.push(['uia',step.ref,c.id])});
 const signal=new AbortController().signal;
 const view=await route.scan(signal);
 assert.equal(view.provider,'omp');
 assert.equal(view.controls.filter(c=>c.name==='OK').length,1);
 assert.equal(view.controls.filter(c=>c.name==='Item 47'&&c.actions.includes('select')).length,1);
 const row=view.controls.find(c=>c.actions.includes('scroll'));
 assert.equal(row.vertical,0);
 for(const op of ['expand','select','set'])assert.ok(view.controls.some(c=>c.actions.includes(op)&&c.executor==='windows'));
 const step={op:'scroll',value:'down',ref:row.id};
 await route.act(step,row,signal);
 await assert.rejects(route.act(step,row,signal));
 const again=await route.scan(signal);
 const button=again.controls.find(c=>c.name==='OK');
 await route.act({op:'invoke',ref:button.id},button,signal);
 base={...base,identity:'different'};
 await assert.rejects(route.scan(signal));
 await assert.rejects(route.act(step,row,signal));
 assert.deepEqual(calls,[['uia','1.2','1.2'],['omp','o1']]);
});

test('an authorized focus step may raise the exact window once, after an idle and unchanged observation',async()=>{
 const {focusPermission}=await import('../native-driver.mjs');
 const initial={lastInput:81,idleMs:2500,foreground:'7'};
 assert.throws(()=>focusPermission(false,initial,initial));
 for(const change of [{lastInput:82},{foreground:'4'},{idleMs:200},{foreground:undefined}]){
  assert.throws(()=>focusPermission(true,initial,{...initial,...change}));
 }
 const permission=focusPermission(true,initial,initial);
 let foreground='7',focused=false;
 const field=()=>({title:'Text',ref:'edit',role:'edit',enabled:true,focused});
 const calls=[];
 const session={setRunDeadline(){},listWindows:async()=>[{id:'9',pid:42,focused:foreground==='9'},
   {id:foreground,pid:34,focused:foreground!=='9'}],
  axFind:async()=>({nodes:[field()],complete:true}),axNode:async()=>field(),
  acquireControl:async()=>({active:true}),controlState:()=>({active:true}),
  raiseWindow:async id=>{calls.push(id);foreground=id;},axFocus:async ref=>{calls.push(ref);focused=true;}};
 const exec=scopedSession(session,'9/42/1/1');
 const ref=(await exec({method:'scan'})).controls[0].id;
 const focus={method:'command',op:'focus',ref};
 await assert.rejects(exec(focus));
 foreground='4';
 await assert.rejects(exec({...focus,permission}));
 assert.equal(calls.length,0);
 foreground='7';
 assert.equal((await exec({...focus,permission})).effect,'focused');
 assert.deepEqual(calls,['9','edit']);
});

test('document requests resolve only a unique Close tab or Open item, never Exit or Save',async()=>{
 const sent=[];
 const session={setRunDeadline(){},listWindows:async()=>[{id:'9',pid:42}],
  acquireControl:async()=>({active:true}),controlState:()=>({active:true}),
  menuItems:async(_id,path)=>path.length?['Exit','Save','Close tab','Open...'].map(label=>({path:['File',label],enabled:true})):
   [{path:['File'],enabled:true}],menuSelect:async(_id,path)=>sent.push(path)};
 const exec=scopedSession(session,'9/42/1/1');
 const menu=value=>exec({method:'command',op:'menu',value});
 assert.equal((await menu('closeTestDocument')).effect,'close_requested');
 assert.equal((await menu('openTestDocument')).effect,'dialog_requested');
 await assert.rejects(menu('close'));
 assert.deepEqual(sent,[['File','Close tab'],['File','Open...']]);
});
