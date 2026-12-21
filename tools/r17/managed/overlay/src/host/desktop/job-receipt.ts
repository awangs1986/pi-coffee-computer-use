// Join a single original claim to the reservation journal. Never restore
// ownership, refresh a lease, run a command or infer release from elapsed time.
import {createHash} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {consolePermitKey,validExisting,type ConsolePermit,type ExistingLogin} from '../../../packages/desktop-runner/dedicated.js';
import {validConsolePermit} from '../../../packages/desktop-runner/console-broker.js';

export function inspectClaim(file:string|undefined,permit:ConsolePermit,retained:ExistingLogin,id:string,unsent?:string){
 const unknown={state:'unknown'} as const;
 if(!validConsolePermit(permit,true)||!validExisting(retained)||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(id))return unknown;
 const requestRef=createHash('sha256').update(id).digest('hex').slice(0,24);
 const key=consolePermitKey(permit);
 if(unsent!==undefined&&unsent!==id)return unknown;
 const absent=unsent===id?{state:'not_sent',requestRef}:unknown;
 if(file===undefined)return absent;
 const db=new DatabaseSync(file,{readOnly:true});
 try{
  const rows=db.prepare('SELECT permit,id,phase,ownership,instance,expires FROM leases WHERE permit=? OR id=?').all(key,id);
  if(!rows.length)return absent;
  const [row]=rows;
  if(unsent!==undefined||rows.length!==1||row.permit!==key||row.id!==id||row.expires!==permit.expiresAt)return unknown;
  if(row.phase==='released'&&row.instance===''&&row.ownership==='')return {state:'not_started',requestRef};
  if(row.phase==='released'&&row.instance===retained.instance&&row.ownership==='borrowed')
   return {state:'returned',requestRef};
  // Even 'held' is a recorded phase, never a present-tense health result.
  return {state:'unknown',requestRef,recordedPhase:['opening','held','releasing','lost'].includes(String(row.phase))?row.phase:'unknown'};
 }finally{db.close();}
}
