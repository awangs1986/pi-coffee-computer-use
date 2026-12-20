import {randomBytes,randomUUID} from 'node:crypto';
import type {IncomingMessage,ServerResponse} from 'node:http';
import {json,readJson} from '../../shared/http.js';
import type {DesktopLaunch} from '../codex/desktop.js';
import {describe} from '../../../packages/desktop-runner/diagnostics.js';
import type {Target} from '../../../packages/desktop-runner/agents.js';

import {sourceCapabilities} from './source.js';
import {transferCapability} from './transfer.js';
import {runnerCapabilities} from './runner.js';
import {ToolRegistry,refused,type Mode,type Definition,type Manifest,type Loader} from './registry.js';
export type {Mode} from './registry.js';
export type Binding={
 scope:string; task:string; generation?:string; workspace?:string; mode:Mode; isolated?:boolean;
 dispose?:()=>void;
 extensions?:readonly {definition:Definition|Manifest;load:Loader}[];
 current:()=>Promise<boolean>; target:()=>Promise<Target|undefined>;
};
type Session={cancel:AbortController;binding:Binding;token:string;turn:string;registry:ToolRegistry;closed:boolean};
const token=()=>randomBytes(32).toString('base64url');
export class ToolSessions{
 private sessions=new Map<string,Session>();
 private tasks=new Map<string,()=>void>();
 private turns=new Map<string,Session>();
 active(scope:string,task:string){return this.turns.has(JSON.stringify([scope,task]));}
 begin(scope:string,task:string){
  const session=this.turns.get(JSON.stringify([scope,task]));
  if(session){
   session.cancel.abort();
   session.turn=token();
   session.cancel=new AbortController();
  }
 }
 end(scope:string,task:string){
  const session=this.turns.get(JSON.stringify([scope,task]));
  if(session){session.cancel.abort();session.turn=token();}
 }
 open(url:string,binding:Binding):DesktopLaunch{
  const key=JSON.stringify([binding.scope,binding.task]);
  this.tasks.get(key)?.();
  if(this.tasks.size>=2048)throw Error('Too many Coffee Tools sessions');
  const loaders:Record<string,Loader>={inspect:async()=>({invoke:async()=>{
    const target=await binding.target();
    return {purpose:target?.purpose,alias:target?.alias,revision:target?.revision.slice(0,12),
     ...target?.readiness,localExecution:binding.isolated?'restricted_profile':'unverified',
     next:!target?'Configure a dedicated test environment. Never run tests on the Host.':target.blocked?'Reconfirm this connection. Do not switch targets.':undefined,
     state:!target?'unconfigured':target.blocked?'blocked':target.readiness?'checked':'unverified'};
  }})};
  const registry=new ToolRegistry('work',loaders);
  registry.register({name:'runner.inspect',providerId:'host',entrypointId:'inspect',version:1,effect:'read',priority:1,
   description:'Inspect the bound test environment without connecting.',aliases:['test environment','测试环境','测试机'],
   scopes:['work'],tags:['runner','environment'],
   resultSchema:{type:'object',required:['state'],properties:{state:{type:'string'}},additionalProperties:true},inputSchema:{type:'object',properties:{},additionalProperties:false},timeoutMs:5000});
  const source=binding.isolated&&binding.workspace?sourceCapabilities(binding.workspace):[];
  for(const {definition,load} of [...source,...runnerCapabilities(binding),transferCapability(binding),...binding.extensions??[]]){
   if(!definition||('risk' in definition&&!definition.resultSchema))continue;
   const id=definition.entrypointId;
   if(!/^[a-z][a-z0-9_.-]{0,79}$/.test(id)||id in loaders&&loaders[id]!==load)continue;
   if(!Object.hasOwn(loaders,id))loaders[id]=load;
   const status=definition.name==='desktop.status'?'state':'status';
   registry.register({...definition,
    requires:definition.requires??(definition.name==='desktop.run'?['fresh_control_view']:
      definition.name==='desktop.status'?[]:['bound_target']),
    resultSchema:definition.resultSchema??{type:'object',required:[status],properties:{[status]:{type:'string'}},additionalProperties:true}
   });
  }
  const session:Session={binding,token:token(),turn:token(),closed:false,registry,cancel:new AbortController()};
  this.sessions.set(session.token,session);
  this.turns.set(key,session);
  const dispose=()=>{
   if(session.closed)return;
   session.closed=true;session.cancel.abort();binding.dispose?.();void session.registry.close();
   this.sessions.delete(session.token);
   this.tasks.delete(key);this.turns.delete(key);
  };
  this.tasks.set(key,dispose);
  return {registry:true,isolated:binding.isolated,url,access:'session',token:session.token,dispose,
   registryApproval(handle){
    const {turn,cancel}=session;
    if(session.closed||cancel.signal.aborted)return;
    const lookup=()=>handle===undefined?{name:'search',effect:'read' as const}:registry.describe(handle,turn);
    const label=lookup();
    if(!label)return;
    return {...label,current:()=>!session.closed&&!cancel.signal.aborted&&turn===session.turn&&!!lookup()};
   },
   reportToolsReady(ok){if(!ok)dispose();}
  };
 }
 withdraw(scope:string,task:string){this.tasks.get(JSON.stringify([scope,task]))?.();}
 close(){for(const dispose of this.tasks.values())dispose();}
 async handle(req:IncomingMessage,res:ServerResponse){
  const auth=req.headers.authorization;
  const s=auth?.startsWith('Bearer ')?this.sessions.get(auth.slice(7)):undefined;
  if(req.method!=='POST'||!s||!await s.binding.current()||s.closed)return json(res,403,refused('expired_session'));
  const turn=s.turn,cancel=s.cancel.signal;
  if(cancel.aborted)return json(res,403,refused('expired_turn'));
  const request=await readJson(req,65536,5000);
  const {tool,args,callId}=request;
  if(Object.keys(request).some(k=>!['tool','args','callId'].includes(k))||
     callId!==undefined&&(typeof callId!=='string'||!/^[a-f0-9]{64}$/.test(callId)))
   return json(res,400,refused('invalid_request'));
  const fingerprint=(t?:Target)=>JSON.stringify([t?.purpose,t?.revision,t?.blocked]);
  const selected=await s.binding.target(),target=fingerprint(selected);
  const current=async()=>await s.binding.current()&&target===fingerprint(await s.binding.target())&&!s.closed&&!cancel.aborted&&s.turn===turn;
  const binding=selected?.windows&&selected.connectSsh?{target:describe(selected),blocked:!!selected.blocked}:undefined;
  const active={turn,target,callId,mode:s.binding.mode,current,binding};
  if(!await current())return json(res,403,refused('expired_session'));
  const controller=new AbortController();
  res.once('close',()=>controller.abort());
  const started=performance.now();
  const result=tool==='search'?s.registry.search(args,active):
   tool==='call'?await s.registry.call(args,active,AbortSignal.any([controller.signal,cancel])):refused('invalid_request');
  if(!await current())return json(res,403,refused('expired_session'));
  if(tool!=='call')return json(res,200,result);
  const reply=result as Record<string,unknown>;
  const failed=reply.status==='refused'||reply.status==='error';
  const dispatch=reply.dispatch??(reply.status==='refused'?'not_sent':reply.status==='effect_unknown'?'unknown':'sent');
  const stage=reply.stage??reply.phase??(dispatch==='not_sent'?'admission':dispatch==='unknown'?'dispatch':'response');
  const effect=reply.effect??(dispatch==='unknown'?'unknown':dispatch==='not_sent'?'none':failed?'failed':reply.status==='verified'?'verified':reply.status==='delivered'?'unknown':'observed');
  const traceId=typeof reply.correlation==='string'&&/^[0-9a-f-]{36}$/.test(reply.correlation)?reply.correlation:randomUUID();
  json(res,200,{...reply,traceId,stage,dispatch,effect,canReplay:false,elapsedMs:Math.round(performance.now()-started)});
 }
}
