// Operator-side, one registered testing job. The model cannot supply a target,
// a credential, a program, or the evidence that all human clients left.
import {randomBytes} from 'node:crypto';
import {setTimeout as wait} from 'node:timers/promises';
import type {Target} from '../../../packages/desktop-runner/agents.js';
import {validExisting,type ExistingLogin,type ConsolePermit} from '../../../packages/desktop-runner/dedicated.js';
import {DisplayNotStarted,DisplayPreparationReturned,listenConsole,type ConsoleServiceOptions,type ConsoleDisplay} from '../../../packages/desktop-runner/console-service.js';
import {validConsolePermit} from '../../../packages/desktop-runner/console-broker.js';
import {readSessionProbe} from '../../../packages/desktop-runner/session-probe.js';
import {probe} from './vm-console.js';
import {transitionProbe,type Seat} from './exit-evidence.js';

export type DisplayChild={active:()=>boolean;close:()=>Promise<void>};
type Options={
 permit:ConsolePermit;retained:ExistingLogin;target:Target;
 onProbe?:(reason:string)=>void;
 // For jobs enrolled with an observer this verifies the independent exit.
 // An existing disconnected desktop has a separately authorized admission.
 approvedExit:(signal:AbortSignal,seat?:Seat)=>Promise<boolean>;
 // Require the same disconnect on both preflight samples and a protected return.
 verifyDisconnect?:boolean;
 // Isolated jobs also recheck their operator grant during the entire lease.
 authority?:(signal:AbortSignal)=>Promise<boolean>;
 start:(client:string,signal:AbortSignal)=>Promise<DisplayChild>;
};
type Registration=Options & Pick<ConsoleServiceOptions,'authorize'|'report'|'revoked'> & {journal:string};

export async function prepareJobDisplay(options:Options,signal:AbortSignal):Promise<ConsoleDisplay>{
 const {permit,target,retained}=options;
 const error=()=>Error('desktop_session_unknown');
 const valid=async()=>!signal.aborted&&validConsolePermit(permit)&&validExisting(retained)&&
  target.purpose==='testing'&&target.windows&&!target.blocked&&target.revision===permit.revision&&
  await target.valid?.()&&(!options.authority||await options.authority(signal))&&!signal.aborted&&Date.now()<permit.expiresAt;
 const client='PC'+randomBytes(6).toString('hex');
 let child:DisplayChild|undefined,ended=false,closing:Promise<void>|undefined;
 let dispatched=false;
 let detached:Seat|undefined;
 let reason:DisplayNotStarted['reason']='desktop_rdp_unavailable';
 const close=()=>{
  ended=true;
  return closing??=Promise.resolve().then(()=>child?.close());
 };
 const readSeat=async(phase:'steady'|'starting'|'returning'='steady')=>{
  const cleanup=phase==='returning';
  const settling=options.verifyDisconnect&&phase!=='steady';
  const runner=target.runner;
  if(!runner||(cleanup?!await target.valid?.():ended||!await valid()))throw error();
  let reason='desktop_console_probe_failed';
  try{
   const op=await runner.run({kind:'exec',environment:'windows',desktopSetup:true,
    desktopTimeoutMs:cleanup?7500:8000,
    command:options.verifyDisconnect&&!cleanup&&!dispatched?transitionProbe:probe,signal:cleanup?AbortSignal.timeout(7500):signal});
   if(op.code!==0||op.stdout.length>2048||(cleanup?!await target.valid?.():!await valid()))throw error();
   const row=JSON.parse(op.stdout);
   // During the owned connect and its return, WTS can temporarily lose
   // the seat inventory. A contradictory login, shell or client still fails.
   if(settling&&row?.Ownership==='unknown'&&row.Login===null&&row.Instance===null&&
      row.Connection==='unknown'&&row.Lock==='unknown'&&row.Console===false&&row.Client===''){
    reason='desktop_session_unknown';
    return 'settling';
   }
   reason='desktop_console_mismatch';
   if(row?.Ownership!=='matched'||row.Login!==retained.login||row.Instance!==retained.instance)throw error();
   if(row.Connection==='disconnected'&&row.Reason==='desktop_session_disconnected'&&
      ['locked','unlocked'].includes(row.Lock)&&row.Console===false){
    if(!dispatched)detached=row;
    if(cleanup&&options.verifyDisconnect&&row.Lock!=='locked'){
     reason='desktop_session_disconnected';
     return 'settling';
    }
    reason='desktop_session_disconnected';
    return 'detached';
   }
   if(settling&&row.Connection==='active'&&row.Lock==='locked'&&row.Console===false&&
      row.Client===client&&row.Reason==='desktop_session_locked'){
    reason='desktop_session_locked';
    return 'settling';
   }
   const state=readSessionProbe(op.stdout).reason;
   if(state!=='desktop_session_active'){reason=state;throw error();}
   const seat=row.Console===true?'physical':row.Console===false&&row.Client===client?'managed':undefined;
   if(!seat||options.verifyDisconnect&&seat==='physical')throw error();
   reason=state;
   return seat;
  }finally{
   // Count actual probes, including final verification. A shared health
   // request counts once. Never emit a raw session, client or failure.
   try{options.onProbe?.(reason);}catch{/* Observability has no authority. */}
  }
 };
 const sample=()=>readSeat();
 const closeAndVerify=async()=>{
  await close();
  if(!child)return;
  const end=Date.now()+(options.verifyDisconnect?4000:2000);
  while(true){
   const state=await readSeat('returning');
   if(state==='detached'||!options.verifyDisconnect&&state==='physical')return;
   if(Date.now()>=end)throw error();
   await wait(250);
  }
 };
 try{
  const initial=await sample();
  if(initial==='physical'&&options.authority){
   reason='desktop_rdp_denied';
   if(await options.approvedExit(signal)!==true)throw error();
  }
  if(initial==='detached'){
   const confirmExit=async()=>{
    reason='desktop_rdp_denied';
    if(await options.approvedExit(signal,detached)!==true)throw error();
    reason='desktop_rdp_unavailable';
    if(!await valid())throw error();
   };
   await confirmExit();
   if(await sample()!=='detached')throw error();
   await confirmExit();
   // From here a thrown start may already have created an OS client.
   dispatched=true;
   child=await options.start(client,signal);
   const end=Date.now()+12000;
   while(true){
    if(!child.active()||signal.aborted||Date.now()>=end)throw error();
    const now=await readSeat('starting');
    if(now==='managed')break;
    if(now!=='detached'&&now!=='settling')throw error();
    await wait(450,undefined,{signal});
   }
  }
  if(!await valid()||child&&!child.active())throw error();
  // Concurrent health requests can share one in-flight WTS observation. No
  // completed observation is reused, including after switching providers.
  let checking:Promise<boolean>|undefined;
  const current=async()=>{
   if(ended||signal.aborted||child&&!child.active())return false;
   checking??=sample().then(state=>state===(child?'managed':'physical'),()=>false)
    .finally(()=>{checking=undefined;});
   return await checking&&!ended&&!signal.aborted&&(!child||child.active());
  };
  return {...retained,ownership:'borrowed',current,release:async action=>{
   if(action!=='reservation')throw error();
   await closeAndVerify();
  }};
 }catch{
  if(!dispatched)throw new DisplayNotStarted(reason);
  if(options.verifyDisconnect&&child){
   await closeAndVerify();
   throw new DisplayPreparationReturned('desktop_session_unknown');
  }
  await close();
  throw error();
 }
}

export function listenJobDisplay(socket:string,options:Registration){
 const {permit,retained,authorize,report,revoked,journal}=options;
 if(!validExisting(retained)||!validConsolePermit(permit)||options.target.purpose!=='testing')
  throw Error('Invalid display registration');
 const config={...options,permit:Object.freeze({...permit}),retained:Object.freeze({...retained})};
 return listenConsole(socket,{permit,retained,authorize,report,revoked,purpose:'testing',
  managedDisplay:true,heartbeatMs:15000,prepare:(_,signal)=>prepareJobDisplay(config,signal),
  // A restarted service cannot prove it owns a previous child. Fence until
  // the operator reconciles it, never launch a new client from lookup.
  recovery:{file:journal,lookup:async()=>'unknown'}});
}
