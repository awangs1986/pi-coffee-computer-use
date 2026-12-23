// The Cua channel and the guard are bound to one interactive Windows login.
// Only Cua observes application content or sends input. Native window identity
// is checked independently of Cua's UIA element and screenshot tokens.
import {createHash,randomBytes} from 'node:crypto';
import {setTimeout as sleep} from 'node:timers/promises';

const id=prefix=>prefix+randomBytes(12).toString('hex');
const refuse=(reason,extra)=>({status:'refused',dispatch:'not_sent',reason,...extra});
const code=e=>/^[a-z][a-z0-9_]{0,60}$/.test(e?.message)?e.message:'desktop_unavailable';
const norm=x=>String(x??'').normalize('NFKC').trim().toLowerCase();
const target=({pid,window_id})=>({pid,window_id});
const positive=n=>Number.isSafeInteger(n)&&n>0;
const same=(a,b)=>a.pid===b.pid&&a.window_id===b.window_id;
const label=e=>String(e.label||e.name||'');
const elements=s=>[...(s.elements??[]),...(s.observations??[])].filter(e=>
 typeof e?.role==='string'&&!e.is_password&&!e.is_protected&&!/password|protected/i.test(e.role));
// Windows 0.84.1 only emits is_password:false for Edit. A Document or
// display-only Text observation can still contain an independently read value.
const value=e=>!e.value_truncated&&(e.is_password===false||!/edit/i.test(e.role))?e.value:undefined;
const measure=(e,v)=>typeof v==='boolean'?(e.checked??e.selected??value(e)):
 value(e)??(/^(?:text|static|label)$/i.test(e.role)?label(e):undefined);
const pixels=['click','doubleClick','drag','scroll'];
const tabItem=e=>/^tab[ _-]?item$/i.test(e.role);

// Inspect the full UIA snapshot, before query filtering or pagination. Only
// counts leave the driver. Labels of other tabs are private comparison data.
function tabs(state){
 const items=[...(state.elements??[]),...(state.observations??[])].filter(e=>e&&tabItem(e));
 const names=items.map(e=>e.is_password||e.is_protected||e.label_truncated?'':label(e).trim());
 const selected=items.filter(e=>e.selected===true).length;
 const index=items.findIndex(e=>e.selected===true);
 const complete=Array.isArray(state.elements)&&!state.truncated&&state.elements_complete!==false&&
  state.observations_complete!==false&&!state.elements_truncated&&!state.observations_truncated;
 const canCloseSelected=complete&&selected===1&&(items.length===1||
  names.every(Boolean)&&names.filter(n=>norm(n)===norm(names[index])).length===1);
 return {names,index,summary:{tabs:items.length,selected,complete,canCloseSelected}};
}
const unsafeWindow=t=>t.summary.tabs>1||t.summary.tabs===1&&!t.summary.complete;
const sameNames=(a,b)=>a.length===b.length&&a.every((name,i)=>name===b[i]);
const groupKey=t=>createHash('sha256').update(JSON.stringify(t.names.filter((_,i)=>i!==t.index))).digest('hex');

function locate(state,el){
 const candidates=elements(state).filter(e=>e.role===el.role&&e.element_index===el.element_index&&
  e.automation_id===el.automation_id&&JSON.stringify(e.frame)===JSON.stringify(el.frame));
 return candidates.length===1?candidates[0]:undefined;
}

function actions(el,supports,foreground){
 if(!el.element_token||el.enabled===false)return [];
 const out=[];
 const offers=rx=>Array.isArray(el.actions)&&el.actions.some(a=>rx.test(a?.name??a));
 const text=/edit|^text$|text.?box|text.?field|text.?area|document|entry/i.test(el.role);
 if(!el.read_only&&!el.is_read_only){
  if(supports('set_value')&&(text||/spin|slider/i.test(el.role)||offers(/^(set.?value|set)$/i)))out.push('set');
  if(foreground&&text&&supports('type_text'))out.push('type');
 }
 if(supports('click')){
  if(offers(/^select$/i)&&el.selected===false)out.push('select');
  if(offers(/^(invoke|click|press|toggle)$/i)||/button|menu.?item|check.?box/i.test(el.role))out.push('invoke');
 }
 return out;
}

function chord(step){
 const keys=step.op==='key'?[step.key]:step.keys;
 if(!Array.isArray(keys)||keys.length!==1||typeof keys[0]!=='string')return;
 const parts=keys[0].toLowerCase().split('+');
 const modifiers=parts.slice(0,-1);
 if(!/^(?:[a-z0-9]|f[1-9]|f1[0-2]|tab|enter|space|escape|backspace|up|down|left|right|home|end|delete)$/.test(parts.at(-1))||
   !modifiers.every(s=>/^(ctrl|shift|alt)$/.test(s))||new Set(modifiers).size!==modifiers.length)return;
 return parts;
}

export function createDesktop({mode,call,current,guard,crop,supports}){
 if(!['view','background','control'].includes(mode))throw Error('mode_required');
 const registry=new Map(),seen=new Set();
 let active,busy=false;

 async function valid(){
  if(!await current())throw Error('binding_changed');
 }
 async function windows(pid){
  await valid();
  const result=await call('list_windows',pid?{pid}:{});
  if(result.error||result.code||!Array.isArray(result.windows)||result.truncated)throw Error('window_list_unavailable');
  return result.windows.filter(w=>positive(w.pid)&&positive(w.window_id)&&(!pid||w.pid===pid));
 }
 async function probe(row){
  const p=await guard(target(row));
  if(!p?.birth||!Number.isSafeInteger(p.owner)||!p.layout)throw Error('window_changed');
  if(p.owner){
   const parent=[...registry.values()].find(w=>seen.has(w.id)&&w.pid===row.pid&&w.window_id===p.owner&&w.birth===p.birth);
   if(!parent||(await guard(target(parent)))?.birth!==parent.birth)throw Error('modal_owner_unverified');
  }
  return p;
 }
 async function bind(row){
  const p=await probe(row);
  for(const w of registry.values()){
   if(same(row,w)&&w.birth===p.birth&&w.owner===p.owner)return w;
  }
  if(registry.size>=1024)throw Error('window_limit');
  const w={...target(row),birth:p.birth,owner:p.owner,id:id('w')};
  registry.set(w.id,w);
  return w;
 }
 async function check(w){
  const p=await probe(w);
  if(p.birth!==w.birth||p.owner!==w.owner)throw Error('window_changed');
  await valid();
  return p;
 }
 async function read(w,image=false){
  await valid();
  const state=await call('get_window_state',{...target(w),tree_format:'both',
   include_accessibility_tree:true,include_screenshot:image,...(image?{max_image_dimension:0}:{}),timeout_ms:6500});
  if(state.error||state.code)throw Error(state.code||'window_state_unavailable');
  if(!same(state,w))throw Error('window_changed');
  return state;
 }
 async function inspect({window,requestControl=false,image=false,region,query='',offset=0}={}){
  active=undefined;
  if(typeof window!=='string'||!norm(window)||window.length>512)return refuse('window_required');
  if(typeof requestControl!=='boolean'||typeof query!=='string'||!Number.isSafeInteger(offset)||offset<0)
   return refuse('invalid_inspect');
  if(mode==='view'&&requestControl)return refuse('view_only');
  let w=registry.get(window);
  if(requestControl&&(!w||!seen.has(w.id)))return refuse('inspect_first');
  const rows=await windows(w?.pid);
  if(!w){
   if(/^w[a-f0-9]{24}$/.test(window))return refuse('stale_window');
   const name=norm(window);
   const byTitle=rows.filter(r=>norm(r.title)===name);
   const byApp=rows.filter(r=>norm(r.app_name).replace(/[.]exe$/,'')===name.replace(/[.]exe$/,''));
   const matches=byTitle.length?byTitle:byApp.length?byApp:rows.filter(r=>norm(r.title).includes(name));
   if(!matches.length)return refuse('window_not_found');
   if(matches.length>1){
    const choices=[];
    for(const row of matches.slice(0,24)){
     const choice=await bind(row);
     choices.push({id:choice.id,title:row.title,app:row.app_name});
    }
    await valid();
    return refuse('ambiguous_window',{windows:choices,windowCount:matches.length,truncated:choices.length<matches.length,
     resolution:{mode:'read_only',by:'window_id',state:'multiple',count:matches.length}});
   }
   w=await bind(matches[0]);
  }
  const found=rows.filter(r=>same(w,r));
  if(found.length!==1)return refuse('window_changed');
  const before=await check(w);
  const state=await read(w,!!(image||region));
  const documents=tabs(state);
  const p=await check(w);
  if(p.layout!==before.layout)return refuse('window_changed');
  const refs=new Map(),controls=[];
  let count=0;
  for(const el of elements(state)){
   if(tabItem(el)&&el.selected!==true)continue;
   const v=value(el);
   if(query&&![label(el),v,el.role].some(x=>norm(x).includes(norm(query))))continue;
   if(count++<offset||controls.length===100)continue;
   const ref=id('r'),ops=requestControl?actions(el,supports,mode==='control'&&p.focused):[];
   refs.set(ref,{el,ops:[...ops]});
   controls.push({id:ref,name:label(el).slice(0,512),role:el.role.slice(0,64),enabled:el.enabled!==false,actions:ops,
    selected:el.selected,checked:el.checked,value:typeof v==='string'?v.slice(0,2048):v,
    valueTruncated:!!el.value_truncated||typeof v==='string'&&v.length>2048});
  }
  const reply={status:'observed',view:id('v'),windowId:w.id,access:requestControl?'control':'view',
   title:found[0].title,controls,focused:p.focused,observationReceived:true,commands:[],documents:documents.summary,
   truncated:!!state.truncated||state.elements_complete===false||count>offset+100,
   ...(count>offset+100?{nextOffset:offset+100}:{}),_target:{...target(w),birth:w.birth,
    ...(documents.summary.canCloseSelected?{document:documents.names[documents.index],index:documents.index,
     siblings:groupKey(documents)}:{})}};
  reply.capabilities={controls:controls.length>0,background:controls.some(c=>c.actions.some(op=>op!=='type')),
   foreground:requestControl&&mode==='control',imageRequested:!!(image||region),image:false};
  if(reply.capabilities.foreground){
   if(!p.focused&&supports('bring_to_front'))reply.commands.push('activate');
   if(p.focused&&(supports('hotkey')||supports('press_key')))reply.commands.push('key','keys');
   if(controls.some(c=>c.actions.includes('type')))reply.commands.push('type');
  }
  if(image||region){
   try{
    if(state.screenshot_error||!state.image||state.screenshot_frame_valid===false)throw Error('capture_unavailable');
    const picture=region?await crop(state.image,region):state.image;
    reply.image={data:picture.data,mimeType:picture.mimeType};
    reply.capabilities.image=true;
   }catch(e){reply.imageReason=code(e)}
  }
  const watch=!!(reply.capabilities.foreground&&p.focused&&supports('click')&&reply.image&&region&&
    state.screenshot_frame_valid===true&&state.capture_id);
  reply.visual={canWatch:watch,clickable:watch,focused:p.focused,region,source:'cua'};
  if(watch){
   reply.frame=id('f');
   reply.commands.push('click','doubleClick');
   for(const op of ['drag','scroll'])if(supports(op))reply.commands.push(op);
  }
  await valid();
  seen.add(w.id);
  if(requestControl)active={w,view:reply.view,refs,p,documents,title:reply.title,at:performance.now(),
   frame:reply.frame,region:region&&{...region},picture:reply.image?.data,capture:state.capture_id,
   width:state.screenshot_width,height:state.screenshot_height,scale:state.screenshot_scale};
  return reply;
 }
 // Disappearance from the driver's list alone can mean a filter, minimized
 // window, or a failed scan. Require the guard's explicit missing HWND too.
 async function closed(w){
  if(await guard(target(w))!==null)return false;
  if((await windows()).some(row=>row.window_id===w.window_id))return false;
  await valid();
  return true;
 }
 function prepare(a,step,rest){
  const ref=a.refs.get(step.ref),to=target(a.w);
  if(pixels.includes(step.op)){
   if(!a.frame||step.frame!==a.frame||rest.length!==1||rest[0].op!=='waitChange')throw Error('fresh_frame_required');
   const inside=(x,y)=>[x,y].every(Number.isSafeInteger)&&x>=0&&y>=0&&x<a.region.width&&y<a.region.height;
   if(!inside(step.x,step.y))throw Error('outside_region');
   const x=step.x+a.region.x,y=step.y+a.region.y;
   if(step.op==='drag'){
    const {toX,toY,durationMs=350}=step;
    if(!inside(toX,toY)||toX===step.x&&toY===step.y||
       !Number.isSafeInteger(durationMs)||durationMs<100||durationMs>2000)throw Error('invalid_drag');
    return {name:'drag',args:{...to,from_x:x,from_y:y,to_x:toX+a.region.x,to_y:toY+a.region.y,
     duration_ms:durationMs,delivery_mode:'foreground'}};
   }
   if(step.op==='scroll'){
    const {value:direction,amount=3}=step;
    if(!['up','down','left','right'].includes(direction)||!positive(amount)||amount>50)throw Error('invalid_scroll');
    return {name:'scroll',args:{...to,x,y,direction,amount,delivery_mode:'foreground'}};
   }
   return {name:'click',args:{...to,capture_id:a.capture,x,y,count:step.op==='click'?1:2,delivery_mode:'foreground'}};
  }
  if(rest.some(s=>!['check','wait'].includes(s.op)||!a.refs.has(s.ref)||!['string','boolean','number'].includes(typeof s.value)))
   throw Error('unsupported_batch');
  if(['set','select','invoke'].includes(step.op)){
   if(!ref?.ops.includes(step.op))throw Error('not_actionable');
   if(step.op==='set'&&typeof step.value!=='string')throw Error('invalid_value');
   const args={element_token:ref.el.element_token,delivery_mode:'background'};
   if(step.op==='set')args.value=step.value;
   return {name:step.op==='set'?'set_value':'click',args};
  }
  if(mode!=='control')throw Error('background_only');
  if(step.op==='type'){
   if(!ref?.ops.includes('type')||typeof step.value!=='string'||!step.value.length||step.value.includes('\0'))
    throw Error('invalid_type');
   return {name:'type_text',args:{element_token:ref.el.element_token,text:step.value,literal:true,delivery_mode:'foreground'}};
  }
  if(step.op==='activate'&&!rest.length)return {name:'bring_to_front',args:to};
  if(step.op==='keys'||step.op==='key'){
   const keys=chord(step);
   if(!keys)throw Error('single_chord_required');
   return {name:keys.length===1?'press_key':'hotkey',save:keys.join('+')==='ctrl+s',
    args:{...to,...(keys.length===1?{key:keys[0]}:{keys}),delivery_mode:'foreground'}};
  }
  throw Error('unsupported');
 }
 async function run({base,steps}={}){
  const a=active;active=undefined;
  if(!a||base!==a.view||performance.now()-a.at>15000)return refuse('inspect_first');
  if(!Array.isArray(steps)||!steps.length||steps.length>16||steps.some(s=>typeof s?.op!=='string'||s.when!==undefined||s.find!==undefined))
   return refuse('invalid_steps');
  const [step,...rest]=steps;
  const {w,refs}=a;
  const ref=refs.get(step.ref);
  const {name,args,save}=prepare(a,step,rest);
  if(!supports(name))return refuse('unsupported');
  const shortcut=args.keys?.join('+');
  const documentClose=shortcut==='ctrl+w';
  const windowClose=shortcut==='alt+f4';
  const multi=a.documents.summary.tabs>1;
  const blockWindow=()=>refuse('multiple_tabs',{next:'Inspect the selected document and close only that tab if supported.'});
  if(windowClose&&unsafeWindow(a.documents))return blockWindow();
  if(documentClose&&(!a.documents.summary.canCloseSelected||rest.length))return refuse('document_target_unknown');
  const matches=(await windows(w.pid)).filter(r=>same(r,w));
  if(matches.length!==1||matches[0].title!==a.title)return refuse('window_changed');
  if(documentClose||windowClose){
   const now=tabs(await read(w));
   if(windowClose&&unsafeWindow(now))return blockWindow();
   if(documentClose&&!now.summary.canCloseSelected||now.index!==a.documents.index||
      !sameNames(now.names,a.documents.names))return refuse('document_changed');
  }
  // Drag and scroll on Windows have no capture_id. Compare the exact crop
  // immediately before the final focus, geometry and authorization checks.
  if(name==='drag'||name==='scroll'){
   const next=await read(w,true);
   if(next.screenshot_frame_valid!==true||!next.capture_id||next.screenshot_error||
      next.screenshot_width!==a.width||next.screenshot_height!==a.height||next.screenshot_scale!==a.scale||
      (await crop(next.image,a.region)).data!==a.picture)return refuse('frame_changed');
  }
  const p=await check(w);
  if(p.layout!==a.p.layout)return refuse('window_changed');
  if(args.delivery_mode==='foreground'&&(!p.focused||!a.p.focused))return refuse('focus_required');
  if(performance.now()-a.at>15000)return refuse('stale_view');
  const sent={id:id('d'),dispatch:'sent'};
  const canClose=['invoke','keys','key'].includes(step.op)&&!rest.length&&!(documentClose&&multi);
  try{
   const response=await call(name,args);
   // Cua 0.84.1's background_unavailable_result omits committed. The
   // same error code can accompany an interrupted stroke (unverifiable).
   const notSent=response.committed===false&&['none','refused'].includes(response.effect);
   const rejected=args.delivery_mode==='background'&&response.effect==='refused'&&response.committed===undefined&&
    ['background_unavailable','background_occluded','background_uipi_blocked'].includes(response.code);
   if(response.error&&(notSent||rejected))
    return refuse(code(Error(response.code||'not_actionable')));
   await valid();
   if(save)return {...sent,status:response.error?'effect_unknown':'delivered',effect:'save_requested'};
   if(response.error||args.delivery_mode==='background'&&response.delivery_mode==='foreground')throw Error('unconfirmed');
   const pixel=pixels.includes(step.op);
   const until=performance.now()+Math.min(4000,Math.max(pixel||canClose||documentClose?2200:900,...rest.map(s=>Number(s.timeoutMs)||0)));
   let last;
   do{
    if(canClose&&await closed(w))return {...sent,status:'verified',effect:'window_closed'};
    if(step.op==='activate'){
     if((await check(w)).focused)return {...sent,status:'verified',effect:'focused'};
     await sleep(80);
     continue;
    }
    if(pixel){
     const state=await read(w,true);
     const after=await check(w);
     if(!after.focused||p.layout!==after.layout||state.screenshot_frame_valid!==true||state.screenshot_error)
      throw Error('frame_changed');
     const picture=await crop(state.image,a.region);
     if(picture.data!==a.picture&&picture.data===last)return {...sent,status:'verified',effect:'region_changed',
      requiresVerification:true,image:{data:picture.data,mimeType:picture.mimeType}};
     last=picture.data;
     await sleep(80);
     continue;
    }
    const state=await read(w);
    const after=await check(w);
    if(documentClose){
     const now=tabs(state);
     const siblings=a.documents.names.filter((_,i)=>i!==a.documents.index);
     if(!after.focused||!now.summary.complete||now.summary.selected>1)throw Error('document_unconfirmed');
     // An unchanged view while the app processes Ctrl+W is not success.
     // No newly focused document contents are included in this receipt.
     if(sameNames(now.names,siblings)){
      if(last===now.index)return {...sent,status:'verified',effect:'document_closed'};
      last=now.index;
     }else if(sameNames(now.names,a.documents.names))last=undefined;
     else throw Error('document_unconfirmed');
     await sleep(80);
     continue;
    }
    if(args.delivery_mode==='background'&&!p.focused&&after.focused)throw Error('focus_changed');
    const satisfied=rest.every(s=>{
     const node=locate(state,refs.get(s.ref).el);
     return node&&measure(node,s.value)===s.value;
    });
    if(satisfied){
     const el=ref&&locate(state,ref.el);
     if(step.op==='set'&&el&&value(el)===step.value)return {...sent,status:'verified',effect:'value_readback'};
     if(step.op==='type'&&el&&typeof value(el)==='string'){
      const before=value(ref.el)??'',now=value(el);
      const start=now.indexOf(step.value);
      if(start>=0&&now!==before&&now.slice(0,start)+now.slice(start+step.value.length)===before)
       return {...sent,status:'verified',effect:'value_readback'};
     }
     if(step.op==='select'&&el?.selected===true)return {...sent,status:'verified',effect:'selection_readback'};
     if(rest.some(s=>measure(refs.get(s.ref).el,s.value)!==s.value)&&['invoke','keys','key','type'].includes(step.op))
      return {...sent,status:'verified',effect:'postcondition'};
    }
    await sleep(80);
   }while(performance.now()<until);
   return {...sent,status:'effect_unknown',reason:'readback_missing'};
  }catch(e){
   if(!save&&canClose&&await closed(w).catch(()=>false))return {...sent,status:'verified',effect:'window_closed'};
   return {...sent,status:'effect_unknown',dispatch:'unknown',reason:code(e)};
  }
 }
 async function invoke(fn,args){
  if(busy)return {executor:'cua',canReplay:false,...refuse('desktop_busy')};
  busy=true;
  try{return {executor:'cua',canReplay:false,...await fn(structuredClone(args))}}
  catch(e){return {executor:'cua',canReplay:false,...refuse(code(e))}}
  finally{busy=false}
 }
 async function savedSelection(t){
  const w=[...registry.values()].find(row=>same(row,t)&&row.birth===t.birth);
  if(!w||busy)return;
  await check(w);
  const now=tabs(await read(w));
  await check(w);
  if(now.summary.canCloseSelected&&now.index===t.index&&groupKey(now)===t.siblings)
   return {index:now.index,document:now.names[now.index]};
 }
 return {inspect:q=>invoke(inspect,q),run:q=>invoke(run,q),savedSelection};
}
