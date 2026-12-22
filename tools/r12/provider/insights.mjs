import {createHash,randomUUID} from 'node:crypto';
import {mkdir,readFile,writeFile,rename,rm} from 'node:fs/promises';
import {join} from 'node:path';

// The Host supplies the current task's scoped ReportStore.list result.
// No note, raw invocation, target or process identity goes to the caller.
const codeOf=value=>typeof value==='string'&&/^[a-z][a-z0-9_.-]{0,63}$/.test(value)?value:'unknown';
function group(events){
  const groups=new Map();
  for(const {kind,system} of events){
    if(!['failure','permission','business','stop'].includes(kind)||!system)continue;
    const code=codeOf(system.code),phase=codeOf(system.phase);
    const key=JSON.stringify([kind,code,phase]);
    if(!groups.has(key))groups.set(key,{kind,code,phase,count:0});
    groups.get(key).count++;
  }
  return [...groups.values()].sort((a,b)=>b.count-a.count);
}

const digest=parts=>createHash('sha256').update(JSON.stringify(parts)).digest('hex');
function owner(dir,{scope,task,target}){
  const device=[scope,target?.purpose,target?.alias,target?.revision];
  if(![...device,task].every(v=>typeof v==='string'&&v.trim()))throw Error('invalid_insight_binding');
  return {path:join(dir,digest(device)+'.json'),key:digest([task])};
}
async function load(path){
  try{return JSON.parse(await readFile(path,'utf8'));}
  catch(error){if(error.code==='ENOENT')return [];throw error;}
}
function point({counts,items,availableMB},stage){
  const {running,retained,unknown,exited}=counts??{};
  const count=n=>Number.isSafeInteger(n)&&n>=0;
  const memory=n=>n===undefined||Number.isFinite(n)&&n>=0;
  if(!['before_batch','pressure','finish','verify'].includes(stage)||
      ![running,retained,unknown,exited].every(count)||!memory(availableMB)||
      !Array.isArray(items)||items.some(item=>!item||!memory(item.workingSetMB)))
    throw Error('invalid_insight_sample');
  const workingSetMB=items.reduce((total,item)=>total+(item.workingSetMB??0),0);
  if(!memory(workingSetMB))throw Error('invalid_insight_sample');
  return {stage,at:Date.now(),running,retained,unknown,exited,workingSetMB,availableMB};
}
const writers=new Map();
export function createInsights(root){
  const dir=join(root,'insights');
  async function save(path,key,value){
    const rows=await load(path);
    const index=rows.findIndex(row=>row.key===key);
    const old=index<0?undefined:rows.splice(index,1)[0];
    const peakWorkingSetMB=Math.max(old?.peakWorkingSetMB??0,value.workingSetMB);
    const min=Math.min(old?.lowestAvailableMB??Infinity,value.availableMB??Infinity);
    rows.push({key,first:old?.first??value,last:value,peakWorkingSetMB,
      lowestAvailableMB:Number.isFinite(min)?min:undefined});
    await mkdir(dir,{recursive:true,mode:0o700});
    const temp=path+'.'+randomUUID();
    try{
      await writeFile(temp,JSON.stringify(rows.slice(-32)),{flag:'wx',mode:0o600});
      await rename(temp,path);
    }finally{await rm(temp,{force:true});}
  }
  return {
    async sample(binding,summary,stage){
      const {path,key}=owner(dir,binding);
      const value=point(summary,stage);
      if(value.availableMB===undefined&&!value.running&&!value.retained&&!value.unknown&&!value.exited)return;
      const write=(writers.get(path)??Promise.resolve()).then(()=>save(path,key,value));
      const tail=write.then(()=>{},()=>{});
      writers.set(path,tail);
      try{await write;}finally{if(writers.get(path)===tail)writers.delete(path);}
    },
    async summary(binding,events=[]){
      const {path,key}=owner(dir,binding);
      await writers.get(path);
      const rows=await load(path);
      const recentTasks=rows.map(({key:id,...row})=>({current:id===key,...row}));
      return {errors:group(events),recentTasks};
    }
  };
}
