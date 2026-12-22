// Isolated 153 diagnostic. Runs only in the interactive Windows session.
// Both providers have a single read-only entrypoint and one-use control views.
// No native input APIs, desktop capture, shell command or user documents.
import {spawn} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {join,resolve} from 'node:path';
import {readFile,writeFile,mkdir,rename} from 'node:fs/promises';
import {setTimeout as wait} from 'node:timers/promises';
import {once} from 'node:events';
import {createPanelDesktop} from './preview/engine/candidate.mjs';
import {OnDemand} from './pi/on-demand.mjs';
import {nativeDriver} from './pi/native-driver.mjs';
import {windowList} from './pi/window-list.mjs';
import {openDriver} from './driver.mjs';
import {cropPng} from './png.mjs';
const home=import.meta.dirname;
process.chdir(home);
const nonce=randomUUID, fresh=(file,data)=>writeFile(file,data,{flag:'wx'});
const root=join(process.env.LOCALAPPDATA,'.coffee-desktop');
const [key,group,kind]=process.argv.slice(2);
if(process.platform!=='win32'||!/^[a-zA-Z0-9]{4,12}$/.test(key)||!['pi','cua','mixed'].includes(group)||
 !['twin','dx11','note'].includes(kind))throw Error('wrong_target');
const dir=join(home,key);
const check=(test,message)=>{if(!test)throw Error(message)};
const cut=v=>typeof v==='string'?v.slice(0,120):v;
const denied=reason=>({status:'refused',reason,dispatch:'not_sent'});
const rowpid=r=>Number(r.identity.split('/')[1]);
const windows=windowList(process.pid);
async function execPI(live){
 let grant=nonce(),access='view';
 const store=join(dir,'records');await mkdir(store);
 const options={dir:store,list:live.rows,open:(w,c,f)=>nativeDriver(root,w,c,f),report:()=>{},backgroundPolicy:1};
 const d=group==='mixed'?createPanelDesktop(join(home,'preview','runtime'),options):new OnDemand(options);
 check(d.grant(grant,access),'no_view');
 return {
  async inspect({window,requestControl,...rest}){
   if(requestControl&&access!=='control'){
    check(await d.stop(),'stop_unknown');
    grant=nonce();access='control';check(d.grant(grant,access,true),'no_control');
   }
   const v=await d.call(grant,nonce(),'inspect',{window,...rest});
   if(v.status==='observed')v.access=access;
   return v;
  },
  run:a=>d.call(grant,nonce(),'run',a),close:()=>d.stop()
 };
}
async function execCua(live){
 const env={...process.env,DO_NOT_TRACK:'1',CUA_DRIVER_RS_TELEMETRY_ENABLED:'false'};
 const c=await openDriver({command:join(home,'cua','cua-driver.exe'),args:['mcp','--legacy-mcp'],env});
 const call=c.call;
 let active;
 const list=async()=>{
  const v=await call('list_windows',{pid:live.pid});
  check(Array.isArray(v.windows),v.code||'list_failed');
  return v.windows.filter(w=>w.pid===live.pid&&live.validTitle(w.title)).map(w=>({...w,id:String(w.window_id)}));
 };
 const read=(target,image)=>call('get_window_state',{...target,include_accessibility_tree:true,tree_format:'both',
    include_screenshot:image,...(image?{max_image_dimension:0}:{}),timeout_ms:6500});
 return {
  async inspect({window,requestControl=false,image=false,region}){
   active=undefined;
   const ws=await list();
   const found=ws.filter(w=>w.id===window||w.title===window||(kind==='note'&&window==='notepad'));
   if(!found.length)return {...denied('window_not_found'),count:ws.length};
   if(found.length>1)return {...denied('ambiguous_window'),windows:found.map(({id,title})=>({id,title}))};
   const w=found[0],target={pid:w.pid,window_id:w.window_id};
   const s=await read(target,image);
   check(!s.error&&!s.code,s.code||'read_failed');
   check(s.pid===w.pid&&s.window_id===w.window_id,'changed_window');
   const elements=[...(s.elements??[]),...(s.observations??[])];
   const controls=elements.map((e,i)=>({id:'e'+i,name:cut(e.label??e.name),role:e.role,value:cut(e.value),
     enabled:e.enabled,token:!!e.element_token,actions:e.actions?.map(k=>k.name??k)}));
   const view=nonce(),frame=requestControl&&s.capture_id&&s.screenshot_frame_valid===true?nonce():undefined;
   let picture=s.image,reason=s.screenshot_error?.code;
   if(region&&picture){
    try{picture=cropPng(picture,region)}
    catch(e){picture=undefined;reason=e.message}
   }
   if(requestControl)active={target,view,elements,frame,id:s.capture_id,region,at:Date.now()};
   return {status:'observed',view,access:requestControl?'control':'view',windowId:w.id,controls,image:picture,frame,
     imageReason:reason,focused:s.focused??w.focused,visual:{canWatch:!!(frame&&region&&picture)},
     sourceBytes:s.image?Buffer.byteLength(s.image.data,'base64'):undefined,
     hints:{fields:Object.keys(s).slice(0,42),sample:Object.keys(elements[0]??{}),format:s.image?.mimeType,
      dims:[s.screenshot_width,s.screenshot_height]}};
  },
  async run({base,steps}){
   const a=active;active=undefined;
   if(!a||base!==a.view)return denied('stale');
   const [step]=steps;
   let action,args;
   if(step.op==='click'){
    if(!a.frame||step.frame!==a.frame||!a.region||Date.now()-a.at>15000)return denied('frame_required');
    const {x,y,width,height}=a.region;
    if(!Number.isInteger(step.x)||!Number.isInteger(step.y)||step.x<0||step.x>=width||step.y<0||step.y>=height)return denied('outside');
    action='click';args={...a.target,capture_id:a.id,x:x+step.x,y:y+step.y,count:1,delivery_mode:'foreground'};
   }else if(step.op==='keys'&&kind==='note'){
    action='hotkey';args={...a.target,keys:step.keys[0].toLowerCase().split('+'),delivery_mode:'foreground'};
   }else if(step.op==='activate'){
    action='bring_to_front';args=a.target;
   }else if(['set','invoke'].includes(step.op)){
    const el=a.elements[Number(step.ref?.slice(1))];
    if(!el?.element_token||el.enabled===false)return denied('no_element_token');
    action=step.op==='set'?'set_value':'click';
    args={element_token:el.element_token,delivery_mode:'background',...(action==='set_value'?{value:step.value}:{})};
   }else return denied('unsupported');
   const r=await call(action,args);
   return {status:r.status??(r.error?'error':'returned'),code:r.code??r.refusal?.code,error:r.error,
     effect:r.effect,committed:r.committed,delivery:r.delivery_mode,reason:cut(r.refusal?.reason??r.reason),keys:Object.keys(r).slice(0,22)};
  },close:()=>c.close()
 };
}

async function main(){
 const file=join(dir,'data');await mkdir(file);
 const log=async(name,v)=>{
  const tmp=join(dir,name+'.part');
  await fresh(tmp,JSON.stringify(v));await rename(tmp,join(dir,name+'.json'));
 };
 const title=kind==='dx11'?'Orbit Lab '+key:kind==='twin'?'Twin '+key:key;
 if(kind==='note')await fresh(join(file,key+'.txt'),'');
 const proc=kind==='twin'?spawn(join(home,'CoffeeTwin.exe'),[file,title,'420'],{cwd:file,stdio:'ignore'}):
  kind==='note'?spawn(join(process.env.SystemRoot,'System32','notepad.exe'),[join(file,key+'.txt')],{cwd:file,stdio:'ignore'}):
  spawn(join(home,'Scene14.exe'),[kind,key],{cwd:file,stdio:'ignore'});
 await once(proc,'spawn');proc.unref();
 const pid=proc.pid;
 const validTitle=t=>kind==='note'?t?.includes(key):t===title;
 const live={pid,validTitle,rows:async()=>{
  if(proc.exitCode!==null)return [];
  return (await windows.list()).filter(r=>rowpid(r)===pid&&validTitle(r.title));
 }};
 let coffee_desktop,active,closing;
 const viewed=new Set();
 const seen=new Set([title,...(kind==='note'?['notepad']:[])]);
 const ops=new Set();
 try{
  await wait(1200);
  check(proc.exitCode===null,'fixture_exited');
  const start=performance.now();
  coffee_desktop=await (group==='cua'?execCua:execPI)(live);
  await log('ready',{pid,group,kind,title,server:process.pid,init:Math.round(performance.now()-start)});
  const deadline=Date.now()+480000;
  for(let n=1;Date.now()<deadline;n++){
   let q;
   while(Date.now()<deadline){
    try{q=JSON.parse(await readFile(join(dir,n+'.in'),'utf8'));break}
    catch(e){if(e.code!=='ENOENT'&&!(e instanceof SyntaxError))throw e}
    await wait(60);
   }
   if(!q||q.method==='stop')break;
   const t=performance.now();
   let v;
   try{
    if(q.method==='coffee_desktop.inspect'){
     const {window,requestControl,image,region}=q;
     active=undefined;
     check(seen.has(window),'use_returned_id');
     if(requestControl)check(viewed.has(window),'inspect_before_control');
     v=await coffee_desktop.inspect({window,requestControl,image,region});
     if(v.status==='observed'){
      check(v.windowId&&v.view,'missing_view');
      seen.add(v.windowId);viewed.add(v.windowId);
      if(requestControl&&v.access==='control')active={id:v.windowId,view:v.view,frame:v.frame,region,
        controls:v.controls??[],watch:v.visual?.canWatch};
     }else if(v.reason==='ambiguous_window'&&!v.truncated){
      for(const w of v.windows)seen.add(w.id);
     }
    }else if(q.method==='coffee_desktop.run'){
     const a=active;active=undefined;
     check(a&&q.base===a.view&&q.window===a.id&&proc.exitCode===null,'control_required');
     const s=q.step;
     check(['set','invoke','activate','click','keys'].includes(s.op),'bad_step');
     if(s.op==='keys')check(s.keys?.length===1&&['Ctrl+S','Alt+F4'].includes(s.keys[0])&&kind==='note','bad_keys');
     if(s.op==='set')check(s.value==='Coffee 153 中文','fixture_text_only');
     if(s.ref)check(a.controls.some(c=>c.id===s.ref),'ref_required');
     if(s.op==='click')check(a.watch&&s.frame===a.frame&&!!a.frame,'no_live_frame');
     const key=JSON.stringify([q.window,s.op,s.op==='invoke'?a.controls.find(c=>c.id===s.ref)?.name:s.keys]);
     check(!ops.has(key),'one_dispatch_only');ops.add(key);
     v=await coffee_desktop.run({base:a.view,steps:[s,...(s.op==='click'?[{op:'waitChange'}]:[])]});
    }else throw Error('unknown_method');
   }catch(e){v={status:q.method.endsWith('run')?'unconfirmed':'unavailable',reason:cut(e.message)}}
   v.elapsed=Math.round(performance.now()-t);
   if(v.image?.data){
    const bytes=Buffer.from(v.image.data,'base64');
    await fresh(join(dir,n+'.img'),bytes);
    v.picture={bytes:bytes.length,mime:v.image.mimeType};delete v.image;
   }
   await log(String(n),v);
  }
 }finally{
  windows.close();closing=await coffee_desktop?.close();
  await log('stopped',{confirmed:closing===true,alive:proc.exitCode===null,exit:proc.exitCode});
 }
}
main().catch(async e=>{
 windows.close();
 await fresh(join(dir,'failed.json'),JSON.stringify({reason:cut(e.message)}));
 process.exitCode=2;
});
