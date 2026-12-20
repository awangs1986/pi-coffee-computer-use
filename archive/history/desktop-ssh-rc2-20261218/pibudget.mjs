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

const {RpcPiSessionFactory}=await load('src/host/pi-adapter');
const {resolveHostPiExtensions}=await load('src/host/pi-extensions');
const root=await mkdtemp(join(tmpdir(),'pi-budget-'));
const agentDir=join(root,'agent'),cwd=join(root,'work');
const sessions=new ToolSessions();
const requests=[];
let loads=0,connections=0;
const server=createServer(async(req,res)=>{
 if(req.url==='/coffee-tools')return sessions.handle(req,res);
 let raw='';for await(const chunk of req)raw+=chunk;
 const b=JSON.parse(raw);
 const declaration=b.tools.filter(t=>t.function.name.startsWith('coffee_tools_'));
 const text=b.messages.filter(m=>m.role==='system'||m.role==='developer').flatMap(m=>JSON.stringify(m.content).split('\\n')).filter(l=>l.includes('coffee_tools_'));
 const budget=JSON.stringify([declaration,text]);
 requests.push({bytes:Buffer.byteLength(budget),sha:createHash('sha256').update(budget).digest('hex'),
  leaked:/NOT_EXPOSED_|sentinel\.tool/.test(raw),names:declaration.map(t=>t.function.name).sort()});
 res.writeHead(200,{'content-type':'text/event-stream'});
 for(const choice of [{index:0,delta:{role:'assistant',content:'OK'},finish_reason:null},{index:0,delta:{},finish_reason:'stop'}]){
  res.write('data: '+JSON.stringify({id:'fixture',object:'chat.completion.chunk',created:1,model:'fixture',choices:[choice]})+'\n\n');
 }
 res.end('data: [DONE]\n\n');
});
server.listen(0,'127.0.0.1');await once(server,'listening');
const url='http://127.0.0.1:'+server.address().port;
const extensions=resolveHostPiExtensions({PI_COFFEE_SUBAGENTS:'off',PI_COFFEE_WEB:'off',PI_COFFEE_LSP:'off',PI_COFFEE_HANDOFF:'off'});
try{
 await mkdir(agentDir);await mkdir(cwd);
 await writeFile(join(agentDir,'models.json'),JSON.stringify({providers:{fixture:{baseUrl:url+'/v1',
  api:'openai-completions',apiKey:'synthetic',models:[{id:'fixture',name:'fixture',reasoning:false,input:['text'],contextWindow:128000,maxTokens:2048}]}}}));
 for(const count of [0,10,100]){
  const extra=Array.from({length:count},(_,i)=>({definition:{name:'sentinel.tool'+i,entrypointId:'dummy'+i,providerId:'fake',
    version:1,effect:'read',scopes:['work'],aliases:[],tags:[],description:'NOT_EXPOSED_'+i+'x'.repeat(900),priority:0,timeoutMs:1000,
    inputSchema:{type:'object',properties:{},additionalProperties:false}},
    load:async()=>{loads++;throw Error('unused loader');}}));
  const desktop=desktopCapabilities('control',{open:async()=>{connections++;throw Error('unexpected connection');},status:async()=>({state:'unverified'})});
  const ctx=sessions.open(url+'/coffee-tools',{scope:'isolated',task:'same',mode:'control',current:async()=>true,
    target:async()=>({purpose:'testing',windows:true,revision:'loopback'}),extensions:[...extra,...desktop.capabilities],dispose:desktop.dispose});
  const factory=new RpcPiSessionFactory({agentDir,cwd,provider:'fixture',model:'fixture',sessionDir:join(root,'sessions'),
    args:['--offline','--no-skills','--no-extensions'],extensions,env:{PI_OFFLINE:'1',PI_COFFEE_INITIAL_MODE:'work',
      PI_COFFEE_DESKTOP_ROUTER:'on',PI_COFFEE_SCHEDULER_DIR:join(root,'admission')}});
  const session=await factory.create({sessionId:randomUUID(),desktop:ctx});
  try{
   const before=requests.length;
   await session.prompt('Check the current test environment.');
   for(let n=0;n<400&&requests.length===before;n++)await new Promise(done=>setTimeout(done,30));
   for(let n=0;n<400&&(await session.getState()).isStreaming;n++)await new Promise(done=>setTimeout(done,30));
   assert.equal(requests.length,before+1);
   assert.equal(requests.at(-1).leaked,false);
   assert.deepEqual(requests.at(-1).names,['coffee_tools_call','coffee_tools_search']);
   const catalog=await ask(ctx,'search',{query:'sentinel.tool'+Math.max(0,count-1)});
   assert.equal(catalog.matches.length,count?1:0);
  }finally{await session.stop();ctx.dispose?.();}
 }
 assert.equal(new Set(requests.map(r=>r.sha)).size,1);
 assert.equal(loads,0);assert.equal(connections,0);
 console.log(JSON.stringify({sizes:[0,10,100],budgets:requests,loads,connections,usage:null}));
}finally{
 sessions.close();server.closeAllConnections();server.close();await rm(root,{recursive:true,force:true});
}
