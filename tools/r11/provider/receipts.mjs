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
    const reply=await send();
    const {status,reason,result}=reply;
    const {id,dispatch,progress,verifiedThrough}=result;
    const fileProof=status==='ok'&&progress==='waiting_reopen'&&req.savePath&&result.fileEvidence?.state==='disk_verified'?
      hash([owner(binding),operationId,id,req.savePath,result.fileEvidence.sha256]):undefined;
    await write(file+'.new',{status,reason,result:{status:result.status,id,dispatch,progress,verifiedThrough}},fileProof);
    await rename(file+'.new',file);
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
