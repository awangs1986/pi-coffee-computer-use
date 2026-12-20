// The device can be disconnected and locked at once. Only enumerated facts
// leave the Host. Login and shell proofs remain private to preparation.
export const probeFacts=Symbol('Windows session facts');
export type SessionFacts={connection:string;lock:string;ownership:string;display:string};
export type SessionProbe={facts:SessionFacts;reason:string;login?:string;instance?:string};

export function readSessionProbe(raw:string):SessionProbe{
 let row:Record<string,unknown>={};
 try{if(raw.length<=2048)row=JSON.parse(raw)??{};}catch{}
 const fact=(value:unknown,a:string,b:string)=>value===a||value===b?value:'unknown';
 const facts={
  connection:fact(row.Connection,'active','disconnected'),
  lock:fact(row.Lock,'locked','unlocked'),
  ownership:fact(row.Ownership,'matched','vacant'),
  display:fact(row.Display,'available','unavailable')
 };
 if(row.Reason==='desktop_login_required'&&row.Ownership==='vacant'&&row.Login===null&&row.Instance===null&&
    row.Connection==='unknown'&&row.Lock==='unknown'&&row.Display==='unknown')return {facts,reason:row.Reason};
 const digest=(value:unknown):value is string=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value);
 if(row.Reason==='desktop_session_disconnected'&&facts.connection==='disconnected'&&facts.lock==='unlocked'&&
    facts.ownership==='matched'&&digest(row.Login)&&digest(row.Instance)&&row.Display==='unknown')
  return {reason:row.Reason,facts,login:row.Login,instance:row.Instance};
 if(facts.connection==='active'&&facts.lock==='unlocked'&&facts.ownership==='matched'&&digest(row.Login)){
  if(row.Reason==='desktop_shell_pending'&&row.Instance===null)return {facts,reason:row.Reason};
  if(row.Reason==='desktop_display_unavailable'&&row.Display==='unavailable')return {facts,reason:row.Reason};
  if(row.Reason==='desktop_session_active'&&digest(row.Instance)&&(row.Display==='available'||row.Display==='unknown'))
   return {facts,reason:row.Reason,instance:row.Instance,login:row.Login};
 }
 const reason=facts.lock==='locked'?'desktop_session_locked':'desktop_session_unknown';
 return {facts,reason};
}
