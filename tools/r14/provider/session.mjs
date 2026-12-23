// R14 Windows branch of the portable Provider. Device-side Work owns the
// dispatch fence and the file witness. Trusted operations are never MCP tools.
import {createHash} from 'node:crypto';
import {mkdir,readFile,unlink,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
const refused=reason=>({status:'refused',reason,result:{status:'refused',reason,dispatch:'not_sent',canReplay:false}});
const unknown=()=>({status:'effect_unknown',reason:'receipt_unavailable',
 result:{status:'effect_unknown',dispatch:'unknown',canReplay:false}});
const code=(error,fallback='desktop_unavailable')=>/^[a-z][a-z_0-9]{1,63}$/.test(error?.message)?error.message:fallback;
const fields={
 'desktop.status':[],
 'desktop.inspect':['window','requestControl','image','region','query','offset'],
 'desktop.run':['base','steps']
};
const identity=b=>JSON.stringify([b.scope,b.task,b.generation,b.turn,b.engine,b.runtimeId,
 b.target.purpose,b.target.alias,b.target.revision]);
const validId=id=>typeof id==='string'&&id.trim()!==''&&id.length<=256;
const hash=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
// Reserve a delivery before entering the transport. Lost replies keep the
// device fenced across turns. A summary never contains transport arguments.
function hostHistory(root,{scope,task,generation,target}){
 const dir=join(root,'cua-receipts',hash([scope,target.purpose,target.revision]));
 const pending=join(dir,'pending'),latest=join(dir,hash([scope,task])+'.latest');
 const key=(id,kind='run')=>hash([task,generation,id,kind]);
 const read=path=>readFile(path,'utf8').catch(e=>{if(e.code!=='ENOENT')throw e});
 const append=(path,data)=>writeFile(path,data,{mode:0o600,flag:'wx',flush:true});
 async function lookup(id){
  try{
   const {id:original,status,progress,dispatch}=JSON.parse(await read(join(dir,key(id))));
   const reopened=progress==='waiting_reopen'&&await read(join(dir,key(id)+'.reopened'))==='verified';
   return envelope({id:original,status,progress:reopened?'reopened':progress,dispatch});
  }catch{return unknown()}
 }
 async function write(id,args,send,kind='run'){
  const token=key(id,kind),file=join(dir,token),digest=hash(args);
  try{
   await mkdir(dir,{recursive:true,mode:0o700});
   await append(pending,token);
  }catch(e){return e.code==='EEXIST'?unknown():refused('receipt_unavailable')}
  try{
   const prior=await read(file+'.intent');
   if(prior){
    const reply=prior===digest&&kind==='run'?await lookup(id):refused('operation_conflict');
    await unlink(pending);
    return reply;
   }
   await append(file+'.intent',digest);
   await writeFile(latest,token,{mode:0o600,flush:true});
   const reply=await send();
   const {id:original,status,progress,dispatch}=reply.result;
   await append(file,JSON.stringify({id:original??id,status,progress,dispatch}));
   if(dispatch==='not_sent'||dispatch==='sent'&&['verified','delivered'].includes(status))await unlink(pending);
   return reply;
  }catch{return unknown()}
 }
 async function current(id){
  try{return await read(latest)===key(id)&&await read(pending)===undefined}catch{return false}
 }
 const reopened=id=>append(join(dir,key(id)+'.reopened'),'verified');
 return {lookup,write,current,reopened};
}
function envelope(raw){
 const {image,_target,spec,...result}=raw;
 const status=['observed','delivered','verified'].includes(result.status)?'ok':result.status;
 return {status,reason:result.reason,result:{...result,canReplay:false},...(image?{image}:{})};
}
function hints(result,mode,last){
 const hint=(route,reason,actions=[])=>({route,reason,actions,canReplay:false});
 if(last?.status==='effect_unknown')return hint('blocked','resolve_previous_outcome');
 if(mode==='view')return hint('observe','view_only',['inspect']);
 if(result.access!=='control')return hint('control','inspect_selected_id_with_request_control',['inspect']);
 const actions=['set','invoke','select'].filter(name=>result.controls?.some(c=>c.enabled&&c.actions?.includes(name)));
 if(actions.length)return hint('background','semantic_control',actions);
 if(mode==='background')return hint('blocked','background_unavailable');
 return result.commands?.length?hint('foreground','use_observed_commands',result.commands):
  hint('observe','inspect_again',['inspect']);
}

export async function openWindows({binding,grant,options={},work,onClose,connect}){
 const {mode,grantId,documentExecutable}=grant;
 if(documentExecutable!=null&&(typeof documentExecutable!=='string'||
    !/^[a-z]:[\\/][^:*?"<>|\x00-\x1f]+\.exe$/i.test(documentExecutable)||
    documentExecutable.slice(3).split(/[\\/]/).some(part=>!part||/[. ]$/.test(part))))
  throw Error('invalid_document_executable');
 const snapshot=Object.freeze({...binding,target:Object.freeze({...binding.target})});
 const {scope,task,generation,target:{purpose,revision},signal}=snapshot;
 if(!scope||!task||!generation||purpose!=='testing'||!revision||!(signal instanceof AbortSignal)||
    !['control','view','background'].includes(mode)||(grant.platform??'windows')!=='windows')
  throw Error('invalid_binding');
 const signature=identity(snapshot),lifetime=new AbortController();
 const history=options.root&&hostHistory(options.root,snapshot);
 let seat,client,connecting,status,busy=false,closing,last;
 async function authorized(){
  try{
   return !signal.aborted&&signal===binding.signal&&identity(binding)===signature&&
    grant.mode===mode&&grant.grantId===grantId&&grant.documentExecutable===documentExecutable&&await binding.current()===true&&
    await grant.current()===true&&!signal.aborted&&identity(binding)===signature;
  }catch{return false}
 }
 // A seat calls its binding.current internally, so it must get the authorization
 // check alone, never the check that probes the seat itself.
 const valid=async()=>!closing&&await authorized()&&!closing;
 async function displayValid(){
  try{return (!seat?.current||await seat.current()===true)&&await valid()}
  catch{return false}
 }
 async function start(){
  const abort=lifetime.signal;
  if(grant.prepareDisplay){
   seat=await grant.prepareDisplay({...snapshot,current:authorized},abort);
   if(seat?.ready!==true||typeof seat.release!=='function')
    throw Error(code({message:seat?.reason},'display_unavailable'));
  }
  if(!await displayValid())throw Error('desktop_session_changed');
  client=await connect({grant,signal:abort,valid,authorized,assets:options.assets??process.env.COFFEE_DESKTOP_ASSETS});
  if(!await valid())throw Error('binding_changed');
  const hello=await client.request('open',{mode,binding:{scope,task,generation,target:{purpose,revision}},
   ...(mode==='control'&&documentExecutable?{documentExecutable}:{})},abort);
  if(hello?.platform!=='windows'||hello.assistantVersion!=='0.9.2'||hello.driverVersion!=='0.84.1'||hello.executor!=='cua')
   throw Error('driver_version_mismatch');
  status={platform:'windows',assistantVersion:hello.assistantVersion,driverVersion:hello.driverVersion,executor:'cua'};
 }
 async function target(id){
  const spec=await grant.saveTarget?.(binding,id);
  if(!spec||typeof spec.path!=='string'||!spec.path)return;
  const {path,sha256,expectedText}=spec;
  return {path,...(sha256!==undefined?{sha256}:{}),...(expectedText!==undefined?{expectedText}:{})};
 }
 async function perform({name,operationId,arguments:args={},signal:requestSignal}){
  if(!Object.hasOwn(fields,name))return refused('unsupported_tool');
  if(!args||typeof args!=='object'||Array.isArray(args)||Object.keys(args).some(key=>!fields[name].includes(key)))
   return refused('invalid_arguments');
  const a=structuredClone(args);
  const live=async()=>!requestSignal?.aborted&&await valid()&&!requestSignal?.aborted;
  if(!await live())return refused('binding_changed');
  if(name==='desktop.status')return {status:'ok',result:{status:'observed',state:status?'connected':'unverified',
    ...status,access:mode,lastOperation:last}};
  const write=name==='desktop.run';
  if(!write&&(typeof a.window!=='string'||!a.window.trim()))return refused('window_required');
  if(a.requestControl!==undefined&&typeof a.requestControl!=='boolean')return refused('invalid_arguments');
  if(mode==='view'&&(write||a.requestControl))return refused('view_only');
  if(!status&&(write||a.requestControl))return refused('inspect_first');
  if(write&&last?.status==='effect_unknown')return refused('pending_receipt');
  if(write&&(!validId(operationId)||!Array.isArray(a.steps)||!a.steps.length))return refused('invalid_arguments');
  if(write&&mode==='background'&&a.steps.some(s=>!['set','invoke','select','wait','check'].includes(s?.op)))
   return refused('background_only');
  if(!status){
   try{await (connecting??=start())}
   catch(e){await close().catch(()=>{});return refused(code(e))}
  }
  if(write){
   a.operationId=operationId;
   const first=a.steps[0];
   const chord=first?.op==='keys'?first.keys?.[0]:first?.op==='key'?first.key:undefined;
   if(/^ctrl\+s$/i.test(chord??'')){
    a.spec=await target(operationId);
    if(!a.spec)return refused('file_target_required');
   }
  }
  if(!await displayValid()){
   abort();
   return refused('desktop_session_changed');
  }
  if(!await live())return refused('binding_changed');
  const send=async()=>{
   if(!await live())return refused('binding_changed');
   try{
    const raw=await client.request(write?'run':'inspect',a,requestSignal);
    if(!await live())return write?unknown():refused('binding_changed');
    const reply=envelope(raw);
    if(!write&&raw.status==='observed')reply.result.guidance=hints(raw,mode,last);
    return reply;
   }catch(e){return write?unknown():refused(code(e))}
  };
  return write&&history?history.write(operationId,a,send):send();
 }
 async function sample(){
  const summary=await client.request('resources',{});
  if(summary.reminder&&options.onReminder&&await authorized()){
   try{await options.onReminder(binding,summary.reminder)}catch{summary.notificationFailed=true}
  }
  return summary;
 }
 async function host(name,id,{openedPath,ref}={}){
  const verify=name==='verifyReopenedText';
  const fail=reason=>verify?false:refused(reason);
  if(busy)return fail('desktop_busy');
  if(name!=='resources'&&!validId(id))return fail('invalid_operation_id');
  if(!status&&name==='receipt'&&history){
   if(!await valid())return fail('binding_changed');
   const summary=await history.lookup(id);
   return await valid()?summary:fail('binding_changed');
  }
  if(!status)return fail('inspect_first');
  if(name==='reopen'&&mode!=='control')return fail('foreground_required');
  if(name==='reopen'&&last?.status==='effect_unknown')return fail('pending_receipt');
  busy=true;
  try{
   if(!await valid())return fail('binding_changed');
   if(name==='resources'){
    const summary=await sample();
    return await valid()?summary:fail('binding_changed');
   }
   const args={id};
   if(name!=='receipt'){
    args.spec=await target(id);
    if(!args.spec||!await displayValid())return fail('file_target_required');
    if(verify){
     if(!ref||typeof args.spec.expectedText!=='string'||args.spec.path!==openedPath)return false;
     args.ref=ref;
    }
   }
   if(name==='reopen'&&history)return await history.write(id,args,async()=>{
    if(!await valid())return refused('binding_changed');
    const raw=await client.request(name,args);
    return await valid()?envelope(raw):unknown();
   },'reopen');
   const raw=await client.request(name,args);
   if(!await valid())return name==='reopen'?unknown():fail('binding_changed');
   if(verify){
    const confirmed=raw===true||raw?.verified===true;
    if(confirmed&&history)await history.reopened(id);
    return confirmed;
   }
   if(name==='receipt'&&last?.id===id&&raw?.operationId===id&&
      (raw.dispatch==='not_sent'||raw.status==='verified'&&raw.dispatch==='sent'))
    last={id,status:raw.status,progress:raw.progress};
   return envelope(raw);
  }catch{return verify?false:name==='resources'?refused('probe_unavailable'):unknown()}
  finally{busy=false}
 }
 const abort=()=>{void close().catch(()=>{})};
 function close(){
  return closing??=Promise.resolve().then(async()=>{
   signal.removeEventListener('abort',abort);
   const receipt={confirmed:!client,lastOperation:last};
   try{
    if(!client)lifetime.abort();
    if(status&&!busy&&!signal.aborted&&options.onReminder&&await authorized())
     await sample().catch(()=>{receipt.reportUnavailable=true});
    const stop=async()=>{
     try{return (await client.request('close',{}))?.confirmed===true}catch{return false}
    };
    const early=client&&!status?stop():null;
    await connecting?.catch(()=>{});
    if(client)receipt.confirmed=await (early??stop());
   }finally{
    lifetime.abort();
    try{client?.destroy()}catch{receipt.confirmed=false}
    if(seat?.ready){
     try{receipt.displayReturned=await seat.release()===true}catch{receipt.displayReturned=false}
    }else if(seat?.reason==='display_return_unconfirmed')receipt.displayReturned=false;
    if(!receipt.confirmed||receipt.displayReturned===false){
     try{
      const logged=await work.record({name:'desktop.close'},{status:'error',phase:'cleanup',
       reason:!receipt.confirmed?'stop_unknown':'display_return_unconfirmed'});
      if(logged)receipt.eventId=logged.eventId;
     }catch{receipt.reportUnavailable=true}
    }
    try{onClose?.(session);grant.stopped?.()}finally{await options.onStop?.(binding,receipt)}
   }
  });
 }
 const session={
  async invoke(req){
   if(busy)return refused('desktop_busy');
   if(closing)return refused('binding_changed');
   busy=true;
   try{
    let reply;
    try{reply=await perform(req)}catch(e){reply=refused(code(e))}
    if(req.name==='desktop.run'&&last?.status!=='effect_unknown')
     last={id:req.operationId,status:reply.result.status,progress:reply.result.progress};
    try{
     const logged=await work.record({name:req.name,operationId:req.operationId},reply);
     if(logged)reply.result.eventId=logged.eventId;
    }catch{reply.result.reportUnavailable=true}
    return reply;
   }finally{busy=false}
  },
  close,
  receipt:id=>host('receipt',id),
  async resumeReceipt(id){
   const last=history&&validId(id)&&await valid()?await history.lookup(id):unknown();
   const ready=!busy&&last.status==='ok'&&last.result.status==='verified'&&last.result.dispatch==='sent'&&
    await history.current(id);
   if(!await valid())return {last:refused('binding_changed'),next:'verify_only'};
   return {last,next:ready?'inspect':'verify_only'};
  },
  reopen:id=>host('reopen',id),
  verifyReopenedText:(id,args)=>host('verifyReopenedText',id,args),
  confirmReopen:async()=>false,
  checkResources:()=>host('resources')
 };
 if(!await valid())throw Error('binding_changed');
 signal.addEventListener('abort',abort,{once:true});
 if(signal.aborted)abort();
 return session;
}
