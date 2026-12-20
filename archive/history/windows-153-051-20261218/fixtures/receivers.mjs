// W07, mock controls only. Use the released module from each actual Windows archive.
// No desktop session, keyboard API, input injection, screen capture or account data.
import {mkdtemp,mkdir,rm,readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {execFile} from 'node:child_process';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createHash,randomUUID} from 'node:crypto';
import {promisify} from 'node:util';
import assert from 'node:assert/strict';
if(process.platform!=='win32')throw Error('Windows only');
const base=await mkdtemp(join(tmpdir(),'rc-receivers-'));
const {sshPackages}=await import(pathToFileURL(join(process.cwd(),'dist/src/host/desktop/ssh-packages.js')).href);
const hash=b=>createHash('sha256').update(b).digest('hex');
const records=[];
async function probe(Desktop,folder,mode){
 const id=randomUUID(),grant=randomUUID(),events=[];
 let queued='',receiptAt=Infinity,screen='same',tookOver=false,scans=0,images=0;
 const driver={
  async scan(){
   scans++;
   const delivered=performance.now()>=receiptAt;
   const inputs=[
    {id:'target',name:screen,role:'textbox',value:queued,focused:true,actions:[]},
    {id:'submit',name:'Submit',role:'button',actions:['invoke']},
    {id:'next',name:'Next',role:'checkbox',value:events.includes('set'),actions:['set']},
    {id:'response',name:mode==='reuse'&&delivered?'Another job':'Receipt',role:'text',
     value:delivered?'accepted':'waiting',valueTruncated:delivered&&mode==='partial',actions:[]}
   ];
   if(mode==='missing'&&delivered)inputs.pop();
   return {identity:'fixture',provider:'test',focused:true,activity:{lastInput:1,foreground:tookOver?'2':'1'},
    commands:['key','type'],controls:inputs};
  },
  async act(step){
   events.push(step.op);
   if(step.op==='invoke'){
    receiptAt=performance.now()+(mode==='delayed'?240:0);
    if(mode==='takeover')tookOver=true;
   }
  },
  async command(step){
   events.push(step.op);
   if(step.op==='type')queued=step.value;
   return {effect:'queued'};
  },
  async capture(){images++;throw Error('unexpected picture');}
 };
 const d=new Desktop({dir:folder,identity:'fixture',driver,maxAccess:'control'});
 const call=(tool,args,operation=randomUUID())=>d.call(grant,operation,tool,args);
 const inspect=async()=>{
  const r=await call('inspect',{});assert.equal(r.status,'observed');return r;
 };
 assert(d.grant(grant,'control'));
 try{
  const first=await inspect();
  const key={op:'key',key:'Tab',ref:'target'},type={op:'type',value:'fixture',ref:'target'};
  const early=await call('run',{base:first.view,steps:[key,type]});
  assert.equal(early.status,'refused');assert.equal(events.length,0);
  const tab=await call('run',{base:first.view,steps:[key]});
  assert.equal(tab.status,'delivered');assert.equal(tab.verifiedThrough,0);
  const second=await inspect();
  if(mode==='receiver')screen='another';
  const text=await call('run',{base:second.view,steps:[type]});
  if(mode==='receiver'){
   assert.equal(text.status,'refused');assert.equal(text.reason,'stale_ref');
   assert.deepEqual(events,['key']);return {mode,events,outcome:text.reason,images};
  }
  assert.equal(text.status,'delivered');assert.equal(text.verifiedThrough,0);
  const seen=await inspect();
  assert.equal(seen.controls.find(c=>c.id==='target').value,'fixture');
  const body={base:seen.view,steps:[{op:'invoke',ref:'submit'},
     {op:'wait',ref:'response',value:'accepted',timeoutMs:mode==='delayed'?1600:200},
     {op:'set',ref:'next',value:true}]};
  const start=performance.now(),result=await call('run',body,id);
  const elapsed=Math.round(performance.now()-start);
  const reply=await d.receipt(grant,id,hash(JSON.stringify(body)));
  assert.equal(reply.status,result.status);
  if(mode==='delayed'){
   assert.equal(result.status,'verified');assert.equal(result.verifiedThrough,3);
   assert(elapsed>=240);assert.deepEqual(events,['key','type','invoke','set']);
  }else{
   assert.equal(result.status,mode==='takeover'?'needs_decision':'effect_unknown');
   assert.deepEqual(events,['key','type','invoke']);
   if(mode==='takeover')assert.equal(result.reason,'control_lost');
  }
  assert.equal(images,0);assert.equal(events.filter(x=>x==='invoke').length,1);
  return {mode,events,outcome:result.status,reason:result.reason,verified:result.verifiedThrough,
   stored:reply.status,elapsed,scans,images};
 }finally{d.stop();}
}
try{
 for(const [adapter,[name,digest,manifest]] of Object.entries(sshPackages)){
  const file=join(process.cwd(),'dist/packages/desktop-runner',name);
  assert.equal(hash(await readFile(file)),digest);
  const path=join(base,adapter);await mkdir(path);
  await promisify(execFile)(join(process.env.SystemRoot,'System32/tar.exe'),['-xzf',file,'-C',path],{windowsHide:true});
  const raw=await readFile(join(path,'files.json'));assert.equal(hash(raw),manifest);
  for(const [rel,pin] of Object.entries(JSON.parse(raw)))assert.equal(hash(await readFile(join(path,rel))),pin);
  const {Desktop}=await import(pathToFileURL(join(path,'desktop.mjs')).href);
  const suites=[];
  for(const mode of ['receiver','missing','partial','reuse','takeover','delayed'])suites.push(await probe(Desktop,base,mode));
  records.push({adapter,name,digest,suites});
 }
 console.log(JSON.stringify({records}));
}finally{await rm(base,{recursive:true,force:true,maxRetries:3});}
