import {mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {request} from 'node:http';
import {consolePermitKey,validExisting,type ExistingLogin,DedicatedConsole,PreparationFailure,type ConsolePermit,type RequestRecord,type Provider} from './dedicated.js';

// This socket belongs to the deployment operator. No listener, network URL,
// password, command or provider selection is exposed to the tool or task.
// The managed path can validate a transitional read and then confirm client ownership.
export const managedDisplayTimeoutMs=28000;
const endpoint=process.platform==='win32'?'\\\\.\\pipe\\pi-coffee-console-v1':'/run/pi-coffee/console.sock';
const invalid=()=>Error('desktop_session_unknown');
class NoDisplayListener extends Error {}
function exchange(socketPath:string,path:'/display'|'/retain'|'/lookup'|'/prepare'|'/current'|'/release'|'/rdp-probe'|'/rdp-enable'|'/rdp-connect',body:object,signal?:AbortSignal,vmCheck=false){
 return new Promise<{id:string;instance:string;state:string;login?:string;reason?:string}>((resolve,reject)=>{
  const deadline=AbortSignal.timeout(path==='/display'?managedDisplayTimeoutMs:
  path==='/prepare'||path==='/retain'||path==='/rdp-connect'?20000:path==='/rdp-enable'?6000:vmCheck?11000:2500);
  const req=request({socketPath,path,method:'POST',agent:false,
    signal:signal?AbortSignal.any([deadline,signal]):deadline,headers:{'content-type':'application/json'}},res=>{
   const chunks:Buffer[]=[];
   let bytes=0;
   res.on('error',()=>reject(invalid()));
   res.on('data',(data:Buffer)=>{
    bytes+=data.length;
    if(bytes>2048){res.destroy();reject(invalid());return;}
    chunks.push(data);
   });
   res.on('end',()=>{
    try{
     if(res.statusCode!==200)throw invalid();
     const value=JSON.parse(Buffer.concat(chunks).toString());
     if(typeof value?.id!=='string'||typeof value.instance!=='string'||typeof value.state!=='string')throw invalid();
     resolve(value);
    }catch{reject(invalid());}
   });
  });
  let connected=false;
  if(path==='/display')req.once('socket',socket=>{
   if(socket.connecting)socket.once('connect',()=>{connected=true;});
   else connected=true;
  });
  req.on('error',(error:NodeJS.ErrnoException)=>{
   // A missing local service can be proven only before connect. Timeout,
   // reset, abort or a rejected response might follow a successful launch.
   if(path==='/display'&&!connected&&error.syscall==='connect'&&
      (error.code==='ENOENT'||error.code==='ECONNREFUSED'))reject(new NoDisplayListener());
   else reject(invalid());
  });
  req.end(JSON.stringify(body));
 });
}

type RdpPolicy='connect'|'enable-and-connect';

// Only the operator's local broker can attest vacancy, manage settings or
// establish the session. Neither tool arguments nor SSH errors opt into RDP.
function localProvider(socket:string,rdp?:RdpPolicy,retained?:ExistingLogin,managed=false,record?:ReturnType<typeof requestRecord>):Provider{
 return async({signal,current,...ticket})=>{
  const requestStep=async(path:'/rdp-probe'|'/rdp-enable'|'/rdp-connect')=>{
   if(!await current())throw new PreparationFailure('target_changed');
   const reply=await exchange(socket,path,ticket,signal).catch(()=>{
    throw new PreparationFailure(path==='/rdp-probe'?'desktop_rdp_unavailable':'desktop_rdp_unconfirmed');
   });
   if(reply.id!==ticket.id){
    if(path==='/rdp-probe')throw invalid();
    throw new PreparationFailure('desktop_rdp_unconfirmed');
   }
   if(reply.state==='unknown')throw new PreparationFailure('desktop_rdp_unconfirmed');
   if(reply.state==='busy')throw new PreparationFailure('desktop_busy');
   if(reply.state==='denied')throw new PreparationFailure('desktop_rdp_denied');
   return reply;
  };
  if(rdp){
   const probe=await requestStep('/rdp-probe');
   if(probe.state==='disabled'){
    if(rdp!=='enable-and-connect')throw new PreparationFailure('desktop_rdp_disabled');
    const applied=await requestStep('/rdp-enable');
    if(applied.state!=='applied')throw new PreparationFailure('desktop_rdp_unconfirmed');
    const recheck=await requestStep('/rdp-probe').catch(()=>undefined);
    if(recheck?.state!=='enabled')throw new PreparationFailure('desktop_rdp_unconfirmed');
   }else if(probe.state!=='enabled')throw new PreparationFailure('desktop_rdp_unavailable');
  }
  const openDisplay=async()=>{
   const grant=await exchange(socket,'/display',{...ticket,retained},signal).catch(error=>{
    if(error instanceof NoDisplayListener){
     record?.notSent(ticket.id);
     throw new PreparationFailure('desktop_rdp_unavailable','service_unreachable');
    }
    throw new PreparationFailure('desktop_rdp_unconfirmed','result_unknown');
   });
   if(grant.id!==ticket.id)throw new PreparationFailure('desktop_rdp_unconfirmed','result_unknown');
   if(grant.state==='not_started'&&grant.instance===''&&
      (grant.reason==='desktop_rdp_denied'||grant.reason==='desktop_rdp_unavailable'))
    throw new PreparationFailure(grant.reason,grant.reason==='desktop_rdp_denied'?'exit_not_confirmed':'preflight_refused');
   if(grant.state==='busy')throw new PreparationFailure('desktop_busy','reservation_blocked');
   if(grant.state!=='ready'||grant.login!==retained?.login||grant.instance!==retained?.instance)
    throw new PreparationFailure('desktop_rdp_unconfirmed','result_unknown');
   return grant;
  };
  const grant=managed?await openDisplay():retained?await exchange(socket,'/retain',{...ticket,retained},signal):
    rdp?await requestStep('/rdp-connect'):await exchange(socket,'/prepare',ticket,signal);
  if(retained&&(grant.login!==retained.login||grant.instance!==retained.instance))throw invalid();
  if(grant.id!==ticket.id||grant.state!=='ready'||!/^[a-f0-9]{64}$/.test(grant.instance)){
   if(rdp)throw new PreparationFailure('desktop_rdp_unconfirmed');
   throw invalid();
  }
  const ref={id:ticket.id,instance:grant.instance};
  const revoked=new AbortController();
  let finished=false;
  const confirmed=async(path:'/current'|'/release')=>{
   const reply=await exchange(socket,path,ref,undefined,managed||!!retained&&path==='/current');
   return reply.id===ref.id&&reply.instance===ref.instance&&reply.state===(path==='/current'?'ready':'released');
  };
  // Never allow a missing supervisor or a new login to inherit the old lease.
  let timer:NodeJS.Timeout;
  const check=async()=>{
   if(finished)return;
   if(!await confirmed('/current').catch(()=>false)){revoked.abort();return;}
   if(!finished)timer=setTimeout(check,1000);
  };
  timer=setTimeout(check,1000);
  return {ticket:ticket.id,instance:ref.instance,...(retained?{login:grant.login}:{}),revoked:revoked.signal,
   current:()=>confirmed('/current'),
   release:async()=>{
    finished=true;clearTimeout(timer);
    if(!await confirmed('/release'))throw invalid();
   }};
 };
}

function requestRecord(root:string,socket:string,p:ConsolePermit):RequestRecord & {notSent:(id:string)=>void}{
 const key=consolePermitKey(p);
 const path=join(root,key);
 return {
  prior(){
   try{
    const id=readFileSync(path,'utf8');
    return /^[a-f0-9-]{36}$/.test(id)?id:'';
   }catch(error){return (error as NodeJS.ErrnoException).code==='ENOENT'?undefined:'';}
  },
  claim(id){
   try{
    mkdirSync(root,{recursive:true,mode:0o700});
    writeFileSync(path,id,{flag:'wx',mode:0o600,flush:true});
    return true;
   }catch{return false;}
  },
  // Keep the one-shot claim. A replacement Host may only read the
  // corresponding local no-send receipt, never spend the permit again.
  notSent(id){
   if(this.prior()!==id)return;
   try{writeFileSync(path+'.unsent',id,{flag:'wx',mode:0o600,flush:true});}
   catch{/* Missing evidence leaves a replacement Host fenced. */}
  },
  async lookup(id){
   if(!id||this.prior()!==id)return 'unknown';
   try{if(readFileSync(path+'.unsent','utf8')===id)return 'released';}
   catch{/* Only a matching IPC receipt can otherwise establish release. */}
   const reply=await exchange(socket,'/lookup',{...p,id});
   return reply.id===id&&reply.instance===''&&(reply.state==='held'||reply.state==='released')?reply.state:'unknown';
  }
 };
}

export function configuredConsole(raw?:string,socket=endpoint,recovery?:{requestRoot:string}){
 if(!raw)return;
 const error=()=>Error('Invalid dedicated desktop permit');
 let permit:ConsolePermit;
 try{permit=JSON.parse(raw);}catch{throw error();}
 if(!permit||typeof permit!=='object'||Array.isArray(permit))throw error();
 const {rdp,retained,display,...scoped}=permit as ConsolePermit & {rdp?:RdpPolicy;retained?:ExistingLogin;display?:'managed'};
 if(display!==undefined&&(display!=='managed'||!retained))throw error();
 if(retained!==undefined&&(!validExisting(retained)||rdp!==undefined))throw error();
 if(rdp!==undefined&&rdp!=='connect'&&rdp!=='enable-and-connect')throw error();
 if(!validConsolePermit(scoped))throw error();
 const record=recovery&&requestRecord(recovery.requestRoot,socket,scoped);
 const existing=retained?{...retained,only:true,managed:display==='managed',acquire:localProvider(socket,undefined,retained,display==='managed',record)}:undefined;
 return new DedicatedConsole(scoped,localProvider(socket,rdp),existing,record);
}

export function validConsolePermit(permit:ConsolePermit,cleanupOnly=false){
 const now=Date.now();
 return !(Object.keys(permit).sort().join(',')!=='expiresAt,generation,identity,revision,scope,task'||
    ![permit.scope,permit.task,permit.generation,permit.identity,permit.revision].every(
      s=>typeof s==='string'&&s.trim()&&s.length<=2048&&!/[\x00-\x1f]/.test(s))||
    !/^[a-f0-9]{64}$/.test(permit.revision)||!Number.isSafeInteger(permit.expiresAt)||
    (!cleanupOnly&&permit.expiresAt<=now)||permit.expiresAt>now+7200000);
}
