// Windows-only D07 probe, with actual native CLI selection, HostSession, reset,
// guidance and ToolSessions. Only task metadata, provider and devices are synthetic.
import {createServer} from 'node:http';
import {once} from 'node:events';
import {pathToFileURL} from 'node:url';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {mkdtemp,mkdir,writeFile,rm} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import assert from 'node:assert/strict';
if(process.platform!=='win32')throw Error('Windows only');
const load=path=>import(pathToFileURL(join(process.cwd(),'dist/src/host',path+'.js')).href);
const {HostSession}=await load('session');
const {NativeAgentFactory}=await load('native/factory');
const {RpcPiSessionFactory}=await load('pi-adapter');
const {resolveHostPiExtensions}=await load('pi-extensions');
const {remoteGuidance}=await load('desktop/routing');
const {RunnerManager}=await load('runners');
const {ToolSessions}=await load('tool-registry/service');
const {desktopCapabilities}=await load('tool-registry/desktop');
const {workHint}=await load('tool-registry/policy');
const {HostServer}=await load('server');
const {preparationExecution}=await load('preparation-execution');
const {desktopEvaluation}=await import(pathToFileURL(join(process.cwd(),'scripts/lib/desktop-profile.mjs')).href);
const engine=process.argv[2],bin=process.argv[3];
assert(['pi','codex'].includes(engine));
const codex=engine==='codex',root=await mkdtemp(join(tmpdir(),'windows-d07-'));
const homes=join(root,'agent'),store=join(root,'sessions');
const chat=randomUUID(),work=randomUUID(),scope='demo';
const tasks=new Map([[chat,{workspaceKind:'chat'}],[work,{workspaceKind:'project'}]]);
const sessions=new ToolSessions(),records=[],routed=[];
let session,factory,endpoint,phase='init',opened=0,executed=0,starts=0,connections=0,prepHits=0;
const workspaces={
 lookup:async id=>tasks.get(id),
 file:async id=>tasks.get(id).cwd,
 runtimeEnvironment:async id=>({PI_COFFEE_INITIAL_MODE:id===chat?'chat':'work',PI_OFFLINE:'1'}),
 setNativeBinding:async(id,value)=>{tasks.get(id).nativeBinding=value;},
 rebindCodexThread:async (id,before,after)=>{
  assert.equal(tasks.get(id).nativeBinding.id,before);tasks.get(id).nativeBinding={state:'bound',id:after};
 },
 commitContextReset:async(id,operation,nativeId)=>{
  const task=tasks.get(id);
  assert.equal(task.nativeBinding?.id??id,operation.expectedNativeId);assert.notEqual(operation.expectedNativeId,nativeId);
  task.contextReset=operation;task.nativeBinding={state:'bound',id:nativeId};
 }
};
const runners=new RunnerManager(join(root,'testing'));
runners.run=async()=>{executed++;throw Error('unexpected runner traffic');};
const sshme=new RunnerManager(join(root,'assistance'),'sshme');
const observe=async id=>{
 if(tasks.get(id).workspaceKind!=='project')return;
 opened++;
 const cap=desktopCapabilities('observe',{status:async()=>({state:'unverified'}),open:async()=>{starts++;throw Error('unexpected GUI');}});
 return endpoint=sessions.open(origin+'/coffee-tools',{scope,task:id,current:async()=>true,mode:'observe',target:()=>runners.desktopTarget(),extensions:cap.capabilities,dispose:cap.dispose});
};
const svc=createServer(async(req,res)=>{
 if(req.url==='/coffee-tools'){connections++;return sessions.handle(req,res);}
 if(!req.url.endsWith('/responses')&&!req.url.endsWith('/chat/completions'))return res.writeHead(404).end();
 let data='';for await(const c of req)data+=c;
 const b=JSON.parse(data),id='qa_'+records.length;
 const request=codex?b.input:b.messages;
 const names=(b.tools??[]).map(t=>t.function?.name??t.name??'');
 const ctx=JSON.stringify(request);
 const hints=ctx.split(workHint).length-1;
 records.push({phase,registry:codex?(ctx.match(/- mcp__coffee_tools:/g)??[]).length:names.filter(x=>/^coffee_tools_/.test(x)).length,
  hints,legacy:/runners\.json|SSHME remote assistance|this testing target|this sshme target|participant\.invalid|coffee-runner-ready/.test(data),
  oldMarker:ctx.includes('FIRST_CHAT_SAMPLE_01'),restored:ctx.includes('RESET_SAMPLE_02'),workMarker:ctx.includes('WORK_SAMPLE_03')});
 const message='Synthetic explanation.';
 res.writeHead(200,{'content-type':'text/event-stream',connection:'close'});
 if(!codex){
  for(const choice of [{index:0,delta:{role:'assistant',content:message},finish_reason:null},{index:0,delta:{},finish_reason:'stop'}])
   res.write('data: '+JSON.stringify({id,object:'chat.completion.chunk',created:1,model:'fixture',choices:[choice]})+'\n\n');
  res.end('data: [DONE]\n\n');return;
 }
 const response={id,object:'response',created_at:1,status:'in_progress',model:b.model,output:[]};
 const item={type:'message',id:'msg_'+id,role:'assistant',status:'completed',content:[{type:'output_text',text:message,annotations:[]}]};
 let sequence=0;
 const emit=(type,p)=>res.write('event: '+type+'\ndata: '+JSON.stringify({type,sequence_number:sequence++,...p})+'\n\n');
 emit('response.created',{response});emit('response.output_item.added',{output_index:0,item:{...item,status:'in_progress',content:[]}});
 emit('response.output_text.delta',{item_id:item.id,output_index:0,content_index:0,delta:message});
 emit('response.output_item.done',{output_index:0,item});
 emit('response.completed',{response:{...response,status:'completed',output:[item]}});res.end();
});
svc.listen(0,'127.0.0.1');await once(svc,'listening');
const origin='http://127.0.0.1:'+svc.address().port;
const delay=ms=>new Promise(ok=>setTimeout(ok,ms));
const config={...desktopEvaluation,model_provider:'fixture','model_providers.fixture.name':'fixture',
 'model_providers.fixture.base_url':origin+'/v1','model_providers.fixture.wire_api':'responses','model_providers.fixture.requires_openai_auth':false};
async function open(id){
 const pi=new RpcPiSessionFactory({agentDir:homes,cwd:tasks.get(id).cwd,sessionDir:store,provider:'fixture',model:'fixture',
  args:['--offline','--no-skills','--no-extensions'],extensions:resolveHostPiExtensions({PI_COFFEE_SUBAGENTS:'off',PI_COFFEE_WEB:'off',PI_COFFEE_LSP:'off'}),
  envForSession:key=>workspaces.runtimeEnvironment(key),env:{PI_OFFLINE:'1',PI_COFFEE_SCHEDULER_DIR:join(root,'admission')}});
 factory=new NativeAgentFactory({workspaces,pi,desktopForTask:observe,
   codex:codex?{command:bin,args:[],env:{CODEX_HOME:homes}}:undefined,
   codexSessionOptions:()=>({cliPath:bin,codexHome:homes,sandbox:'read-only',approvalPolicy:'never',
    args:Object.entries(config).flatMap(([k,v])=>['-c',k+'='+JSON.stringify(v)])})});
 session=new HostSession({id,factory,runnerGuidance:async(key,text,requestId)=>{
  sessions.begin(scope,key);
  const guidance=await remoteGuidance(scope,{workspaces,sshme,runners},undefined,{registry:sessions.active(scope,key)})(key,text,requestId);
  routed.push({phase,revision:guidance?.revision,hasText:!!guidance?.text});
  return guidance;
 }});
 await session.start();
}
async function close(){
 await session?.stop();session=undefined;
 await factory?.close();factory=undefined;
}
async function prompt(label,text){
 phase=label;
 const before=records.length,rid=randomUUID();
 await session.preparePrompt(rid);await session.prompt(rid,text);
 for(let k=0;k<1200&&(session.isBusy||records.length===before);k++)await delay(25);
 assert.equal(session.isBusy,false,'settlement '+label);
 assert.equal(records.length,before+1,label);
 sessions.end(scope,session.id);
 return records.at(-1);
}
try{
 await mkdir(homes);await mkdir(store);
 for(const [id,t] of tasks){
  Object.assign(t,{id,cwd:join(root,id),engine,createdAt:'fixture'});await mkdir(t.cwd);
 }
 if(codex){
  const toml='model_provider = "fixture"\n[model_providers.fixture]\nname = "fixture"\nwire_api = "responses"\nbase_url = "'+origin+'/v1"\nrequires_openai_auth = false\n';
  await writeFile(join(homes,'config.toml'),toml);
 }else{
  await writeFile(join(homes,'models.json'),JSON.stringify({providers:{fixture:{baseUrl:origin+'/v1',api:'openai-completions',apiKey:'synthetic',models:[{id:'fixture',name:'fixture',reasoning:false,input:['text'],contextWindow:128000,maxTokens:4096}]}}}));
 }
 const {runner}=await runners.handle({action:'save',runner:{name:'synthetic',host:'participant.invalid',port:22,username:'test',platform:'windows',workdir:''}});
 phase='opening';await open(chat);
 await prompt('first','FIRST_CHAT_SAMPLE_01');
 assert((await prompt('second','Continue.')).oldMarker);
 const before=tasks.get(chat).nativeBinding?.id??chat;
 phase='clearing';
 await session.clearContext({id:randomUUID(),expectedNativeId:before,title:'Fixture'});
 assert.notEqual(tasks.get(chat).nativeBinding.id,before);
 assert.equal(records.length,2);
 assert(!(await prompt('cleared','RESET_SAMPLE_02')).oldMarker);
 await close();await open(chat);
 const resumed=await prompt('reopen','Continue.');
 assert(resumed.restored);assert(!resumed.oldMarker);
 assert(records.every(row=>!row.workMarker&&!row.registry&&!row.hints&&!row.legacy));
 assert(routed.every(item=>item.revision===undefined&&!item.hasText));
 assert.equal(opened,0);await close();
 phase='project';await open(work);
 await prompt('work','Explain WORK_SAMPLE_03.');
 await prompt('work-again','Explain the same function.');
 const saved=await runners.desktopTarget();
 await runners.handle({action:'save',runner:{...runner,host:'changed.invalid'}});
 assert(!await saved.valid());
 await prompt('changed','Explain the code.');
 const active=routed.slice(-3);
 assert(active[0].revision&&!active.some(row=>row.hasText));
 assert.equal(active[0].revision,active[1].revision);
 assert.notEqual(active[1].revision,active[2].revision);
 const project=records.slice(-3);
 assert(project.every(r=>!r.oldMarker&&!r.restored&&r.workMarker&&!r.legacy&&r.registry===(codex?1:2)&&r.hints<=1));
 assert.deepEqual([starts,executed,connections,opened],[0,0,0,1]);
 // The public Host must not offer a registry to an isolated Fork/summary operation.
 const disabled=new HostServer({port:0,token:'synthetic',factory,toolRegistry:()=> 'control',workspaces,runners});
 const preparation={operationId:'fixture',deadline:Date.now()+5000,signal:AbortSignal.timeout(5000)};
 const rejected=await preparationExecution.run(preparation,()=>disabled.desktopAgent(undefined,work));
 assert.equal(rejected,undefined);
 assert.equal(starts,0);
 console.log('CHAT_OK '+JSON.stringify({engine,records,noCommands:executed===0,noDesktop:starts===0,connections,opened,
  resetChangedNativeIdentity:true,priorContextRemoved:true,reopened:true,configChangeNextTurn:true,preparationEndpoint:false}));
}catch(e){
 console.log('CHAT_PROBLEM '+JSON.stringify({engine,phase,code:e.code,reason:String(e.message).split('\n')[0].slice(0,125),position:e.stack?.match(/chat-guard.mjs:\d+/g),records}));
 process.exitCode=1;
}finally{
 await close();sessions.close();svc.closeAllConnections();svc.close();await rm(root,{recursive:true,force:true,maxRetries:3});
}
