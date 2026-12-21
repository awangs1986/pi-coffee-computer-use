// Independent operator service for a single registered task. No public listener.
import {fstatSync} from 'node:fs';
import {join} from 'node:path';
import {once} from 'node:events';
import {kernelPeerCredentials} from './host/linux-file-lease.js';
import {listenJobDisplay} from './host/desktop/job-display.js';
import {freeRdpProvider} from './host/desktop/freerdp-display.js';
import {readTransition,type Seat} from './host/desktop/exit-evidence.js';
import {verifiedRuntime} from './host/desktop/display-runtime.js';
import {jobRef,approved,authority,hostEpoch,privateJson,readJob,socketFor} from './host/desktop/operator-job.js';

async function main(){
 if(process.platform!=='linux'||process.argv.length!==4||!fstatSync(3).isFIFO())throw Error();
 const [, ,dir,runtime]=process.argv;
 const {job,target}=await readJob(dir);
 await authority(dir,job);
 const {permit,retained,display}=job;
 const host=await privateJson(join(dir,'host.json'));
 if(host.job!==job.job||await hostEpoch(host.pid)!==host.epoch)throw Error();
 if(process.env.DISPLAY!==display.display||!process.env.XAUTHORITY?.startsWith('/'))throw Error();
 await verifiedRuntime(runtime);
 let lastSeat:Seat|undefined;
 const resume='mode' in job;
 const abort=new AbortController();
 const launch=freeRdpProvider(display,runtime,async leaseSignal=>{
  if(!lastSeat||!await target.valid()||await hostEpoch(host.pid)!==host.epoch)return false;
  if(resume){
   // Take the last live sample after the runtime integrity check, immediately
   // before requesting an authenticated connection to this Windows seat.
   const signal=AbortSignal.any([leaseSignal,abort.signal,AbortSignal.timeout(8000)]);
   return approved(dir,job,true,await readTransition(target,signal));
  }
  return approved(dir,job,true,lastSeat);
 });
 let starts=0,attempted=false,checks=0,latest='unknown',released=false,confirmed=false;
 const server=await listenJobDisplay(socketFor(dir),{
  target,permit,retained,verifyDisconnect:true,revoked:abort.signal,journal:join(job.journalRoot,'reservation.sqlite'),
  authorize:async peer=>{
   const fd=(peer as typeof peer&{_handle?:{fd?:number}})._handle?.fd;
   if(fd===undefined)return false;
   const identity=kernelPeerCredentials(fd);
   return identity.uid===process.getuid?.()&&identity.pid===host.pid&&await hostEpoch(host.pid)===host.epoch;
  },
  onProbe:reason=>{checks++;latest=reason;},
  approvedExit:async(signal,seat)=>{
   const ok=!signal.aborted&&!!seat&&await approved(dir,job,true,seat);
   if(ok){confirmed=true;lastSeat=seat;}
   return ok;
  },
  authority:async signal=>{
   if(signal.aborted)return false;
   if(confirmed&&!resume)return approved(dir,job,false);
   await authority(dir,job);
   return !signal.aborted;
  },
  start:async(client,signal)=>{
   if(attempted||signal.aborted||!lastSeat||!await approved(dir,job,true,lastSeat))throw Error();
   attempted=true;
   const child=await launch(client,signal);starts++;
   return child;
  },
  report:summary=>{
   released=summary.event==='released';
   console.log(JSON.stringify({...summary,jobRef:jobRef(job),mode:resume?'resume-disconnected':'witnessed-exit',checks,latest,attempted,starts,managedRdpBytes:attempted?null:0,at:Date.now()}));
  }
 });
 const closed=once(server,'close');
 let stopping=false,checking=false;
 const stop=()=>{
  if(stopping)return;
  stopping=true;abort.abort();server.close();
 };
 const guard=setInterval(async()=>{
  if(checking||stopping)return;
  checking=true;
  try{
   await authority(dir,job);
   if((!resume&&confirmed&&!released&&!await approved(dir,job,false))||Date.now()>=permit.expiresAt)stop();
  }catch{stop();}finally{checking=false;}
 },500);
 process.once('SIGTERM',stop);process.once('SIGINT',stop);
 console.log('display_service_listening');
 await closed;
 clearInterval(guard);
}
main().catch(()=>{console.error('Managed display service unavailable. Registration unchanged.');process.exitCode=1;});
