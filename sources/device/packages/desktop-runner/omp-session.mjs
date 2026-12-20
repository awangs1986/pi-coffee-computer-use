import {validCommand,commands} from './commands.mjs';
import {createHash} from 'node:crypto';

const requireState=(ok,code='target_changed')=>{if(!ok)throw Error(code);};
const idFor=node=>'o'+createHash('sha256').update(node.ref).digest('hex').slice(0,16);
const editable=node=>/^(textbox|text_field|textfield|text area|textarea|edit|document)$/i.test(node.role);
function describe(node){
 const actions=[];
 if(node.enabled){
  if(node.actions?.includes('press')||node.actions?.includes('invoke'))actions.push('invoke');
  if(node.actions?.includes('select'))actions.push('select');
  if(editable(node))actions.push('set');
 }
 return {id:idFor(node),role:node.role,name:(node.title??'').slice(0,128),enabled:node.enabled,focused:node.focused,
  actions,value:node.value?.slice(0,512),valueTruncated:(node.value?.length??0)>512};
}
export function scopedSession(session,identity){
 const [handle,pid]=identity.split('/');
 requireState(/^[1-9]\d*$/.test(handle)&&Number(pid)>0);
 let refs=new Map(),owned=false;
 async function check(){
  const match=(await session.listWindows()).filter(w=>w.id===handle&&w.pid===Number(pid));
  requireState(match.length===1);
  return match[0];
 }
 async function control(){
  if(!owned)owned=(await session.acquireControl()).active;
  requireState(owned&&session.controlState().active,'control_lost');
  return check();
 }
 return async function execute(cmd){
  session.setRunDeadline(5000);
  const window=await check();
  if(cmd.method==='scan'){
   const {nodes,complete,truncated,unread}=await session.axFind(handle,{limit:256});
   await check();
   refs=new Map();
   for(const n of nodes){
    if(/password|protected/i.test(n.role+' '+n.nativeRole))continue;
    refs.set(idFor(n),n);
   }
   return {identity,focused:window.focused,controls:[...refs.values()].map(describe),
     commands,truncated:!complete||!!truncated||!!unread||nodes.length>=256,provider:'omp'};
  }
  if(cmd.method==='command'){
   const {method,permission,...step}=cmd;
   requireState(validCommand(step),'unsupported');
   if(step.op==='menu'){
    const title=entry=>entry.path.at(-1).replace(/\(&.\)|&|…|\.\.\.|\s+/g,'').toLowerCase();
    const unique=(items,titles)=>{const found=items.filter(item=>item.enabled&&titles.includes(title(item)));
     requireState(found.length===1,'unsupported');return found[0].path;};
    const root=unique(await session.menuItems(handle,[]),['file','文件']);
    const [titles,effect]={
     save:[['save','保存'],'save_requested'],
     saveAs:[['saveas','另存为'],'dialog_requested'],
     closeTestDocument:[['closetab','关闭标签页','关闭选项卡'],'close_requested'],
     openTestDocument:[['open','打开'],'dialog_requested']
    }[step.value];
    const path=unique(await session.menuItems(handle,root),titles);
    requireState(path.length===2&&path[0]===root[0],'unsupported');
    await control();
    await session.menuSelect(handle,path);
    return {sent:true,effect};
   }
   const n=refs.get(step.ref);
   requireState(n?.enabled,'stale_ref');
   const before=await control();
   const current=await session.axNode(n.ref);
   requireState(current.ref===n.ref&&current.title===n.title&&current.role===n.role&&current.enabled,'stale_ref');
   if(step.op==='replace'){
    const text=current.value;
    requireState(editable(current)&&text===n.value&&typeof text==='string'&&text.length<=512&&text.includes(step.match)&&
      text.indexOf(step.match)===text.lastIndexOf(step.match),'stale_ref');
    const expected=text.replace(step.match,()=>step.value);
    requireState(expected.length<=512,'unsupported');
    await session.axSetValue(n.ref,expected);
    requireState((await session.axNode(n.ref)).value===expected,'stale_ref');
    return {sent:true,effect:'control_changed'};
   }
   if(step.op==='focus'){
    if(!before.focused){
     const foreground=(await session.listWindows()).filter(w=>w.focused);
     requireState(permission?.from&&foreground.length===1&&foreground[0].id===permission.from&&
       session.controlState().active,'control_lost');
     await session.raiseWindow(handle);
     requireState((await check()).focused&&session.controlState().active,'control_lost');
    }
    await session.axFocus(n.ref);
    requireState((await session.axNode(n.ref)).focused,'control_lost');
    return {sent:true,effect:'focused'};
   }
   requireState(before.focused&&current.focused,'control_lost');
   const opts={takeover:true,returnFocus:false};
   if(step.op==='copy'||step.op==='paste'){
    requireState(editable(current),'unsupported');
    if(step.op==='copy'){
     const value=current.value;
     requireState(typeof value==='string'&&value.includes(step.value)&&value.indexOf(step.value)===value.lastIndexOf(step.value),'unsupported');
     const selected=await session.axSelectText(n.ref,step.value);
     requireState(selected.text===step.value&&selected.focused&&selected.start===value.indexOf(step.value)&&selected.length===step.value.length,'control_lost');
    }
    requireState((await check()).focused&&session.controlState().active&&(await session.axNode(n.ref)).focused,'control_lost');
    await session.axKeyChord(n.ref,['Control',step.op==='copy'?'c':'v'],opts);
    return {sent:true,effect:step.op+'_requested'};
   }
   if(step.op==='type'){
    requireState(editable(current),'unsupported');
    const result=await session.axType(n.ref,step.value,opts);
    requireState(!result?.unconfirmed,'control_lost');
    return {sent:true,effect:'text_requested'};
   }
   const keys={'Ctrl+S':['Control','s'],Tab:['Tab'],Enter:['Enter'],'Ctrl+Enter':['Control','Enter']}[step.key];
   requireState(keys&&editable(current),'unsupported');
   await session.axKeyChord(n.ref,keys,opts);
   return {sent:true,effect:step.key==='Ctrl+S'?'save_requested':'key_requested'};
  }
  requireState(cmd.method==='act','unsupported');
  const n=refs.get(cmd.ref);
  requireState(n&&describe(n).name===cmd.name&&describe(n).actions.includes(cmd.op),'stale_ref');
  await control();
  if(cmd.op==='set'){
   requireState(typeof cmd.value==='string'&&cmd.value.length<=512,'unsupported');
   await session.axSetValue(n.ref,cmd.value);
  }else await session.axPerform(n.ref,cmd.op==='select'?'select':n.actions.includes('invoke')?'invoke':'press');
  return {sent:true};
 };
}
