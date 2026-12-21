import {createHash,randomUUID} from 'node:crypto';
import type {Identity,Target} from './agents.js';
import type {SshWire} from './ssh-wire.mjs';

export type ConsolePermit=Readonly<Pick<Identity,'scope'|'task'|'generation'> & {
  revision:string;identity:string;expiresAt:number;
}>;
// Stable across the Host, the independent service and offline receipt reads.
export function consolePermitKey(p:ConsolePermit){
 return createHash('sha256').update(JSON.stringify([p.scope,p.task,p.generation,p.identity,p.revision,p.expiresAt])).digest('hex');
}
type Ticket=ConsolePermit & {id:string;signal:AbortSignal;current:()=>Promise<boolean>};
export type DisplayStage='reservation_blocked'|'service_unreachable'|'preflight_refused'|
 'exit_not_confirmed'|'result_unknown'|'assistant_unavailable';
export class PreparationFailure extends Error {
 constructor(reason:'desktop_rdp_disabled'|'desktop_rdp_unconfirmed'|'desktop_rdp_denied'|'desktop_rdp_unavailable'|'desktop_busy'|'target_changed'|'desktop_session_unknown',
  readonly displayStage?:DisplayStage){super(reason);}
}
type Reservation={
  ticket:string;instance?:string;login?:string;revoked:AbortSignal;
  // The operator's broker must attest the exact console login, handle its own
  // expiry even across Host crashes and signal any change of login or ownership.
  current:()=>Promise<boolean>;
  // Release the reservation only. Never log out a borrowed Windows session.
  release:()=>Promise<void>;
};
type Role='primary'|'hcu';
type Holder=Pick<Identity,'scope'|'task'|'generation'>;
type Shared={
 owner:Role;grant:Reservation;signal:AbortSignal;end:()=>void;opening:boolean;
};
export type RequestRecord={
 prior:()=>string|undefined;
 claim:(id:string)=>boolean;
 lookup:(id:string)=>Promise<'held'|'released'|'unknown'>;
};
export type ExistingLogin=Readonly<{login:string;instance:string}>;
export function validExisting(value:unknown):value is ExistingLogin{
 if(!value||typeof value!=='object'||Object.keys(value).sort().join(',')!=='instance,login')return false;
 const {login,instance}=value as ExistingLogin;
 return typeof login==='string'&&typeof instance==='string'&&
   /^[a-f0-9]{64}$/.test(login)&&/^[a-f0-9]{64}$/.test(instance);
}
export type Provider=(ticket:Ticket)=>Promise<Reservation>;

/** Optional one-shot operator integration. There is no default login provider,
 * model-controlled factory, shell callback or Windows credential in this API.
 * The main transport and fallback must share this instance for a dedicated VM. */
export class DedicatedConsole {
 private readonly permit:ConsolePermit;
 private spent=false;
 private released=false;
 private releaseResult?:Promise<boolean>;
 private attached?:SshWire;
 private readonly roles=new Set<Role>();
 private shared?:Shared;
 register(role:Role){this.roles.add(role);}
 private owns(who:Holder){
  const p=this.permit;
  return p.scope===who.scope&&p.task===who.task&&p.generation===who.generation;
 }
 // Called only after the transport has fenced in-flight input and confirmed
 // the old grant is stopped. A socket close by itself never changes provider.
 handoff(who:Holder,from:Role){
  const held=this.shared;
  if(!held)return true;
  if(!this.owns(who)||held.owner!==from||held.opening||held.signal.aborted)return false;
  this.attached?.terminate();
  if(this.attached||this.shared!==held)return false;
  held.owner=from==='primary'?'hcu':'primary';
  return true;
 }
 end(who:Holder,role:Role){
  if(this.shared?.owner===role&&this.owns(who))this.shared.end();
 }
 // A stopped input grant and a returned environment are separate receipts.
 // Rollback cannot infer the latter from a socket closing or a warning log.
 // A replacement Host can check the recorded job without a live channel.
 // The exact permit supplies generation and request identity. No new release.
 async previousReturned(scope:string,task:string){
  if(this.permit.scope!==scope||this.permit.task!==task||this.previous===undefined)return true;
  return await this.reconcile(this.permit)==='released';
 }
 async returned(who:Holder,role:Role){
  if(!this.spent||this.permit.scope!==who.scope||this.permit.task!==who.task)return true;
  // A later generation may check this task's original receipt, never end
  // the old reservation, inherit its wire or change its authorization.
  if(!this.owns(who)){
   const id=this.previous??this.claimed;
   if(this.record&&id)return await this.record.lookup(id).catch(()=>'unknown')==='released';
   return this.releaseResult??this.released;
  }
  if(this.shared&&this.shared.owner!==role)return true;
  if(this.previous!==undefined)return await this.reconcile(who)==='released';
  this.end(who,role);
  if(!this.shared&&this.attached)this.attached.terminate();
  return this.releaseResult??this.released;
 }
 private bind(held:Shared,wire:SshWire){
  this.attached=wire;
  this.checks.set(wire,async()=>this.attached===wire&&await held.grant.current()&&
   this.attached===wire&&!held.signal.aborted&&!held.grant.revoked.aborted&&Date.now()<this.permit.expiresAt);
  wire.once('close',()=>{
   if(this.attached!==wire)return;
   this.attached=undefined;
   if(wire.reason&&!['desktop_ssh_closed','desktop_ssh_timeout'].includes(wire.reason))held.end();
  });
 }
 async reconnect(who:Identity,target:Target,role:Role,current:()=>boolean,
  open:(valid:()=>boolean,instance:string,login?:string)=>Promise<SshWire>){
  const held=this.shared;
  if(!held||target.revision!==this.permit.revision)return;
  if(!this.matches(who,target)||held.owner!==role||held.opening||this.attached)throw Error('desktop_busy');
  const {grant,signal}=held;
  const valid=()=>this.shared===held&&!signal.aborted&&!grant.revoked.aborted&&current()&&Date.now()<this.permit.expiresAt;
  const ready=async()=>valid()&&await who.current()&&await target.valid?.()&&await grant.current()&&valid();
  held.opening=true;
  let wire:SshWire|undefined;
  try{
   if(!grant.instance||!await ready())throw Error('desktop_session_unknown');
   wire=await open(valid,grant.instance,grant.login);
   if(!await ready()||wire.readyState!==1)throw Error('desktop_session_unknown');
   this.bind(held,wire);
   return wire;
  }catch(error){
   wire?.terminate();
   if(error instanceof Error&&error.message==='desktop_component_unavailable')throw error;
   held.end();
   throw Error('desktop_session_unknown');
  }finally{held.opening=false;}
 }
 private readonly checks=new WeakMap<SshWire,()=>Promise<boolean>>();
 async inputAllowed(wire:SshWire){
  // Direct sessions have no managed reservation. A retired managed wire
  // remains distinguishable from a direct one until the wire is collected.
  const check=this.checks.get(wire);
  return !check||await check().catch(()=>false);
 }
 private readonly resume?:ExistingLogin & {acquire:Provider;only?:boolean;managed?:boolean};
 private previous?:string;
 private claimed?:string;
 constructor(permit:ConsolePermit,private readonly acquire:Provider,resume?:ExistingLogin & {acquire:Provider;only?:boolean;managed?:boolean},
  private readonly record?:RequestRecord){
  this.previous=record?.prior();
  this.spent=this.previous!==undefined;
  if(resume)this.resume=Object.freeze({...resume});
  this.permit=Object.freeze({...permit});
 }
 // A restart can recover a receipt, never a wire, grant or release capability.
 priorReceipt(who:Identity,target:Target){
  if(this.previous!==undefined&&this.matches(who,target))return this.reconcile(who);
 }
 async reconcile(who:Holder){
  if(!this.owns(who)||!this.previous||!this.record)return 'unknown';
  const result=await this.record.lookup(this.previous).catch(()=>'unknown' as const);
  if(result==='released')this.released=true;
  return result;
 }
 private matches(who:Identity,target:Target){
  const p=this.permit;
  return target.purpose==='testing'&&target.windows&&!target.blocked&&p.revision===target.revision&&
   p.scope===who.scope&&p.task===who.task&&p.generation===who.generation;
 }
 displayFor(who:Identity,target:Target){
  if(!this.resume?.managed||!who.registry||!this.matches(who,target)||this.spent||Date.now()>=this.permit.expiresAt)return;
  const {login,instance}=this.resume;
  return {login,instance};
 }
 requiresRetained(who:Identity,target:Target){
  return this.resume?.only===true&&this.matches(who,target);
 }
 get managedDisplay(){return this.resume?.managed===true;}
 blocked(who:Identity,target:Target,link?:unknown){
  if(this.resume?.only&&target.purpose==='testing'){
   const sameTask=this.permit.scope===who.scope&&this.permit.task===who.task;
   if(sameTask&&(!this.matches(who,target)||Date.now()>=this.permit.expiresAt))return true;
   // A pending reservation or an unconfirmed release fences the target.
   // A spent, confirmed lease must not disable later independent Work.
   if(!sameTask&&target.revision===this.permit.revision&&!this.spent&&Date.now()<this.permit.expiresAt)return true;
  }
  return this.spent&&!this.released&&this.permit.revision===target.revision&&
    ((!this.attached&&!this.shared)||this.attached!==link||!this.matches(who,target)||Date.now()>=this.permit.expiresAt);
 }
 async recover(who:Identity,target:Target,current:()=>boolean,open:(valid:()=>boolean,instance?:string)=>Promise<SshWire>,existing?:ExistingLogin){
  if(this.resume?.managed&&(!who.registry||!existing))throw Error('desktop_session_unknown');
  if(!existing&&this.resume?.only)throw Error('desktop_login_required');
  if(existing&&(!this.resume||this.resume.login!==existing.login||this.resume.instance!==existing.instance))
   throw Error('desktop_session_disconnected');
  const p=this.permit,remaining=p.expiresAt-Date.now();
  if(this.spent||!this.matches(who,target)||!p.identity?.trim()||!Number.isSafeInteger(p.expiresAt)||
    remaining<=0||remaining>7200000||!current()||!await target.valid?.().catch(()=>false))
   throw Error(existing?'desktop_session_disconnected':'desktop_login_required');
  if(this.spent||!current()||Date.now()>=p.expiresAt)throw Error('target_changed');
  this.spent=true;
  const controller=new AbortController(),id=randomUUID();
  if(this.record&&!this.record.claim(id)){
   this.previous=this.record.prior()??'';
   throw Error('desktop_session_unknown');
  }
  if(this.record)this.claimed=id;
  const {signal}=controller;
  const expired=()=>controller.abort(Error('desktop_session_unknown'));
  const timer=setTimeout(expired,p.expiresAt-Date.now());
  const deadline=setTimeout(expired,30000);
  const check=setInterval(()=>{if(!current())controller.abort(Error('target_changed'));},100);
  const valid=()=>!signal.aborted&&Date.now()<p.expiresAt&&current();
  const stop=new Promise<never>((_,reject)=>{
   signal.addEventListener('abort',()=>reject(signal.reason),{once:true});
  });
  let lease:Reservation|undefined,wire:SshWire|undefined,returned=false;
  const release=()=>{
   clearTimeout(timer);
   this.attached=undefined;this.shared=undefined;
   const owned=lease;
   if(owned){
    lease=undefined;
    owned.revoked.removeEventListener('abort',expired);
    this.releaseResult=Promise.resolve().then(()=>owned.release()).then(()=>{this.released=true;return true;}).catch(()=>{
     console.warn('Dedicated desktop release unconfirmed. Operator review required.');
     return false;
    });
   }
  };
  const hold=(grant:Reservation)=>{
   const held:Shared={grant,owner:'primary',signal,opening:false,end:expired};
   this.shared=held;
   signal.addEventListener('abort',()=>{
    if(this.attached){this.attached.reason='desktop_session_unknown';this.attached.terminate();}
    release();
   },{once:true});
   return held;
  };
  const prepare=async()=>{
   const checkBinding=async()=>!signal.aborted&&Date.now()<p.expiresAt&&
    (returned?await who.current():current())&&!!await target.valid?.().catch(()=>false)&&
    !signal.aborted&&(returned||current());
   const provider=existing?this.resume!.acquire:this.acquire;
   const grant=await provider(Object.freeze({...p,id,signal,current:checkBinding}));
   if(grant.ticket!==id)throw Error('desktop_session_unknown');
   lease=grant;
   if(existing&&(grant.login!==existing.login||grant.instance!==existing.instance))throw Error('desktop_session_unknown');
   lease.revoked.addEventListener('abort',expired,{once:true});
   const confirmed=async()=>valid()&&!grant.revoked.aborted&&await grant.current()&&
    await target.valid?.()&&!grant.revoked.aborted&&valid();
   try{
    if(!await confirmed())throw Error('desktop_session_unknown');
    try{wire=await open(valid,grant.instance);}
    catch(error){
     // A verified console can outlive a missing primary component. No RPC
     // was dispatched and the registry must still authorize retirement.
     if(error instanceof Error&&error.message==='desktop_component_unavailable'&&
        this.roles.size===2&&who.registry&&grant.instance&&await confirmed()){
      hold(grant);
      returned=true;
     }
     throw error;
    }
    if(wire.readyState!==1||!await confirmed())throw Error('desktop_session_unknown');
    this.checks.set(wire,async()=>this.attached===wire&&await grant.current()&&
      this.attached===wire&&!signal.aborted&&!grant.revoked.aborted&&Date.now()<p.expiresAt);
    return wire;
   }finally{
    if(signal.aborted){wire?.terminate();release();}
   }
  };
  try{
   const link=await Promise.race([prepare(),stop]);
   if(!valid()||link.readyState!==1)throw Error('desktop_session_unknown');
   if(this.roles.size===2&&who.registry&&lease?.instance){
    this.bind(hold(lease),link);
   }else{
    this.attached=link;
    signal.addEventListener('abort',()=>{
     link.reason='desktop_session_unknown';
     link.terminate();
    },{once:true});
    link.once('close',release);
   }
   returned=true;
   return link;
  }catch(error){
   if(returned)throw error;
   // A definitive pre-login refusal spends the permit, but must not block
   // a later SSH probe after the user signs in. Unknown effects stay fenced.
   if(error instanceof PreparationFailure&&!lease&&
      ['desktop_rdp_disabled','desktop_rdp_denied','desktop_rdp_unavailable'].includes(error.message))
    this.released=true;
   if(current()&&error instanceof PreparationFailure)throw error;
   // Preserve the public refusal and release path. An unavailable assistant
   // after display approval is not evidence of a missing Windows login.
   if(this.managedDisplay&&lease&&valid()&&!lease.revoked.aborted&&error instanceof Error&&
      error.message==='desktop_component_unavailable')
    throw new PreparationFailure('desktop_session_unknown','assistant_unavailable');
   throw Error(current()?'desktop_session_unknown':'target_changed');
  }finally{
   clearTimeout(deadline);clearInterval(check);
   if(!returned){controller.abort();wire?.terminate();release();}
  }
 }
}
