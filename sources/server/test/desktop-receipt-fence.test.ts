import {it,expect,onTestFinished} from 'vitest';
import {DesktopOperations} from '../packages/desktop-runner/operations.js';
import {randomUUID} from 'node:crypto';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
it('will not submit a second time after a missing receipt, even with new refs and a new provider',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'registry-fence-'));
 try{
  const task={task:'same',scope:'A',generation:'one'};
  const grant=randomUUID(),device=randomUUID();
  const plan=(base:string)=>({base,steps:[{op:'invoke',ref:'submit'}]});
  const first=await new DesktopOperations(dir).reserve(task,device,grant,'old',plan('old'));
  const restart=new DesktopOperations(dir);
  expect((await restart.reserve(task,device,grant,undefined,plan('old'))).previous?.id).toBe(first.operation!.id);
  expect(await restart.reserve(task,device,randomUUID(),'new',plan('new'))).toMatchObject({reason:'effect_unknown'});
  let queries=0;
  expect(await restart.last(task,async row=>{queries++;expect(row.id).toBe(first.operation!.id);return {status:'verified',verifiedThrough:1};})).toMatchObject({status:'verified'});
  expect(queries).toBe(1);
  expect(await restart.reserve(task,device,grant,undefined,plan('new'))).toMatchObject({reason:'stale_view'});
  expect((await restart.reserve(task,device,randomUUID(),'new',plan('new'))).operation).toBeDefined();
 }finally{await rm(dir,{recursive:true,force:true});}
});

it('expiry removes identifying data, but cannot erase a live uncertainty fence',async()=>{
 const {vi}=await import('vitest');
 const dir=await mkdtemp(join(tmpdir(),'registry-expiry-'));
 const task={task:'x',scope:'A',generation:'one'};
 try{
  const store=new DesktopOperations(dir);
  await store.reserve(task,randomUUID(),randomUUID(),'view',{base:'view',steps:[]});
  vi.spyOn(Date,'now').mockReturnValue(Date.now()+86400001);
  const again=new DesktopOperations(dir);
  expect((await again.reserve(task,randomUUID(),randomUUID(),'fresh',{base:'fresh',steps:[]})).reason).toBe('effect_unknown');
  expect((await again.reserve({...task,scope:'B'},randomUUID(),randomUUID(),'new',{base:'new'})).operation).toBeDefined();
 }finally{vi.restoreAllMocks();await rm(dir,{recursive:true,force:true});}
});

it('keeps an unresolved batch across a new generation without exposing old results or querying a different device',async({onTestFinished})=>{
 const root=await mkdtemp(join(tmpdir(),'desktop-restart-'));
 onTestFinished(()=>rm(root,{recursive:true,force:true}));
 const original={scope:'a',task:'task',generation:'a'};
 const later={...original,generation:'b'};
 const device=randomUUID(),grant=randomUUID();
 const store=new DesktopOperations(root);
 const plan=(base:string)=>({base,steps:[{op:'invoke',ref:'submit'}]});
 const first=await store.reserve(original,device,grant,'one',plan('one'));
 const fresh=new DesktopOperations(root);
 expect((await fresh.reserve(later,randomUUID(),randomUUID(),'new',plan('new'))).reason).toBe('effect_unknown');
 let queries=0;
 const result=await fresh.last(later,async()=>{queries++;return {status:'verified'};});
 expect(queries).toBe(0);
 expect(result?.status).toBe('effect_unknown');
 expect(result?.id).not.toBe(first.operation!.id);
 expect((await fresh.reserve({...later,scope:'b'},device,grant,'new',plan('new'))).operation).toBeDefined();
 await store.finish(original,first.operation!,{status:'verified',verifiedThrough:1});
 expect(await fresh.last(later)).toBeUndefined();
 expect((await fresh.reserve(later,device,grant,undefined,plan('one'))).reason).toBe('stale_view');
});

it.each(['unresolved','delivered','expired'])('preserves a legacy %s receipt on upgrade and subsequent reopen',async(state)=>{
 const {createHash}=await import('node:crypto');
 const {mkdir,writeFile}=await import('node:fs/promises');
 const root=await mkdtemp(join(tmpdir(),'desktop-upgrade-'));
 onTestFinished(()=>rm(root,{recursive:true,force:true}));
 const task={scope:'A',task:'desktop',generation:'v1'};
 const digest=(text:string)=>createHash('sha256').update(text).digest('hex');
 const oldName=digest(JSON.stringify(['A','desktop','v1']));
 const row={device:randomUUID(),grant:randomUUID(),id:randomUUID(),plan:digest('plan'),base:digest('base'),
  status:state==='delivered'?'delivered':'effect_unknown',at:Date.now(),verifiedThrough:0};
 await mkdir(join(root,'operations'));
 await writeFile(join(root,'operations',oldName),JSON.stringify(state==='expired'?null:row));
 const old=new DesktopOperations(root),fresh=new DesktopOperations(root);
 expect((await old.reserve(task,row.device,randomUUID(),'new',{base:'new'})).reason).toBe('effect_unknown');
 expect((await fresh.reserve({...task,generation:'v2'},randomUUID(),randomUUID(),'new',{base:'new'})).reason).toBe('effect_unknown');
});

it('requires independent confirmation of the original save before advancing to a freshly observed close',async()=>{
 const root=await mkdtemp(join(tmpdir(),'desktop-save-'));
 onTestFinished(()=>rm(root,{recursive:true,force:true}));
 const t={scope:'A',task:'trial',generation:'1'},device=randomUUID(),grant=randomUUID();
 const plan=(base:string,value='save')=>({base,steps:[{op:'menu',value}]});
 const store=new DesktopOperations(root);
 let saves=0;
 const first=await store.reserve(t,device,grant,'view',plan('view'));
 await store.finish(t,first.operation!,{status:'refused'});
 expect((await store.last(t))?.progress).toBe('not_sent');
 expect((await store.reserve(t,device,grant,undefined,plan('new'))).reason).toBe('stale_view');
 const sent=await store.reserve(t,device,grant,'new',plan('new'));
 if(sent.operation)saves++;
 const id=sent.operation!.id;
 const after=new DesktopOperations(root);
 expect(await after.last(t,async()=>({status:'delivered'}))).toMatchObject({id,status:'effect_unknown',progress:'save_requested'});
 const proof={id,device,grant,status:'SAVED',sha256:'a'.repeat(64)};
 for(const patch of [{id:randomUUID()},{device:randomUUID()},{grant:randomUUID()},{status:'delivered'},{sha256:''}]){
  expect(await after.confirmSave(t,{...proof,...patch})).toBe(false);
 }
 for(const identity of [t,{...t,generation:'2'}]){
  if((await after.reserve(identity,randomUUID(),randomUUID(),'again',plan('again'))).operation)saves++;
 }
 expect(await after.confirmSave(t,proof)).toBe(true);
 const resumed=new DesktopOperations(root);
 expect(await resumed.last(t)).toMatchObject({id,status:'verified',progress:'waiting_reopen'});
 expect((await resumed.reserve(t,device,grant,'again',plan('again'))).operation).toBeUndefined();
 expect((await resumed.reserve(t,device,randomUUID(),'fresh',plan('fresh','closeTestDocument'))).operation).toBeDefined();
 expect(saves).toBe(1);
});

it('distinguishes control verification from persistence before allowing fresh work and refuses all 13 steps',async()=>{
 const root=await mkdtemp(join(tmpdir(),'desktop-batch-'));
 onTestFinished(()=>rm(root,{recursive:true,force:true}));
 const t={scope:'a',task:'ordinary',generation:'g'},device=randomUUID(),grant=randomUUID();
 const store=new DesktopOperations(root);
 const plan={base:'view',steps:[{op:'key',key:'Ctrl+S',ref:'editor'}]};
 const first=await store.reserve(t,device,grant,plan.base,plan);
 await store.finish(t,first.operation!,{status:'verified',verifiedThrough:1});
 expect(await store.last(t,async()=>({status:'verified',verifiedThrough:1}))).toMatchObject({
  status:'effect_unknown',progress:'save_requested'
 });
 expect((await store.reserve(t,device,grant,'fresh',{base:'fresh',steps:plan.steps})).reason).toBe('effect_unknown');
 expect(await store.confirmSave(t,{id:first.operation!.id,device,grant,status:'SAVED',sha256:'f'.repeat(64)})).toBe(true);
 const edit={op:'set',ref:'fresh',value:'text'};
 const next=await store.reserve(t,device,grant,'fresh',{base:'fresh',steps:[edit]});
 expect(next.operation).toBeDefined();
 await store.finish(t,next.operation!,{status:'verified',verifiedThrough:1});
 expect((await store.reserve(t,device,grant,'more',{base:'more',steps:Array(13).fill(edit)})).reason).toBe('bad_plan');
 expect((await store.last(t))?.id).toBe(next.operation!.id);
});

it('keeps a lost submit fenced when a lookup can confirm only delivery',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'desktop-delivery-'));
 onTestFinished(()=>rm(dir,{recursive:true,force:true}));
 const t={scope:'a',task:'submit',generation:'g'},device=randomUUID(),grant=randomUUID();
 const plan=(base:string)=>({base,steps:[{op:'invoke',ref:'commit'}]});
 const store=new DesktopOperations(dir);
 const result=await store.reserve(t,device,grant,'old',plan('old'));
 expect(await store.last(t,async()=>({status:'delivered'}))).toMatchObject({status:'effect_unknown',id:result.operation!.id});
 expect((await store.reserve(t,randomUUID(),randomUUID(),'new',plan('new'))).reason).toBe('effect_unknown');
});

it.each([{status:'private-status'},{progress:'private-progress'},{progress:{title:'private-title'}}])(
 'quarantines invalid persisted receipt fields without exposing them or dispatching on recovery',async patch=>{
 const {readdir,readFile,writeFile}=await import('node:fs/promises');
 const root=await mkdtemp(join(tmpdir(),'desktop-invalid-receipt-'));
 onTestFinished(()=>rm(root,{recursive:true,force:true}));
 const task={scope:'A',task:'current',generation:'first'};
 const store=new DesktopOperations(root);
 const first=await store.reserve(task,randomUUID(),randomUUID(),'v',{base:'v'});
 await store.finish(task,first.operation!,{status:'verified'});
 const dir=join(root,'operations'),file=join(dir,(await readdir(dir))[0]);
 await writeFile(file,JSON.stringify({...JSON.parse(await readFile(file,'utf8')),...patch}));
 const restarted=new DesktopOperations(root);
 let queries=0;
 const summary=await restarted.last(task,async()=>{queries++;return {status:'verified'};});
 expect(summary).toMatchObject({status:'effect_unknown'});
 expect(JSON.stringify(summary)).not.toContain('private');
 expect(queries).toBe(0);
 expect((await restarted.reserve(task,randomUUID(),randomUUID(),'new',{base:'new'})).reason).toBe('effect_unknown');
 expect((await restarted.reserve({...task,scope:'other'},randomUUID(),randomUUID(),'v',{base:'v'})).operation).toBeDefined();
});

it.each(['effect_unknown','delivered','expired'])('finds a pre-upgrade %s lock even when the first open is in a newer generation',async status=>{
 const {createHash}=await import('node:crypto');
 const {mkdir,writeFile}=await import('node:fs/promises');
 const root=await mkdtemp(join(tmpdir(),'desktop-prior-'));
 onTestFinished(()=>rm(root,{recursive:true,force:true}));
 const hash=(text:string)=>createHash('sha256').update(text).digest('hex');
 const task={scope:'A',task:'same',generation:'new'};
 const oldName=hash(JSON.stringify(['A','same','prior']));
 const old={id:randomUUID(),device:randomUUID(),grant:randomUUID(),at:Date.now(),status,
  verifiedThrough:0,base:hash('view'),plan:hash('input')};
 await mkdir(join(root,'operations'));
 await writeFile(join(root,'operations',oldName),JSON.stringify(status==='expired'?null:old));
 // Trusted upgrade inventory contains only historical generation IDs for this precise owner.
 await mkdir(join(root,'legacy-operation-owners'));
 await writeFile(join(root,'legacy-operation-owners',hash(JSON.stringify(['A','same']))+'.json'),JSON.stringify(['prior']));
 const store=new DesktopOperations(root);
 let calls=0;
 const summary=await store.last(task,async()=>{calls++;return {status:'verified'};});
 expect(summary?.status).toBe('effect_unknown');
 expect(summary?.id).not.toBe(old.id);
 expect(calls).toBe(0);
 const attempt=(t:typeof task)=>new DesktopOperations(root).reserve(t,randomUUID(),randomUUID(),'new',{base:'new'});
 expect((await attempt(task)).reason).toBe('effect_unknown');
 expect((await attempt({...task,generation:'next'})).reason).toBe('effect_unknown');
 expect((await attempt({...task,scope:'B'})).operation).toBeDefined();
 expect((await attempt({...task,task:'other'})).operation).toBeDefined();
});

it('fences a normally delivered submit across restart, new views and provider changes until original verification',async()=>{
 const root=await mkdtemp(join(tmpdir(),'desktop-delivered-submit-'));
 onTestFinished(()=>rm(root,{recursive:true,force:true}));
 const t={scope:'A',task:'form',generation:'same'},device=randomUUID(),grant=randomUUID();
 const submit=(base:string,ref:string)=>({base,steps:[{op:'invoke',ref}]});
 const original=new DesktopOperations(root);
 const first=await original.reserve(t,device,grant,'one',submit('one','opaque-1'),'session');
 await original.finish(t,first.operation!,{status:'delivered',verifiedThrough:0});
 const fresh=new DesktopOperations(root);
 let submissions=1;
 for(const target of [device,randomUUID()]){
  if((await fresh.reserve(t,target,randomUUID(),'two',submit('two','opaque-2'),'session')).operation)submissions++;
 }
 expect(submissions).toBe(1);
 const id=first.operation!.id;
 expect(await fresh.last(t,async()=>({status:'delivered'}),{device,session:'session'})).toMatchObject({id,status:'effect_unknown'});
 expect(await fresh.last(t,async row=>{expect(row.id).toBe(id);return {status:'verified',verifiedThrough:1};},
   {device,session:'session'})).toMatchObject({id,status:'verified'});
 const edit={base:'fresh',steps:[{op:'set',ref:'name',value:'value'}]};
 expect((await fresh.reserve(t,device,grant,'fresh',edit,'session')).operation).toBeDefined();
});

it('does not convert a known intermediate delivery into a permanent submit lock when the task generation changes',async()=>{
 const root=await mkdtemp(join(tmpdir(),'desktop-intermediate-'));
 onTestFinished(()=>rm(root,{recursive:true,force:true}));
 const store=new DesktopOperations(root),task={scope:'A',task:'doc',generation:'one'};
 const original=await store.reserve(task,randomUUID(),randomUUID(),'v',{base:'v',steps:[{op:'focus',ref:'edit'}]});
 await store.finish(task,original.operation!,{status:'delivered'});
 const fresh=new DesktopOperations(root);
 const next=await fresh.reserve({...task,generation:'two'},randomUUID(),randomUUID(),'new',
  {base:'new',steps:[{op:'set',ref:'fresh',value:'new'}]});
 expect(next.operation).toBeDefined();
});

it.runIf(process.platform==='win32')('admits slot 4096, refuses another dispatch and retains an expired pending fence',async()=>{
 const {link,readdir,readFile,utimes,writeFile}=await import('node:fs/promises');
 const root=await mkdtemp(join(tmpdir(),'desktop-capacity-'));
 try{
  const t={scope:'A',task:'pending',generation:'one'};
  const submit={base:'first',steps:[{op:'invoke',ref:'opaque'}]};
  const store=new DesktopOperations(root);
  const first=await store.reserve(t,randomUUID(),randomUUID(),'first',submit);
  await store.finish(t,first.operation!,{status:'delivered'});
  const dir=join(root,'operations'),pending=join(dir,(await readdir(dir))[0]);
  const expired=Date.now()-86400001;
  const row=JSON.parse(await readFile(pending,'utf8'));
  await writeFile(pending,JSON.stringify({...row,at:expired}));
  await utimes(pending,new Date(expired),new Date(expired));
  // Count directory entries without thousands of writes or desktop requests.
  // Limit each file to 256 links, and issue only eight link operations at a time.
  const file=(i:number)=>join(dir,i.toString(16).padStart(64,'0'));
  const complete=JSON.stringify({...row,status:'verified'});
  for(let start=0;start<4094;start+=256){
   await writeFile(file(start),complete,{flag:'wx'});
   const end=Math.min(start+256,4094);
   for(let i=start+1;i<end;i+=8)
    await Promise.all(Array.from({length:Math.min(8,end-i)},(_,n)=>link(file(start),file(i+n))));
  }
  const fresh=new DesktopOperations(root);
  const reserve=(task:string)=>fresh.reserve({...t,task},randomUUID(),randomUUID(),'next',{...submit,base:'next'});
  expect((await reserve('last-slot')).operation).toBeDefined();
  expect(await readdir(dir)).toHaveLength(4096);
  await expect(reserve('overflow')).rejects.toThrow('Desktop receipt capacity reached');
  expect(await readdir(dir)).toHaveLength(4096);
  const restart=new DesktopOperations(root);
  expect(await restart.last(t)).toEqual({id:'expired',status:'effect_unknown',verifiedThrough:0});
  expect(await restart.reserve(t,randomUUID(),randomUUID(),'fresh',{...submit,base:'fresh'}))
   .toEqual({reason:'effect_unknown'});
 }finally{await rm(root,{recursive:true,force:true});}
},60000);
