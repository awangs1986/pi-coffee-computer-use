import {createHash} from 'node:crypto';
import {homedir} from 'node:os';
import {join} from 'node:path';
import {createReports} from './reports.mjs';

// Diagnostic state follows a single trusted task on one target. It does not
// contain a connection, an input method or a control reference.
export function bindDiagnostics({root=join(homedir(),'.computer-use'),binding,context,extensions}){
 const {scope,task,generation,target}=binding;
 const owner={scope:createHash('sha256').update(JSON.stringify([
  scope,generation,target.purpose,target.revision
 ])).digest('hex'),task,target};
 const reports=createReports(root);
 const {onEvent}=extensions;

 async function active(){
  if(binding.signal.aborted||!await binding.current()||binding.signal.aborted)throw Error('binding_changed');
 }
 async function events(filters){
  await active();
  const rows=await reports.list(owner,filters);
  await active();
  return rows;
 }
 async function notify(entry){
  if(entry&&typeof onEvent==='function'){
   try{
    const [event]=await events(entry);
    if(event)await onEvent(context,event);
   }catch{entry.notificationFailed=true}
  }
  return entry;
 }
 async function record(req,reply){
  const logged=await reports.record(owner,req,reply);
  return reply.status==='ok'?logged:notify(logged);
 }
 async function report(input){
  await active();
  const entry=await reports.report(owner,structuredClone(input));
  await active();
  return notify(entry);
 }
 return {work:{record},api:{events,report}};
}
