// Operator registration only. FreeRDP maintains a display, never a second
// input transport. The dedicated credential is inherited via an operator pipe.
import {verifiedRuntime} from './display-runtime.js';
import {spawn} from 'node:child_process';
import {isIPv4} from 'node:net';
import type {DisplayChild} from './job-display.js';
export type FreeRdpRegistration=Readonly<{
 host:string;user:string;domain:string;fingerprint:string;display:string;
}>;
export function displayArguments(r:FreeRdpRegistration,client:string){
 if(!isIPv4(r.host)||!/^PC[a-f0-9]{12}$/.test(client)||!/^:[0-9]{1,5}$/.test(r.display)||
    !/^[a-f0-9]{64}$/i.test(r.fingerprint)||!/^[-.a-z0-9_]{1,64}$/i.test(r.user)||
    !/^[-.a-z0-9_]{1,64}$/i.test(r.domain))throw Error('Invalid managed display registration');
 return ['/v:'+r.host,'/u:'+r.user,'/d:'+r.domain,'/client-hostname:'+client,
  '/from-stdin:force','/sec:nla','/cert:fingerprint:sha256:'+r.fingerprint,'/size:1600x960',
  '-clipboard','-grab-keyboard','-mouse-motion','-auto-reconnect','-multitransport','/audio-mode:2','/log-level:ERROR'];
}
export function freeRdpProvider(registration:FreeRdpRegistration,runtimeRoot?:string,admit?:(signal:AbortSignal)=>Promise<boolean>){
 const policy=Object.freeze({...registration});
 let used=false;
 return async(client:string,signal:AbortSignal):Promise<DisplayChild>=>{
  if(process.platform!=='linux'||used||signal.aborted||process.env.DISPLAY!==policy.display||
     !process.env.XAUTHORITY?.startsWith('/'))throw Error('No dedicated display');
  used=true;
  const runtime=runtimeRoot?await verifiedRuntime(runtimeRoot):undefined;
  if((admit&&!await admit(signal))||signal.aborted)throw Error('Display revoked');
  const child=spawn(runtime?.binary??'/usr/bin/xfreerdp3',displayArguments(policy,client),{
   stdio:[3,'ignore','ignore'],env:{...(runtime?{LD_LIBRARY_PATH:runtime.libraries}:{}),PATH:'/usr/bin:/bin',DISPLAY:policy.display,
    XAUTHORITY:process.env.XAUTHORITY,HOME:process.env.HOME,LANG:'C.UTF-8'}
  });
  let ended=false;
  const exited=new Promise<void>(resolve=>{
   const end=()=>{ended=true;resolve();};
   child.once('close',end);child.once('error',()=>{if(!child.pid)end();});
  });
  const active=()=>!ended&&!!child.pid&&child.exitCode===null&&child.signalCode===null;
  let stopped:Promise<void>|undefined;
  const close=()=>stopped??=new Promise<void>((resolve,reject)=>{
   if(active())child.kill('SIGTERM');
   const timeout=setTimeout(()=>reject(Error('Display release unconfirmed')),1900);
   void exited.then(()=>{clearTimeout(timeout);resolve();});
  });
  // Do not leave the client running when the IPC supervisor goes away.
  const abort=()=>{void close().catch(()=>{});};
  signal.addEventListener('abort',abort,{once:true});
  void exited.then(()=>signal.removeEventListener('abort',abort));
  if(signal.aborted)abort();
  return {active,close};
 };
}
