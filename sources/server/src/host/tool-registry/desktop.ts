import {desktopRequest} from '../desktop/client.js';
import type {DesktopLaunch} from '../codex/desktop.js';
import {desktopTools} from '../desktop/tools.js';
import type {Capability} from './runner.js';
import {refused,type Params,type Mode} from './registry.js';

type Access={open:()=>Promise<DesktopLaunch|undefined>;status:()=>Promise<Params>;retire?:()=>Promise<boolean>};
const vocabulary={
 status:['desktop status','desktop availability','桌面状态'],
 inspect:['远端窗口','远程窗口','remote window','remote computer','computer use','查看窗口','读屏','桌面','截图','检查界面','打开计算器','打开记事本','open notepad','查看记事本','保存记事本'],
 run:['操作窗口','操作桌面','保存记事本','输入文字','单击','点击','click','type','scroll','save','paste']
};

/** The MCP process sees only handles. The physical endpoint stays in this Host session. */
export function desktopCapabilities(mode:Mode,primary:Access,fallback?:Access){
 let access=primary,busy=false;
 let selected:{id:string;selector?:string;turn:string;target:string}|undefined;
 let takeover:{turn:string;target:string}|undefined;
 let rejectedTurn:string|undefined;
 const provider=()=>access===primary?'desktop-runner':'hcu';
 let connection:Promise<DesktopLaunch|undefined>|undefined;
 let disposed=false;
 let view:{id:string;turn:string;target:string}|undefined;
 const connect=async()=>{
  const instance=await access.open();
  if(!instance)return;
  if(disposed){instance.dispose?.();return;}
  instance.reportToolsReady(true);
  return instance;
 };
 const detach=async()=>{
  const pending=connection;
  connection=undefined;
  (await pending)?.dispose?.();
 };
 const dispose=()=>{
   disposed=true;view=undefined;selected=undefined;
  void detach().catch(()=>undefined);
 };
 const capabilities:Capability[]=desktopTools('session').map(tool=>{
  const name=tool.name as keyof typeof vocabulary;
  return {
   definition:{name:'desktop.'+name,version:1,scopes:['work','shared'],entrypointId:'desktop.'+name,
    providerId:'desktop-runner',priority:100,timeoutMs:name==='inspect'?340000:20000,
    effect:name==='status'?'read':name==='inspect'?'observe':'write',aliases:vocabulary[name],tags:['desktop',name],
    description:tool.description,inputSchema:tool.inputSchema},
   load:async()=>({provider,probe:async()=>!['offline','disabled','stop_unknown','tools_unavailable'].includes(String((await access.status()).state)),
    invoke:async(args,signal,_id,active)=>{
    if(name==='status'){
     const existing=await connection;
     if(existing)return desktopRequest(existing,'status',{},signal);
     const status=await access.status();
     // Before the first inspect there is no agent channel. Manual pairing
     // state is not evidence about a task's bound Windows SSH target.
     if(active.binding&&!status.target&&(status.state==='unpaired'||status.state==='disconnected')){
      const {target,blocked}=active.binding;
      return {state:blocked?'blocked':'unverified',purpose:target.purpose,target,access:'none',phase:'selection',
       next:blocked?'Reconfirm this target. Do not switch computers.':
        'Windows target selected. Use desktop.inspect with the intended window to start the assistant and check access.'};
     }
     return status;
    }
    if(disposed||signal.aborted)return refused('stopped');
    if(active.turn===rejectedTurn)return refused('window_changed');
    if(mode!=='control'&&(name==='run'||args.requestControl===true))return refused('view_only');
    if(name==='run'&&(!view||view.id!==args.base||view.turn!==active.turn||view.target!==active.target))return refused('inspect_first');
    if(busy)return refused('busy');
    busy=true;
    try{
    view=undefined;
    if(selected&&(selected.turn!==active.turn||selected.target!==active.target))selected=undefined;
    // A provider change is only legal at an observation boundary. Never
    // transfer a pending write or use the old provider on another target.
    if(name==='inspect'&&takeover&&(takeover.turn!==active.turn||takeover.target!==active.target)){
     if(!await access.retire?.())return refused('stop_unknown');
     if(disposed||signal.aborted||!await active.current?.())return refused('binding_changed');
     await detach();
     access=primary;
     takeover=undefined;
     args={...args};delete args.since;delete args.offset;
    }
    const selector=typeof args.window==='string'?args.window.trim().toLowerCase():undefined;
    const send=async(input:Params)=>{
     if(name==='inspect'&&connection&&access===primary&&fallback){
      const check=await access.status();
      if(check.state==='disabled')return refused('provider_unavailable');
      if(check.state==='stop_unknown')return refused('stop_unknown');
     }
     const endpoint=await (connection??=connect()).catch(error=>{connection=undefined;throw error;});
     if(!endpoint){connection=undefined;return refused('provider_unavailable');}
     if(disposed||signal.aborted||!await active.current?.())return refused('binding_changed');
     return desktopRequest(endpoint,name,input,signal);
    };
    let result=await send(args);
    if(disposed||signal.aborted||!await active.current?.())return refused('binding_changed');
    // Only a new observation can cross a provider boundary. Primary refusals
    // about consent, identity, locking, or dispatch are always final.
    if(name==='inspect'&&access===primary&&fallback&&result.dispatch==='not_sent'&&
       ['provider_unavailable','desktop_component_unavailable'].includes(result.reason)){
      // Pin an existing window only within its original selection. A label for
      // another app cannot silently turn into an observation of the old one.
      const pin=selected;
      if(pin&&selector!==undefined&&selector!==pin.id&&selector!==pin.selector)return refused('window_changed');
      if(!pin&&!selector)return refused('window_required');
      if(!await primary.retire?.())return result;
      if(disposed||signal.aborted||!await active.current?.())return refused('binding_changed');
      const switchedFrom=provider(),switchReason=result.reason;
      await detach();
      access=fallback;
      takeover={turn:active.turn,target:active.target};
      const fresh={...args};
      delete fresh.since;delete fresh.offset;
      if(pin)fresh.window=pin.id;
      result={...await send(fresh),switchedFrom,switchReason};
      if(disposed||signal.aborted||!await active.current?.())return refused('binding_changed');
      if(pin&&result.status==='observed'&&result.windowId!==pin.id){
       // Do not return controls or pictures from a different window. Drop the
       // suspect endpoint and its grant before another action can use it.
       rejectedTurn=active.turn;
       selected=undefined;
       await detach();
       access=primary;
       takeover=undefined;
       return refused('window_changed');
      }
    }
    if(name==='inspect'&&result.status==='refused'&&
       ['window_not_found','ambiguous_window'].includes(result.reason)){
     const choices:Array<{id?:unknown}>=Array.isArray(result.windows)?result.windows:[];
     const complete=choices.length>0&&!result.truncated&&choices.every(w=>typeof w?.id==='string'&&w.id)&&
       new Set(choices.map(w=>w.id)).size===choices.length;
     selected=undefined;
     return {...result,resolution:complete
      ?{state:choices.length===1?'candidate':'multiple',count:choices.length,mode:'read_only',by:'window_id'}
      :{state:choices.length?'incomplete':'no_candidates',mode:'stop'},
      ...(!complete?{next:'Stop. No complete window choices are available. Check the intended window.'}:{})};
    }
    if(name==='inspect'&&result.status==='observed'){
     const label=selected?.id===result.windowId&&(!selector||selector===selected?.id)?selected?.selector:selector;
     selected=typeof result.windowId==='string'&&result.windowId.length
       ?{id:result.windowId,selector:label,turn:active.turn,target:active.target}:undefined;
    }
    const id=name==='inspect'?result.view:result.nextView;
    if(typeof id==='string'&&(name==='inspect'?result.status==='observed'&&result.access==='control':result.status==='verified')){
     view={id,turn:active.turn,target:active.target};
    }else view=undefined;
    return result;
    }finally{busy=false;}
   }})
  };
 });
 return {capabilities,dispose};
}
