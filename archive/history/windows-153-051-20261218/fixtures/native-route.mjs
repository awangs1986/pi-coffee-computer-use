// Independent fixture on Windows. Uses only local synthetic accounts, no GUI or real models.
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {randomUUID,createHash} from 'node:crypto';
import {tmpdir} from 'node:os';
import {mkdtemp,rm,mkdir,writeFile} from 'node:fs/promises';
if(process.platform!=='win32')throw Error('Windows fixture required');
const load=file=>import(pathToFileURL(join(process.cwd(),'dist',file.endsWith('.mjs')?file:file+'.js')).href);
const {ToolSessions}=await load('src/host/tool-registry/service');
const {desktopCapabilities}=await load('src/host/tool-registry/desktop');
const {ToolRegistry}=await load('src/host/tool-registry/registry');
const {requestTool}=await load('src/host/tool-registry/client');
const ask=async(ctx,name,args)=>JSON.parse((await requestTool(ctx,name,args)).content[0].text);
const call=async(ctx,name,args)=>{
 const search=await ask(ctx,'search',{query:name});
 assert.equal(search.matches[0].name,name);
 return ask(ctx,'call',{handle:search.matches[0].handle,arguments:args});
};
const results=[];
const accepted=(code,evidence)=>results.push({code,trace:code+'-'+randomUUID(),status:'PASS',evidence});

const {RunnerManager}=await load('src/host/runners');
const {remoteGuidance}=await load('src/host/desktop/routing');
const {DesktopBridge}=await load('packages/desktop-runner/bridge');
const {SshWire}=await load('packages/desktop-runner/ssh-wire.mjs');
const {PassThrough}=await import('node:stream');
const root=await mkdtemp(join(tmpdir(),'coffee-route-'));
const {CodexSessionFactory}=await load('src/host/codex-adapter');
const {RpcPiSessionFactory}=await load('src/host/pi-adapter');
const {resolveHostPiExtensions}=await load('src/host/pi-extensions');
const {desktopEvaluation}=await import(pathToFileURL(join(process.cwd(),'scripts/lib/desktop-profile.mjs')).href);
const engine=process.argv[2];
assert(['codex','pi'].includes(engine));
const delay=ms=>new Promise(ok=>setTimeout(ok,ms));
let session,factory,activeStep,thread,failed,settled=0,markerSeen=0,compactRequests=0,requestCount=0;
let recentMarker,latestEndpoint,latestHandle,principal,cliStarts=0,closedTokens=0,decls=0;
const observer={writeCount:0,staleChecks:0,staleRejections:0,readReceipts:0,retired:0,summaryBlocked:0};
const question='继续读取测试窗口的最新状态。';
const homes=join(root,'agent'),workspace=join(root,'work');
const liveGuard=(ok,message)=>{if(!ok)throw Error(message);};
function handleFrom(body,name){
 if(typeof body==='string'){try{return handleFrom(JSON.parse(body),name);}catch{return;}}
 if(!body||typeof body!=='object')return;
 if(body.name===name&&typeof body.handle==='string')return body.handle;
 for(const child of Object.values(body).reverse()){
  const handle=handleFrom(child,name);if(handle)return handle;
 }
}
async function model(req,res){
 let raw='';for await(const block of req)raw+=block;
 const body=JSON.parse(raw),codex=engine==='codex';
 const content=codex?body.input:body.messages;
 const id='qa_'+(++requestCount);
 const declarations=body.tools??[],visible=JSON.stringify(declarations);
 const summary=activeStep==='compact';
 const prep=activeStep==='prep';
 const chat=activeStep==='chat';
 const point=activeStep==='qa';
 let tool,args,message='CHECKED '+('This conversation follows the selected synthetic environment. '.repeat(110));
 if(summary||prep){
  liveGuard(!visible.includes('coffee_tools')&&!visible.includes('coffee_desktop'),'client exposed tools to preparation');
  compactRequests++;
  await assert.rejects(ask(latestEndpoint,'search',{query:'desktop.inspect'}));
  observer.summaryBlocked++;
  if(!codex){
   const synthesis=body.messages.find(x=>x.role==='user');
   liveGuard(body.messages.some(m=>String(m.content).startsWith('PI_HANDOFF_SYNTHESIS')),'not an explicit Handoff');
   const refs=[JSON.parse(synthesis.content).sources.find(x=>x.role==='user').id];
   message=JSON.stringify({status:'active',nextAction:'Continue the test',claims:[{id:'record',kind:'nextAction',text:'Continue the test',refs}],steps:[],exactValues:[]});
  }else message='Continue the same synthetic task.';
 }else if(point){
  if(codex){
   const tables=declarations.filter(t=>JSON.stringify(t).includes('mcp__coffee_tools'));
   const hints=content.filter(x=>x.type==='message').flatMap(x=>Array.isArray(x.content)?x.content:[])
     .flatMap(v=>v.text?.split('\n')??[]).filter(l=>l.startsWith('- mcp__coffee_tools:'));
   liveGuard(hints.length===1&&tables.length<=1,'unexpected Codex MCP preamble count '+hints.length+'/'+tables.length);
   liveGuard(!visible.includes('mcp__coffee_desktop')&&!raw.includes('- mcp__coffee_desktop:'),'duplicate legacy desktop');
  }else{
   const list=declarations.flatMap(d=>d.function?.name??[]).filter(x=>/coffee_(desktop|tools)_/.test(x));
   assert.deepEqual(list.sort(),['coffee_tools_call','coffee_tools_search']);
  }
  decls++;
  const turnCall=principal.call++;
  liveGuard(turnCall<3,'unexpected extra inference');
  if(turnCall===0){tool='search';args={query:'desktop.inspect'};}
  else if(turnCall===1){
   latestHandle=handleFrom(content,'desktop.inspect');
   liveGuard(latestHandle,'no handle delivered to adapter');
   tool='call';args={handle:latestHandle,arguments:{window:'Synthetic'}};
  }else{
   const text=JSON.stringify(content);
   liveGuard(!!recentMarker&&text.includes(recentMarker),'native client did not receive this fresh observation');
   liveGuard(text.includes('sshme'),'client lost the selected purpose');
   markerSeen++;observer.readReceipts++;
  }
 }else if(!chat)throw Error('unexpected fixture phase');
 if(!codex){
  const delta=tool?{role:'assistant',tool_calls:[{index:0,id:'tool_'+id,type:'function',
    function:{name:'coffee_tools_'+tool,arguments:JSON.stringify(args)}}]}:{role:'assistant',content:message};
  res.writeHead(200,{'content-type':'text/event-stream',connection:'close'});
  for(const choice of [{index:0,delta,finish_reason:null},{index:0,delta:{},finish_reason:tool?'tool_calls':'stop'}]){
   res.write('data: '+JSON.stringify({id,object:'chat.completion.chunk',created:1,model:'fixture',choices:[choice]})+'\n\n');
  }
  res.end('data: [DONE]\n\n');return;
 }
 const response={id,object:'response',created_at:1,status:'in_progress',model:body.model,output:[]};
 const item=tool?{type:'function_call',id:'fc_'+id,call_id:'call_'+id,namespace:'mcp__coffee_tools',name:tool,arguments:JSON.stringify(args)}:
   {type:'message',id:'msg_'+id,role:'assistant',status:'completed',content:[{type:'output_text',text:message,annotations:[]}]};
 res.writeHead(200,{'content-type':'text/event-stream'});let sequence=0;
 const emit=(type,data)=>res.write('event: '+type+'\ndata: '+JSON.stringify({type,sequence_number:sequence++,...data})+'\n\n');
 emit('response.created',{response});
 emit('response.output_item.added',{output_index:0,item:tool?{...item,arguments:''}:{...item,status:'in_progress',content:[]}});
 if(tool){
  emit('response.function_call_arguments.delta',{item_id:item.id,output_index:0,delta:item.arguments});
  emit('response.function_call_arguments.done',{item_id:item.id,output_index:0,arguments:item.arguments});
 }else emit('response.output_text.delta',{item_id:item.id,output_index:0,content_index:0,delta:message});
 emit('response.output_item.done',{output_index:0,item});
 emit('response.completed',{response:{...response,status:'completed',output:[item]}});res.end();
}
const fake=createServer((req,res)=>{
 if(!req.url.endsWith('/responses')&&!req.url.endsWith('/chat/completions'))return res.writeHead(404).end();
 void model(req,res).catch(e=>{failed=e;res.writeHead(400);res.end('fixture rejected');});
});
fake.listen(0,'127.0.0.1');await once(fake,'listening');
const localUrl='http://127.0.0.1:'+fake.address().port;
const config={...desktopEvaluation,model_provider:'fixture','model_providers.fixture.name':'fixture',
 'model_providers.fixture.base_url':localUrl+'/v1','model_providers.fixture.wire_api':'responses','model_providers.fixture.requires_openai_auth':false,
 'mcp_servers.coffee_tools.tools.search.approval_mode':'approve','mcp_servers.coffee_tools.tools.call.approval_mode':'approve'};
async function startSession(){
 const previous=thread;
 cliStarts++;
 if(engine==='codex'){
  factory=new CodexSessionFactory({cwd:workspace,codexHome:homes,cliPath:process.argv[3],sandbox:'read-only',approvalPolicy:'never',
   desktopContext:async()=>{
    const current=agent;
    return {...current,reportToolsReady:ready=>{current.reportToolsReady(ready);if(ready)observer.inventory=(observer.inventory??0)+1;}};
   },args:Object.entries(config).flatMap(([k,v])=>['-c',k+'='+JSON.stringify(v)])});
  session=await factory.create({sessionId:thread??'fixture',requireExisting:!!thread});
  thread=session.threadId;
  session.onEvent(e=>{if(e.type==='agent_settled')settled++;});
 }else{
  const sessionId=thread??randomUUID();
  factory=new RpcPiSessionFactory({agentDir:homes,cwd:workspace,provider:'fixture',model:'fixture',sessionDir:join(root,'sessions'),
   args:['--offline','--no-skills','--no-extensions'],extensions:resolveHostPiExtensions({PI_COFFEE_SUBAGENTS:'off',PI_COFFEE_WEB:'off',PI_COFFEE_LSP:'off'}),
   env:{PI_OFFLINE:'1',PI_COFFEE_INITIAL_MODE:'work',PI_COFFEE_SCHEDULER_DIR:join(root,'admission')}});
  session=await factory.create({sessionId,desktop:agent,requireExisting:!!thread});
  if(previous)liveGuard((await session.getHistory()).entries.some(e=>e.kind==='user'),'Pi resume lost previous entries');
  thread=sessionId;
 }
 liveGuard(!previous||thread===previous,'native identity changed');
}
async function stopSession(){
 await session?.stop();session=undefined;
 await factory?.close?.();factory=undefined;
}
async function runTurn(){
 activeStep='qa';principal={call:0};recentMarker=undefined;
 const before=settled,prior=markerSeen;
 await session.prompt(question);
 for(let k=0;k<1200;k++){
  if(failed)throw failed;
  if(engine==='codex'?settled>before:(principal.call>=3&&!(await session.getState()).isStreaming))break;
  await delay(25);
 }
 liveGuard(principal.call===3&&markerSeen===prior+1,'inference did not complete');
 if(engine==='codex')liveGuard(settled>before,'Codex turn did not settle');
 else liveGuard(!(await session.getState()).isStreaming,'Pi turn did not settle');
 activeStep=undefined;
}

const sessions=new ToolSessions();
const svc=createServer((req,res)=>void sessions.handle(req,res));svc.listen(0,'127.0.0.1');await once(svc,'listening');
const url='http://127.0.0.1:'+svc.address().port+'/coffee-tools';
const scope='qa',task='synthetic',createdAt='test-generation';
const bridge=new DesktopBridge({root:join(root,'bridge'),bind:'127.0.0.1',port:0,ssh:'all',manual:false});
let source=new RunnerManager(join(root,'personal'),'sshme');
const defaults=new RunnerManager(join(root,'testing'));
let dropConnection;let workspaces={lookup:async id=>({id,createdAt,workspaceKind:id==='chat'?'chat':'project',engine})};
const open=async(handler,name)=>(await handler.handle({action:'save',runner:{
 name,host:name+'.invalid',username:'observer',port:22,platform:'windows',workdir:''}})).runner;
let defaultReads=0,wrong=0,reads=0,writes=0,starts=0,offline=false,current,agent;
const readiness=async(_id,op)=>{
 assert.equal(op.kind,'test');
 return {code:0,stdout:'coffee-runner-ready',stderr:''};
};
try{
 await bridge.start();
 const normal=await open(defaults,'decoy');
 const approval=await open(source.forConversation(task),'simulated');
 const personal=source.forConversation(task);
 personal.run=readiness;defaults.run=async()=>{wrong++;throw Error('unexpected invocation');};
 // Register two synthetic destinations with the same window label. Replace only the physical link.
 const target=next=>{
  if(!next)return;
  const marker=randomUUID();
  return {...next,match:async tag=>{assert.equal(marker,tag);return next.valid;},
   launch:async()=>{throw Error('legacy launch');},
   connectSsh:async()=>{
    starts++;
    if(offline)throw Error('desktop_ssh_failed');
    const a=new PassThrough(),b=new PassThrough(),peer=new SshWire(a,b,'device'),wire=new SshWire(b,a,'host');
    dropConnection=()=>peer.terminate();
    peer.on('message',raw=>{
     const m=JSON.parse(raw);
     const out=(type,fields={})=>peer.send(JSON.stringify({epoch:m.epoch,id:m.id,grant:m.grant,type,...fields}));
     if(m.type==='grant')out('granted');
     if(m.type==='stop'){out('stopped');setImmediate(()=>peer.terminate());}
     if(m.type!=='call')return;
     if(m.tool==='run')writes++;
     else if(next.purpose==='testing')defaultReads++;
     else reads++;
     if(m.args.window!=='Synthetic')wrong++;
     out('result',{result:{status:'observed',view:(recentMarker=randomUUID()),windowId:'one'}});
    });
    setImmediate(()=>peer.send(JSON.stringify({v:2,marker,window:'Synthetic',maxAccess:'view'})));
    return wire;
   }};
 };
 const desktop={enabled:true,status:(s,t)=>bridge.status(s,t),
   select:(s,t,next)=>{current=target(next);bridge.select(s,t,current);}};
 const route=()=>remoteGuidance(scope,{workspaces,sshme:source,runners:defaults},desktop,{registry:true});
 const sim=async()=>{
  const ctx=bridge.openAgent({scope,task,engine,generation:createdAt,registry:true,current:async()=>true,
   changed:pending=>{
    if(!pending)return;
    assert.equal(pending.access,'view');
    void bridge.handle(scope,{action:'connect',conversationId:task,requestId:pending.id,access:'view',...pending.auto},async()=>true);
   }});
  ctx.reportToolsReady(true);
  const caps=desktopCapabilities('observe',{open:async()=>ctx,status:()=>bridge.status(scope,task)});
  return sessions.open(url,{scope,task,mode:'observe',target:async()=>current,current:async()=>true,extensions:caps.capabilities,
     dispose:()=>{caps.dispose();ctx.dispose?.();}});
 };
 agent=await sim();
 const user=source.forConversation(task);
 user.run=readiness;
 const confirm=await user.handle({action:'sshme',id:approval.id,request:'Read the fixture'},true);
 await route()(task,confirm.prompt,confirm.requestId);
 assert.equal(current.purpose,'sshme');
 const alias=approval.id.slice(0,8);
 await mkdir(homes);await mkdir(workspace);
 if(engine==='pi'){
  await writeFile(join(homes,'models.json'),JSON.stringify({providers:{fixture:{baseUrl:localUrl+'/v1',api:'openai-completions',apiKey:'synthetic',
   models:[{id:'fixture',name:'fixture',reasoning:false,input:['text'],contextWindow:1000000,maxTokens:4096}]}}}));
  await writeFile(join(homes,'settings.json'),JSON.stringify({compaction:{enabled:false,keepRecentTokens:20,reserveTokens:1024},retry:{enabled:false}}));
 }
 await startSession();
 const trace=[];
 for(let i=1;i<=10;i++){
  const stage=({3:'reopen',5:engine==='pi'?'Handoff':'compact',8:'reconnect'})[i]??'continue';
  if(i===3||i===8){
   await stopSession();
   await assert.rejects(ask(agent,'search',{query:'desktop.inspect'}));
   closedTokens++;
   source=new RunnerManager(join(root,'personal'),'sshme');
   agent=await sim();await startSession();
  }
  if(i===5){
   activeStep='compact';
   let timer;
   try{
    await Promise.race([session.compact(),new Promise((_,fail)=>{timer=setTimeout(()=>fail(Error('compact timeout')),40000);})]);
   }finally{clearTimeout(timer);activeStep=undefined;}
   if(failed)throw failed;
   liveGuard(compactRequests===1&&observer.summaryBlocked===1,'missing independent summary evidence');
  }
  sessions.begin(scope,task);
  await route()(task,'继续');
  liveGuard(current.purpose==='sshme'&&current.alias===alias&&await current.valid(),'selected destination changed');
  if(latestHandle){
   observer.staleChecks++;
   const stale=await ask(agent,'call',{handle:latestHandle,arguments:{window:'Synthetic'}});
   liveGuard(stale.status==='refused'&&stale.dispatch==='not_sent','old handle accepted');
   observer.staleRejections++;
  }
  latestEndpoint=agent;
  await runTurn();
  const status=await bridge.status(scope,task);
  liveGuard(status.state==='view'&&status.target.alias===alias&&status.purpose==='sshme','not the selected window');
  if(i===7){dropConnection();await delay(70);liveGuard((await bridge.status(scope,task)).access==='none','write access survived disconnect');}
  trace.push({turn:i,event:stage,purpose:status.purpose,readCount:reads,replied:markerSeen});
  sessions.end(scope,task);bridge.stop(scope,task);
  await assert.rejects(ask(agent,'search',{query:'desktop.inspect'}));
  observer.retired++;
  await delay(70);
 }
 offline=true;sessions.begin(scope,task);await route()(task,'继续');
 const unreachable=await call(agent,'desktop.inspect',{window:'Synthetic'});
 assert.equal(unreachable.reason,'desktop_ssh_failed');
 assert.deepEqual([reads,writes,defaultReads,wrong],[10,0,0,0]);
 await source.forConversation(task).handle({action:'unbind'});
 sessions.begin(scope,task);await route()(task,'continue');
 assert.equal(current.purpose,'testing');
 const old=await ask(agent,'call',{handle:latestHandle,arguments:{window:'Synthetic'}});
 assert.equal(old.reason,'stale_handle');
 assert.deepEqual([reads,writes,defaultReads,wrong],[10,0,0,0]);
 liveGuard(closedTokens===2&&observer.retired===10&&observer.staleRejections===9&&decls===30,'incomplete lifecycle');
 offline=false;
 const after=await call(agent,'desktop.inspect',{window:'Synthetic'});
 assert.equal(after.purpose,'testing');assert.equal(after.status,'observed');
 assert.deepEqual([reads,writes,defaultReads,wrong],[10,0,1,0]);
 const data={engine,trace,clientStarts:cliStarts,closedTokens,compactRequests,observer,defaultReadsBeforeUnbind:0,
   defaultReadsAfterUnbind:defaultReads,staleAfterUnbind:old.reason,unavailable:unreachable.reason,cliTurnReceipts:markerSeen,
   readOnly:true,provider:'loopback',window:'synthetic',realModel:false};
 console.log('WINDOWS_ROUTE_OK '+JSON.stringify(data));
}finally{
 await stopSession();
 sessions.close();svc.closeAllConnections();svc.close();fake.closeAllConnections();fake.close();
 await bridge.close();await rm(root,{recursive:true,force:true,maxRetries:3});
}
