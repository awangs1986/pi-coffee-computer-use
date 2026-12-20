import {join} from 'node:path';
import {privatePipe} from './private-pipe.mjs';
import {prepareOmp} from './engines.mjs';
import {windowsDriver} from './windows.mjs';

// AX actions alone do not tell us a scroll percentage, selected state,
// expansion state or boolean toggle result. Use a fresh UIA ref for those
// patterns. Never translate an AX ref into a UIA control by its label.
export function withWindowsPatterns(identity,scanNative,actNative,base){
 let observed=new Map();
 return {
  async scan(signal){
   observed.clear();
   const ax=await scanNative(signal);
   if(ax.identity!==identity||ax.blocked)throw Error('target_changed');
   if(ax.provider!=='omp')return ax;
   const ui=await base.scan(signal);
   signal.throwIfAborted();
   if(ui.identity!==identity||ui.blocked)throw Error('target_changed');
   const extra=[];
   for(const c of ui.controls){
    const actions=c.actions.filter(op=>
     op==='select'&&typeof c.selected==='boolean'||
     op==='expand'&&typeof c.expanded==='boolean'||
     op==='scroll'&&(c.vertical>=0||c.horizontal>=0)||
     op==='set'&&typeof c.value==='boolean');
    if(!actions.length)continue;
    const id='w:'+c.id;
    if(id.length>128||observed.has(id))throw Error('ambiguous');
    const visible={...c,actions,id,executor:'windows'};
    observed.set(id,{visible,original:c});extra.push(visible);
   }
   const controls=ax.controls.flatMap(c=>{
    if(!c.actions.includes('select')||typeof c.selected==='boolean')return [c];
    const actions=c.actions.filter(a=>a!=='select');
    if(!actions.length&&extra.some(w=>w.role===c.role&&w.name===c.name))return [];
    return [{...c,actions}];
   });
   // Ensure a bounded response even if both snapshots are at their caps.
   return {...ax,display:ui.display,layout:ui.layout,controls:[...extra,...controls].slice(0,256),
    truncated:!!(ax.truncated||ui.truncated||controls.length+extra.length>256)};
  },
  async act(step,control,signal){
   signal.throwIfAborted();
   if(!step.ref.startsWith('w:'))return actNative(step,control,signal);
   const entry=observed.get(step.ref);
   if(!entry||entry.visible!==control||!control.actions.includes(step.op))throw Error('stale_ref');
   observed.clear();
   return base.act({...step,ref:entry.original.id},entry.original,signal);
  }
 };
}

// Only the device contributes the foreground and last-input stamps. Neither
// is sent over MCP. Refuse a new foreground when the observer has intervened.
export function focusPermission(granted,observed,now){
 if(!granted||!now||!observed||!Number.isSafeInteger(now.lastInput)||now.lastInput!==observed.lastInput||
    !Number.isSafeInteger(now.idleMs)||now.idleMs<1500||now.idleMs>0x7fffffff||
    !/^[1-9][0-9]{0,15}$/.test(now.foreground)||now.foreground!==observed.foreground)throw Error('control_lost');
 return {from:now.foreground};
}

export function nativeDriver(root,row,clipboard,foreground=false){
 const base=windowsDriver(row.handle);
 let pipe,engine,closed=false,unavailable;
 async function issue(cmd,signal){
  if((await base.guard(signal)).identity!==row.identity)throw Error('target_changed');
  return pipe.send(cmd,signal);
 }
 async function scanNative(signal){
   if(!pipe&&!unavailable){
    try{
     engine=await prepareOmp(root);
     signal.throwIfAborted();
     if(closed)throw Error('stopped');
     pipe=privatePipe(join(engine.path,'bin/bin/bun.exe'),['--no-install',join(import.meta.dirname,'omp-worker.mjs'),row.identity],engine.path);
    }catch(error){unavailable=error.code==='ENOENT'?'not_staged':'component_unavailable';}
   }
   if(!pipe)return {...await base.scan(signal),provider:'windows',unavailable};
   const before=await base.guard(signal,true);
   if(before.identity!==row.identity)throw Error('target_changed');
   const state=await pipe.send({method:'scan'},signal);
   return {...state,activity:before.activity,canSwitch:foreground,runtime:{build:engine.build,cached:engine.cached,prepareMs:engine.ms,abi:state.abi,rss:state.rss}};
 }
 const patterns=withWindowsPatterns(row.identity,scanNative,
  (step,control,signal)=>issue({method:'act',op:step.op,ref:control.id,name:control.name,value:step.value},signal),base);
 return {...base,close(){closed=true;pipe?.close();base.close();},scan:patterns.scan,
  async command(step,signal,observed){
   if(step.op==='focus'){
    const guard=await base.guard(signal);
    if(guard.identity!==row.identity)throw Error('target_changed');
    const permission=guard.activity?.foreground===row.handle&&observed?.foreground===row.handle&&
      guard.activity.lastInput===observed.lastInput?undefined:focusPermission(foreground,observed,guard.activity);
    return pipe.send({method:'command',...step,permission},signal);
   }
   if(!['copy','paste'].includes(step.op))return issue({method:'command',...step},signal);
   const {identity,sequence}=await base.guard(signal);
   if(identity!==row.identity)throw Error('target_changed');
   if(step.op==='paste')clipboard.consume(identity,sequence);
   else clipboard.clear();
   const result=await pipe.send({method:'command',...step},signal);
   if(step.op==='copy'){
    const after=await base.guard(signal);
    if(after.identity!==identity)throw Error('target_changed');
    clipboard.copied(identity,sequence,after.sequence);
   }
   return result;
  },
  act:(step,control,signal)=>pipe?patterns.act(step,control,signal):base.act(step,control,signal)
 };
}

export async function launchCalculator(root,signal){
 const engine=await prepareOmp(root);
 signal.throwIfAborted();
 const pipe=privatePipe(join(engine.path,'bin/bin/bun.exe'),['--no-install',join(import.meta.dirname,'omp-worker.mjs'),'calculator'],engine.path);
 try{return await pipe.send({method:'launch'},signal);}finally{pipe.close();}
}
