import {isAbsolute} from 'node:path';
import {once} from 'node:events';
import {createServer,type IncomingMessage} from 'node:http';
import {isDeepStrictEqual} from 'node:util';
import type {Socket} from 'node:net';
import {ConsoleJournal} from './console-journal.js';
import {managedDisplayTimeoutMs,validConsolePermit} from './console-broker.js';
import {rdpPreparation,type RdpManagement} from './console-rdp.js';
import {validExisting,type ExistingLogin,type ConsolePermit} from './dedicated.js';

// Only the trusted display adapter may signal this before invoking start().
// Ordinary errors (including timeouts and failed launches) stay unresolved.
export class DisplayNotStarted extends Error {
 constructor(readonly reason:'desktop_rdp_denied'|'desktop_rdp_unavailable'){super(reason);}
}

// The owned client closed and the original seat was observed back under
// protection. A connection was attempted, so this cannot mean not_started.
export class DisplayPreparationReturned extends Error {}

type Ticket=ConsolePermit & {readonly id:string};
export type ConsoleDisplay={
 login?:string;
 instance:string;
 current:()=>Promise<boolean>;
 ownership?:'borrowed'|'created'|'unknown';
 release:(action?:'reservation'|'managed')=>Promise<void>;
};
type Health='healthy'|'lost'|'recovered'|'stopped'|'expired'|'released'|'unknown';
export type ConsoleServiceOptions={
 retained?:ExistingLogin;
 managedDisplay?:boolean;
 revoked?:AbortSignal;
 heartbeatMs?:number;
 report?:(summary:{event:Health;durationMs:number;cpuMicros:number;memoryBytes:number;ipcBytes:number})=>void;
 permit:ConsolePermit;
 releaseCreated?:boolean;
 recovery?:{file:string;lookup:(ticket:Ticket,signal:AbortSignal)=>Promise<ConsoleDisplay|'released'|'unknown'>};
 rdp?:RdpManagement;
 purpose:'testing'|'sshme';
 authorize:(socket:Socket)=>boolean|Promise<boolean>;
 prepare:(ticket:Ticket,signal:AbortSignal)=>Promise<ConsoleDisplay>;
};

async function read(req:IncomingMessage){
 const chunks:Buffer[]=[];
 let size=0;
 for await(const chunk of req){
  size+=chunk.length;
  if(size>65536)throw Error();
  chunks.push(chunk);
 }
 return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks)));
}

// One operator-approved job. IPC connections never own the display.
export async function listenConsole(socketPath:string,options:ConsoleServiceOptions){
 if(typeof socketPath!=='string'||!(process.platform==='win32'
  ?/^\\\\\.\\pipe\\[\w.-]+$/i.test(socketPath):socketPath.startsWith('/')))throw Error('Local IPC required');
 const {purpose,authorize,prepare,releaseCreated}=options;
 if(options.retained!==undefined&&(!validExisting(options.retained)||options.rdp||releaseCreated||purpose!=='testing'))
  throw Error('Invalid retained console policy');
 const displayMode=options.managedDisplay===true;
 if(displayMode&&(!options.retained||!options.recovery||!options.heartbeatMs))throw Error('Incomplete managed display policy');
 const retained=options.retained&&Object.freeze({...options.retained});
 const permit=Object.freeze({...options.permit});
 const cleanupOnly=!!options.recovery&&permit.expiresAt<=Date.now();
 if(options.recovery&&(purpose!=='testing'||!isAbsolute(options.recovery.file)))throw Error('Local dedicated journal required');
 if(!validConsolePermit(permit,cleanupOnly))throw Error('Invalid dedicated desktop permit');
 const {heartbeatMs,revoked}=options;
 if(heartbeatMs!==undefined&&(!Number.isSafeInteger(heartbeatMs)||heartbeatMs<=0||heartbeatMs>7200000))throw Error('Invalid heartbeat');
 const controller=new AbortController();
 const cpu=process.cpuUsage();
 let started=Date.now(),ipcBytes=0,sequence=0,completed=0;
 let heartbeat:NodeJS.Timeout|undefined;
 function report(event:Health){
  if(!options.report)return;
  const {user,system}=process.cpuUsage(cpu);
  try{options.report({event,durationMs:Date.now()-started,cpuMicros:user+system,
   memoryBytes:process.memoryUsage.rss(),ipcBytes});}catch{/* Reporting cannot grant or prevent release. */}
 }
 function watch(){
  if(heartbeatMs&&!controller.signal.aborted){
   clearTimeout(heartbeat);
   heartbeat=setTimeout(()=>close('lost'),heartbeatMs);
  }
 }
 let journal:ConsoleJournal|undefined;
 const rdp=options.rdp&&rdpPreparation(options.rdp,controller.signal,
  id=>!journal||journal.claim(id,permit.expiresAt,'enabling'));
 let declined:DisplayNotStarted['reason']|undefined;
 let lease:{id:string;display:Promise<ConsoleDisplay>;failed:boolean;closing?:Promise<boolean>}|undefined;
 const terminal=(instance:string)=>({instance,current:async()=>false,release:async()=>{}});
 async function open(id:string,prior?:{instance:string;phase:string;ownership:string}){
  const deadline=setTimeout(close,displayMode?managedDisplayTimeoutMs-3000:20000);
  const ticket=Object.freeze({...permit,id});
  const provider=prior?options.recovery!.lookup:prepare;
  let display;
  try{
   // Defer synchronous provider errors until lease has its request id.
   display=await Promise.resolve().then(()=>provider(ticket,controller.signal));
  }catch(error){
   if(!displayMode||prior||!journal||!lease||lease.id!==id)throw error;
   if(error instanceof DisplayNotStarted){
    journal.set('released','');
    declined=error.reason;
    lease.closing=Promise.resolve(true);
    report('released');
    return terminal('');
   }
   if(error instanceof DisplayPreparationReturned&&retained){
    journal.set('released',retained.instance,'borrowed');
    if(!lease.closing){
     lease.closing=Promise.resolve(true);
     report('released');
    }
    return terminal(retained.instance);
   }
   throw error;
  }finally{clearTimeout(deadline);}
  if(prior&&display==='released'){
   journal!.set('released',prior.instance);
   lease!.closing=Promise.resolve(true);
   report('released');
   return terminal(prior.instance);
  }
  if(retained&&typeof display!=='string'&&(display.login!==retained.login||display.instance!==retained.instance||
      display.ownership!=='borrowed')){
   if(display.ownership==='borrowed')await display.release('reservation');
   throw Error('Retained console mismatch');
  }
  if(prior?.phase==='enabling'||prior?.phase==='releasing'||typeof display==='string'||prior?.instance&&prior.instance!==display.instance)throw Error();
  if(typeof display.instance!=='string'||!/^[a-f0-9]{64}$/.test(display.instance))throw Error();
  const {instance}=display;
  const owner=display.ownership??(journal?'unknown':'borrowed');
  if(prior?.ownership&&prior.ownership!==owner||owner!=='borrowed'&&owner!=='created')throw Error();
  const lost=prior?.phase==='lost'||controller.signal.aborted;
  try{journal?.set(lost?'lost':'held',instance,owner);}
  catch(error){
   if(displayMode&&owner==='borrowed')await display.release('reservation');
   throw error;
  }
  if(prior){
   report(lost?'lost':'recovered');
   if(cleanupOnly)close('expired');
  }
  watch();
  return {instance,current:()=>display.current(),release:async()=>{
   if(owner==='created'&&releaseCreated!==true)throw Error();
   journal?.set('releasing',instance);
   await display.release(owner==='created'?'managed':'reservation');
   journal?.set('released',instance);
  }};
 }
 function close(event:Health='stopped'){
  clearTimeout(expiry);
  clearTimeout(heartbeat);
  if(controller.signal.aborted)return;
  controller.abort();
  if(!lease||lease.closing)return;
  report(event);
  try{journal?.fence();}catch{report('unknown');}
  lease.closing=lease.display.then(d=>d.release()).then(()=>{report('released');return true;},
   ()=>{report('unknown');return false;});
 }
 const denied={id:'',instance:'',state:'denied'};
 async function handle(req:IncomingMessage){
  if(req.method!=='POST'||purpose!=='testing')return denied;
  const body=await read(req);
  if(await authorize(req.socket)!==true)return denied;
  const path=req.url??'';
  if(path==='/lookup'){
   // Receipt only. Do not refresh heartbeat, invoke the provider or disclose the instance.
   if(!lease||!isDeepStrictEqual(body,{...permit,id:lease.id})||journal&&!journal.current())return denied;
   const state=lease.closing?(await lease.closing?'released':'unknown'):
    !lease.failed&&completed>0&&Date.now()<permit.expiresAt?'held':'unknown';
   return {id:lease.id,instance:'',state};
  }
  const opening=retained?path===(displayMode?'/display':'/retain'):rdp?path==='/rdp-connect':path==='/prepare';
  if(opening||(rdp&&(path==='/rdp-probe'||path==='/rdp-enable'))){
   const {id,...scope}=body;
   if(cleanupOnly||(controller.signal.aborted&&!lease)||Date.now()>=permit.expiresAt||typeof id!=='string'||!/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(id)||
      !isDeepStrictEqual(scope,retained?{...permit,retained}:permit))return denied;
   if(lease&&lease.id!==id)return denied;
   if(rdp&&lease&&!opening)return {id,instance:'',state:'unknown'};
   if(rdp&&!lease){
    const state=await rdp(path,Object.freeze({...permit,id}),()=>!req.socket.destroyed&&authorize(req.socket));
    if(state!=='connect')return {id,instance:'',state};
   }
   if(!lease&&journal&&!journal.claim(id,permit.expiresAt))return {id,instance:'',state:'busy'};
   if(!lease){started=Date.now();lease={id,display:open(id),failed:false};}
  }else if(req.url!=='/release'&&req.url!=='/current')return denied;
  if(!lease||lease.id!==body.id||journal&&!journal.current())return denied;
  const {id}=lease;
  const display=await lease.display.catch(()=>undefined);
  if(!display)return {id,instance:'',state:'unknown'};
  if(declined){
   if(!opening||!journal?.current())return denied;
   return {id,instance:'',state:'not_started',reason:declined};
  }
  const ref={id,instance:display.instance};
  if(!opening&&!isDeepStrictEqual(body,ref))return denied;
  if(req.url==='/release'||Date.now()>=permit.expiresAt)close();
  if(!lease.closing&&!lease.failed){
   const check=++sequence;
   try{if(await display.current()!==true)lease.failed=true;}catch{lease.failed=true;}
   if(!lease.closing&&!lease.failed&&check===sequence){completed=check;watch();report('healthy');}
   if(lease.failed&&!lease.closing){
    if(displayMode)close('lost');
    else {journal?.fence();report('lost');}
   }
   if(!lease.closing&&check<completed)return {...ref,state:'unknown'};
  }
  if(Date.now()>=permit.expiresAt)close();
  const state=lease.closing?(await lease.closing?'released':'unknown'):lease.failed?'unknown':'ready';
  if(journal&&!journal.current())return denied;
  return {...ref,state,...(opening&&retained&&state==='ready'?{login:retained.login}:{})};
 }
 const server=createServer(async(req,res)=>{
  ipcBytes+=req.socket.bytesRead;
  const reply=await handle(req).catch(()=>denied);
  res.writeHead(200,{'content-type':'application/json','connection':'close'});
  const data=JSON.stringify(reply);
  ipcBytes+=Buffer.byteLength(data);
  res.end(data);
 });
 server.listen(socketPath);
 await once(server,'listening');
 const expiry=cleanupOnly?undefined:setTimeout(()=>close('expired'),permit.expiresAt-Date.now());
 try{
  if(options.recovery){
   journal=new ConsoleJournal(options.recovery.file,permit);
   const prior=journal.restore();
   if(cleanupOnly&&!prior)throw Error('Unknown expired permit');
   if(prior){
    const {id,instance}=prior;
    started=prior.started;
    const released=prior.phase==='released';
    const display=released?Promise.resolve(terminal(instance)):open(id,prior);
    lease={id,display,failed:prior.phase==='lost',closing:released?Promise.resolve(true):undefined};
    void display.catch(()=>report('unknown'));
   }
  }
 }catch(error){
  clearTimeout(expiry);
  server.close();
  journal?.close();
  throw error;
 }
 const stop=()=>close();
 if(revoked?.aborted)stop();
 else revoked?.addEventListener('abort',stop,{once:true});
 server.once('close',()=>{
  revoked?.removeEventListener('abort',stop);
  close();
  if(lease?.closing)void lease.closing.finally(()=>journal?.close());
  else journal?.close();
 });
 return server;
}
