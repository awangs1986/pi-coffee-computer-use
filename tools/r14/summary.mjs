// Extract only local timings, codes and independent fixture outcomes on 153.
import {readFile,readdir} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {join} from 'node:path';
const hash=b=>createHash('sha256').update(b).digest('hex');
const read=path=>readFile(path,'utf8');
const json=async path=>JSON.parse(await read(path));
const summary={};
for(const key of (await readdir('.')).filter(k=>/^(Pair|Note|Dx)[CPM]0[12]$/.test(k))){
 const base=join(key,'data'), files=await readdir(base);
 const {group,kind,init}=await json(join(key,'ready.json'));
 const stop=await json(join(key,'stopped.json'));
 const row=summary[key]={group,kind,init,stop,calls:[]};
 const names=await readdir(key);
 for(let i=1;names.includes(i+'.json');i++){
  const result=await json(join(key,i+'.json'));
  const request=await json(join(key,i+'.in'));
  const {status,access,reason,effect,executor,elapsed,picture,sourceBytes,controls,visual}=result;
  row.calls.push({i,op:request.step?.op??'inspect',status,reason,access,effect,executor,elapsedMs:elapsed,
   controls:controls?.length,source:visual?.source,region:request.region,sourceBytes,picture,
   ...(controls?{readText:controls.some(c=>c.value==='Coffee 153 中文')}:{}),
   ...(result.windowCount||result.windows?{choices:result.windowCount??result.windows.length}:{})});
 }
 if(files.includes('events.jsonl')){
  const events=(await read(join(base,'events.jsonl'))).trim().split(/\r?\n/).map(s=>JSON.parse(s));
  row.events=events.map(({event,station,foreground,reason})=>({event,station,foreground,reason}));
 }
 if(kind==='dx11')row.graphics=(await read(join(base,key+'.log'))).trim().split(/\r?\n/);
 row.fileEvidence=[];
 for(const f of files.filter(f=>f.endsWith('.txt'))){
  const bytes=await readFile(join(base,f));
  row.fileEvidence.push({file:f,sha256:hash(bytes),expected:bytes.toString('utf8')==='Coffee 153 中文',bytes:bytes.length});
 }
 if(group==='pi'&&kind==='note'){
  row.receipts=[];
  const folder=join(key,'records','receipts');
  for(const name of await readdir(folder))row.receipts.push((await json(join(folder,name))).status);
 }
}
console.log(JSON.stringify(summary,null,2));
