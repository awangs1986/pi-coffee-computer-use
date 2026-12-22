import {createDisplayOperator} from './display.mjs';
export {createDisplayOperator,freeRdpConnector} from './display.mjs';
import {createProcessTracker} from './processes.mjs';
export {createProcessTracker,windowsProcessQuery} from './processes.mjs';
import {createInsights} from './insights.mjs';
import {createReports} from './reports.mjs';
export {createReports} from './reports.mjs';
import {actionHints} from './actions.mjs';
export {actionHints} from './actions.mjs';
export {windowRegion} from './regions.mjs';
import {registerLaunch} from './launch.mjs';
import {watchFile,settleFile,readBackFile} from './files.mjs';
import {DesktopBridge} from './dist/packages/desktop-runner/bridge.js';
import {RunnerManager} from './dist/src/host/runners.js';
import {desktopRequest} from './dist/src/host/desktop/client.js';
import {desktopTools} from './dist/src/host/desktop/tools.js';
import {createRequire} from 'node:module';
import {desktopReply} from './reply.mjs';
import {once,currentCheckpoint,lookup,refused,unknown,confirmReopen,recordClosure,wasClosed,verifyReopenedText} from './receipts.mjs';
import {desktopLimit} from './dist/src/host/desktop/device-turns.js';

const {version}=createRequire(import.meta.url)('./package.json');
const effects={status:'read',inspect:'observe',run:'write'};
// Trusted Host factory. Reading a local registration neither starts the
// assistant nor authenticates an RDP client. Each registered device owns a lease.
export async function createWindowsDisplay({runnerRoot,allowReconnect=false,allowLogin=false,start}){
  const target=await new RunnerManager(runnerRoot,'testing').desktopTarget();
  if(!target?.windows||!target.runner||!target.valid)throw Error('target_unavailable');
  return createDisplayOperator({target,allowReconnect,allowLogin,start});
}
export async function createDesktopProvider(options) {
  const capabilities=structuredClone(desktopTools('session')).map(({name,description,inputSchema})=>({
    name:'desktop.'+name,effect:effects[name],description,inputSchema
  }));
  const reports=createReports(options.root);
  const resources=createProcessTracker(options.root);
  const history=createInsights(options.root);
  async function insights(binding){
    return history.summary(binding,await reports.list(binding));
  }
  async function check(binding,query,valid){
    const summary=await resources.check(binding,query);
    await history.sample(binding,summary,query.stage).catch(()=>{summary.historyUnavailable=true;});
    if(summary.reminder&&options.onReminder&&await valid()){
      try{await options.onReminder(binding,summary.reminder);}
      catch{summary.notificationFailed=true;}
    }
    return summary;
  }
  let bridge,starting,stopping;
  const sessions=new Map(), pending=new Map();
  // R9 owns exactly one channel per scope and task, independent of turn.
  async function open(binding){
    if(stopping)throw Error('provider_closed');
    if(!binding?.target||!['codex','pi'].includes(binding.engine)||
       !['scope','task','generation','runtimeId','turn'].every(k=>typeof binding[k]==='string'&&binding[k].trim())||
       !(binding.signal instanceof AbortSignal)||typeof binding.current!=='function')throw Error('invalid_binding');
    const {scope,task,generation,turn,runtimeId,engine,signal,target:{purpose,alias,revision}}=binding;
    // V2 holds authorization in a WeakMap. Keep the original identity only
    // for Host callbacks, and a separate immutable snapshot for execution.
    const hostBinding=binding;
    binding=Object.freeze({scope,task,generation,turn,runtimeId,engine,signal,
      current:binding.current.bind(binding),target:Object.freeze({purpose,alias,revision})});
    const key=JSON.stringify([binding.scope,binding.task]);
    const next=(pending.get(key)??Promise.resolve()).then(()=>attach(binding,key,hostBinding));
    const done=next.then(()=>{},()=>{});
    pending.set(key,done);
    try{return await next;}
    catch(error){
      const reason=['desktop_not_authorized','binding_changed','target_changed','target_unavailable','desktop_unavailable']
        .includes(error?.message)?error.message:'desktop_unavailable';
      const logged=await reports.record(binding,{name:'desktop.open'},refused(reason)).catch(()=>null);
      throw Object.assign(Error(reason),logged??{reportUnavailable:true});
    }finally{if(pending.get(key)===done)pending.delete(key);}
  }
  async function attach(binding,key,hostBinding){
    const decision=await options.resolve(hostBinding);
    const {runnerRoot,grantId,mode,current,stopped,prepareDisplay,saveTarget}=decision??{};
    if(!['view','background','control'].includes(mode)||typeof runnerRoot!=='string'||!runnerRoot||
       typeof grantId!=='string'||!grantId.trim()||grantId.length>512||typeof current!=='function'||
       (prepareDisplay!==undefined&&typeof prepareDisplay!=='function')||
       (saveTarget!==undefined&&typeof saveTarget!=='function')||
       (stopped!==undefined&&typeof stopped!=='function'))throw Error('desktop_not_authorized');
    const grant=Object.freeze({runnerRoot,grantId,mode,current:current.bind(decision),
      prepareDisplay:prepareDisplay?.bind(decision),saveTarget:saveTarget?.bind(decision),stopped:stopped?.bind(decision)});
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
        const seat=await grant.prepareDisplay({...binding,current:valid},signal);
        if(seat?.ready===true&&typeof seat.release==='function')return seat;
        const reason=['desktop_session_disconnected','desktop_locked','display_busy','desktop_session_changed','desktop_login_required',
          'display_return_unconfirmed','desktop_package_invalid','desktop_hash_mismatch','desktop_transfer_timeout','desktop_package_probe_failed'].includes(seat?.reason)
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
        // Input revocation and the dedicated display have different owners.
        // Never strand our client on a lost stop reply or turn that into
        // evidence of a successful stop. R9 retains its own writer fence.
        let receipt;
        try{receipt=await bridge.withdraw(scope,task);}
        catch{receipt={confirmed:false,lastOperation:{status:'effect_unknown'}};}
        const seat=await display;
        if(seat?.ready){
          receipt.displayReturned=false;
          try{receipt.displayReturned=await seat.release()===true;}catch{/* report unconfirmed */}
        }
        if(!receipt.confirmed||receipt.displayReturned===false){
          const reason=receipt.confirmed?'display_return_unconfirmed':'stop_unknown';
          const logged=await reports.record(binding,{name:'desktop.close'},
            {status:'error',reason,phase:'cleanup'}).catch(()=>null);
          if(logged)receipt.eventId=logged.eventId;
          else receipt.reportUnavailable=true;
        }
        await options.onStop?.(hostBinding,receipt);
      }finally{
        endpoint.dispose();
        if(sessions.get(key)===session)sessions.delete(key);
      }
    }
    let nextSample=0,observedWindow,lastRefusal,observedText;
    const session={
      async checkResources(stage='finish'){
        if(!await valid())return refused('binding_changed');
        const command=await resources.probe(binding);
        let snapshot;
        if(command&&await valid()){
          try{
            if(options.processSnapshot)snapshot=await options.processSnapshot(binding,command,lifetime.signal);
            else {
              const probe=await target.runner.run({kind:'exec',environment:'windows',checkDesktop:true,
                requireKnownHost:true,signal:AbortSignal.any([binding.signal,lifetime.signal]),command});
              if(probe.code===0)snapshot=JSON.parse(probe.stdout);
            }
          }catch{/* An unreadable process is unknown, never assumed to be gone. */}
        }
        if(!await valid())return refused('binding_changed');
        const summary=await check(binding,{stage,snapshot},valid);
        return await valid()?summary:refused('binding_changed');
      },
      async verifyReopenedText(id,{openedPath,ref}){
        const observation=observedText;
        if(!grant.saveTarget||!observation||!await valid()||
           !await wasClosed(options.root,binding,id,observation.windowId))return false;
        try{
          const spec=await grant.saveTarget(hostBinding,id);
          if(!spec||typeof spec.expectedText!=='string'||spec.path!==openedPath)return false;
          const disk=await readBackFile(spec,async op=>{
            if(!await valid())throw Error('binding_changed');
            return target.runner.run({...op,signal:lifetime.signal,requireKnownHost:true});
          });
          if(!await valid()||observedText!==observation)return false;
          return verifyReopenedText(options.root,binding,id,spec,observation,ref,disk);
        }catch{return false;}
      },
      async confirmReopen(id,proof){
        if(!await valid())return false;
        return confirmReopen(options.root,binding,id,proof);
      },
      async receipt(id){
        if(!await valid())return refused('binding_changed');
        const prior=await lookup(options.root,binding,id);
        return await valid()?prior:refused('binding_changed');
      },
      async invoke(req){
        if(closing)return refused('binding_changed');
        if(!(req?.signal instanceof AbortSignal))return refused('invalid_arguments');
        try{
          const {name,operationId,signal}=req;
          req={name,operationId,signal,arguments:structuredClone(req.arguments)};
        }catch{return refused('invalid_arguments');}
        const meta={name:req?.name,operationId:req?.operationId};
        let reminder;
        if((meta.name==='desktop.inspect'||meta.name==='desktop.run')&&!req?.signal?.aborted&&Date.now()>=nextSample){
          const stage=nextSample?'pressure':'before_batch';
          nextSample=Date.now()+30000;
          const report=await session.checkResources(stage).catch(()=>null);
          if(!options.onReminder||report?.notificationFailed)reminder=report?.reminder;
        }
        const reply=await execute(req);
        if(reminder&&await valid())reply.result.reminder=reminder;
        try{
          const logged=await reports.record(binding,meta,reply);
          if(logged)reply.result.eventId=logged.eventId;
        }catch{reply.result.reportUnavailable=true;}
        return reply;
      },
      close(){
        return closing??=(async()=>{
          if(!closed&&!binding.signal.aborted&&!stopping&&options.onReminder){
            await session.checkResources('finish').catch(()=>{});
          }
          return withdraw();
        })();
      }
    };
    async function execute(req){
        if(closing||!await valid()||req.signal.aborted)return refused('binding_changed');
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
            observedText=undefined;
            req.window=observedWindow;
            if(!await valid()||signal.aborted)return refused('binding_changed');
            if(!write&&grant.prepareDisplay&&typeof a.window==='string'&&a.window.trim()&&
                a.window.length<=160&&(a.requestControl===undefined||a.requestControl===false)){
              const seat=await (display??=prepare(signal));
              if(!seat.ready)return refused(seat.reason);
              if(!await valid()||signal.aborted)return refused('binding_changed');
            }
            if(display){
              const seat=await display;
              if(!seat.ready)return refused(seat.reason);
              if(seat.current&&!await Promise.resolve().then(()=>seat.current()).catch(()=>false)){
                cancel();
                return refused('desktop_session_changed');
              }
              if(!await valid()||signal.aborted)return refused('binding_changed');
            }
            let witness;
            const dialog=write&&grant.saveTarget&&Array.isArray(a.steps)&&a.steps.some(step=>
              ['invoke','click','doubleClick'].includes(step?.op)||step?.key==='Enter'||step?.keys?.includes?.('Enter'))&&
              (await bridge.lastOperation(scope,task))?.progress==='save_dialog';
            if(write&&grant.saveTarget&&Array.isArray(a.steps)&&(dialog||a.steps.some(step=>
              step?.op==='menu'&&step.value==='save'||step?.op==='key'&&step.key==='Ctrl+S'||
              step?.op==='keys'&&Array.isArray(step.keys)&&step.keys.includes('Ctrl+S')))){
              try{
                const spec=await grant.saveTarget(hostBinding,req.operationId);
                if(spec){
                  const source={path:spec.path,sha256:spec.sha256,expectedText:spec.expectedText};
                  req.savePath=source.path;
                  witness=await watchFile(source,async op=>{
                    if(!await valid()||signal.aborted)throw Error('binding_changed');
                    return target.runner.run({...op,signal,requireKnownHost:true});
                  });
                }
              }catch{return refused('file_verification_unavailable');}
              if(!await valid()||signal.aborted)return refused('binding_changed');
            }
            const result=await desktopRequest(endpoint,write?'run':'inspect',a,signal);
            if(write)await registerLaunch(resources,binding,req.operationId,result);
            let last=await bridge.lastOperation(scope,task);
            if(witness&&await valid()&&!signal.aborted){
              // This adapter is packaged with the pinned R9 transport. Only its
              // live grant can settle the exact corresponding device journal.
              const lease=bridge.grants.get(key);
              const proof=await settleFile(result,last,witness,async evidence=>{
                if(!lease||!await valid()||signal.aborted||lease!==bridge.grants.get(key))return false;
                return bridge.operations.confirmSave({scope,task,generation},{
                  ...evidence,device:lease.link.device.id,grant:lease.id
                });
              });
              if(proof)result.fileEvidence=proof;
              last=await bridge.lastOperation(scope,task);
            }
            if(!await valid()||signal.aborted)return write?unknown():refused('binding_changed');
            if(result.reason==='inspect_first'&&result.status==='refused'){
              result.dispatch??='not_sent';
              result.next??='Inspect the intended window, then request control for the selected ID.';
            }
            if(write){
              if(last?.id===result.id&&last?.status==='verified')
                await recordClosure(options.root,binding,req.window,result);
              const {status,id,reason,dispatch}=result;
              lastRefusal=status==='refused'&&id&&observedWindow?{id,status,reason,dispatch,windowId:observedWindow}:undefined;
            }else{
              observedWindow=result.status==='observed'?result.windowId:undefined;
              if(observedWindow&&Array.isArray(result.controls))observedText={status:result.status,
                windowId:observedWindow,controls:result.controls.map(({id,value,valueTruncated})=>({id,value,valueTruncated}))};
              if(observedWindow!==lastRefusal?.windowId)lastRefusal=undefined;
              result.guidance=actionHints(result,grant.mode,last,lastRefusal);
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
    }
    retire=cancel;
    sessions.set(key,session);
    binding.signal.addEventListener('abort',cancel,{once:true});
    if(binding.signal.aborted)cancel();
    return session;
  }
  // Registered by Work separately so the error channel also works when a
  // desktop cannot be opened. The caller can never specify the owner.
  function work(binding){
    const {scope,task,signal}=binding;
    const owner=Object.freeze({scope,task,target:Object.freeze({...binding.target})});
    const active=async()=>{
      if(stopping||signal.aborted||!await binding.current()||signal.aborted)throw Error('binding_changed');
    };
    const fields=Object.fromEntries(['eventId','operationId','expected','actual','cause',
      'evidence','outcome','resolutionOperationId'].map(k=>[k,{type:'string',maxLength:512}]));
    return {
      tools:[{name:'report',description:'Add an explanation to a failure or report a business failure. Give eventId or operationId, not both. No retry. Never include secrets or raw user data.',
        inputSchema:{type:'object',additionalProperties:false,properties:{...fields,
          confidence:{type:'string',enum:['unknown','verified','suspected']}},
          oneOf:[{required:['eventId']},{required:['operationId']}]}}],
      register:async record=>{await active();return resources.register(owner,record);},
      retain:async(ref,reason)=>{await active();return resources.retain(owner,ref,reason);},
      check:async query=>{await active();return check(owner,query,async()=>{await active();return true;});},
      record:async(req,reply)=>{await active();return reports.record(owner,req,reply);},
      async invoke(name,args){
        await active();
        if(name!=='report')throw Error('unsupported_tool');
        return reports.report(owner,args);
      }
    };
  }
  // Host supplies the prior operation ID and target. No persisted plan, frame,
  // window or control ticket is ever replayed into the new session.
  async function resume(binding,{target,operationId}){
    if(!['alias','purpose','revision'].every(k=>target?.[k]===binding.target?.[k]))throw Error('target_changed');
    const session=await open(binding);
    const last=await session.receipt(operationId);
    const safe=last.status==='ok'&&['verified','delivered'].includes(last.result.status)||
      last.status==='refused'&&last.result.dispatch==='not_sent'&&
      !['binding_changed','invalid_operation_id','stop_unknown','desktop_stopped','desktop_session_changed',
        'desktop_not_authorized','target_changed','receipt_unavailable'].includes(last.reason);
    if(!safe||!await currentCheckpoint(options.root,binding,operationId)){
      await session.close();
      return {last,next:'verify_only'};
    }
    return {last,next:'inspect',session};
  }
  async function stop(){
    await Promise.all(pending.values());
    const results=await Promise.allSettled([...sessions.values()].map(s=>s.close()));
    await bridge?.close();
    const failure=results.find(r=>r.status==='rejected');
    if(failure)throw failure.reason;
  }
  return {id:'desktop-runner',version,capabilities,open,resume,work,resources,insights,report:reports.report,events:reports.list,shutdown:()=>stopping??=stop()};
}

// The Host persists this ceiling only for the same business task. It is
// never a substitute for an active grant or the Host's explicit stop path.
export function taskMode(allowed,message,previous='control'){
  const levels=['view','background','control'];
  if(typeof message!=='string'||!levels.includes(allowed)||!levels.includes(previous))
    throw Error('invalid_task_mode');
  return levels[Math.min(...[allowed,previous,desktopLimit(message)].map(value=>levels.indexOf(value)))];
}
