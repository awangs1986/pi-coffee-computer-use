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
const sessions=new ToolSessions();
const svc=createServer((req,res)=>void sessions.handle(req,res));svc.listen(0,'127.0.0.1');await once(svc,'listening');
const url='http://127.0.0.1:'+svc.address().port+'/coffee-tools';
const scope='qa',task='synthetic',createdAt='test-generation';
const bridge=new DesktopBridge({root:join(root,'bridge'),bind:'127.0.0.1',port:0,ssh:'all',manual:false});
let source=new RunnerManager(join(root,'personal'),'sshme');
const defaults=new RunnerManager(join(root,'testing'));
let workspaces={lookup:async id=>({id,createdAt,workspaceKind:id==='chat'?'chat':'project',engine:'codex'})};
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
     out('result',{result:{status:'observed',view:randomUUID(),windowId:'one'}});
    });
    setImmediate(()=>peer.send(JSON.stringify({v:2,marker,window:'Synthetic',maxAccess:'view'})));
    return wire;
   }};
 };
 const desktop={enabled:true,status:(s,t)=>bridge.status(s,t),
   select:(s,t,next)=>{current=target(next);bridge.select(s,t,current);}};
 const route=()=>remoteGuidance(scope,{workspaces,sshme:source,runners:defaults},desktop,{registry:true});
 const sim=async()=>{
  const ctx=bridge.openAgent({scope,task,engine:'codex',generation:createdAt,registry:true,current:async()=>true,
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
 const conversations=['message','continue','clear','resume','reopen'];
 for(const op of conversations){
  if(op==='clear'||op==='reopen')source=new RunnerManager(join(root,'personal'),'sshme');
  assert.equal(await route()('chat','simple question'),undefined);assert.equal(current,undefined);
 }
 const work=await route()(task,'explain the code');
 assert(!work.text);assert.equal(current.alias,normal.id.slice(0,8));
 const snap=current;
 await defaults.handle({action:'save',runner:{...normal,host:'new.invalid'}});
 assert.equal(await snap.valid(),false);
 const changed=await route()(task,'explain the code');
 assert(!changed.text);assert.notEqual(work.revision,changed.revision);
 assert.deepEqual([starts,writes,defaultReads,reads,wrong],[0,0,0,0,0]);
 accepted('D07',{seam:'remoteGuidance with synthetic Chat transitions and RunnerManager restart',
    conversations,workBound:true,workConfigChange:true,starts,writes,reads});
 agent=await sim();
 const user=source.forConversation(task);
 user.run=readiness;
 const confirm=await user.handle({action:'sshme',id:approval.id,request:'Read the fixture'},true);
 await route()(task,confirm.prompt,confirm.requestId);
 assert.equal(current.purpose,'sshme');
 const alias=approval.id.slice(0,8);
 const routeLog=[];
 let stale;
 for(let i=1;i<=10;i++){
  const step=({3:'reopen',5:'compact-boundary',8:'reconnect'})[i]??'continue';
  if(step==='reopen'||step==='reconnect'){
   agent.dispose();source=new RunnerManager(join(root,'personal'),'sshme');agent=await sim();
  }
  sessions.begin(scope,task);
  await route()(task,'continue');
  assert.equal(current.purpose,'sshme');assert.equal(current.alias,alias);assert(await current.valid());
  const answer=await call(agent,'desktop.inspect',{window:'Synthetic'});
  assert.equal(answer.status,'observed');assert.equal(answer.target.alias,alias);
  assert.equal(answer.purpose,'sshme');assert.equal(answer.access,'view');
  routeLog.push({turn:i,step,selected:'bound',access:answer.access});
  stale=(await ask(agent,'search',{query:'desktop.inspect'})).matches[0].handle;
  await new Promise(ok=>setTimeout(ok,25));
 }
 offline=true;sessions.begin(scope,task);await route()(task,'continue');
 await new Promise(ok=>setTimeout(ok,100));
 const failed=await call(agent,'desktop.inspect',{window:'Synthetic'});
 assert.equal(failed.reason,'desktop_ssh_failed');
 assert.deepEqual([reads,writes,defaultReads,wrong],[10,0,0,0]);
 await source.forConversation(task).handle({action:'unbind'});
 sessions.begin(scope,task);await route()(task,'continue');
 assert.equal(current.purpose,'testing');
 const old=await ask(agent,'call',{handle:stale,arguments:{window:'Synthetic'}});
 assert.equal(old.reason,'stale_handle');
 assert.deepEqual([reads,writes,defaultReads,wrong],[10,0,0,0]);
 accepted('W01',{seam:'simulated same-name devices and lifecycle boundaries, native compaction separately checked',routeLog,
   explicitUnbind:true,old:old.reason,offline:failed.reason,reads,writes,defaultReads,wrong});
 console.log(JSON.stringify({results}));
}finally{
 sessions.close();svc.closeAllConnections();svc.close();await bridge.close();await rm(root,{recursive:true,force:true});
}
