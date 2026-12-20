import {createHash,randomUUID} from 'node:crypto';
import {mkdirSync,writeFileSync,readFileSync,statSync,unlinkSync} from 'node:fs';
import {mkdir,readFile,rename,rm,writeFile,readdir,stat} from 'node:fs/promises';
import {join} from 'node:path';
import type {Identity} from './agents.js';

const hash=(s:string)=>createHash('sha256').update(s).digest('hex');
const lifetime=86400000;
const part=/^[a-f0-9-]{36}$/;
const digest=/^[a-f0-9]{64}$/;
const outcomes=['verified','delivered','effect_unknown','refused','stopped','needs_decision'];
type Result={status:string;verifiedThrough?:unknown};
const progress=['save_dialog','dialog_action','not_sent','save_requested','waiting_reopen'] as const;
type Progress=typeof progress[number];
type Summary={id:string;status:string;verifiedThrough:number;progress?:Progress};
type SaveProof={id:string;device:string;grant:string;status:string;sha256:string};
export type Operation=Summary & {intermediate?:true;generation:string;binding?:string;device:string;grant:string;plan:string;base:string;at:number};
type Task=Pick<Identity,'scope'|'task'|'generation'|'originalGeneration'>;
const needsProof=(row:Operation)=>row.progress==='save_requested'||row.progress==='dialog_action';
const uncertainDelivery=(row:Operation)=>row.status==='delivered'&&!row.intermediate&&row.progress!=='not_sent'&&row.progress!=='save_dialog';
const pending=(row:Operation)=>row.status==='effect_unknown'||needsProof(row)||uncertainDelivery(row);
// Invalid records cannot provide a lookup identity or clear an existing fence.
function decode(data:string):Operation|undefined{
  let row:Operation;
  try{row=JSON.parse(data);}catch{return;}
  if(!row||row.intermediate!==undefined&&row.intermediate!==true||!outcomes.includes(row.status)||row.progress!==undefined&&!progress.includes(row.progress)||
     ![row.id,row.grant,row.device].every(v=>typeof v==='string'&&part.test(v))||
     ![row.plan,row.base].every(v=>typeof v==='string'&&digest.test(v))||
     !Number.isSafeInteger(row.at)||!Number.isInteger(row.verifiedThrough)||row.verifiedThrough<0||row.verifiedThrough>12)return;
  return row;
}
const normalized=(id:string,result:Result):Summary=>({
  id,status:outcomes.includes(result.status)?result.status:'effect_unknown',
  verifiedThrough:typeof result.verifiedThrough==='number'&&Number.isInteger(result.verifiedThrough)&&
    result.verifiedThrough>=0&&result.verifiedThrough<=12?result.verifiedThrough:0,
});

/** One bounded recovery slot for the last batch across generations of a scoped task.
 * Only hashes, routing identifiers and progress are persisted. No action body. */
export class DesktopOperations {
  private readonly root:string;
  private writes=Promise.resolve();
  private sweepAt=0;
  constructor(root:string){this.root=join(root,'operations');}
  // Both providers share the same directory. Persist before sending a control
  // grant. A lost stop leaves only opaque hashes, never a reusable credential.
  private writerPath(kind:'task'|'desktop',value:string){
    return join(this.root,'..','desktop-writers',kind+'-'+hash(value));
  }
  outstanding(kind:'task'|'desktop',value:string){
    try{return !!statSync(this.writerPath(kind,value),{throwIfNoEntry:false});}
    catch{return true;}
  }
  claimWriter(holder:string,desktop:string,grant:string){
    const task=this.writerPath('task',holder);
    const options={flag:'wx',mode:0o600,flush:true};
    try{
      mkdirSync(join(this.root,'..','desktop-writers'),{recursive:true,mode:0o700});
      writeFileSync(task,hash(grant),options);
      try{writeFileSync(this.writerPath('desktop',desktop),hash(grant),options);}
      catch{unlinkSync(task);return false;}
      return true;
    }catch{return false;}
  }
  releaseWriter(holder:string,desktop:string,grant:string){
    try{
      const paths=[this.writerPath('desktop',desktop),this.writerPath('task',holder)];
      if(!paths.every(path=>readFileSync(path,'utf8')===hash(grant)))return false;
      for(const path of paths)unlinkSync(path);
      return true;
    }catch{return false;}
  }
  private path(t:Pick<Task,'scope'|'task'>){return join(this.root,hash(JSON.stringify([t.scope,t.task])));}
  private async read(t:Pick<Task,'scope'|'task'>&Partial<Task>):Promise<Operation|'unresolved'|undefined>{
    const pathFor=(generation:string)=>join(this.root,hash(JSON.stringify([t.scope,t.task,generation])));
    const load=(name:string)=>readFile(name,'utf8').catch(e=>{if(e.code!=='ENOENT')throw e;});
    // Only the Host may supply generation history. Recompute each old key in
    // the current owner scope, never infer ownership from a grant or device.
    const index=join(this.root,'..','legacy-operation-owners',hash(JSON.stringify([t.scope,t.task]))+'.json');
    const [history,current]=await Promise.all([load(index),load(this.path(t))]);
    const generations=new Set(t.generation===undefined?[]:[t.generation]);
    if(t.originalGeneration)generations.add(t.originalGeneration);
    if(history!==undefined){
      let values:unknown;
      try{values=JSON.parse(history);}catch{return 'unresolved';}
      if(!Array.isArray(values)||values.length>4096)return 'unresolved';
      for(const id of values){
        if(typeof id!=='string'||!id||id.length>4096)return 'unresolved';
        generations.add(id);
      }
    }
    let previous:string|undefined,source=t.generation;
    for(const generation of generations){
      const data=await load(pathFor(generation));
      if(data===undefined)continue;
      const old=decode(data);
      if(generation!==t.generation&&old&&!pending(old))continue;
      if(previous!==undefined)return 'unresolved';
      source=generation;previous=data;
    }
    const legacy=source===undefined?undefined:pathFor(source);
    // Upgrade only an exact legacy key. A collision or interrupted migration
    // never erases either record or grants permission to issue another batch.
    if(previous!==undefined&&current!==undefined)return 'unresolved';
    const data=current??previous;
    if(data===undefined)return;
    if(data==='null'){
      if(previous!==undefined&&legacy)await rename(legacy,this.path(t));
      return 'unresolved';
    }
    const row=decode(data);
    if(!row)return 'unresolved';
    if(previous!==undefined&&legacy&&source!==undefined){
      row.generation=hash(source);
      if(uncertainDelivery(row))row.status='effect_unknown';
      await this.replace(this.path(t),row);
      await rm(legacy);
    }
    if(typeof row.generation!=='string'||!digest.test(row.generation))return 'unresolved';
    // Old journals lack intent. An unclassified delivery is not a completion.
    if(uncertainDelivery(row))row.status='effect_unknown';
    if(Date.now()-row.at<lifetime){
      if(t.generation!==undefined&&row.generation===hash(t.generation))return row;
      return pending(row)?'unresolved':undefined;
    }
    if(pending(row)){
      // Keep a one-bit interlock for this task, erase the expired identifiers.
      await this.replace(this.path(t),null);
      return 'unresolved';
    }
  }
  async unresolved(scope:string,task:string){
    return this.serial(async()=>await this.read({scope,task})==='unresolved');
  }
  async last(t:Task,lookup?:(row:Operation)=>Promise<Result|undefined>,
    bound?:{device:string;session:string}|null):Promise<Summary|undefined>{
    const row=await this.serial(()=>this.read(t));
    if(row==='unresolved')return {id:'expired',status:'effect_unknown',verifiedThrough:0};
    if(!row)return;
    if(bound!==undefined&&(!bound||row.device!==bound.device||row.binding!==hash(bound.session)))
      return pending(row)?{id:'unresolved',status:'effect_unknown',verifiedThrough:0}:undefined;
    if(lookup&&row.status==='effect_unknown'){
      const result=await lookup(row);
      if(result&&['verified','refused'].includes(result.status)){
        await this.finish(t,row,result);
        return this.last(t,undefined,bound);
      }
    }
    const summary=normalized(row.id,row);
    if(row.progress)summary.progress=row.progress;
    return summary;
  }
  private save(t:Task,row:Operation){return this.replace(this.path(t),row);}
  private async replace(name:string,row:Operation|null){
    const temp=name+'.'+randomUUID();
    try{
      await writeFile(temp,JSON.stringify(row),{flag:'wx',mode:0o600,flush:true});
      await rename(temp,name);
    }finally{await rm(temp,{force:true});}
  }
  private serial<T>(fn:()=>Promise<T>){
    const next=this.writes.then(fn);
    this.writes=next.then(()=>{},()=>{});
    return next;
  }
  private async space(t:Task){
    await mkdir(this.root,{recursive:true,mode:0o700});
    const now=Date.now();
    const entries=(await readdir(this.root)).filter(n=>digest.test(n));
    let size=entries.length;
    if(now>=this.sweepAt||size>=4096){
      for(const n of entries){
        const path=join(this.root,n);
        if(now-(await stat(path)).mtimeMs>=lifetime){
          const row=decode(await readFile(path,'utf8'));
          if(!row)continue;
          if(pending(row)){await this.replace(path,null);continue;}
          await rm(path,{force:true});size--;
        }
      }
      this.sweepAt=now+3600000;
    }
    if(size>=4096&&!entries.some(n=>join(this.root,n)===this.path(t)))throw Error('Desktop receipt capacity reached');
  }
  async reserve(t:Task,device:string,grant:string,view:string|undefined,args:Record<string,unknown>,session?:string,dialogSave=false,navigation=false){
    return this.serial(async()=>{
      if(typeof args.base!=='string'||!args.base||args.base.length>128)return {reason:'inspect_first'} as const;
      const base=hash(args.base),plan=hash(JSON.stringify(args));
      const old=await this.read(t);
      if(old==='unresolved')return {reason:'effect_unknown'} as const;
      if(old?.base===base){
        if(old.device!==device||old.grant!==grant||old.plan!==plan)return {reason:'operation_conflict'} as const;
        return {previous:normalized(old.id,old)} as const;
      }
      // A fresh observation or a second provider must not replace unresolved
      // evidence. Only recovery on the original device can settle the row.
      if(old&&pending(old))return {reason:'effect_unknown'} as const;
      const steps=Array.isArray(args.steps)?args.steps:[];
      if(steps.length>12)return {reason:'bad_plan'} as const;
      const dialog=old?.progress==='save_dialog'&&old.device===device&&old.grant===grant;
      const decision=dialog&&steps.some(s=>s?.op==='invoke'||s?.op==='click'||s?.op==='key'&&s.key==='Enter');
      const save=decision&&dialogSave||steps.some(s=>s?.op==='menu'&&s.value==='save'||s?.op==='key'&&s.key==='Ctrl+S');
      if(save&&old?.progress==='waiting_reopen')return {reason:'already_saved'} as const;
      if(args.base!==view)return {reason:'stale_view'} as const;
      await this.space(t);
      const operation:Operation={generation:hash(t.generation),device,grant,plan,base,at:Date.now(),id:randomUUID(),status:'effect_unknown',verifiedThrough:0};
      // Persist only the distinction, never a control ref, text or command.
      if(navigation||steps.length&&steps.every(s=>['launch','focus','copy','paste','type','replace','set','select','expand','scroll','wait','check'].includes(s?.op)||
         s?.op==='key'&&s.key==='Tab'||s?.op==='menu'&&['saveAs','closeTestDocument','openTestDocument'].includes(s.value)))
        operation.intermediate=true;
      if(session)operation.binding=hash(session);
      if(save)operation.progress='save_requested';
      else if(decision)operation.progress='dialog_action';
      else if(dialog||steps.some(s=>s?.op==='menu'&&s.value==='saveAs'))operation.progress='save_dialog';
      await this.save(t,operation);
      return {operation} as const;
    });
  }
  // Called only by the independent verifier. No model-facing tool can
  // assert persistence, replace the operation id, or reuse its old grant.
  confirmSave(t:Task,proof:SaveProof){
    return this.serial(async()=>{
      const row=await this.read(t);
      if(!row||row==='unresolved'||!needsProof(row)||row.id!==proof.id||
         row.device!==proof.device||row.grant!==proof.grant||proof.status!=='SAVED'||!digest.test(proof.sha256))return false;
      await this.save(t,{...row,status:'verified',progress:'waiting_reopen'});
      return true;
    });
  }
  finish(t:Task,operation:Operation,result:Result,cancelled=false){
    return this.serial(async()=>{
      const current=await this.read(t);
      if(current==='unresolved'||current?.id!==operation.id)return;
      const final=normalized(operation.id,result);
      if(current.status!=='effect_unknown')return;
      if(needsProof(current)){
        if(final.status==='refused'||current.progress==='dialog_action'&&cancelled&&
           (final.status==='verified'||final.status==='delivered'))final.progress='not_sent';
        else final.status='effect_unknown';
      }
      // A normal invoke reply can contain exactly the same delivery-only
      // evidence as a lost reply recovered later from the device journal.
      if(final.status==='delivered'&&!current.intermediate&&!final.progress)final.status='effect_unknown';
      await this.save(t,{...current,...final});
      if(needsProof(current))return {...final,progress:final.progress??current.progress};
    });
  }
}
