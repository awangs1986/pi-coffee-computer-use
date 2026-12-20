import type {ConsolePermit} from './dedicated.js';

type Ticket=ConsolePermit & {readonly id:string};
type Step='probe'|'enable'|'connect';
export type RdpState='authentication-failed'|'enabled'|'disabled'|'busy'|'denied'|'unreachable'|'unsupported'|'unknown';
export type RdpManagement={
 policy:'connect'|'enable-and-connect';
 // Revalidate the registered target, identity, vacancy, and step-specific approval.
 verify:(ticket:Ticket,step:Step,signal:AbortSignal)=>Promise<RdpState>;
 enable?:(ticket:Ticket,signal:AbortSignal)=>Promise<'applied'|'denied'|'unknown'>;
};

export function rdpPreparation({policy,verify,enable}:RdpManagement,signal:AbortSignal,claim:(id:string)=>boolean){
 let job:string|undefined;
 let phase:'initial'|'disabled'|'applied'|'enabled'|'spent'='initial';
 return async(path:string,ticket:Ticket,authorized:()=>boolean|Promise<boolean>)=>{
  job??=ticket.id;
  if((policy!=='connect'&&policy!=='enable-and-connect')||job!==ticket.id||signal.aborted)return 'denied';
  if(phase==='spent')return 'unknown';
  const step=path==='/rdp-probe'?'probe':path==='/rdp-enable'?'enable':'connect';
  if(step==='enable'&&(phase!=='disabled'||policy!=='enable-and-connect'||!enable))return 'denied';
  if(step==='connect'&&phase!=='enabled')return 'denied';
  if(step==='probe'&&phase!=='initial'&&phase!=='applied')return 'denied';
  const first=phase==='initial';
  phase='spent';
  const deadline=AbortSignal.timeout(step==='probe'?2500:step==='enable'?6000:20000);
  const active=AbortSignal.any([signal,deadline]);
  const state=await Promise.resolve().then(()=>verify(ticket,step,active)).catch(()=>'unknown');
  if(await authorized()!==true||active.aborted||Date.now()>=ticket.expiresAt)return 'denied';
  if(state==='authentication-failed')return 'denied';
  if(state==='busy'||state==='denied'||state==='unreachable'||state==='unsupported')return state;
  if(state!=='enabled'&&state!=='disabled')return 'unknown';
  if(step==='probe'){
   if(state==='enabled'||(first&&state==='disabled'))phase=state;
   return state;
  }
  if(step==='enable'&&state==='disabled'&&enable){
   if(!claim(ticket.id))return 'busy';
   const result=await Promise.resolve().then(()=>enable(ticket,active)).catch(()=>'unknown');
   if(active.aborted||Date.now()>=ticket.expiresAt)return 'unknown';
   if(result==='applied')phase='applied';
   return result==='applied'||result==='denied'?result:'unknown';
  }
  return step==='connect'&&state==='enabled'?'connect':'denied';
 };
}
