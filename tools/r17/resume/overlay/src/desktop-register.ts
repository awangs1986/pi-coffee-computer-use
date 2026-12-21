// Capture facts for the requested kind of dedicated desktop job. This process
// does not issue permission, open an RDP connection or operate an application.
import {randomBytes} from 'node:crypto';
import {join} from 'node:path';
import {RunnerManager} from './host/runners.js';
import {binding,privateDir,privateJson,publish,socketFor,routing,type Job} from './host/desktop/operator-job.js';
import {displayArguments} from './host/desktop/freerdp-display.js';
import {readTransition,validateBinding,validateRegisteredSeat} from './host/desktop/exit-evidence.js';
import {matchesDisconnectedSeat} from './host/desktop/resume-disconnected.js';

async function register(){
 if(process.platform!=='linux'||process.argv.length!==3)throw Error();
 const dir=process.argv[2];
 await privateDir(dir);
 const request=await privateJson(join(dir,'request.json'));
 const {runnerRoot,journalRoot,permit,display,client,mode}=request;
 const requestedResume=mode==='resume-disconnected';
 const fields=requestedResume?'display,journalRoot,mode,permit,runnerRoot':'client,display,journalRoot,permit,runnerRoot';
 if(Object.keys(request).sort().join(',')!==fields||
  !display||Object.keys(display).sort().join(',')!=='display,domain,fingerprint,host,user'||
  !permit||Object.keys(permit).sort().join(',')!=='expiresAt,generation,identity,scope,task')throw Error();
 socketFor(dir);
 await privateDir(runnerRoot);await privateDir(journalRoot);
 if(new Set([dir,runnerRoot,journalRoot]).size!==3||!/^:[1-9][0-9]{1,4}$/.test(display.display))throw Error();
 displayArguments(display,'PC000000000000');
 const manager=new RunnerManager(runnerRoot,'testing');
 const target=await manager.desktopTarget();
 const {runners}=await manager.list();
 if(!target?.windows||!await target.valid()||runners.length!==1||
    runners[0].host!==display.host||runners[0].username!==display.user)throw Error();
 const now=Date.now();
 if(!Number.isSafeInteger(permit.expiresAt)||permit.expiresAt<=now||permit.expiresAt>now+7200000)throw Error();
 routing({permit,runnerRoot},process.env.PI_COFFEE_SESSION_DIR,process.env.PI_COFFEE_TOOL_REGISTRY);
 const seat=await readTransition(target,AbortSignal.timeout(9500));
 const common={
  runnerRoot,journalRoot,permit:{...permit,revision:target.revision},registeredRecord:seat.Record,
  retained:{login:seat.Login,instance:seat.Instance},display,job:randomBytes(16).toString('hex')
 };
 let job:Job;
 if(requestedResume){
  job={...common,mode:'resume-disconnected'};
  validateRegisteredSeat(job);
  if(!matchesDisconnectedSeat(job,seat))throw Error();
 }else{
  job={...common,client};
  validateBinding(binding(job));
  if(seat.Connection!=='active'||seat.Lock!=='unlocked'||seat.Ownership!=='matched'||seat.Console!==false||
     seat.Client!==client||seat.Reason!=='desktop_session_active'||![21,25].includes(seat.Event))throw Error();
 }
 if(!await target.valid())throw Error();
 await publish(join(dir,'job.json'),job,true);
 console.log('original_seat_registered');
}
register().catch(()=>{console.error('Registration blocked. Verify the original seat and operator assignment.');process.exitCode=1;});
