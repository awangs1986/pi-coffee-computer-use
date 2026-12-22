// V2 integration exercises real provider + authority + registry code on Windows.
// Set PI_COFFEE_V2_SOURCE to a 42d0e85 checkout; the overlay is applied in
// memory to the source list below. No edit to the checkout or package.
import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import {join,resolve,dirname} from 'node:path';
import {readFile,mkdir,mkdtemp,writeFile,symlink,rm} from 'node:fs/promises';
import {existsSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {createRequire} from 'node:module';
import {randomUUID,createHash} from 'node:crypto';
import {createServer} from 'node:http';
const root=resolve(import.meta.dirname,'..');
const overlay=join(root,'v2');
const source=process.env.PI_COFFEE_V2_SOURCE||resolve(root,'../v2Base');
const deps=process.env.PI_COFFEE_V2_DEPS||join(root,'node_modules');
const ts=createRequire(import.meta.url)(join(deps,'typescript'));
const stage=await mkdtemp(join(root,'.vtwo-'));
after(()=>rm(stage,{recursive:true,force:true,maxRetries:4}));
await writeFile(join(stage,'package.json'),'{"type":"module"}');
const modules=join(stage,'node_modules');
await mkdir(join(modules,'@pi-coffee'),{recursive:true});
await symlink(join(root,'provider'),join(modules,'@pi-coffee/desktop-provider'),'junction');
await symlink(join(deps,'typebox'),join(modules,'typebox'),'junction');
const load=name=>import(pathToFileURL(join(stage,name+'.js')));
async function compile(name){
  const file=name+'.ts';
  const code=await readFile(join(existsSync(join(overlay,file))?overlay:source,file),'utf8');
  const output=ts.transpileModule(code,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ES2022}}).outputText;
  await mkdir(dirname(join(stage,file)),{recursive:true});
  await writeFile(join(stage,name+'.js'),output);
}
if(existsSync(join(overlay,'src/host/desktop-display.ts')))await compile('src/host/desktop-display');
await compile('src/host/desktop-r10');
await compile('src/host/desktop-authority');
const {createV2DesktopProvider}=await load('src/host/desktop-r10');
const {authorize}=await load('src/host/desktop-authority');

for(const name of ['shared/http','shared/conversation-relay','host/runner-ssh','host/runners',
 'host/tool-registry/client','host/tool-registry/desktop','host/tool-registry/transfer','host/tool-registry/registry',
 'host/tool-registry/runner','host/tool-registry/service'])await compile('src/'+name);
const {CoffeeTools}=await load('src/host/tool-registry/service');
const {RunnerManager}=await load('src/host/runners');
const {requestTool}=await load('src/host/tool-registry/client');

async function setup(t,options={}){
 const dir=await mkdtemp(join(stage,'host-'));
 const row={id:randomUUID(),name:'fixture',host:'192.0.2.11',username:'fixture',port:22,platform:'windows',workdir:''};
 const provider=await createV2DesktopProvider({root:dir,...options});
 t.after(()=>provider.shutdown());
 await writeFile(join(dir,'runners.json'),JSON.stringify({version:1,runners:[row]}));
 const target={purpose:'testing',alias:row.id.slice(0,8),revision:createHash('sha256').update(JSON.stringify(row)).digest('hex')};
 const current=async()=>true;
 const binding={scope:'scope',task:randomUUID(),generation:randomUUID(),engine:'codex',runtimeId:randomUUID(),
  turn:randomUUID(),target,signal:new AbortController().signal,current};
 const grant={runnerRoot:dir,grantId:randomUUID(),mode:'control',current,stopped(){}};
 return {provider,binding,grant};
}

test('V2 loads the async R12 provider while preserving its task allowlist and three desktop methods',async t=>{
 const {provider}=await setup(t,{tasks:['scope/job']});
 assert.equal(provider.version,'0.10.0');
 assert.deepEqual(provider.capabilities.map(c=>c.name).sort(),['desktop.inspect','desktop.run','desktop.status']);
 assert.equal(provider.accepts('scope','job'),true);
 assert.equal(provider.accepts('scope','other'),false);
});

test('only the original authorized binding can prepare a display and its return is recorded independently',async t=>{
 let prepared=0;
 const {provider,binding,grant}=await setup(t,{initializeTurn:async(b,approved)=>{
   assert.equal(b,binding);
   assert.equal(approved,grant);
   return {prepareDisplay:async()=>{prepared++;return {ready:true,current:async()=>false,release:async()=>false};}};
 }});
 authorize(binding,grant);
 await assert.rejects(provider.open({...binding}),/desktop_not_authorized/);
 assert.equal(prepared,0);
 const s=await provider.open(binding);
 const invoke=(name,args)=>s.invoke({name,arguments:args,signal:binding.signal,operationId:randomUUID()});
 assert.equal((await invoke('desktop.status',{})).status,'ok');
 assert.equal(prepared,0);
 const r=await invoke('desktop.inspect',{window:'Fixture'});
 assert.equal(r.reason,'desktop_session_changed');
 assert.equal(prepared,1);
 await s.close();
 assert.equal((await provider.lastStop(binding)).displayReturned,false);
});



async function endpoint(t,engine='codex',opts={}){
 const dir=await mkdtemp(join(stage,'channels-'));
 const manager=new RunnerManager(join(dir,'testing'));
 const {runner}=await manager.handle({action:'save',runner:{name:'desk',platform:'windows',host:'192.0.2.30',username:'fixture',port:22,workdir:''}});
 const {runners:[active]}=await manager.handleWeb({action:'list'});
 if(!opts.withoutGrant)await manager.handleWeb({action:'desktop',id:runner.id,desktopAllowed:true,desktopVersion:active.desktopVersion});
 const {provider,binding}=await setup(t,opts);
 binding.scope=opts.scope??binding.scope;
 const selected=await manager.boundTarget();
 binding.target={purpose:selected.purpose,revision:selected.revision,alias:selected.alias};
 const live=new CoffeeTools(provider);
 const server=createServer((req,res)=>void live.handle(req,res));
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const url='http://127.0.0.1:'+server.address().port+'/coffee-tools';
 const access=live.open(url,{...binding,engine,workspace:dir,manager});
 t.after(async()=>{await live.close();server.closeAllConnections();server.close();});
 const begin=()=>live.begin(binding.scope,binding.task,'测试',randomUUID());
 const invoke=async(tool,args)=>JSON.parse((await requestTool(access,tool,args,undefined,randomUUID())).content[0].text);
 const find=async query=>(await invoke('search',{query})).matches[0];
 const call=(cap,args={})=>invoke(engine==='pi'?'call':cap.name.split('.')[1],{handle:cap.handle,arguments:args});
 await begin();
 return {find,call,begin,provider,binding,manager,invoke,work:()=>live.desktopWork(binding.scope,binding.task),finish:()=>live.finish(binding.scope,binding.task),settle:()=>live.settle(binding.scope,binding.task),stop:()=>live.end(binding.scope,binding.task)};
}
test('V2 HTTP registry exposes task-bound REPOR to Codex and Pi, including an offline failure',async t=>{
 for(const engine of ['codex','pi']){
  const f=await endpoint(t,engine);
  const report=await f.find('report');
  assert.equal(report?.name,'work.report');
  const inspect=await f.find('desktop.inspect');
  const failed=await f.call(inspect,{image:true});
  assert.equal(failed.reason,'window_required');
  assert.ok(failed.eventId);
  const reply=await f.call(report,{eventId:failed.eventId,cause:'Window selector missing'});
  assert.equal(reply.status,'verified');
  assert.equal(reply.eventId,failed.eventId);
  const [record]=await f.provider.events(f.binding,{eventId:failed.eventId});
  assert.equal(record.notes[0].cause,'Window selector missing');
  await f.begin();
  assert.equal((await f.call(report,{eventId:failed.eventId,cause:'Stale'})).status,'refused');
 }
});

test('a rejected runner command without a desktop grant remains reportable and cannot forge account context',async t=>{
 const f=await endpoint(t,'codex',{withoutGrant:true});
 const exec=await f.find('runner.exec'),report=await f.find('report');
 const failed=await f.call(exec,{environment:'posix',command:'no-op'});
 assert.equal(failed.reason,'unsupported_environment');
 assert.ok(failed.eventId);
 assert.equal((await f.call(report,{eventId:failed.eventId,scope:'another',cause:'x'})).reason,'invalid_arguments');
 const reply=await f.call(report,{eventId:failed.eventId,cause:'Wrong target environment'});
 assert.equal(reply.eventId,failed.eventId);
 assert.equal((await f.provider.events(f.binding)).length,1);
 const other=await endpoint(t,'pi');
 assert.equal((await other.call(await other.find('report'),{eventId:failed.eventId,cause:'x'})).reason,'report_not_found');
 assert.equal((await other.provider.events(other.binding)).length,0);
});

test('a trusted process reminder is carried by an actual model tool response without polling on discovery',async t=>{
 let samples=0;
 const job={pid:102,sessionId:2,createdAt:String(BigInt(Date.now()-10000)*10000n+621355968000000000n)};
 const f=await endpoint(t,'codex',{processSnapshot:async()=>{
  samples++;
  return {complete:true,observedAt:Date.now(),totalMB:8192,availableMB:1300,processes:[{...job,workingSetMB:109}]};
 }});
 await f.provider.work(f.binding).register({source:'runner',launchId:'trusted',...job});
 const inspect=await f.find('desktop.inspect');
 await f.call(await f.find('desktop.status'));
 assert.equal(samples,0);
 const first=await f.call(inspect,{image:true});
 assert.equal(first.reason,'window_required');
 assert.match(first.reminder,/109 MB/);
 assert.equal((await f.call(inspect,{image:true})).reminder,undefined);
});

test('only an independently settled save-dialog reply clears pending on the V2 turn',async()=>{
 const {DesktopTurn}=await load('src/host/tool-registry/desktop');
 const signal=new AbortController().signal;
 const raw={id:'device',status:'effect_unknown',reason:'pending_receipt',dispatch:'sent',
   progress:'waiting_reopen',fileEvidence:{state:'disk_verified'}};
 for(const [reply,settled] of [[{status:'ok',result:raw},true],[{status:'effect_unknown',result:raw},false],
    [{status:'ok',result:{...raw,fileEvidence:undefined}},false],[{status:'ok',result:{...raw,dispatch:'unknown'}},false]]){
   const turn=new DesktopTurn({open:async()=>({invoke:async req=>req.name==='desktop.run'?reply:
    {status:'ok',result:{status:'observed',access:'control',view:'v'}}})},{current:async()=>true},'control');
   await turn.invoke('desktop.inspect',{},signal,randomUUID());
   const result=await turn.invoke('desktop.run',{base:'v'},signal,randomUUID());
   assert.equal(result.status,settled?'verified':'effect_unknown');
   if(settled){
    assert.equal(result.deviceStatus,'effect_unknown');
    assert.equal(result.deviceReason,'pending_receipt');
    assert.equal(result.reason,undefined);
    assert.equal(result.progress,'waiting_reopen');
   }
 }
});

test('the optional Host finish hook receives a deduplicated reminder while the turn still owns the desktop',async t=>{
 const notices=[];
 const job={pid:105,sessionId:2,createdAt:String(BigInt(Date.now()-2000)*10000n+621355968000000000n)};
 const f=await endpoint(t,'pi',{
  processSnapshot:async()=>({complete:true,observedAt:Date.now(),totalMB:8192,availableMB:1300,processes:[{...job,workingSetMB:147}]}),
  onReminder:async(binding,notice)=>notices.push({task:binding.task,notice})
 });
 assert.equal((await f.call(await f.find('desktop.inspect'),{image:true})).reason,'window_required');
 await f.provider.work(f.binding).register({source:'runner',launchId:'owned',...job});
 await f.finish();
 await f.finish();
 assert.equal(notices.length,1);
 assert.equal(notices[0].task,f.binding.task);
 assert.match(notices[0].notice,/147 MB/);
});

test('V2 withdraws the private turn capability exactly once, including before the first observe',async t=>{
 const {binding,grant,provider}=await setup(t);
 let stopped=0;
 grant.stopped=()=>{stopped++;};
 authorize(binding,grant);
 const s=await provider.open(binding);
 await Promise.all([s.close(),s.close()]);
 assert.equal(stopped,1);
 await assert.rejects(provider.open(binding),/desktop_not_authorized/);
});

test('V2 overlay type checks against the shipped Provider API and V2 base types',async()=>{
 const {readdir}=await import('node:fs/promises');
 const declarations=join(stage,'api');
 await mkdir(declarations);
 for(const filename of await readdir(join(root,'provider'))){
   if(filename.endsWith('.d.mts'))await writeFile(join(declarations,filename),await readFile(join(root,'provider',filename)));
 }
 if(!existsSync(join(declarations,'contract.d.mts'))){
   const original=await readFile(join(root,'contract/desktop-provider.ts'),'utf8');
   await writeFile(join(declarations,'contract.d.mts'),original.slice(0,original.indexOf('\nexport function desktopDirectory(')));
 }
 const options={noEmit:true,target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.NodeNext,
   moduleResolution:ts.ModuleResolutionKind.NodeNext,strict:true,skipLibCheck:true,types:['node'],
   typeRoots:[join(deps,'@types')],paths:{'@pi-coffee/desktop-provider':[join(declarations,'index.d.mts')],
   typebox:[join(deps,'typebox/build/index.d.mts')],'typebox/*':[join(deps,'typebox/build/*/index.d.mts')]}};
 const changed=['desktop-display','desktop-r10','desktop-authority','tool-registry/service','tool-registry/desktop','tool-registry/client']
   .map(name=>'src/host/'+name+'.ts');
 const host=ts.createCompilerHost(options);
 const overlaid=new Map(await Promise.all(changed.map(async name=>[resolve(source,name).toLowerCase(),await readFile(join(overlay,name),'utf8')])));
 const exists=host.fileExists;
 host.fileExists=name=>overlaid.has(resolve(name).toLowerCase())||exists(name);
 const original=host.readFile;
 host.readFile=name=>overlaid.get(resolve(name).toLowerCase())??original(name);
 const program=ts.createProgram(changed.map(f=>join(source,f)),options,host);
 const errors=changed.flatMap(name=>{
   const file=program.getSourceFile(join(source,name));
   assert.ok(file,name);
   return [...program.getSyntacticDiagnostics(file),...program.getSemanticDiagnostics(file)]
    .map(d=>name+' TS'+d.code+' '+ts.flattenDiagnosticMessageText(d.messageText,' '));
 });
 assert.deepEqual(errors,[]);
});

test('a preflight denial keeps the original event, reports not_sent and never exposes private error text',async t=>{
 const f=await endpoint(t,'codex',{initializeTurn:async()=>{throw Error('private failure location /tmp/secret');}});
 const failed=await f.call(await f.find('desktop.inspect'),{window:'Sample'});
 assert.equal(failed.status,'refused');
 assert.equal(failed.dispatch,'not_sent');
 assert.equal(failed.reason,'desktop_unavailable');
 assert.ok(failed.eventId);
 const events=await f.provider.events(f.binding);
 assert.equal(events.length,1);
 assert.equal(events[0].eventId,failed.eventId);
 assert.equal(events[0].system.tool,'desktop.open');
 assert.doesNotMatch(JSON.stringify([failed,events]),/private failure|secret/);
});

test('the unnamed Host can open a desktop and cannot collide with an account using the reserved spelling',async t=>{
 for(const [scope,expected] of [['','@local'],['@local','@@local'],['named','named']]){
  let selected;
  const f=await endpoint(t,'codex',{scope,initializeTurn:async b=>{selected=b.scope;return {};}});
  const response=await f.call(await f.find('desktop.inspect'),{image:true});
  assert.equal(response.reason,'window_required');
  assert.equal(selected,expected);
  const [item]=await f.provider.events({scope:expected,task:f.binding.task});
  assert.equal(item.eventId,response.eventId);
  assert.equal((await f.call(await f.find('report'),{eventId:item.eventId,actual:'no selector'})).status,'verified');
 }
});

test('a normal completion samples once, explicit stop skips it, a delayed close cannot retire a replacement',async t=>{
 for(const cancel of [false,true]){
  const seen=[];
  const job={pid:204,sessionId:2,createdAt:String(BigInt(Date.now()-2000)*10000n+621355968000000000n)};
  const f=await endpoint(t,'pi',{processSnapshot:async()=>({complete:true,observedAt:Date.now(),totalMB:8192,
    availableMB:1300,processes:[{...job,workingSetMB:85}]}),onReminder:async(_b,note)=>seen.push(note)});
  await f.call(await f.find('desktop.inspect'),{image:true});
  await f.provider.work(f.binding).register({source:'runner',launchId:'owned',...job});
  if(cancel)f.stop();
  await Promise.all([f.settle(),f.settle()]);
  assert.equal(seen.length,cancel?0:1);
  await f.begin();
  assert.ok(await f.find('desktop.status'));
 }
});

test('a private display registration needs exact account and device, explicit permission and a single cached operator',async t=>{
 const {registeredDisplays}=await load('src/host/desktop-display');
 const {binding,grant}=await setup(t);
 const file=join(grant.runnerRoot,'fixture-display.json');
 const id=randomUUID(),credentialFile=join(grant.runnerRoot,id+'.'+randomUUID()+'.password');
 const row={id,host:'192.0.2.12',username:'fixture',port:22,platform:'windows',credentialFile};
 const revision=createHash('sha256').update(JSON.stringify(row)).digest('hex');
 binding.target={purpose:'testing',alias:id.slice(0,8),revision};
 await writeFile(join(grant.runnerRoot,'runners.json'),JSON.stringify({version:1,runners:[row]}));
 const policy={scope:binding.scope,revision,allowReconnect:true,allowLogin:false,
   reuseRunnerCredential:true,domain:'FIXTURE',fingerprint:'f'.repeat(64)};
 await writeFile(file,JSON.stringify({version:1,devices:[policy]}),{mode:0o600});
 let created=0,registration;
 const init=registeredDisplays(file,undefined,{
  freeRdpConnector:r=>{registration=r;return async()=>{};},
  createWindowsDisplay:async options=>{
    assert.equal(options.allowReconnect,true);assert.equal(options.allowLogin,false);
    created++;return async()=>({ready:false,reason:'display_busy'});
  }
 });
 assert.equal((await init({...binding,scope:'other'},grant)).prepareDisplay,undefined);
 assert.equal((await init({...binding,target:{...binding.target,revision:'e'.repeat(64)}},grant)).prepareDisplay,undefined);
 const first=await init(binding,grant);
 const second=await init(binding,grant);
 assert.equal(created,1);
 assert.equal(first.prepareDisplay,second.prepareDisplay);
 assert.equal(registration.host,row.host);
 await writeFile(credentialFile,'fixture-only',{mode:0o600});
 assert.equal(await registration.password(binding.signal),'fixture-only');
 await writeFile(file,JSON.stringify({version:1,devices:[{...policy,reuseRunnerCredential:false}]}));
 await assert.rejects(registration.password(binding.signal));
 assert.equal((await init(binding,grant)).prepareDisplay,undefined);
});

test('the Host can bind expected text, verify the original operation across turns and register launches without adding model tools',async t=>{
 let actual,session;
 const f=await endpoint(t,'pi',{initializeTurn:async(b,grant)=>{actual=grant;return {};},
   processSnapshot:async()=>({complete:true,observedAt:Date.now(),totalMB:8192,availableMB:1600,processes:[]})});
 const original=f.provider.open;
 f.provider.open=async b=>(session=await original(b));
 const work=f.work();
 const spec={path:'C:\\output.txt',expectedText:'Sample'};
 await work.expectDocument(spec);
 spec.expectedText='changed';
 assert.equal((await f.call(await f.find('desktop.inspect'),{image:true})).reason,'window_required');
 assert.equal((await actual.saveTarget()).expectedText,'Sample');
 assert.equal(await work.verifyReopenedText('original',{openedPath:spec.path,ref:'control'}),false);
 const job={pid:101,sessionId:2,createdAt:String(BigInt(Date.now()-2000)*10000n+621355968000000000n)};
 const {ref}=await work.register({source:'runner',launchId:'verified-start',...job});
 assert.ok(ref);
 await work.retain(ref,'requested');
 await f.begin();
 await assert.rejects(work.expectDocument(null),/binding_changed/);
 assert.equal((await f.call(await f.find('desktop.inspect'),{image:true})).reason,'window_required');
 assert.equal((await actual.saveTarget()).expectedText,'Sample');
 let invoked;
 session.verifyReopenedText=async(id,info)=>{invoked={id,info};return true;};
 const proof={openedPath:spec.path,ref:'control'};
 assert.equal(await f.work().verifyReopenedText('original',proof),true);
 assert.deepEqual(invoked,{id:'original',info:proof});
 assert.equal(await f.find('work.verifyReopenedText'),undefined);
 await f.work().expectDocument(null);
 assert.equal(await actual.saveTarget(),undefined);
 await f.work().expectDocument(spec);
 const change=async desktopAllowed=>{
  const {runners:[row]}=await f.manager.handleWeb({action:'list'});
  await f.manager.handleWeb({action:'desktop',id:row.id,desktopAllowed,desktopVersion:row.desktopVersion});
 };
 await change(false);
 assert.equal(await actual.saveTarget(),undefined);
 await change(true);
 await f.begin();
 await f.call(await f.find('desktop.inspect'),{image:true});
 assert.equal(await actual.saveTarget(),undefined);
 const denied=await endpoint(t,'codex',{withoutGrant:true});
 assert.equal(denied.work(),undefined);
 f.stop();
 assert.equal(f.work(),undefined);
});
