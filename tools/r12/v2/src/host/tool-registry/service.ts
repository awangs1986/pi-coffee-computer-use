import {automatedConversationRequest} from '../../shared/conversation-relay.js';
import type {ReportInput,TrustedFileSpec} from '@pi-coffee/desktop-provider';
import {operationNames} from './client.js';
import {DesktopTurn,desktopEntries,desktopLimit} from './desktop.js';
import {randomBytes,randomUUID} from 'node:crypto';
import type {IncomingMessage,ServerResponse} from 'node:http';
import {json,readJson} from '../../shared/http.js';
import type {RunnerManager} from '../runners.js';
import {authorize,type ManagedProvider as DesktopProvider} from '../desktop-authority.js';
import type {DesktopBinding} from '../desktop-provider.js';
import type {ImageInput} from '../../shared/protocol.js';
import {ToolRegistry,refused,type Loader} from './registry.js';
import {runnerCapabilities,type Capability} from './runner.js';
import {transferCapability} from './transfer.js';

type Target=NonNullable<Awaited<ReturnType<RunnerManager['boundTarget']>>> & {
 blocked?:boolean;readiness?:{windowsReady:boolean;wslReady:boolean};
};
interface Context {
 scope:string;task:string;engine:'pi'|'codex';generation:string;workspace:string;
 assistanceOnly?:boolean;manager?:RunnerManager;sshme?:RunnerManager;current:()=>Promise<boolean>;
}
export type Binding=Context & {target:()=>Promise<Target|undefined>};
type Turn={id:string;documentOwner?:string;settling?:Promise<void>;reports?:DesktopProvider['reports'];cancel:AbortController;target?:Target;desktop?:DesktopTurn};
type Channel={document?:{owner:string;spec:TrustedFileSpec};notice?:{target:string;text:string};runtimeId:string;provider?:DesktopProvider;token:string;binding:Binding;registry:ToolRegistry;turn?:Turn;version:number};
// The registry validates the string-field schema. Report IDs must be exclusive.
function reportInput(args:Record<string,unknown>):args is Record<string,unknown>&ReportInput {
 return typeof args.eventId==='string'&&args.operationId===undefined||
  typeof args.operationId==='string'&&args.eventId===undefined;
}
// Keep ordinary account IDs stable. Reserve @local for the legacy unnamed
// Host and escape literal @ prefixes; never collide with an actual account.
export const desktopScope=(s:string)=>s===''?'@local':s.startsWith('@')?'@'+s:s;
export const hostScope=(s:string)=>s==='@local'?'':s.startsWith('@@')?s.slice(1):s;
const key=(scope:string,task:string)=>JSON.stringify([scope,task]);
const targetId=(t?:Target)=>JSON.stringify([t?.purpose,t?.revision,t?.blocked]);

/** The process has a directory endpoint, never a durable grant to a device. */
export class CoffeeTools {
 private stopping=new Map<string,Promise<void>>();
 private channels=new Map<string,Channel>();
 private sessions=new Map<string,Channel>();
 constructor(private provider?:DesktopProvider){}
 open(url:string,ctx:Context){
  const id=key(ctx.scope,ctx.task);
  this.withdraw(ctx.scope,ctx.task);
  const loaders:Record<string,Loader>=Object.create(null);
  const registry=new ToolRegistry('work',loaders);
  const binding:Binding={...ctx,target:async()=>channel.turn?.target};
  const owner={scope:desktopScope(ctx.scope),task:ctx.task};
  const provider=ctx.assistanceOnly||this.provider?.accepts?.(owner.scope,owner.task)===false?undefined:this.provider;
  const channel:Channel={runtimeId:randomUUID(),provider,binding,registry,token:randomBytes(32).toString('base64url'),version:0};
  const inspect:Capability={
   definition:{name:'runner.inspect',version:1,description:'Check the selected test or assistance target without connecting. Never run tests on the Host.',
    aliases:['测试机','测试环境','remote machine','test environment'],tags:['runner','environment'],effect:'read',
    scopes:['work'],providerId:'host',entrypointId:'runner.inspect',priority:1,timeoutMs:5000,
    inputSchema:{type:'object',properties:{},additionalProperties:false}},
   load:async()=>({invoke:async()=>{
    const t=await binding.target();
    return t?{status:'observed',state:'configured',purpose:t.purpose,alias:t.alias,platform:t.platform,revision:t.revision.slice(0,12)}:
      {...refused('target_unavailable'),next:'Configure a test machine. Never run tests on the Host.'};
   }})};
  // This Host-local write is scoped independently of the Windows channel.
  // Never accept a user, device, path or binding from the client.
  const report:Capability={
   definition:{name:'work.report',entrypointId:'work.report',providerId:'host',version:1,scopes:['work'],
    effect:'write',priority:1,timeoutMs:5000,tags:['diagnostic','failure'],
    aliases:['report','repor','错误报告','上报错误','补报原因','report failure'],
    description:'Attach a reason or resolution to eventId or report a business failure by operationId. Give one ID. Do not include sensitive data. Never retries input.',
    inputSchema:{type:'object',additionalProperties:false,properties:{
     ...Object.fromEntries(['eventId','operationId','actual','expected','cause','evidence','outcome','resolutionOperationId']
      .map(field=>[field,{type:'string',minLength:1,maxLength:512}])),
     confidence:{type:'string',enum:['suspected','verified','unknown']}}}},
   load:async()=>({invoke:async(args,signal,_id,active)=>{
    const turn=channel.turn;
    if(!turn?.reports||signal.aborted||turn.id!==active.turn)return refused('report_unavailable');
    if(!reportInput(args))return refused('invalid_report');
    try{
     const saved=await turn.reports.report(owner,args);
     return {status:'verified',eventId:saved.eventId};
    }catch(error){
     const reason=(error as Error).message;
     return ['report_not_found','invalid_report'].includes(reason)?refused(reason):
      {status:'error',reason:'report_unavailable',canReplay:false};
    }
   }})};
  for(const {definition,load} of [inspect,...runnerCapabilities(binding),transferCapability(binding),
   ...(provider?.reports?[report]:[]),...desktopEntries(provider,()=>channel.turn?.desktop)]){
   loaders[definition.entrypointId]=load;
   if(!registry.register(definition))throw Error('Invalid capability '+definition.name);
  }
  this.channels.set(id,channel);
  this.sessions.set(channel.token,channel);
  return {url,token:channel.token,assistanceOnly:ctx.assistanceOnly,dispose:()=>{if(this.channels.get(id)===channel)this.withdraw(ctx.scope,ctx.task);}};
 }
 // No HTTP surface. The task controller knows the requested document and
 // launch identity independently of model calls or text from the screen.
 desktopWork(scope:string,task:string){
  const ch=this.channels.get(key(scope,task)),turn=ch?.turn;
  if(!ch||!turn?.desktop||turn.settling||!turn.documentOwner)return;
  const desktop=turn.desktop,owner=turn.documentOwner,work=desktop.work();
  if(!work)return;
  return {...work,expectDocument:async(spec:TrustedFileSpec|null)=>{
   const snapshot=spec&&Object.freeze({path:spec.path,expectedText:spec.expectedText,sha256:spec.sha256});
   if(!await desktop.current()||ch.turn!==turn||turn.settling||turn.cancel.signal.aborted)throw Error('binding_changed');
   if(snapshot)ch.document={owner,spec:snapshot};
   else delete ch.document;
  }};
 }
 // Invoke from a normal Work completion hook while the agent can still
 // receive tool results. end() remains an immediate stop on cancel/revoke.
 async finish(scope:string,task:string){
  const ch=this.channels.get(key(scope,task)),turn=ch?.turn;
  if(!turn?.desktop)return;
  const result=await turn.desktop.finish();
  if(ch?.turn===turn&&!turn.cancel.signal.aborted)return result;
 }
 async settle(scope:string,task:string){
  const ch=this.channels.get(key(scope,task)),turn=ch?.turn;
  if(!ch||!turn)return;
  if(!turn.desktop){this.end(scope,task);return;}
  return turn.settling??=(async()=>{
   try{
    const result=await this.finish(scope,task);
    if(ch.turn===turn&&result&&'reminder' in result&&result.reminder&&
       (!ch.provider?.deliversReminders||'notificationFailed' in result&&result.notificationFailed))
     ch.notice={target:targetId(turn.target),text:result.reminder};
   }finally{if(ch.turn===turn)this.end(scope,task);}
  })();
 }
 end(scope:string,task:string){
  const ch=this.channels.get(key(scope,task));
  if(!ch)return;
  ch.version++;const previous=ch.turn;ch.turn=undefined;previous?.cancel.abort();
  if(previous?.desktop){
   const id=key(scope,task);
   const close=previous.desktop.close().then(()=>{},()=>{}).finally(()=>{if(this.stopping.get(id)===close)this.stopping.delete(id);});
   this.stopping.set(id,close);
  }
 }
 withdraw(scope:string,task:string){
  const id=key(scope,task),ch=this.channels.get(id);
  if(!ch)return;
  this.end(scope,task);this.sessions.delete(ch.token);this.channels.delete(id);
  void ch.registry.close();
 }
 async revalidate(scope:string){
  for(const ch of this.channels.values()){
   const t=ch.turn;
   if(ch.binding.scope!==scope||t?.target?.purpose!=='testing')continue;
   if(!await t.target.valid()){
    if(ch.turn===t)this.end(scope,ch.binding.task);
   }else if(t.desktop&&!await t.desktop.current()&&ch.turn===t){
    const old=t.desktop;t.desktop=undefined;await old.close();
   }
  }
 }
 async close(){
  for(const {binding:b} of this.channels.values())this.withdraw(b.scope,b.task);
  await Promise.all(this.stopping.values());await this.provider?.shutdown?.();
 }
 async begin(scope:string,task:string,text:string,requestId:string,images?:ImageInput[],steer=false,queuedTarget?:string){
  const ch=this.channels.get(key(scope,task));
  const personal=requestId.startsWith('web-sshme-');
  if(!ch){if(personal)throw Error('SSH assistance is unavailable');return;}
  const prior=ch.turn;
  this.end(scope,task);
  const version=ch.version,b=ch.binding;
  if(b.assistanceOnly&&!personal)return;
  if(!requestId||!await b.current()){if(personal)throw Error('SSH assistance request expired');return;}
  const selected=personal?await b.sshme?.assistance(task,text,requestId,images):await b.manager?.boundTarget();
  if(personal&&!selected)throw Error('SSH assistance request expired');
  if(!personal&&queuedTarget!==undefined&&queuedTarget!==(selected?.revision??'none'))throw Error('target_changed');
  if(ch.notice?.target!==targetId(selected)||personal)delete ch.notice;
  if(steer&&targetId(prior?.target)!==targetId(selected))throw Error('target_changed');
  const id=key(scope,task);
  const grant=ch.provider&&selected?.windows&&!personal?await b.manager?.desktopPermission():undefined;
  await this.stopping.get(id);
  if(ch.version!==version||this.channels.get(key(scope,task))!==ch)throw Error('turn_changed');
  const documentOwner=grant&&grant.revision===selected?.revision?JSON.stringify([grant.id,grant.revision]):undefined;
  if(ch.document?.owner!==documentOwner)delete ch.document;
  const release=!steer&&!automatedConversationRequest(requestId)&&/^(解除(?:只读|后台|桌面操作)限制|恢复前台控制|allow foreground control)[。！! ]*$/i.test(text.trim());
  const mode=grant&&b.manager?await b.manager.desktopLimit(id,desktopLimit(text),release):'view';
  if(ch.version!==version||this.channels.get(id)!==ch)throw Error('turn_changed');
  const turn:Turn=ch.turn={id:randomUUID(),cancel:new AbortController(),target:selected,reports:personal?undefined:ch.provider?.reports};
  if(grant&&selected&&selected.revision===grant.revision&&ch.provider&&b.manager){
   if(/^(停止|停下|别动了|暂停|stop|pause)[。！! ]*$/i.test(text.trim()))return;
   let stopped=false;
   const current=async()=>!stopped&&ch.turn===turn&&await b.current()&&await selected.valid()&&await grant.current()&&ch.turn===turn&&!stopped;
   const binding:DesktopBinding={scope:desktopScope(scope),task,generation:b.generation,engine:b.engine,
    runtimeId:ch.runtimeId,turn:turn.id,
    target:{purpose:selected.purpose,alias:selected.alias,revision:selected.revision},
    signal:turn.cancel.signal,current};
   turn.documentOwner=documentOwner;
   authorize(binding,{runnerRoot:b.manager.root,grantId:grant.id,mode,current,stopped:()=>{stopped=true;},
    saveTarget:async()=>await current()&&ch.document?.owner===documentOwner?ch.document?.spec:undefined});
   turn.desktop=new DesktopTurn(ch.provider,binding,mode);
  }
  return personal;
 }
 async handle(req:IncomingMessage,res:ServerResponse){
  try{
   const auth=req.headers.authorization;
   const ch=auth?.startsWith('Bearer ')?this.sessions.get(auth.slice(7)):undefined;
   const turn=ch?.turn;
   if(req.method!=='POST'||req.url!=='/coffee-tools'||!ch||!turn||turn.settling)return json(res,403,refused('expired_session'));
   const {tool,args,callId}=await readJson(req,65536,5000);
   if(callId!==undefined&&(typeof callId!=='string'||!/^[a-f0-9]{64}$/.test(callId)))return json(res,400,refused('invalid_request'));
   const current=async()=>ch.turn===turn&&await ch.binding.current()&&(!turn.target||await turn.target.valid())&&ch.turn===turn&&!turn.cancel.signal.aborted;
   if(!await current())return json(res,200,refused('binding_changed'));
   const active={turn:turn.id,target:targetId(turn.target),callId,mode:'control' as const,current};
   if(tool==='search')return json(res,200,ch.registry.search(args,active));
   if(tool==='call'&&ch.binding.engine==='codex'&&!ch.binding.assistanceOnly)
    return json(res,200,refused('wrong_capability'));
   if(tool!=='call'){
    if(typeof tool!=='string'||!Object.hasOwn(operationNames,tool))return json(res,400,refused('invalid_request'));
    const capability=ch.registry.describe(args?.handle,turn.id);
    if(!capability||operationNames[tool as keyof typeof operationNames]!==capability.name)
     return json(res,200,refused('wrong_capability'));
   }
   const cancel=new AbortController();
   res.once('close',()=>cancel.abort());
   const name=ch.registry.describe(args?.handle,turn.id)?.name;
   const result=await ch.registry.call(args,active,AbortSignal.any([turn.cancel.signal,cancel.signal]));
   // Capture Runner outcomes and Host refusals which never reached the device.
   // The provider deduplicates by operation ID. Never recurse on report itself.
   if(turn.reports&&name&&name!=='work.report'&&typeof result.operationId==='string'&&
      !result.eventId&&!result.reportUnavailable&&!result.replay){
    const status=String(result.status??'error');
    try{
     const logged=await turn.reports.record({scope:desktopScope(ch.binding.scope),task:ch.binding.task},{name,operationId:result.operationId},{
      status:['verified','delivered','observed','ok'].includes(status)?'ok':status,
      reason:typeof result.reason==='string'?result.reason:undefined,
      phase:typeof result.stage==='string'?result.stage:undefined,
      result:{dispatch:result.dispatch}
     });
     if(logged)result.eventId=logged.eventId;
    }catch{result.reportUnavailable=true;}
   }
   if(!res.destroyed&&ch.turn===turn&&turn.desktop&&ch.notice&&ch.notice.target===active.target&&
      (name==='desktop.inspect'||name==='desktop.run')&&await current()){
    result.reminder??=ch.notice.text;
    delete ch.notice;
   }
   if(!res.destroyed)json(res,200,await current()?{...result,canReplay:false}:{status:'effect_unknown',reason:'binding_changed',canReplay:false});
  }catch{if(!res.headersSent&&!res.destroyed)json(res,409,refused('request_failed'));}
 }
}
