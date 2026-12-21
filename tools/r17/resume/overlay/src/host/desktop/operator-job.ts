// File paths and authorization come from the deployment operator, outside
// every model workspace. No RPC handler writes operator policy.
import {constants} from 'node:fs';
import {lstat,open,realpath,rename,unlink,link} from 'node:fs/promises';
import {dirname,isAbsolute,join} from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {validConsolePermit} from '../../../packages/desktop-runner/console-broker.js';
import {displayArguments,type FreeRdpRegistration} from './freerdp-display.js';
import type {Binding,ExitProof,Seat} from './exit-evidence.js';
import {validateRegisteredSeat,validateBinding,checkAuthority,currentProof} from './exit-evidence.js';
import {checkResumeAuthority,matchesDisconnectedSeat,type ResumeBinding} from './resume-disconnected.js';
import {RunnerManager} from '../runners.js';
import {isDeepStrictEqual} from 'node:util';

type JobPaths={runnerRoot:string;journalRoot:string;display:FreeRdpRegistration};
export type WitnessedJob=Binding & JobPaths;
export type ResumeJob=ResumeBinding & JobPaths;
export type Job=WitnessedJob|ResumeJob;
const invalid=()=>Error('Private job registration unavailable');
export async function privateDir(dir:string){
 if(typeof dir!=='string'||!isAbsolute(dir)||dir.split('/').includes('sshme'))throw invalid();
 const info=await lstat(dir);
 if(!info.isDirectory()||info.uid!==process.getuid?.()||(info.mode&0o077)!==0||await realpath(dir)!==dir)throw invalid();
}
export function jobRef(job:Pick<Job,'job'>){
 return createHash('sha256').update(job.job).digest('hex').slice(0,24);
}
export async function privateJson(path:string){
 return JSON.parse(await privateText(path));
}
export async function privateText(path:string){
 await privateDir(dirname(path));
 const file=await open(path,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
 try{
  const stat=await file.stat();
  if(!stat.isFile()||stat.uid!==process.getuid?.()||stat.nlink!==1||(stat.mode&0o077)!==0||stat.size>8192)throw invalid();
  const bytes=await file.readFile();
  if(bytes.length!==stat.size)throw invalid();
  return bytes.toString('utf8');
 }finally{await file.close();}
}
export async function publish(path:string,value:unknown,first=false){
 await privateDir(dirname(path));
 const tmp=path+'.'+randomUUID()+'.tmp';
 const file=await open(tmp,'wx',0o600);
 try{
  try{await file.writeFile(JSON.stringify(value));await file.sync();}finally{await file.close();}
  if(first)await link(tmp,path);else await rename(tmp,path);
 }finally{await unlink(tmp).catch(()=>{});}
}
export function binding(j:WitnessedJob):Binding{
 return {permit:j.permit,retained:j.retained,client:j.client,registeredRecord:j.registeredRecord,job:j.job};
}
export function resumeBinding(j:ResumeJob):ResumeBinding{
 return {permit:j.permit,retained:j.retained,mode:j.mode,registeredRecord:j.registeredRecord,job:j.job};
}
export function socketFor(dir:string){
 const path=join(dir,'console.sock');
 if(!isAbsolute(dir)||Buffer.byteLength(path)>103)throw invalid();
 return path;
}
export async function readJob(dir:string){
 await privateDir(dir);
 const job:Job=await privateJson(join(dir,'job.json'));
 if(!job)throw invalid();
 const expected='mode' in job
  ?'display,job,journalRoot,mode,permit,registeredRecord,retained,runnerRoot'
  :'client,display,job,journalRoot,permit,registeredRecord,retained,runnerRoot';
 if(Object.keys(job).sort().join(',')!==expected||!job.permit||!validConsolePermit(job.permit)||!job.display||
    Object.keys(job.display).sort().join(',')!=='display,domain,fingerprint,host,user')throw invalid();
 if('mode' in job){
  if(job.mode!=='resume-disconnected')throw invalid();
  validateRegisteredSeat(job);
 }else{
  validateBinding(binding(job));
 }
 await privateDir(job.runnerRoot);
 await privateDir(job.journalRoot);
 if(dir===job.runnerRoot||dir===job.journalRoot||job.runnerRoot===job.journalRoot)throw invalid();
 displayArguments(job.display,'PC000000000000');
 const manager=new RunnerManager(job.runnerRoot,'testing');
 const target=await manager.desktopTarget();
 const {runners}=await manager.list();
 if(runners.length!==1||!target?.windows||!await target.valid()||target.revision!==job.permit.revision||
    job.display.host!==runners[0].host||job.display.user!==runners[0].username)throw invalid();
 return {job,target};
}
export async function authority(dir:string,job:Job){
 const record=await privateJson(join(dir,'authorization.json'));
 if('mode' in job)checkResumeAuthority(record,resumeBinding(job));
 else checkAuthority(record,binding(job));
 if(!isDeepStrictEqual(job,await privateJson(join(dir,'job.json'))))throw invalid();
 return record;
}
export async function approved(dir:string,job:Job,firstUse:boolean,seat?:Seat){
 try{
  await authority(dir,job);
  if('mode' in job)return !!seat&&matchesDisconnectedSeat(resumeBinding(job),seat);
  const proof:ExitProof=await privateJson(join(dir,'approved-exit.json'));
  return currentProof(proof,binding(job),Date.now(),firstUse,seat);
 }catch{return false;}
}

// Match the PID to its kernel start time, including after worker restarts.
// The operator launches both processes. An RPC payload cannot select a socket.
export async function hostEpoch(pid:number){
 if(process.platform!=='linux'||!Number.isSafeInteger(pid)||pid<=1)throw invalid();
 const path='/proc/'+pid;
 if((await lstat(path)).uid!==process.getuid?.())throw invalid();
 const {readFile}=await import('node:fs/promises');
 const raw=await readFile(path+'/stat','utf8');
 const value=raw.slice(raw.lastIndexOf(')')+2).split(' ')[19];
 if(!/^[0-9]+$/.test(value))throw invalid();
 return value;
}
export function routing(job:Pick<Job,'runnerRoot'|'permit'>,sessionRoot:string|undefined,registry:string|undefined){
 const {scope,task}=job.permit;
 if(!sessionRoot||!isAbsolute(sessionRoot)||!/^[a-zA-Z0-9_@.-]{1,100}$/.test(scope)||['.','..','default'].includes(scope)||
    !/^[a-zA-Z0-9_-]{1,128}$/.test(task)||registry!==scope+'/'+task+'=observe'||
    join(sessionRoot,scope,'runners')!==job.runnerRoot)throw invalid();
}
export async function isolateHost(dir:string,sessionRoot:string|undefined,registry:string|undefined){
 const {job}=await readJob(dir);
 routing(job,sessionRoot,registry);
 await authority(dir,job);
 const socket=socketFor(dir);
 const config=JSON.stringify({...job.permit,display:'managed',retained:job.retained});
 const host={pid:process.pid,job:job.job,epoch:await hostEpoch(process.pid)};
 return {socket,config,register:()=>publish(join(dir,'host.json'),host,true)};
}
