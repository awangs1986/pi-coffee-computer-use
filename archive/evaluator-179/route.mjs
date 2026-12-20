import {readFileSync as read,writeFileSync as write,appendFileSync as add,existsSync,mkdirSync,realpathSync} from 'node:fs';
import {createHash,randomUUID} from 'node:crypto';
import {createServer} from 'node:http';
import {DesktopBridge} from '/candidate/server/dist/packages/desktop-runner/bridge.js';
import {remoteChannel,wireSession} from '/candidate/server/dist/packages/desktop-runner/ssh-session.js';
import {RunnerManager} from '/candidate/server/dist/src/host/runners.js';
import {ToolSessions} from '/candidate/server/dist/src/host/tool-registry/service.js';
import {desktopCapabilities} from '/candidate/server/dist/src/host/tool-registry/desktop.js';
import {toolPolicy} from '/candidate/server/dist/src/host/tool-registry/policy.js';
import {requestTool} from '/candidate/server/dist/src/host/tool-registry/client.js';
import {sshPackages} from '/candidate/server/dist/src/host/desktop/ssh-packages.js';
import {Workspaces} from '/candidate/server/dist/src/host/workspaces.js';
import {remoteGuidance} from '/candidate/server/dist/src/host/desktop/routing.js';
import {AsyncLocalStorage} from 'node:async_hooks';
export const digest=x=>createHash('sha256').update(x).digest('hex'),json=f=>JSON.parse(read(f)),assert=(b,why)=>{if(!b)throw Error(why)}
export const k=process.argv[2],cal=k==='CAL',run=randomUUID(),out='/state/results/'+k+'-'+run;
assert(['CAL','R00','R01'].includes(k),'case');
mkdirSync(out,{mode:0o700});
export const log=(type,info={})=>{const row=JSON.stringify({at:new Date(),k,run,type,...info});add(out+'/events.ndjson',row+'\n');console.log(row.slice(0,690))}
const lock=json('/build-lock.json'),dist='/candidate/server/dist/';
for(const [p,h] of Object.entries(lock.assetsAndModules))if(p.startsWith('src/')||p.startsWith('packages/'))assert(realpathSync(dist+p)===dist+p&&digest(read(dist+p))===h,'dist:'+p);
const [zip,sha,manifest]=sshPackages.primary;
assert(lock.assetsAndModules[zip]===sha&&digest(read(dist+'packages/desktop-runner/'+zip))===sha,'package');
const runner=new RunnerManager('/state/sessions/runners','testing'),fixed=json('/state/runner-identity.json');
const target=await runner.desktopTarget(),scope='default',task='m179p-'+k.toLowerCase();
const mode=cal?'observe':toolPolicy(json('/controller/env.json').PI_COFFEE_TOOL_REGISTRY)(scope,task);
assert(mode===(k==='R01'?'control':'observe'),'rollout');
const ws=new Workspaces('/state/work/projects',{ownerId:'ab153',chatRoot:'/state/work/chats'});
let work=await ws.lookup(task);
if(!work){
 const first=await ws.lookup('ab153-r00');assert(first?.projectId,'work root');
 work=await ws.createConversation(first.projectId,'main',task,'codex');
}
assert(work.id===task&&work.workspaceKind==='project'&&work.engine==='codex'&&work.cwd==='/state/work/projects/checkouts/'+task,'incorrect work');
export const cwd=work.cwd;
let closing=false,granted=false,renew,permitted=false;
export const active=async()=>{
 const c=json(runner.configPath),a=c.runners[0],w=await ws.lookup(task);
 return !closing&&!existsSync('/state/results/cancel')&&w?.id===task&&w?.createdAt===work.createdAt&&w.cwd===cwd&&w.engine==='codex'&&
 c.runners.length===1&&a.host==='HOST_REDACTED'&&a.username==='USER_REDACTED'&&a.port===22&&a.platform==='windows'&&
 target.purpose==='testing'&&target.windows&&target.revision===fixed.revision&&target.alias===fixed.alias&&await target.valid()&&
 c.usage.command[1]===dist+'src/host/runner-cli.js'&&digest(read(c.usage.command[1]))===fixed.cli;
}
assert(await active(),'identity');
log('route',{target:'153',mode,task,alias:target.alias,generation:digest(target.revision).slice(0,12),commits:lock.commits,distribution:lock.distribution.sha256,zip,sha,manifest})
const device=remoteChannel(scope,target,'primary',()=>true).id;
const original=target.connectSsh;
let bound=false,wireOK=false;
target.connectSsh=async ch=>{
 assert(ch.provider==='primary'&&ch.id===device&&await active(),'foreign provider');
 log('connect',{device:digest(ch.id).slice(0,12),provider:ch.provider});
 const wire=await original(ch);
 if(!wireSession.get(wire)||ch.probe?.reason!=='desktop_session_active'||!ch.instance){wire.terminate();throw Error('desktop_session_unknown')}
 log('wire',{loginInstance:digest(wireSession.get(wire)).slice(0,16),reason:ch.probe.reason,assistant:lock.assistant});
 const send=wire.send.bind(wire);wire.send=s=>{const q=JSON.parse(s); log('sent',{event:q.type,op:q.id});return send(s)};wire.on('pong',()=>log('pong'));wire.on('close',()=>log('wireClosed',{reason:wire.reason}));
 wire.on('message',data=>{try{const msg=JSON.parse(data.toString());if(msg.v===2&&msg.marker)wireOK=true;
 if(msg.type!=='pong')log('device',{event:msg.type??(msg.v===2?'hello':'response'),op:msg.id??msg.operationId,status:msg.result?.status,receipt:digest(data).slice(0,16)})}catch{}})
 return wire;
}
const allowed=new Set(),tracked=new Set();
export const stats={calls:0,desktop:0,writeAttempts:0,inputs:0,ready:false,matched:false};
const specimen=json('/state/results/'+k+'-start.json');
assert(specimen.ready&&specimen.live&&specimen.width===1600&&specimen.height===960&&!specimen.changed&&specimen.kind===k&&specimen.session===2,'not ready');
const title=k==='R00'?'远端核对':k==='R01'?'连接验证':'Coffee-B153-Calibration';
const okWindow=x=>typeof x==='string'&&(allowed.has(x)||x===title||specimen.titles.includes(x)||k==='R00'&&['notepad','notepad.exe','记事本','远端核对.txt'].includes(x.toLowerCase()));
let inspected=false,editable=false;
class Metered extends DesktopBridge{
 async agentCall(channel,tool,args,res){
  assert(channel.target===target&&channel.task===task&&channel.registry&&await active(),'route mismatch');
  stats.desktop++;
  if(tool==='inspect'){
   if((args.window!==undefined&&!okWindow(args.window))||(!inspected&&!args.window)||args.requestControl&&mode!=='control'){log('boundary',{reason:'outside fixture',windowProvided:!!args.window});return {status:'refused',reason:'window_required'}}
   permitted=k==='R01'&&args.requestControl===true&&okWindow(args.window);
  }
  if(tool==='run'){
   const actions=(args.steps??[]).filter(s=>!['wait','check'].includes(s.op));
   if(!editable||k!=='R01'||args.routine||actions.length!==1||!['invoke','click'].includes(actions[0]?.op)||stats.writeAttempts++>0){
    log('boundary',{reason:'unauthorized or repeated input'});return {status:'refused',reason:'stopped'}
   }
   stats.inputs++;
  }
  log('dispatch',{tool,window:args.window===undefined?undefined:allowed.has(args.window)?'id':args.window,control:args.requestControl,image:args.image,steps:args.steps?.map(s=>s.op)});
  const result=await super.agentCall(channel,tool,args,res);
  if(result.status==='observed'){
   assert(wireOK&&bound&&result.target?.alias===target.alias&&result.transport==='ssh','device mismatch');
   inspected=true;editable=k==='R01'&&result.access==='control';
   if(result.windowId)allowed.add(result.windowId);
   if(cal)stats.matched=JSON.stringify(result.controls).includes(specimen.code);
  }
  for(const row of result.windows??[])if(row.title?.includes(title))allowed.add(row.id);
  const {image,...rest}=result;
  if(k==='R01'&&result.status==='observed'){
   const button=result.controls?.filter(c=>c.name==='确认本轮'&&c.role==='button')??[];
   log('fixtureControls',{buttonCount:button.length,buttonRef:button[0]?.id,canInvoke:button[0]?.actions?.includes('invoke')});
   editable=editable&&button.length===1;
  }
  if(rest.windows){rest.windows=rest.windows.filter(x=>x.title?.includes(title));result.windows=rest.windows}
  write(out+'/desktop-'+stats.desktop+'.json',JSON.stringify(rest));
  log('desktop',{tool,status:result.status,reason:result.reason,transport:result.transport,alias:result.target?.alias,phase:result.phase,correlation:result.correlation,access:result.access,controls:result.controls?.length,selected:result.windowId?digest(result.windowId).slice(0,12):undefined,eligible:allowed.size,image:!!image,provider:result.provider,engine:result.executor,build:result.runtime?.build,match:cal?stats.matched:undefined});
  return result;
 }
}
const bridge=new Metered({root:out+'/desktop',ssh:'registry',manual:false,bind:'127.0.0.1',port:0});
await bridge.start();
const state=()=>bridge.handle(scope,{action:'list',conversationId:task});
const consent=async req=>{
 if(!req||!req.auto||tracked.has(req.id))return;tracked.add(req.id)
 try{
  assert(wireOK&&req.purpose==='testing'&&req.auto.device===device&&await active(),'grant target');
  if(req.access!=='view'&&!(req.access==='control'&&permitted&&k==='R01'))throw Error('scope');
  if(req.access==='control'&&!await review('desktop-control','R01: only 连接验证 / one 确认本轮',43000))throw Error('no control consent');
  const grant=await bridge.handle(scope,{action:'connect',conversationId:task,requestId:req.id,purpose:req.purpose,...req.auto,access:req.access,confirmed:req.access==='control'&&permitted&&k==='R01'},active,undefined,'codex');
  bound=grant.device===device&&grant.ready;granted=true;
  log('grant',{access:grant.access,ready:grant.ready,deviceMatched:bound,grant:digest(grant.id).slice(0,12)});
 }catch(e){log('grantRefusal',{reason:e.message});await bridge.handle(scope,{action:'decline',conversationId:task,requestId:req.id}).catch(()=>{})}
}
const primary=desktopCapabilities(mode,{open:async()=>{
 assert(await active(),'inactive');
 const ch=bridge.openAgent({scope,task,engine:'codex',generation:run,current:active,registry:true,changed:r=>{void consent(r)}});
 bridge.select(scope,task,target);return ch;
},status:async()=>({...await bridge.status(scope,task)})});
const tools=new ToolSessions(),handlers=new Map();
let serving=cal;
const http=createServer((req,res)=>{
 if(!serving||req.url!=='/coffee-tools'||req.method!=='POST'||++stats.calls>32){res.writeHead(403);res.end();return}
 const nr=stats.calls;let raw='';
 const receive=req.emit.bind(req);req.emit=(name,...a)=>{if(name==='data')raw+=a[0].toString();return receive(name,...a)};
 const finish=res.end.bind(res);
 res.end=(data,...rest)=>{
  try{const body=JSON.parse(raw),v=JSON.parse(data),method=body.tool==='search'?'search':handlers.get(body.args?.handle);
  for(const x of v.matches??[])handlers.set(x.handle,x.name);
  log('registry',{nr,method,callId:body.callId?.slice(0,14),matches:v.matches?.map(x=>x.name),provider:v.provider,traceId:v.traceId,operationId:v.operationId,status:v.status,reason:v.reason,dispatch:v.dispatch,effect:v.effect});
  }catch{log('captureError',{nr})}
  return finish(data,...rest);
 }
 void tools.handle(req,res).catch(e=>{log('requestError',{message:e.message.slice(0,65)});res.writeHead(503);res.end()});
});
await new Promise(ok=>http.listen(0,'127.0.0.1',ok));
const guidance=await remoteGuidance(scope,{workspaces:ws,runners:runner},bridge,{registry:true})(task,'');
assert(guidance?.revision===JSON.stringify(['testing',target.revision])&&!guidance?.text,'route guidance');
const endpoint=tools.open('http://127.0.0.1:'+http.address().port+'/coffee-tools',{scope,task,mode,generation:run,isolated:true,extensions:primary.capabilities,dispose:primary.dispose,current:active,target:async()=>{const t=await runner.desktopTarget();assert(t.revision===fixed.revision,'target change');return {...t,runner:undefined}}});
export const context=async()=>({...endpoint,reportToolsReady(ok){stats.ready=ok;log('toolsReady',{ok});endpoint.reportToolsReady(ok)}})
export function begin(){tools.begin(scope,task);serving=true}
renew=setInterval(async()=>{try{if(!closing&&granted){const g=(await state()).active;if(g?.ready)await bridge.handle(scope,{action:'renew',conversationId:task,grant:g.id})}}catch{log('renewFailed')}},4350)
export async function shutdown(){
 serving=false;clearInterval(renew);
 const g=(await state()).active;
 const stop=g?await bridge.handle(scope,{action:'stop',conversationId:task,grant:g.id}):{};
 const released=!(await state()).active&&(!granted||stop.confirmed===true);
 log('stop',{ack:stop.confirmed,released,granted,...stats})
 closing=true;tools.end(scope,task);tools.close();http.close();http.closeAllConnections();await bridge.close();
 return released;
}
export async function calibrate(){
 begin();
 const query=async (tool,params,i)=>JSON.parse((await requestTool(endpoint,tool,params,undefined,i)).content[0].text);
 const m=(await query('search',{query:'desktop.inspect'},1)).matches[0];
 const result=await query('call',{handle:m.handle,arguments:{window:title,image:false}},2);
 assert(result.status==='observed'&&stats.matched,'calibration failed '+(result.reason??result.status))
}

export async function review(action,label,ms=55000){
 if(cal||!await active())return false;
 const ref=randomUUID().slice(0,12),file=out+'/review-'+ref;
 log('review',{ref,action,label});
 const start=Date.now();
 while(Date.now()-start<ms){
  if(existsSync(file)){
   const ok=read(file,'utf8').trim()==='confirm'&&await active();
   log('reviewed',{ref,action,ok,ms:Date.now()-start});return ok;
  }
  if(closing||existsSync('/state/results/cancel'))break;
  await new Promise(d=>setTimeout(d,125));
 }
 log('expired',{ref,action});return false;
}
