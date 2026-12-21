import {DesktopBridge} from './dist/packages/desktop-runner/bridge.js';
import {RunnerManager} from './dist/src/host/runners.js';
import {desktopRequest} from './dist/src/host/desktop/client.js';
import {desktopTools} from './dist/src/host/desktop/tools.js';
import {createRequire} from 'node:module';
import {desktopReply} from './reply.mjs';
import {once,lookup,refused,unknown} from './receipts.mjs';
import {desktopLimit} from './dist/src/host/desktop/device-turns.js';

const {version}=createRequire(import.meta.url)('./package.json');
const effects={status:'read',inspect:'observe',run:'write'};
export async function createDesktopProvider(options) {
  const capabilities=structuredClone(desktopTools('session')).map(({name,description,inputSchema})=>({
    name:'desktop.'+name,effect:effects[name],description,inputSchema
  }));
  let bridge,starting,stopping;
  const sessions=new Map(), pending=new Map();
  // R9 owns exactly one channel per scope and task, independent of turn.
  async function open(binding){
    if(stopping)throw Error('provider_closed');
    if(!binding?.target||!['codex','pi'].includes(binding.engine)||
       !['scope','task','generation','runtimeId','turn'].every(k=>typeof binding[k]==='string'&&binding[k].trim())||
       !(binding.signal instanceof AbortSignal)||typeof binding.current!=='function')throw Error('invalid_binding');
    const {scope,task,generation,turn,runtimeId,engine,signal,target:{purpose,alias,revision}}=binding;
    binding=Object.freeze({scope,task,generation,turn,runtimeId,engine,signal,
      current:binding.current.bind(binding),target:Object.freeze({purpose,alias,revision})});
    const key=JSON.stringify([binding.scope,binding.task]);
    const next=(pending.get(key)??Promise.resolve()).then(()=>attach(binding,key));
    const done=next.then(()=>{},()=>{});
    pending.set(key,done);
    try{return await next;}finally{if(pending.get(key)===done)pending.delete(key);}
  }
  async function attach(binding,key){
    const decision=await options.resolve(binding);
    const {runnerRoot,grantId,mode,current,stopped,prepareDisplay}=decision??{};
    if(!['view','background','control'].includes(mode)||typeof runnerRoot!=='string'||!runnerRoot||
       typeof grantId!=='string'||!grantId.trim()||grantId.length>512||typeof current!=='function'||
       (prepareDisplay!==undefined&&typeof prepareDisplay!=='function')||
       (stopped!==undefined&&typeof stopped!=='function'))throw Error('desktop_not_authorized');
    const grant=Object.freeze({runnerRoot,grantId,mode,current:current.bind(decision),
      prepareDisplay:prepareDisplay?.bind(decision),stopped:stopped?.bind(decision)});
    const target=await new RunnerManager(grant.runnerRoot,'testing').desktopTarget();
    if(!target?.windows||!target.valid||!target.connectSsh)throw Error('target_unavailable');
    if(binding.target.purpose!==target.purpose||binding.target.revision!==target.revision||
        binding.target.alias!==target.alias)throw Error('target_changed');
    let closed=false,retire;
    const valid=async()=>{
      if(stopping||closed||binding.signal.aborted)return false;
      try{
        if(await binding.current()===true&&await grant.current()===true&&await target.valid()===true)
          return !stopping&&!closed&&!binding.signal.aborted;
      }catch{/* An unreadable authorization is no longer current. */}
      if(!closed){closed=true;retire?.();}
      return false;
    };
    if(!await valid())throw Error('binding_changed');
    const {scope,task,engine,generation}=binding;
    if(!bridge){
      bridge=new DesktopBridge({root:options.root,manual:false,bind:'127.0.0.1',port:0,ssh:'registry'});
      starting=bridge.start();
    }
    await starting;
    await sessions.get(key)?.close();
    if(!await valid())throw Error('binding_changed');
    const access={mode:grant.mode,id:grant.grantId,revision:target.revision,current:valid,stopped:grant.stopped};
    const endpoint=bridge.openAgent({scope,task,engine,generation,registry:true,current:valid,deviceAccess:async()=>access});
    if(!endpoint)throw Error('desktop_unavailable');
    bridge.select(scope,task,target);
    endpoint.reportToolsReady(true);
    let closing,display;
    const lifetime=new AbortController();
    async function prepare(signal){
      try{
        const seat=await grant.prepareDisplay(binding,signal);
        if(seat?.ready===true&&typeof seat.release==='function')return seat;
        const reason=['desktop_session_disconnected','desktop_locked','display_busy'].includes(seat?.reason)
          ?seat.reason:'display_unavailable';
        return {ready:false,reason};
      }catch{return {ready:false,reason:'display_unavailable'};}
    }
    const cancel=()=>{void session.close().catch(()=>{});};
    async function withdraw(){
      closed=true;
      lifetime.abort();
      binding.signal.removeEventListener('abort',cancel);
      try{
        const receipt=await bridge.withdraw(scope,task);
        const seat=await display;
        if(seat?.ready){
          receipt.displayReturned=false;
          if(receipt.confirmed){
            try{receipt.displayReturned=await seat.release()===true;}catch{/* report unconfirmed */}
          }
        }
        await options.onStop?.(binding,receipt);
      }finally{
        endpoint.dispose();
        if(sessions.get(key)===session)sessions.delete(key);
      }
    }
    const session={
      async receipt(id){
        if(!await valid())return refused('binding_changed');
        const prior=await lookup(options.root,binding,id);
        return await valid()?prior:refused('binding_changed');
      },
      async invoke(req){
        if(!(req?.signal instanceof AbortSignal))return refused('invalid_arguments');
        try{
          const {name,operationId,signal}=req;
          req={name,operationId,signal,arguments:structuredClone(req.arguments)};
        }catch{return refused('invalid_arguments');}
        if(!await valid()||req.signal.aborted)return refused('binding_changed');
        const tool=capabilities.find(c=>c.name===req.name);
        if(!tool)return refused('unsupported_tool');
        const a=req.arguments;
        if(!a||typeof a!=='object'||Array.isArray(a)||
            (a.requestControl!==undefined&&typeof a.requestControl!=='boolean')||
            Object.keys(a).some(k=>!Object.hasOwn(tool.inputSchema.properties,k)))return refused('invalid_arguments');
        if(grant.mode==='view'&&(a.requestControl===true||req.name==='desktop.run'))return refused('view_only');
        if(grant.mode==='background'&&req.name==='desktop.run'&&(!Array.isArray(a.steps)||
            a.steps.some(s=>!['set','check','wait'].includes(s?.op))))return refused('background_only');
        if(req.name!=='desktop.status'){
          const write=req.name==='desktop.run';
          const signal=AbortSignal.any([binding.signal,req.signal,lifetime.signal]);
          const send=async()=>{
            if(!await valid()||signal.aborted)return refused('binding_changed');
            if(!write&&grant.prepareDisplay&&typeof a.window==='string'&&a.window.trim()&&
                a.window.length<=160&&(a.requestControl===undefined||a.requestControl===false)){
              const seat=await (display??=prepare(signal));
              if(!seat.ready)return refused(seat.reason);
              if(!await valid()||signal.aborted)return refused('binding_changed');
            }
            const result=await desktopRequest(endpoint,write?'run':'inspect',a,signal);
            const last=write?await bridge.lastOperation(scope,task):undefined;
            if(!await valid()||signal.aborted)return write?unknown():refused('binding_changed');
            if(result.reason==='inspect_first'&&result.status==='refused'){
              result.dispatch??='not_sent';
              result.next??='Inspect the intended window, then request control for the selected ID.';
            }
            return desktopReply(write,result,last);
          };
          if(write)return once(options.root,binding,req,send);
          try{return await send();}catch{return refused('desktop_unavailable');}
        }
        const {turn,...status}=await bridge.status(scope,task);
        const lastOperation=await bridge.lastOperation(scope,task);
        if(!await valid()||req.signal.aborted)return refused('binding_changed');
        return {status:'ok',result:{...status,lastOperation}};
      },
      close(){return closing??=withdraw();}
    };
    retire=cancel;
    sessions.set(key,session);
    binding.signal.addEventListener('abort',cancel,{once:true});
    if(binding.signal.aborted)cancel();
    return session;
  }
  async function stop(){
    await Promise.all(pending.values());
    const results=await Promise.allSettled([...sessions.values()].map(s=>s.close()));
    await bridge?.close();
    const failure=results.find(r=>r.status==='rejected');
    if(failure)throw failure.reason;
  }
  return {id:'desktop-runner',version,capabilities,open,shutdown:()=>stopping??=stop()};
}

// The Host persists this ceiling only for the same business task. It is
// never a substitute for an active grant or the Host's explicit stop path.
export function taskMode(allowed,message,previous='control'){
  const levels=['view','background','control'];
  if(typeof message!=='string'||!levels.includes(allowed)||!levels.includes(previous))
    throw Error('invalid_task_mode');
  return levels[Math.min(...[allowed,previous,desktopLimit(message)].map(value=>levels.indexOf(value)))];
}
