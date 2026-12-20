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
const load=file=>import(pathToFileURL(join(process.cwd(),'dist',file+'.js')).href);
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

const sessions=new ToolSessions();
let writes=0,primaryCalls=0,hcuOpens=0,hcuCalls=0,foreign=0,retired=0,shelled=0;
let issue='',hcuReason='';
const server=createServer(async(req,res)=>{
 if(req.url==='/coffee-tools')return sessions.handle(req,res);
 let raw='';for await(const part of req)raw+=part;
 const {tool,args}=JSON.parse(raw);
 if(tool==='run')writes++;
 if(tool!=='inspect'&&tool!=='run')shelled++;
 if(args.window!=='Synthetic'&&args.base!=='spare')foreign++;
 const hcu=req.url==='/hcu';
 if(hcu)hcuCalls++;else primaryCalls++;
 let answer={status:'refused',reason:issue,dispatch:'not_sent',phase:issue.startsWith('desktop_profile')?'pairing':issue==='declined'?'authorization':'session'};
 if(hcu)answer=hcuReason==='unsupported'&&tool==='inspect'?{status:'observed',access:'control',view:'spare',windowId:'one'}:
   {status:'refused',reason:hcuReason,dispatch:'not_sent'};
 res.setHeader('content-type','application/json');res.end(JSON.stringify(answer));
});
server.listen(0,'127.0.0.1');await once(server,'listening');
const root='http://127.0.0.1:'+server.address().port;
function fixture(){
 const make=kind=>({status:async()=>({state:'ready'}),open:async()=>{
  if(kind==='hcu')hcuOpens++;
  return {access:'session',url:root+'/'+kind,token:'test',reportToolsReady(){}};
 },retire:async()=>{retired++;return true;}});
 const routes=desktopCapabilities('control',make('primary'),make('hcu'));
 return sessions.open(root+'/coffee-tools',{scope:'local',task:'test',mode:'control',
   target:async()=>({purpose:'testing',revision:'153',windows:true}),current:async()=>true,
   extensions:routes.capabilities,dispose:routes.dispose});
}
try{
 const scenarios=['desktop_profile_conflict','desktop_profile_identity','declined','desktop_login_required','desktop_session_locked','desktop_session_disconnected','desktop_stopped','stop_unknown','target_changed'];
 for(const reason of scenarios){
  issue=reason;
  const ctx=fixture();
  const result=await call(ctx,'desktop.inspect',{window:'Synthetic',requestControl:true});
  assert.equal(result.status,'refused');assert.equal(result.reason,reason);assert.equal(result.stage,result.phase);
  assert.equal(result.dispatch,'not_sent');assert.equal(result.canReplay,false);assert.equal(result.provider,'desktop-runner');
  assert.equal((await call(ctx,'desktop.run',{base:'no-view',steps:[{op:'invoke',ref:'test'}]})).status,'refused');
  ctx.dispose();
 }
 assert.deepEqual([primaryCalls,hcuOpens,retired,writes,foreign],[scenarios.length,0,0,0,0]);
 accepted('F04',{refusals:scenarios,primaryCalls,hcuOpens,retired,writes,foreign});
 issue='provider_unavailable';
 for(const reason of ['unsupported','window_unavailable']){
  hcuReason=reason;
  const ctx=fixture();
  const seen=await call(ctx,'desktop.inspect',{window:'Synthetic',requestControl:true});
  assert.equal(seen.provider,'hcu');
  const outcome=reason==='unsupported'?await call(ctx,'desktop.run',{base:'spare',steps:[{op:'menu',value:'save'}]}):seen;
  assert.equal(outcome.reason,reason);assert.equal(outcome.dispatch,'not_sent');assert.equal(outcome.canReplay,false);
  assert.equal((await call(ctx,'desktop.run',{base:'spare',steps:[{op:'menu',value:'save'}]})).reason,'inspect_first');
  ctx.dispose();
 }
 assert.deepEqual([primaryCalls-scenarios.length,hcuOpens,hcuCalls,retired,shelled,foreign],[2,2,3,2,0,0]);
 let now=0,loads=0,health=0,operations=0;
 const reg=new ToolRegistry('work',{failed:async()=>{
  if(++loads<=3)throw Error('simulated failed adapter loading');
  return {invoke:async()=>{operations++;return {status:'observed'};},probe:async()=>{health++;return true;}};
 }},60000,()=>now);
 try{
  assert(reg.register({name:'desktop.inspect',entrypointId:'failed',providerId:'hcu',version:1,effect:'observe',
   scopes:['work'],aliases:[],tags:['desktop'],description:'fixture',priority:1,timeoutMs:1000,
   inputSchema:{type:'object',properties:{},additionalProperties:false}}));
  const scope={turn:'new',target:'synthetic',mode:'control'};
  const handle=reg.search({query:'desktop.inspect'},scope).matches[0].handle;
  const invoke=()=>reg.call({handle,arguments:{}},scope);
  for(let n=0;n<3;n++)assert.equal((await invoke()).stage,'load');
  now=59999;assert.equal((await invoke()).reason,'provider_unavailable');assert.equal(loads,3);
  now=60001;assert.equal((await invoke()).reason,'recovered_inspect_again');
  assert.deepEqual([loads,health,operations],[4,1,0]);
  accepted('F07',{unsupportedDispatched:false,missingWindowDispatched:false,providerSwitches:hcuOpens,
    unsolicitedShellCalls:shelled,loadsBeforeCooldown:3,health,automaticOperations:operations});
 }finally{await reg.close();}
}finally{sessions.close();server.closeAllConnections();server.close();}
console.log(JSON.stringify({results}));
