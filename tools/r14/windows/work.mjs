import {createHash} from 'node:crypto';
import {lstat,mkdir,open,readFile,unlink,writeFile} from 'node:fs/promises';
import {isAbsolute,join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';

const hash=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const validId=id=>typeof id==='string'&&id.trim()!==''&&id.length<=256;
const refuse=reason=>({status:'refused',dispatch:'not_sent',reason,canReplay:false});
const unknown=()=>({status:'effect_unknown',dispatch:'unknown',reason:'receipt_unavailable',canReplay:false});
const processKey=t=>hash([t.pid,t.birth]);
const windowKey=t=>hash([t.pid,t.birth,t.window_id]);
// Never match captions by prefix. The selected tab is sampled after saving
// because the application may remove an unsaved marker from its caption.
const documentKey=t=>t?.document?hash([t.index,t.document]):undefined;
const lf=s=>s.replaceAll('\r\n','\n');
const append=(file,value)=>writeFile(file,JSON.stringify(value),{flag:'wx',flush:true,mode:0o600});
const read=file=>readFile(file,'utf8').then(JSON.parse,e=>{if(e.code!=='ENOENT')throw e});
const unchanged=(a,b)=>['dev','ino','size','mtimeNs','ctimeNs'].every(k=>a[k]===b[k]);

// R12 text compatibility, sampled locally from a fresh file handle. No path,
// native identifiers, user text or images are written to the operation log.
async function sample(path){
 let file,first;
 try{
  first=await lstat(path,{bigint:true});
  if(!first.isFile())throw Error('invalid_document');
  file=await open(path,'r');
  if(!unchanged(first,await file.stat({bigint:true})))throw Error('document_changed');
  const digest=createHash('sha256'),chunk=Buffer.allocUnsafe(128*1024);
  let bytes=0;
  for(;;){
   const {bytesRead}=await file.read(chunk,0,chunk.length,null);
   if(!bytesRead)break;
   bytes+=bytesRead;
   if(bytes>first.size)throw Error('document_changed');
   digest.update(chunk.subarray(0,bytesRead));
  }
  if(BigInt(bytes)!==first.size||!unchanged(first,await file.stat({bigint:true}))||
     !unchanged(first,await lstat(path,{bigint:true})))throw Error('document_changed');
  return {sha256:digest.digest('hex'),bytes};
 }catch(e){
  if(!first&&e.code==='ENOENT')return null;
  throw e;
 }finally{await file?.close()}
}

async function verifyDisk(spec,before){
 let disk;
 for(const wait of [0,120,300,600]){
  if(wait)await delay(wait);
  disk=await sample(spec.path).catch(()=>null);
  if(disk&&disk.sha256!==before?.sha256)break;
 }
 if(!disk||disk.sha256===before?.sha256||spec.sha256&&disk.sha256!==spec.sha256)return;
 if(spec.expectedText===undefined)return {...disk,state:'disk_verified'};
 const text=lf(spec.expectedText);
 for(const value of new Set([text,text.replaceAll('\n','\r\n')])){
  const utf16=Buffer.from('\ufeff'+value,'utf16le');
  for(const [encoding,bytes] of [['utf8',Buffer.from(value)],['utf8-bom',Buffer.from('\ufeff'+value)],
   ['utf16le-bom',utf16],['utf16be-bom',Buffer.from(utf16).swap16()]]){
   if(createHash('sha256').update(bytes).digest('hex')===disk.sha256)return {...disk,state:'disk_verified',encoding};
  }
 }
}

export async function createWork({root,binding,desktop,current,saveTarget,openDocument,mode}){
 const {scope,task,generation,target}=binding;
 if(!scope||!task||generation==null||!target?.revision||!target.purpose||
    !['control','background','view'].includes(mode))throw Error('invalid_binding');
 const device=join(root,'windows-intents',hash([scope,target.purpose,target.revision]));
 const dir=join(device,hash([task,generation]));
 await mkdir(dir,{recursive:true,mode:0o700});
 const operation=id=>join(dir,hash(['operation',id]));
 const pending=join(device,'pending');
 let seen,busy=false;
 const valid=async()=>{try{return await current()===true}catch{return false}};
 const document=async id=>{
  const spec=await saveTarget?.(id);
  if(!spec||typeof spec.path!=='string'||!isAbsolute(spec.path)||
    typeof spec.expectedText!=='string'&&!/^[0-9a-f]{64}$/.test(spec.sha256??''))return;
  return {path:spec.path,expectedText:spec.expectedText,sha256:spec.sha256};
 };
 async function inspect(args){
  if(busy)return refuse('busy');
  busy=true;
  seen=undefined;
  try{
   if(!await valid())return refuse('binding_changed');
   const {_target,...reply}=await desktop.inspect(args);
   if(!await valid())return refuse('binding_changed');
   if(reply.status==='observed'&&_target?.pid&&_target.birth&&_target.window_id)
    seen=structuredClone({access:reply.access,view:reply.view,controls:reply.controls,target:_target});
   return reply;
  }finally{busy=false}
 }
 async function receipt(id){
  if(!validId(id)||!await valid())return refuse('invalid_receipt');
  const key=operation(id);
  const stored=await read(key+'.result');
  if(!stored)return unknown();
  if(stored.progress==='waiting_reopen'&&await read(key+'.verified'))stored.progress='reopened';
  return {...stored,operationId:id,canReplay:false};
 }

 // The device-wide fence is opened exclusively before entering Cua. A crash,
 // transport loss or uncertain effect leaves it in place across reconnection.
 async function exclusive(key,dispatch){
  try{await append(pending,hash(key))}
  catch(e){return e.code==='EEXIST'?refuse('pending_receipt'):refuse('receipt_unavailable')}
  try{
   const result=await dispatch();
   if(result.dispatch==='not_sent'||result.dispatch==='sent'&&['verified','delivered'].includes(result.status))
    await unlink(pending);
   return result;
  }catch{return unknown()}
 }
 async function run({operationId:id,base,steps}){
  if(busy)return refuse('busy');
  if(!validId(id))return refuse('invalid_operation_id');
  if(mode==='view')return refuse('view_only');
  busy=true;
  try{
   if(!await valid())return refuse('binding_changed');
   const key=operation(id),args=structuredClone({base,steps}),digest=hash(args);
   const prior=await read(key+'.intent');
   if(prior)return prior!==digest?refuse('operation_conflict'):receipt(id);
   const observation=seen;
   if(!observation||observation.access!=='control'||observation.view!==base)return refuse('inspect_first');
   const first=args.steps?.[0];
   const chord=first?.op==='keys'?first.keys?.[0]:first?.op==='key'?first.key:undefined;
   const save=/^ctrl\+s$/i.test(chord??'');
   const spec=save?await document(id):undefined;
   if(save&&!spec)return refuse('file_target_required');
   const subject=windowKey(observation.target),marker=join(dir,subject+'.last');
   return await exclusive(key,async()=>{
    let before;
    if(spec)try{before=await sample(spec.path)}catch{return refuse('file_unavailable')}
    if(!await valid())return refuse('binding_changed');
    await append(key+'.intent',digest);
    seen=undefined;
    const raw=await desktop.run(args);
    const {status,dispatch,effect,reason,executor}=raw;
    await append(key+'.driver',{status,dispatch,effect,reason,executor});
    if(!await valid())return unknown();
    let result={...raw,operationId:id,canReplay:false};
    if(spec&&dispatch==='sent'&&['verified','delivered','effect_unknown'].includes(status)){
     const file=await verifyDisk(spec,before);
     if(file&&await valid()){
      const target=observation.target;
      let selected=target;
      if(target.document&&desktop.savedSelection){
       selected=await desktop.savedSelection(target).catch(()=>null);
       if(!selected)selected=target;
      }
      const proof={subject,process:processKey(target),path:hash(spec.path),sha256:file.sha256,
       document:documentKey(selected)};
      await append(key+'.save',proof);
      await writeFile(marker,JSON.stringify({save:hash(['operation',id]),document:proof.document}),
       {flush:true,mode:0o600});
      result={...result,status:'verified',effect:'disk_verified',progress:'waiting_reopen',fileEvidence:file};
      delete result.reason;
     }else result={...result,status:'effect_unknown',reason:'save_unconfirmed',progress:'verify_only'};
    }
    if(dispatch==='sent'&&status==='verified'&&['window_closed','document_closed'].includes(effect)){
     const last=await read(marker);
     const match=last?.document&&last.document===documentKey(observation.target);
     if(/^[a-f0-9]{64}$/.test(last?.save??'')&&(match||!last.document&&effect==='window_closed')){
      await append(join(dir,last.save+'.closed'),subject);
      await unlink(marker);
     }
    }
    await append(key+'.result',{status:result.status,dispatch:result.dispatch,effect:result.effect,
      reason:result.reason,executor,progress:result.progress,fileEvidence:result.fileEvidence});
    return result;
   });
  }catch{return refuse('receipt_unavailable')}
  finally{busy=false}
 }
 async function saved(id){
  const key=operation(id);
  const proof=await read(key+'.save');
  if(!proof||await read(key+'.closed')!==proof.subject||(await receipt(id)).progress!=='waiting_reopen')return;
  const spec=await document(id);
  if(!spec||hash(spec.path)!==proof.path||(await verifyDisk(spec))?.sha256!==proof.sha256)return;
  return {spec,proof};
 }
 async function reopen(id){
  if(mode!=='control'||!openDocument||!validId(id))return refuse('reopen_unavailable');
  if(busy)return refuse('busy');
  busy=true;
  try{
   const key=operation(id);
   return await exclusive(key,async()=>{
    if(await read(key+'.launch'))return refuse('already_requested');
    const verified=await saved(id);
    if(!verified||!await valid())return refuse('reopen_unavailable');
    await append(key+'.launch',true);
    seen=undefined;
    const instance=await openDocument(verified.spec.path);
    if(!instance?.pid||!instance.birth||!await valid()||processKey(instance)===verified.proof.process)return unknown();
    await append(key+'.opened',processKey(instance));
    return {status:'delivered',dispatch:'sent',effect:'launch_requested',operationId:id,canReplay:false};
   });
  }finally{busy=false}
 }
 async function verifyReopenedText(id,{ref}={}){
  if(busy||!seen||!ref||!validId(id))return false;
  busy=true;
  try{
   const key=operation(id);
   if(await read(key+'.opened')!==processKey(seen.target))return false;
   const verified=await saved(id);
   if(!verified||typeof verified.spec.expectedText!=='string'||windowKey(seen.target)===verified.proof.subject)return false;
   const matches=seen.controls.filter(c=>c.id===ref);
   if(matches.length!==1||matches[0].valueTruncated!==false||typeof matches[0].value!=='string'||
     lf(matches[0].value)!==lf(verified.spec.expectedText)||!await valid())return false;
   await append(key+'.verified',true);
   return true;
  }catch{return false}
  finally{busy=false}
 }
 return {inspect,run,receipt,reopen,verifyReopenedText};
}
