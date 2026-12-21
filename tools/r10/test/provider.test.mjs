import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,writeFile} from 'node:fs/promises';
import {createHash,randomUUID} from 'node:crypto';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {desktopDirectory} from '../contract/desktop-provider.ts';
import {createDesktopProvider} from '../provider/index.mjs';
import {DesktopOperations} from '../provider/dist/packages/desktop-runner/operations.js';

async function workspace(t) {
  const root = await mkdtemp(join(tmpdir(),'coffee-provider-'));
  t.after(()=>rm(root,{force:true,recursive:true,maxRetries:4}));
  return root;
}

test('V2 can list the three window tools including region selection without resolving a remote device',async t=>{
  let contacted=false;
  const provider=await createDesktopProvider({root:await workspace(t),resolve:async()=>{contacted=true;}});
  assert.equal(desktopDirectory(provider).availability,'registered');
  assert.deepEqual(Object.fromEntries(provider.capabilities.map(c=>[c.name,c.effect])),{
    'desktop.status':'read','desktop.inspect':'observe','desktop.run':'write'
  });
  const inspect=provider.capabilities.find(c=>c.name==='desktop.inspect');
  assert.deepEqual(inspect.inputSchema.properties.region.required,['x','y','width','height']);
  assert.deepEqual(inspect.inputSchema.properties.imageSource.enum,['wgc']);
  assert.equal(contacted,false);
});

async function fixture(t,options={}) {
  const root=await workspace(t),runnerRoot=await workspace(t);
  const row={id:randomUUID(),name:'sample',host:'192.0.2.30',username:'fixture',port:22,platform:'windows',workdir:''};
  const save=()=>writeFile(join(runnerRoot,'runners.json'),JSON.stringify({version:1,runners:[row]}));
  await save();
  const stop=new AbortController(),receipts=[];
  const target={purpose:'testing',alias:row.id.slice(0,8),revision:createHash('sha256').update(JSON.stringify(row)).digest('hex')};
  const binding={scope:'owner',task:randomUUID(),generation:randomUUID(),engine:'codex',runtimeId:randomUUID(),
    turn:randomUUID(),target,signal:stop.signal,current:async()=>true};
  const grant={runnerRoot,mode:'control',grantId:randomUUID(),current:async()=>true};
  const provider=await createDesktopProvider({root,resolve:async()=>grant,onStop:async(b,r)=>receipts.push(r),...options});
  t.after(()=>provider.shutdown?.());
  return {provider,binding,grant,stop,receipts,row,save};
}
const call=(session,name='desktop.status',args={},operationId=randomUUID(),signal=new AbortController().signal)=>
  session.invoke({name,arguments:args,operationId,signal});
test('readiness of the bound Windows target is local and does not claim control',async t=>{
  const {provider,binding}=await fixture(t);
  const s=await provider.open(binding);
  const r=await call(s);
  assert.equal(r.status,'ok');
  assert.equal(r.result.target.alias,binding.target.alias);
  assert.equal(r.result.access,'none');
  assert.equal(r.result.assistantVersion,undefined);
  assert.doesNotMatch(JSON.stringify(r),/192\.0\.2|fixture|runners\.json/);
  await s.close();
});

test('changing a binding field cannot redirect the selected Windows session',async t=>{
  const {provider,binding}=await fixture(t);
  for(const change of [{purpose:'sshme'},{alias:'different'},{revision:'old'}]){
    await assert.rejects(provider.open({...binding,target:{...binding.target,...change}}),/target_changed/);
  }
});

test('the session rechecks current authority and Windows configuration on the next invocation',async t=>{
  for(const reason of ['turn','grant','revision','signal']){
    const f=await fixture(t);
    let live=true;
    f.binding.current=async()=>reason!=='turn'||live;
    f.grant.current=async()=>reason!=='grant'||live;
    const s=await f.provider.open(f.binding);
    live=false;
    if(reason==='revision'){f.row.port=23;await f.save();}
    if(reason==='signal')f.stop.abort();
    const result=await call(s);
    assert.equal(result.status,'refused',reason);
    assert.equal(result.result.dispatch,'not_sent');
    assert.equal(result.image,undefined);
    await s.close();
  }
});

test('view cannot request control, background cannot send keys or launch, and model parameters cannot supply a binding',async t=>{
  for(const mode of ['view','background','control']){
    const f=await fixture(t);f.grant.mode=mode;
    const s=await f.provider.open(f.binding);
    if(mode==='view')assert.equal((await call(s,'desktop.inspect',{window:'Example',requestControl:true})).reason,'view_only');
    if(mode==='background')for(const op of ['click','keys','activate','launch']){
      assert.equal((await call(s,'desktop.run',{base:'prior',steps:[{op}]})).reason,'background_only');
    }
    assert.equal((await call(s,'desktop.inspect',{window:'Example',target:'elsewhere'})).reason,'invalid_arguments');
    assert.equal((await call(s,'runner.exec',{})).reason,'unsupported_tool');
    await s.close();
  }
});

test('a selected R9 SSH channel publishes local status, then a single stop receipt on repeated close',async t=>{
  const f=await fixture(t);
  const s=await f.provider.open(f.binding);
  const {result}=await call(s);
  await Promise.all([s.close(),s.close()]);
  assert.equal(result.transport,'ssh');
  assert.equal(result.phase,'selection');
  assert.equal(f.receipts.length,1);
  assert.equal(f.receipts[0].confirmed,true);
  assert.equal((await call(s)).status,'refused');
});

test('a replacement turn waits for the previous stop; an old close cannot stop the replacement',async t=>{
  const f=await fixture(t),p=f.provider;
  const s=await p.open(f.binding);
  const next=await p.open({...f.binding,turn:randomUUID()});
  assert.equal(f.receipts.length,1);
  await s.close();
  assert.equal((await call(s)).status,'refused');
  assert.equal((await call(next)).result.transport,'ssh');
  await next.close();
  assert.equal(f.receipts.length,2);
});

test('an aborted binding releases control on its own, even if no later request arrives',async t=>{
  const done=Promise.withResolvers();
  const f=await fixture(t,{onStop:async(b,r)=>done.resolve(r)});
  const session=await f.provider.open(f.binding);
  f.stop.abort();
  const timeout=new Promise(resolve=>setTimeout(()=>resolve(null),600).unref());
  assert.equal((await Promise.race([done.promise,timeout]))?.confirmed,true);
  assert.equal((await call(session)).status,'refused');
});

test('a missing window and a premature control upgrade preserve R9 admission reasons without connecting',async t=>{
  const f=await fixture(t),s=await f.provider.open(f.binding);
  const invalid=await call(s,'desktop.inspect',{image:true});
  assert.equal(invalid.reason,'window_required');
  assert.equal(invalid.result.dispatch,'not_sent');
  const premature=await call(s,'desktop.inspect',{window:'Window',requestControl:true});
  assert.equal(premature.reason,'inspect_first');
  assert.match(premature.result.next,/read-only/);
  await s.close();
});

test('an unobserved write gets the bound bridge admission result and can never dispatch',async t=>{
  const f=await fixture(t),s=await f.provider.open(f.binding);
  const reply=await call(s,'desktop.run',{base:'invented',steps:[{op:'activate'}]});
  assert.equal(reply.status,'refused');
  assert.equal(reply.reason,'inspect_first');
  assert.match(reply.result.next,/inspect/i);
  await s.close();
});

test('repeat delivery of one logical write reads a durable receipt even after reopening, conflicting parameters never run',async t=>{
  const f=await fixture(t);
  const req={base:'never-observed',steps:[{op:'activate'}]}, op=randomUUID();
  const a=await f.provider.open(f.binding);
  const first=await call(a,'desktop.run',req,op);
  assert.equal(first.reason,'inspect_first');
  await a.close();
  const b=await f.provider.open({...f.binding,turn:randomUUID()});
  const second=await call(b,'desktop.run',req,op);
  assert.equal(second.result.replay,true);
  assert.equal(second.result.canReplay,false);
  assert.equal(second.reason,'inspect_first');
  assert.equal((await call(b,'desktop.run',{...req,base:'unrelated'},op)).reason,'operation_conflict');
  await b.close();
});

test('a task-scoped authorization cannot be widened by changing the Host decision object mid-turn',async t=>{
  const f=await fixture(t);
  f.grant.mode='view';
  const s=await f.provider.open(f.binding);
  f.grant.mode='control';
  const r=await call(s,'desktop.inspect',{window:'Example',requestControl:true});
  assert.equal(r.reason,'view_only');
  await s.close();
  f.grant.mode='unrestricted';
  await assert.rejects(f.provider.open(f.binding),/desktop_not_authorized/);
});

test('a saved background restriction survives a later continue without persisting temporary grants',async t=>{
  const {taskMode}=await import('../provider/index.mjs');
  assert.equal(typeof taskMode,'function');
  const restriction=taskMode('control','编辑应用，别抢鼠标');
  assert.equal(restriction,'background');
  assert.equal(taskMode('control','继续',restriction),'background');
  assert.equal(taskMode('control','继续','view'),'view');
  assert.equal(taskMode('view','请控制窗口'),'view');
  assert.equal(taskMode('control','不要改用其他途径'),'control');
});

test('the authorized display operator is only consulted for first observation and a refused seat never falls through',async t=>{
  const f=await fixture(t);
  let requested=0;
  f.grant.prepareDisplay=async()=>{requested++;return {ready:false,reason:'desktop_session_disconnected'};};
  const s=await f.provider.open(f.binding);
  await call(s);
  await call(s,'desktop.inspect',{window:'Example',requestControl:true});
  assert.equal(requested,0);
  const r=await call(s,'desktop.inspect',{window:'Example'});
  assert.equal(r.reason,'desktop_session_disconnected');
  assert.equal(r.result.dispatch,'not_sent');
  assert.equal(requested,1);
  await s.close();
});

test('cancel while waking waits for the late seat and returns it once without sending input',async t=>{
  const f=await fixture(t),entered=Promise.withResolvers(),finish=Promise.withResolvers();
  let released=0;
  f.grant.prepareDisplay=async()=>{entered.resolve();await finish.promise;return {ready:true,release:async()=>{released++;return true;}};};
  const s=await f.provider.open(f.binding);
  const observation=call(s,'desktop.inspect',{window:'Demo'});
  await entered.promise;
  f.stop.abort();
  finish.resolve();
  await s.close();
  assert.equal(released,1);
  assert.equal(f.receipts.length,1);
  assert.equal(f.receipts[0].confirmed,true);
  assert.equal(f.receipts[0].displayReturned,true);
  assert.equal((await observation).result.dispatch,'not_sent');
});

async function delivered(t,steps,changed=false){
  const ops=new DesktopOperations(await workspace(t));
  const owner={scope:'owner',task:randomUUID(),generation:randomUUID()};
  const {operation}=await ops.reserve(owner,randomUUID(),randomUUID(),'v',{base:'v',steps});
  const result={id:operation.id,status:'delivered',dispatch:'sent'};
  await ops.finish(owner,operation,result,false,changed);
  return {result,last:await ops.last(owner)};
}

test('the V2 reply distinguishes a delivered save command from independently verified persistence',async t=>{
  const {desktopReply}=await import('../provider/reply.mjs');
  const {result,last}=await delivered(t,[{op:'keys',keys:['Ctrl+S']}]);
  const reply=desktopReply(true,{...result,effect:'save_requested'},last);
  assert.equal(reply.status,'effect_unknown');
  assert.equal(reply.reason,'pending_receipt');
  assert.equal(reply.result.status,'delivered');
  assert.equal(reply.result.progress,'save_requested');
  assert.equal(reply.result.id,result.id);
  assert.equal(reply.result.canReplay,false);
});

test('a watched click needs a matching receipt to report the region changed',async t=>{
  const {desktopReply}=await import('../provider/reply.mjs');
  const {result,last}=await delivered(t,[{op:'click'},{op:'waitChange'}],true);
  const wrong=desktopReply(true,result,{...last,id:randomUUID()});
  assert.equal(wrong.status,'effect_unknown');
  assert.equal(wrong.result.canReplay,false);
  const good=desktopReply(true,result,last);
  assert.equal(good.status,'ok');
  assert.equal(good.result.progress,'region_changed');
  assert.equal(good.result.status,'delivered');
});

test('shutdown closes each turn and cannot be undone by another open',async t=>{
  const f=await fixture(t);
  const s=await f.provider.open(f.binding);
  await Promise.all([f.provider.shutdown(),f.provider.shutdown()]);
  assert.equal(f.receipts.length,1);
  assert.equal((await call(s)).status,'refused');
  await assert.rejects(f.provider.open(f.binding),/provider_closed/);
});

test('a queued Host open validates and captures the original task, turn and target',async t=>{
  const f=await fixture(t);
  const request={...f.binding,target:{...f.binding.target}};
  const opened=f.provider.open(request);
  request.target.alias='replaced';
  const s=await opened;
  assert.equal((await call(s)).result.target.alias,f.binding.target.alias);
  await s.close();
  for(const field of ['task','scope','turn','runtimeId','generation','engine']){
    await assert.rejects(f.provider.open({...f.binding,[field]:''}),/invalid_binding/);
  }
});

test('an invocation cannot mutate from a forbidden write to another action while the binding is checked',async t=>{
  const f=await fixture(t);
  f.grant.mode='background';
  const s=await f.provider.open(f.binding);
  const args={base:'v',steps:[{op:'activate'}]};
  const reply=call(s,'desktop.run',args);
  args.steps[0].op='check';
  assert.equal((await reply).reason,'background_only');
  await s.close();
});

test('Host receipt lookup survives a restart without a second write or the original arguments',async t=>{
  const f=await fixture(t),root=await workspace(t),id=randomUUID();
  const options={root,resolve:async()=>f.grant};
  const p=await createDesktopProvider(options);
  t.after(()=>p.shutdown());
  const s=await p.open(f.binding);
  await call(s,'desktop.run',{base:'never-seen',steps:[{op:'set',value:'private text'}]},id);
  await p.shutdown();
  const next=await createDesktopProvider(options);
  t.after(()=>next.shutdown());
  const reopened=await next.open({...f.binding,turn:randomUUID()});
  const prior=await reopened.receipt(id);
  assert.equal(prior.reason,'inspect_first');
  assert.equal(prior.result.canReplay,false);
  assert.equal(prior.result.dispatch,'not_sent');
  assert.doesNotMatch(JSON.stringify(prior),/never-seen|private text/);
  assert.equal((await reopened.receipt(randomUUID())).status,'effect_unknown');
  const other=await next.open({...f.binding,task:randomUUID()});
  assert.equal((await other.receipt(id)).status,'effect_unknown');
  f.stop.abort();
  assert.equal((await reopened.receipt(id)).reason,'binding_changed');
});

test('a new device status cannot silently escape the V2 status vocabulary',async()=>{
  const {desktopReply}=await import('../provider/reply.mjs');
  const result={status:'future_status'};
  assert.equal(desktopReply(false,result).status,'error');
  const unsafe=desktopReply(true,result);
  assert.equal(unsafe.status,'effect_unknown');
  assert.equal(unsafe.result.canReplay,false);
  assert.equal(unsafe.result.status,'future_status');
  assert.equal(desktopReply(false,{status:'needs_decision'}).status,'needs_decision');
});

test('an invalid control flag cannot bypass the authorized first observation',async t=>{
  const f=await fixture(t);
  const s=await f.provider.open(f.binding);
  for(const flag of ['true',1,null]){
    const reply=await call(s,'desktop.inspect',{requestControl:flag});
    assert.equal(reply.reason,'invalid_arguments');
    assert.equal(reply.result.dispatch,'not_sent');
  }
  await s.close();
});

test('once a binding loses its grant it is retired, even if the device is authorized again',async t=>{
  const f=await fixture(t);
  let active=true;
  f.grant.current=async()=>active;
  const s=await f.provider.open(f.binding);
  active=false;
  assert.equal((await call(s)).reason,'binding_changed');
  active=true;
  assert.equal((await call(s)).reason,'binding_changed');
  await s.close();
  assert.equal(f.receipts.length,1);
  const fresh=await f.provider.open({...f.binding,turn:randomUUID()});
  assert.equal((await call(fresh)).status,'ok');
});

test('detected revocation withdraws the old turn before Host cleanup',async t=>{
  const done=Promise.withResolvers();
  const f=await fixture(t,{onStop:async(b,r)=>done.resolve(r)});
  let active=true;
  f.binding.current=async()=>active;
  const s=await f.provider.open(f.binding);
  active=false;
  await call(s);
  assert.equal((await Promise.race([done.promise,new Promise(resolve=>setTimeout(resolve,800).unref())]))?.confirmed,true);
});

test('a Host policy with prototype getters keeps its read-only mode',async t=>{
  let grant;
  const f=await fixture(t,{resolve:async()=>grant});
  grant=new class {
    runnerRoot=f.grant.runnerRoot;
    grantId=f.grant.grantId;
    get mode(){return 'view';}
    async current(){return true;}
  }();
  const s=await f.provider.open(f.binding);
  assert.equal((await call(s,'desktop.run',{base:'v',steps:[{op:'activate'}]})).reason,'view_only');
});
