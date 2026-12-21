// Operator entry point, launched before the human RDP client exits.
// stdin is the supervisor-owned pipe from the enrolled client watcher.
import {fstatSync} from 'node:fs';
import {unlink} from 'node:fs/promises';
import {join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {jobRef,authority,binding,publish,readJob} from './host/desktop/operator-job.js';
import {ExitObserver,readTransition} from './host/desktop/exit-evidence.js';

async function main(){
 if(process.platform!=='linux'||process.argv.length!==3||!fstatSync(0).isFIFO())throw Error();
 const dir=process.argv[2];
 const {job,target}=await readJob(dir);
 if('mode' in job)throw Error();
 const stop=new AbortController();
 const witness=new ExitObserver(binding(job));
 const proof=join(dir,'approved-exit.json');
 await authority(dir,job);
 // A job may never be re-armed after a crash or an interrupted timeline.
 await publish(join(dir,'observer-started.json'),{job:job.job},true);
 let started=false,closed=false,buffer='',reported=false,armed=false;
 const fail=()=>{witness.stop();stop.abort();};
 process.once('SIGTERM',fail);
 process.once('SIGINT',fail);
 process.stdin.on('data',(data:Buffer)=>{
  try{
   buffer+=data.toString('utf8');
   if(buffer.length>4096)throw Error();
   let nl;
   while((nl=buffer.indexOf('\n'))>=0){
    const row=JSON.parse(buffer.slice(0,nl));buffer=buffer.slice(nl+1);
    witness.heartbeat(row,Date.now());started=true;
    closed=row.state==='closed';
   }
  }catch{fail();}
 });
 process.stdin.once('end',fail);process.stdin.once('error',fail);
 const deadline=setTimeout(fail,Math.min(15000,Math.max(0,job.permit.expiresAt-Date.now())));
 try{
  const signal=stop.signal;
  while(!started)await delay(100,undefined,{signal});
  clearTimeout(deadline);
  while(!signal.aborted){
   witness.live(Date.now());
   await authority(dir,job);
   const seat=await readTransition(target,signal);
   const phase=witness.observe(seat,Date.now());
   if(phase==='armed'&&!armed){
    await publish(join(dir,'armed.json'),{job:job.job,at:Date.now()},true);
    console.log('observer_armed');armed=true;
   }
   if(phase==='confirmed')break;
   await delay(600,undefined,{signal});
  }
  while(!signal.aborted&&closed){
   const access=await authority(dir,job);
   if(!await target.valid())throw Error();
   const snapshot=witness.snapshot(access,Date.now());
   if(snapshot.observedAt>=snapshot.confirmedAt){
    await publish(proof,snapshot);
    if(!reported){console.log(JSON.stringify({event:'exit_observed',jobRef:jobRef(job),at:snapshot.confirmedAt}));reported=true;}
   }
   await delay(400,undefined,{signal});
  }
 }finally{
  clearTimeout(deadline);fail();process.stdin.destroy();
  await unlink(proof).catch(()=>{});
 }
}
main().catch(()=>{console.error('Observer stopped. No further display admission.');process.exitCode=1;});
