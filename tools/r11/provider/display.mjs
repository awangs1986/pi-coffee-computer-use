import {setTimeout as sleep} from 'node:timers/promises';
import {randomBytes,randomInt} from 'node:crypto';
import {spawn} from 'node:child_process';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {displayArguments} from './dist/src/host/desktop/freerdp-display.js';
import {verifiedRuntime} from './dist/src/host/desktop/display-runtime.js';
import {prepareWindowsAssistant} from './dist/src/host/desktop/launch.js';
import {probe} from './dist/src/host/desktop/vm-console.js';
import {readSessionProbe} from './dist/packages/desktop-runner/session-probe.js';

// Run only the two dedicated clients. Never inherit the Host's X session,
// ssh agent, shell configuration or output streams.
function daemon(binary,args,env){
  const p=spawn(binary,args,{env,stdio:['pipe','ignore','ignore']});
  p.stdin.on('error',()=>{});
  let stopped=false;
  const exited=new Promise(resolve=>{
    const finished=()=>{stopped=true;resolve();};
    p.once('close',finished);
    p.once('error',()=>{if(!p.pid)finished();});
  });
  return {
    active:()=>!stopped&&!!p.pid&&p.exitCode===null&&p.signalCode===null,
    end:data=>p.stdin.end(data),
    exited,
    async close(){
      if(stopped)return;
      p.kill('SIGTERM');
      const deadline=AbortSignal.timeout(3000);
      await Promise.race([exited,new Promise((_,reject)=>deadline.addEventListener('abort',
        ()=>reject(Error('display_return_unconfirmed')),{once:true}))]);
    }
  };
}

export function freeRdpConnector({host,user,domain,fingerprint,runtimeRoot,password}){
  const registration={host,user,domain,fingerprint,display:':1'};
  displayArguments(registration,'PC012345abcdef');
  if(typeof password!=='function')throw Error('Invalid credential provider');
  return async(client,signal)=>{
    if(signal.aborted||process.platform!=='linux')throw Error('display_unavailable');
    const display=':'+randomInt(2000,37000);
    const args=displayArguments({...registration,display},client);
    const runtime=runtimeRoot?await verifiedRuntime(runtimeRoot):undefined;
    const home=await mkdtemp(join(tmpdir(),'coffee-display-'));
    const env={PATH:'/usr/bin:/bin',DISPLAY:display,HOME:home,XAUTHORITY:join(home,'authority'),LANG:'C.UTF-8'};
    let x,rdp,closing;
    const close=()=>closing??=(async()=>{
      try{await rdp?.close();}
      finally{
        await x?.close();
        await rm(home,{recursive:true,force:true});
      }
    })();
    try{
      await writeFile(env.XAUTHORITY,'',{mode:0o600,flag:'wx'});
      const auth=daemon('/usr/bin/xauth',['-q'],env);
      auth.end('add '+display+' . '+randomBytes(16).toString('hex')+'\n');
      await auth.exited;
      x=daemon('/usr/bin/Xvfb',[display,'-screen','0','1600x960x24','-nolisten','tcp','-auth',env.XAUTHORITY],env);
      x.end();
      await sleep(750,undefined,{signal});
      if(!x.active())throw Error('display_unavailable');
      const secret=await password(signal);
      if(signal.aborted||!x.active()||typeof secret!=='string'||!secret||/[\r\n\0]/.test(secret))
        throw Error('display_unavailable');
      rdp=daemon(runtime?.binary??'/usr/bin/xfreerdp3',args,
        runtime?{...env,LD_LIBRARY_PATH:runtime.libraries}:env);
      rdp.end(secret+'\n');
      return {active:()=>!closing&&x.active()&&rdp.active(),close};
    }catch{
      await close();
      throw Error('display_unavailable');
    }
  };
}

const denied=reason=>({ready:false,reason});
const sameLogin=(a,b)=>a.Login===b.Login&&a.Instance===b.Instance;
const usable=row=>readSessionProbe(JSON.stringify(row)).reason==='desktop_session_active'&&
  (row.Console===true||row.Console===false&&typeof row.Client==='string'&&row.Client!=='');

function unavailable(row){
  if(readSessionProbe(JSON.stringify(row)).reason==='desktop_login_required')return 'desktop_login_required';
  if(row.Ownership==='matched'&&[row.Login,row.Instance].every(v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v))){
    if(row.Connection==='disconnected'&&row.Console===false&&['locked','unlocked'].includes(row.Lock)&&
        row.Reason==='desktop_session_disconnected')return 'desktop_session_disconnected';
    if(row.Connection==='active'&&row.Lock==='locked'&&row.Reason==='desktop_session_locked')return 'desktop_locked';
  }
  return 'display_unavailable';
}

async function read(target,signal){
  if(!await target.valid())throw Error('target_changed');
  const result=await target.runner.run({kind:'exec',environment:'windows',desktopSetup:true,
    desktopTimeoutMs:8000,signal,command:probe});
  if(result.code!==0||result.stdout.length>2048||!await target.valid())throw Error('probe_failed');
  return JSON.parse(result.stdout);
}

// One operator instance per authenticated target. Hold the reservation until
// return has been positively verified, not merely requested.
export function createDisplayOperator({target,allowReconnect=false,allowLogin=false,start}){
  let reserved=false;
  return async function prepareDisplay(binding,signal){
    if(reserved)return denied('display_busy');
    reserved=true;
    const result=await acquire(binding,signal);
    if(!result.ready){
      reserved=result.reason==='display_return_unconfirmed';
      return result;
    }
    let returning;
    const release=()=>returning??=result.release().then(ok=>{
      if(ok)reserved=false;
      return ok;
    });
    return {...result,release};
  };
  async function acquire(binding,signal){
    let ended=false,child,closing,first,newLogin=false;
    const allowed=async()=>!ended&&!binding.signal.aborted&&target.purpose==='testing'&&
      target.purpose===binding.target.purpose&&target.windows===true&&target.alias===binding.target.alias&&
      target.revision===binding.target.revision&&await binding.current()===true&&await target.valid()===true&&
      !binding.signal.aborted&&!ended;
    async function close(){
      ended=true;
      if(!child)return true;
      try{
        await child.close();
        const returning=AbortSignal.timeout(12000);
        do{
          const after=await read(target,returning);
          if(after.Login&&after.Login!==first.Login||after.Instance&&after.Instance!==first.Instance)return false;
          if(sameLogin(first,after)&&after.Lock==='locked'&&unavailable(after)==='desktop_session_disconnected')
            return true;
          if(usable(after)&&after.Client!==first.Client)return false;
          await sleep(350,undefined,{signal:returning});
        }while(!returning.aborted);
        return false;
      }catch{return false;}
    }
    try{
      if(signal.aborted||!await allowed())return denied('desktop_session_changed');
      // The WTS probe sources session.ps1 from a content-addressed release.
      // Verify or stage that exact release before touching the seat. This
      // context grants no permission to authenticate, run input or switch users.
      const {scope,task,generation,turn:identity}=binding;
      const failure=await prepareWindowsAssistant(target,{
        scope,task,generation,identity,revision:target.revision,expiresAt:Date.now()+240000
      },async()=>!signal.aborted&&await allowed());
      if(signal.aborted||failure==='desktop_target_changed'||!await allowed())return denied('desktop_session_changed');
      if(failure)return denied(['desktop_hash_mismatch','desktop_transfer_timeout','desktop_package_probe_failed']
        .includes(failure)?failure:'desktop_package_invalid');
      const initial=await read(target,signal);
      first=initial;
      if(!usable(initial)){
        const reason=unavailable(initial);
        newLogin=reason==='desktop_login_required';
        if(newLogin?allowLogin!==true:!['desktop_locked','desktop_session_disconnected'].includes(reason)||allowReconnect!==true)
          return denied(reason);
        const confirm=await read(target,signal);
        if(unavailable(confirm)!==reason||!sameLogin(initial,confirm)||initial.Client!==confirm.Client||
            initial.Console!==confirm.Console||initial.Lock!==confirm.Lock)return denied('desktop_session_changed');
        const client='PC'+randomBytes(6).toString('hex');
        if(signal.aborted||!await allowed())return denied('desktop_session_changed');
        child=await start(client,signal);
        const preparing=AbortSignal.any([signal,binding.signal,AbortSignal.timeout(30000)]);
        while(true){
          if(preparing.aborted||!child.active()||!await allowed())throw Error('revoked');
          const candidate=await read(target,preparing);
          if(!newLogin&&(candidate.Login&&candidate.Login!==initial.Login||
              candidate.Instance&&candidate.Instance!==initial.Instance)){
            return denied(await close()?'desktop_session_changed':'display_return_unconfirmed');
          }
          if(usable(candidate)){
            if(candidate.Console!==false||candidate.Client!==client||!child.active())
              return denied(await close()?'desktop_session_changed':'display_return_unconfirmed');
            first=candidate;
            break;
          }
          await sleep(350,undefined,{signal:preparing});
        }
      }
      if(signal.aborted||!await allowed())throw Error('revoked');
      return {
        ready:true,newLogin,
        async current(){
          if(ended)return false;
          try{
            if(await allowed()&&(!child||child.active())){
              const row=await read(target,binding.signal);
              if(usable(row)&&sameLogin(first,row)&&first.Client===row.Client&&first.Console===row.Console&&
                await allowed()&&(!child||child.active()))return true;
            }
          }catch{/* Inconclusive probes must not reactivate a retired lease. */}
          ended=true;
          return false;
        },
        release(){return closing??=close();}
      };
    }catch{return denied(await close()?'display_unavailable':'display_return_unconfirmed');}
  };
}
