// Adapted from R12's managed display lifecycle. Authentication and the RDP
// client belong to the caller. We own only the lease that start() returns.
import {randomBytes} from 'node:crypto';
import {setTimeout as sleep} from 'node:timers/promises';

const denied=(reason,started=false)=>({ready:false,reason,started});
const validInstance=r=>typeof r?.instance==='string'&&r.instance.trim().length>0;
const same=(a,b)=>validInstance(a)&&a.instance===b?.instance;
const active=r=>validInstance(r)&&r.state==='active'&&r.locked!==true&&!!r.client;
const taken=r=>r?.state==='taken-over';

export function displayOperator(display,context){
 const {probe,start,allowReconnect,allowLogin}=display;
 if(typeof probe!=='function')throw Error('display_probe_required');
 let lost=false;
 return async function prepare(binding,signal,expected){
  let child,previous,first,ending,started=false;
  const live=async()=>!lost&&!signal.aborted&&await binding.current()&&!signal.aborted;
  const read=async abort=>structuredClone(await probe({context,signal:abort}));
  const relinquish=async()=>{
   if(!child)return !started;
   // Never touch an outside client or send keyboard input to restore a lock.
   try{
    await child.close();
    const timeout=AbortSignal.timeout(12000);
    do{
     const state=await read(timeout);
     if(taken(state)||!same(first,state))return false;
     if(['disconnected','locked'].includes(state.state)&&state.locked===true)return true;
     if(active(state)&&state.client!==first.client)return false;
     await sleep(350,undefined,{signal:timeout});
    }while(!timeout.aborted);
   }catch{}
   return false;
  };
  const release=()=>ending??=relinquish();
  const fail=async reason=>denied(await release()?reason:'display_return_unconfirmed',started);
  try{
   if(!await live())return denied('desktop_session_changed');
   first=previous=await read(signal);
   if(taken(first)){lost=true;return denied('desktop_taken_over')}
   if(expected&&first.instance!==expected){lost=true;return denied('login_changed')}
   const newLogin=first.state==='vacant';
   if(!active(first)){
    const reason=newLogin?'desktop_login_required':
     first.state==='locked'?'desktop_locked':first.state==='disconnected'?'desktop_session_disconnected':'display_unavailable';
    const allowed=newLogin?allowLogin===true&&!expected&&!first.instance:
     allowReconnect===true&&validInstance(first)&&['locked','disconnected'].includes(first.state);
    if(!allowed||typeof start!=='function')return denied(reason);
    const check=await read(signal);
    if(check.state!==first.state||check.instance!==first.instance||check.client!==first.client||
       check.locked!==first.locked||!await live())return denied('desktop_session_changed');
    const client='PC'+randomBytes(6).toString('hex');
    const deadline=AbortSignal.any([signal,AbortSignal.timeout(30000)]);
    started=true;
    child=await start({context,signal:deadline,client,newLogin});
    while(!deadline.aborted&&await live()&&child.active()){
     const row=await read(deadline);
     if(taken(row)||(!newLogin&&validInstance(row)&&!same(row,previous))||
        active(row)&&row.client!==client){
      lost=true;return fail('desktop_session_changed');
     }
     if(active(row)){first=row;break}
     await sleep(350,undefined,{signal:deadline});
    }
    if(!active(first)||!child.active()||!await live())return fail('display_unavailable');
   }
   if(!await live())return fail('binding_changed');
   return {ready:true,started,instance:first.instance,newLogin,release,
    async current(){
     if(ending||!await live()||child&&!child.active())return false;
     const row=await read(signal);
     if(taken(row)||row.instance&&row.instance!==first.instance||active(row)&&row.client!==first.client)lost=true;
     return !lost&&same(row,first)&&active(row)&&await live();
    }};
  }catch{return fail('display_unavailable')}
 };
}
