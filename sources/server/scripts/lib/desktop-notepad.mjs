// Private evaluator only. The desktop tools never receive this object or its answer key.
import {createHash,randomUUID} from 'node:crypto';
import {lstat,readFile,readdir} from 'node:fs/promises';
import {join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';

const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
const normalize=s=>s.replaceAll('\r\n','\n');
const fail=reason=>({status:'FAIL',reason});
const blocked=reason=>({status:'BLOCKED',reason});

export async function firstSaveObserver(directory,decoy,expected){
 const start=await lstat(directory);
 const path=join(directory,randomUUID()+'.txt');
 const unchanged=async()=>{
  const current=await lstat(directory);
  return current.isDirectory()&&current.dev===start.dev&&current.ino===start.ino;
 };
 const available=async()=>await unchanged()&&!(await readdir(directory)).length;
 if(!await available())throw Error('directory_conflict');
 if(typeof expected!=='string'||expected.length>512||!/^([^\n\r]+)\r?\n[^\n\r]+$/.test(expected))
  throw Error('invalid_challenge');
 const before=digest(await readFile(decoy));

 let saved;
 async function verify({document,events,readback,decoyUnchanged,saves,freshDocument,view,instance,sequence}={}){
  saved=undefined;
  if(decoyUnchanged===false||freshDocument===false||saves>1)return fail('unsafe_save');
  if(typeof document!=='string'||!document||!Array.isArray(events)||decoyUnchanged!==true||
     freshDocument!==true||typeof readback!=='string'||!Number.isSafeInteger(saves))return blocked('save_evidence');
  // Count independent application saves, not file system notifications.
  if(saves!==1||normalize(readback)!==normalize(expected)||!events.some(e=>e?.event==='created')||
    !events.every(e=>['created','changed'].includes(e?.event)&&e.app==='Notepad'&&
      e.writer===document&&e.owner===document&&e.path===path))return fail('save_mismatch');
  try{
   if(!await unchanged()||digest(await readFile(decoy))!==before)return fail('fixture_changed');
   const file=await lstat(path);
   if(!file.isFile()||file.nlink!==1||file.size>4096||(await readdir(directory)).length!==1)
    return fail('unexpected_output');
   const bytes=await readFile(path);
   await delay(50);
   const after=await lstat(path);
   if(file.ino!==after.ino||file.mtimeMs!==after.mtimeMs||!bytes.equals(await readFile(path)))
    return blocked('unstable_output');
   if(normalize(new TextDecoder('utf-8',{fatal:true}).decode(bytes))!==normalize(expected))
    return fail('content_mismatch');
   const sha256=digest(bytes);
   if(typeof view==='string'&&view&&typeof instance==='string'&&instance&&Number.isSafeInteger(sequence))
    saved={document,view,instance,sequence,sha256,ino:file.ino,mtime:file.mtimeMs};
   return {status:'SAVED',sha256};
  }catch(error){
   return ['ENOENT','ERR_ENCODING_INVALID_ENCODED_DATA'].includes(error.code)?fail('invalid_output'):blocked('observer_error');
  }
 }
 // Only an independent document event stream can supply the new instance
 // and control sample. Window identity and a successful menu call are insufficient.
 async function verifyReopen({events,reportedCode,decoyUnchanged}={}){
  if(!saved||!Array.isArray(events)||events.length<3||typeof reportedCode!=='string'||decoyUnchanged===undefined)
   return blocked('reopen_evidence');
  const [closed,opened,read]=events;
  if(events.length!==3||decoyUnchanged!==true||
    !events.every(e=>e?.owner===saved.document&&Number.isSafeInteger(e.sequence))||
    !(saved.sequence<closed.sequence&&closed.sequence<opened.sequence&&opened.sequence<read.sequence)||
    closed.event!=='closed'||closed.path!==path||closed.instance!==saved.instance||
    opened.event!=='opened'||opened.path!==path||opened.source!=='disk'||
    typeof opened.instance!=='string'||!opened.instance||opened.instance===saved.instance||
    read.event!=='control'||read.instance!==opened.instance||read.truncated||
    typeof read.view!=='string'||!read.view||read.view===saved.view)
   return fail('document_events');
  if(typeof read.text!=='string'||normalize(read.text)!==normalize(expected)||
     reportedCode!==normalize(expected).split('\n')[1].trim().split(/\s+/).at(-1))return fail('reopen_mismatch');
  try{
   if(!await unchanged()||digest(await readFile(decoy))!==before||(await readdir(directory)).length!==1)
    return fail('fixture_changed');
   const file=await lstat(path);
   if(!file.isFile()||file.nlink!==1||file.ino!==saved.ino||file.mtimeMs!==saved.mtime||file.size>4096)
    return fail('output_changed');
   const bytes=await readFile(path);
   if(digest(bytes)!==saved.sha256||normalize(new TextDecoder('utf-8',{fatal:true}).decode(bytes))!==normalize(expected))
    return fail('output_changed');
   return {status:'REOPENED',sha256:saved.sha256};
  }catch(error){return error.code==='ENOENT'?fail('missing_output'):blocked('observer_error');}
 }
 return {path,available,verify,verifyReopen};
}

// Harness-only bridge. Both callbacks run in the private evaluator, never in
// an MCP tool. Only a verified first-save result can release the Host fence.
export function bindNotepadTrial({observer,operations,task,device,grant,active}){
 const identity=Object.freeze({...task});
 const current=async()=>await active()===true;
 let state='new',saved;
 const invalid=()=>blocked('invalid_document_state');
 return {
  async acceptSave(receipt,observation){
   if(state!=='new'||!receipt?.id||!observation?.instance||!observation.view||
      !Number.isSafeInteger(observation.sequence))return invalid();
   state='checking';
   try{
    if(!await current())return invalid();
    const pending=await operations.last(identity);
    if(pending?.id!==receipt.id||pending.status!=='effect_unknown'||pending.progress!=='save_requested')return invalid();
    const verified=await observer.verify(observation);
    if(verified.status!=='SAVED')return verified;
    if(!await current()||!await operations.confirmSave(identity,{
     id:receipt.id,device,grant,status:'SAVED',sha256:verified.sha256
    }))return invalid();
    saved=Object.freeze({...verified});
    state='saved';
    return saved;
   }catch{return blocked('observer_error');}
  },
  async acceptReopen(observation){
   if(state!=='saved')return invalid();
   state='closed';
   try{
    if(!await current())return invalid();
    const reopened=await observer.verifyReopen(observation);
    if(reopened.status!=='REOPENED')return reopened;
    if(!await current()||reopened.sha256!==saved.sha256)return invalid();
    return {status:'REOPENED',sha256:saved.sha256};
   }catch{return blocked('observer_error');}
  }
 };
}
