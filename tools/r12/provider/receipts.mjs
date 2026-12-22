import {createHash} from 'node:crypto';
import {mkdir,writeFile,readFile,rename} from 'node:fs/promises';
import {join} from 'node:path';

const hash=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
export const refused=reason=>({status:'refused',reason,result:{status:'refused',reason,dispatch:'not_sent'}});
export const unknown=()=>({status:'effect_unknown',reason:'receipt_unavailable',
  result:{status:'effect_unknown',canReplay:false,dispatch:'unknown'}});

const validId=id=>typeof id==='string'&&id.trim()&&id.length<=256;
const receiptPath=(root,binding,id)=>join(root,'provider-receipts',hash([binding.scope,binding.task,id]));
const owner=b=>hash([b.generation,b.target.purpose,b.target.revision]);
const checkpoint=(root,binding)=>join(root,'provider-receipts',hash([binding.scope,binding.task])+'.latest');

export async function currentCheckpoint(root,binding,id){
  if(!validId(id))return false;
  return await readFile(checkpoint(root,binding),'utf8')
    .then(key=>key===hash([owner(binding),id]),()=>false);
}

// Host recovery is strictly read-only. A missing record cannot prove that an
// input was never sent. No call to the remote machine is needed here.
export async function lookup(root,binding,id){
  if(!validId(id))return refused('invalid_operation_id');
  try{
    const prior=JSON.parse(await readFile(receiptPath(root,binding,id),'utf8'));
    if(prior.owner!==owner(binding))return unknown();
    const {status,reason,result}=prior.reply;
    const reopened=prior.fileProof&&await readFile(receiptPath(root,binding,id)+'.reopened','utf8')
      .then(data=>data===prior.fileProof,()=>false);
    return {status,reason,result:{...result,...(reopened?{progress:'reopened'}:{}),canReplay:false}};
  }catch{return unknown();}
}

// Only a keyed summary is persisted. Never store an image, control value,
// native pointer or arguments. Keep uncertain work across process restarts.
export async function once(root,binding,req,send){
  const {operationId}=req;
  if(!validId(operationId))return refused('invalid_operation_id');
  const dir=join(root,'provider-receipts');
  const file=receiptPath(root,binding,operationId);
  const digest=hash([binding.generation,binding.target.purpose,binding.target.revision,req.arguments]);
  const write=(name,reply,fileProof)=>writeFile(name,JSON.stringify({owner:owner(binding),digest,reply,fileProof}),{flag:'wx',mode:0o600,flush:true});
  try{
    await mkdir(dir,{recursive:true,mode:0o700});
    await write(file,unknown());
  }catch(e){
    if(e.code!=='EEXIST')return refused('receipt_unavailable');
    try{
      const prior=JSON.parse(await readFile(file,'utf8'));
      if(prior.digest!==digest)return refused('operation_conflict');
      const {status,reason,result}=prior.reply;
      return {status,reason,result:{...result,replay:true,canReplay:false}};
    }catch{return unknown();}
  }
  try{
    // Persist intent before dispatch. Partial writes or a missing checkpoint
    // cannot make an earlier successful operation eligible for recovery.
    await writeFile(checkpoint(root,binding),hash([owner(binding),operationId]),{mode:0o600,flush:true});
    const reply=await send();
    const {status,reason,result}=reply;
    const {id,dispatch,progress,verifiedThrough}=result;
    const fileProof=status==='ok'&&progress==='waiting_reopen'&&req.savePath&&result.fileEvidence?.state==='disk_verified'?
      hash([owner(binding),operationId,id,req.savePath,result.fileEvidence.sha256]):undefined;
    await write(file+'.new',{status,reason,result:{status:result.status,id,dispatch,progress,verifiedThrough}},fileProof);
    await rename(file+'.new',file);
    if(fileProof&&req.window){
      const marker=windowMarker(root,binding,req.window);
      await writeFile(marker,fileProof,{mode:0o600,flush:true});
      await writeFile(file+'.window',hash(req.window),{flag:'wx',mode:0o600,flush:true});
    }
    return reply;
  }catch{return unknown();}
}

// A Host-only verifier may append independent evidence, never rewrite a dispatch.
// Its path is checked against the save digest and is not written to the journal.
export async function confirmReopen(root,binding,id,proof){
  if(!validId(id)||proof?.closed!==true||proof.reopened!==true||proof.contentMatches!==true)return false;
  const file=receiptPath(root,binding,id);
  const prior=await readFile(file,'utf8').then(JSON.parse,()=>undefined);
  if(!prior?.fileProof||prior.owner!==owner(binding)||prior.fileProof!==
    hash([prior.owner,id,prior.reply.result.id,proof.path,proof.sha256]))return false;
  try{
    await writeFile(file+'.reopened',prior.fileProof,{flag:'wx',mode:0o600,flush:true});
    return true;
  }catch(e){
    if(e.code!=='EEXIST')throw e;
    return await readFile(file+'.reopened','utf8')===prior.fileProof;
  }
}

// A close binds only the latest verified save of this window. No native
// handles or filenames are persisted, and a new generation cannot inherit it.
const windowMarker=(root,binding,window)=>join(root,'provider-receipts',
  hash([owner(binding),binding.scope,binding.task,hash(window)])+'.pending-window');
export async function recordClosure(root,binding,window,result){
  if(!window||result.status!=='verified'||result.dispatch!=='sent'||result.effect!=='window_closed')return;
  const marker=windowMarker(root,binding,window);
  const proof=await readFile(marker,'utf8').catch(()=>undefined);
  if(!proof||!/^[a-f0-9]{64}$/.test(proof))return;
  await writeFile(join(root,'provider-receipts',proof+'.closed'),hash(window),{mode:0o600,flush:true});
}
export async function wasClosed(root,binding,id,window){
  if(!window||!validId(id))return false;
  try{
    const file=receiptPath(root,binding,id);
    const prior=JSON.parse(await readFile(file,'utf8'));
    if(prior.owner!==owner(binding)||!prior.fileProof)return false;
    const before=await readFile(file+'.window','utf8');
    return before!==hash(window)&&await readFile(join(root,'provider-receipts',prior.fileProof+'.closed'),'utf8')===before;
  }catch{return false;}
}

export async function verifyReopenedText(root,binding,id,spec,observation,ref,disk){
  if(!spec?.path||typeof spec.expectedText!=='string'||disk?.state!=='disk_verified'||
      observation?.status!=='observed'||!Array.isArray(observation.controls)||!ref||
      !await wasClosed(root,binding,id,observation.windowId))return false;
  const matches=observation.controls.filter(control=>control.id===ref);
  if(matches.length!==1||matches[0].valueTruncated!==false||typeof matches[0].value!=='string'||
    matches[0].value.replaceAll('\r\n','\n')!==spec.expectedText.replaceAll('\r\n','\n'))return false;
  return confirmReopen(root,binding,id,{path:spec.path,sha256:disk.sha256,closed:true,reopened:true,contentMatches:true});
}
