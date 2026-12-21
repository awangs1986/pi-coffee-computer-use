// Dedicated operator service. FD 3 is an operator credential pipe and FD 4
// is an authenticated observer stream for witnessed exits. The Host inherits neither.
import {spawn,type ChildProcess} from 'node:child_process';
import {closeSync,fstatSync} from 'node:fs';
import {lstat,mkdtemp,unlink,rmdir,writeFile} from 'node:fs/promises';
import {randomBytes} from 'node:crypto';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {setTimeout as wait} from 'node:timers/promises';
import {readJob,authority,socketFor,hostEpoch,privateJson} from './host/desktop/operator-job.js';
import {verifiedRuntime} from './host/desktop/display-runtime.js';

async function exists(path:string){
 try{return await lstat(path);}catch(error){
  if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error;
 }
}
async function main(){
 if(process.platform!=='linux'||process.argv.length!==4||!fstatSync(3).isFIFO())throw Error();
 process.umask(0o077);
 const [, ,dir,runtime]=process.argv;
 const {job,target}=await readJob(dir);
 const observeExit=!('mode' in job);
 if(observeExit&&!fstatSync(4).isFIFO())throw Error();
 await authority(dir,job);
 const host=await privateJson(join(dir,'host.json'));
 if(host.job!==job.job||await hostEpoch(host.pid)!==host.epoch)throw Error();
 const display=job.display.display;
 if(!/^:[1-9][0-9]{1,4}$/.test(display))throw Error();
 const xsocket='/tmp/.X11-unix/X'+display.slice(1);
 const socket=socketFor(dir);
 if(await exists(xsocket)||await exists(socket)||await exists(join(dir,'observer-started.json'))||
    await exists(join(dir,'approved-exit.json'))||await exists(join(dir,'armed.json')))throw Error();
 await verifiedRuntime(runtime);
 const home=await mkdtemp(join(dir,'x-'));
 const auth=join(home,'Xauthority');
 const env={HOME:home,PATH:'/usr/bin:/bin',LANG:'C.UTF-8',DISPLAY:display,XAUTHORITY:auth};
 const children:ChildProcess[]=[];
 let stopping=false;
 const stop=()=>{stopping=true;};
 process.on('SIGTERM',stop);process.on('SIGINT',stop);
 const expired=()=>Date.now()>=job.permit.expiresAt;
 const start=(file:string,args:string[],stdio:('inherit'|'ignore'|'pipe'|number)[])=>{
  const child=spawn(file,args,{stdio,env,detached:true});
  child.on('error',stop);children.push(child);
  return child;
 };
 const exited=(p:ChildProcess)=>p.exitCode!==null||p.signalCode!==null;
 const until=async(check:()=>Promise<boolean>,ms:number)=>{
  const end=Date.now()+ms;
  while(!await check()){
   if(stopping||expired()||Date.now()>end||children.some(exited))throw Error();
   await wait(100);
  }
 };
 const entry=(file:string)=>fileURLToPath(new URL(file,import.meta.url));
 try{
  await writeFile(auth,'',{flag:'wx',mode:0o600});
  const writer=spawn('/usr/bin/xauth',['-f',auth,'source','-'],{env,stdio:['pipe','ignore','ignore'],timeout:4000});
  const written=new Promise(resolve=>{writer.once('error',()=>resolve(false));writer.once('exit',code=>resolve(code===0));});
  writer.stdin.on('error',stop);
  writer.stdin.end('add '+display+' . '+randomBytes(16).toString('hex')+'\n');
  if(!await written||stopping)throw Error();
  start('/usr/bin/Xvfb',[display,'-auth',auth,'-nolisten','tcp','-screen','0','1600x960x24'],['ignore','ignore','ignore']);
  await until(async()=>!!(await exists(xsocket))?.isSocket(),6000);
  if(observeExit){
   start(process.execPath,[entry('./desktop-exit-observer.js'),dir],[4,'inherit','inherit']);
   closeSync(4);
   await until(async()=>!!await exists(join(dir,'armed.json')),25000);
   if((await privateJson(join(dir,'armed.json'))).job!==job.job)throw Error();
  }
  if(!await target.valid())throw Error();
  const service=start(process.execPath,[entry('./desktop-managed.js'),dir,runtime],['ignore','inherit','inherit',3]);
  closeSync(3);
  await until(async()=>!!(await exists(socket))?.isSocket(),8000);
  console.log(observeExit?'operator_display_armed':'operator_recovery_ready');
  while(!expired()&&!stopping){
   if(children.some(exited)){
    if(service.exitCode!==0)throw Error();
    break;
   }
   await wait(250);
  }
 }finally{
  for(const child of children.reverse()){
   if(!child.pid)continue;
   if(!exited(child)){
    child.kill('SIGTERM');
    const end=Date.now()+13500;
    while(!exited(child)&&Date.now()<end)await wait(100);
   }
   // Each child was started in a separate group, including its owned RDP client.
   try{process.kill(-child.pid,exited(child)?'SIGTERM':'SIGKILL');}catch{/* already gone */}
  }
  await unlink(auth).catch(()=>{});
  await rmdir(home).catch(()=>{});
 }
}
main().catch(()=>{console.error('Display supervision stopped. Check the registered task and return receipt.');process.exitCode=1;});
