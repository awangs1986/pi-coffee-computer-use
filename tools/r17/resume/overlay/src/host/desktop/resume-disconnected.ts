import {isDeepStrictEqual} from 'node:util';
import {validateRegisteredSeat,type RegisteredSeat,type Seat} from './exit-evidence.js';

export type ResumeBinding=RegisteredSeat & {mode:'resume-disconnected'};

export function checkResumeAuthority(value:unknown,binding:ResumeBinding){
 validateRegisteredSeat(binding);
 if(binding.mode!=='resume-disconnected'||!isDeepStrictEqual(value,{
  ...binding,source:'operator',allowReconnect:true,revoked:false,takenOver:false
 }))throw Error('Disconnected session recovery not authorized');
}

// The two live probes must see the exact seat registered for this job.
// The age of the last disconnect is immaterial. It is never an exit proof.
export function matchesDisconnectedSeat(binding:ResumeBinding,seat:Seat,now=Date.now()){
 return seat.Event===24&&seat.Record===binding.registeredRecord&&
  Number.isSafeInteger(seat.EventAt)&&seat.EventAt>0&&seat.EventAt<=now+1000&&
  seat.Connection==='disconnected'&&seat.Ownership==='matched'&&seat.Console===false&&
  seat.Reason==='desktop_session_disconnected'&&['locked','unlocked'].includes(seat.Lock)&&
  seat.Login===binding.retained.login&&seat.Instance===binding.retained.instance;
}
