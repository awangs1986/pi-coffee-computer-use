// Optional Windows read acceleration. The trusted panel constructs one
// instance per connection. A control grant always uses the original executor.
import {createHash} from 'node:crypto';
import {createReadStream} from 'node:fs';
import {lstat} from 'node:fs/promises';
import {isAbsolute,join} from 'node:path';

const pins={
 'cua-driver.exe':'0501c7247fc07b95ff5c11fe507e807bf3feba3f4757b26e72ffa720b617d102',
 'cua-driver-uia.exe':'a4dca7ae1b55aac26bc1e82d6246c4540bea51bbce0a5d2b2a6f9a4392cd8e23'
};
export function windowsPreview(directory,openDriver){
 return async signal=>{
  if(process.platform!=='win32'||process.arch!=='x64'||!isAbsolute(directory)||
     !(await lstat(directory)).isDirectory())throw Error('unavailable');
  for(const [file,expected] of Object.entries(pins)){
   const path=join(directory,file),s=await lstat(path);
   if(!s.isFile()||s.size>50000000)throw Error('unexpected_file');
   const hash=createHash('sha256');
   for await(const part of createReadStream(path,{signal}))hash.update(part);
   if(hash.digest('hex')!==expected)throw Error('unexpected_driver');
  }
  signal.throwIfAborted();
  return openDriver({command:join(directory,'cua-driver.exe'),args:['mcp','--legacy-mcp'],signal,
   env:{...process.env,CUA_DRIVER_RS_TELEMETRY_ENABLED:'false',DO_NOT_TRACK:'1'}});
 };
}

const text=x=>typeof x==='string'?x:'';
function safeControls(state){
 if(state.error||state.code||!Array.isArray(state.elements))throw Error('no_controls');
 const all=[...state.elements,...(state.observations??[])];
 const controls=[];
 for(const e of all){
  if(e.is_password||e.is_protected||/password|protected/i.test(text(e.role)))continue;
  if(typeof e.role!=='string')continue;
  const name=(text(e.label)||text(e.name)).slice(0,256);
  // These are observation labels only. Never hand out native tokens.
  const c={id:'preview-'+controls.length,name,role:e.role.toLowerCase().slice(0,40),actions:[],enabled:e.enabled===true};
  if(typeof e.value==='string'&&e.is_password===false){
    c.value=e.value.slice(0,512);c.valueTruncated=e.value.length>512||e.value_truncated===true;
  }
  controls.push(c);
  if(controls.length===256)break;
 }
 if(!controls.length)throw Error('no_controls');
 return {controls,truncated:!!state.truncated||state.elements_complete===false||all.length>256};
}

export function createDesktop(OnDemand,options,connect){
 if(!connect)return new OnDemand(options);
 let lease,uncertain=false,closing;
 const open=(row,...rest)=>{
  const here=lease;
  if(!here||here.access!=='view')return options.open(row,...rest);
  let native,closed=false;
  const original=()=>native??=options.open(row,...rest);
  async function verify(signal){
   signal.throwIfAborted();here.life.signal.throwIfAborted();
   const current=(await options.list()).filter(w=>w.identity===row.identity);
   signal.throwIfAborted();here.life.signal.throwIfAborted();
   if(closed||lease!==here||current.length!==1||current[0].owner||current[0].title!==row.title)
    throw Error('target_changed');
  }
  return {
   async scan(signal){
    if(closed||lease!==here||here.life.signal.aborted)throw Error('stopped');
    if(native||here.disabled)return original().scan(signal);
    const [window_id,pid]=row.identity.split('/').map(Number);
    let response;
    try{
     here.client??=Promise.resolve().then(()=>connect(here.life.signal));
     const driver=await here.client;
     signal.throwIfAborted();here.life.signal.throwIfAborted();
     response=await driver.call('get_window_state',{pid,window_id,tree_format:'both',
      include_screenshot:false,include_accessibility_tree:true,timeout_ms:5000});
    }catch{
     await verify(signal);here.disabled=true;return original().scan(signal);
    }
    await verify(signal);
    if(response?.pid!==pid||response.window_id!==window_id)throw Error('target_changed');
    let tree;
    try{tree=safeControls(response)}catch{return original().scan(signal)}
    return {...tree,identity:row.identity,provider:'cua',canSwitch:false,commands:[]};
   },
   capture:(...a)=>original().capture(...a),
   readText:(...a)=>original().readText?.(...a),
   reset:()=>native?.reset?.(),
   close(){closed=true;return native?.close()??true}
  };
 };
 const d=new OnDemand({...options,open});
 function stop(){
  if(closing)return closing;
  const here=lease;lease=undefined;
  here?.life.abort();
  const closed=d.stop();
  closing=(async()=>{
   const driver=await here?.client?.catch(()=>undefined);
   const released=!driver||await driver.close()===true;
   const ok=await closed!==false&&released;
   if(!ok)uncertain=true;
   return !uncertain;
  })().catch(()=>{uncertain=true;return false}).finally(()=>{closing=undefined});
  return closing;
 }
 return {
  automatic:d.automatic,maxAccess:d.maxAccess,backgroundPolicy:d.backgroundPolicy,
  grant(id,access,foreground){
   if(lease||closing||uncertain||!d.grant(id,access,foreground))return false;
   lease={access,life:new AbortController()};return true;
  },
  receipt:(...args)=>d.receipt(...args),call:(...args)=>d.call(...args),stop
 };
}
