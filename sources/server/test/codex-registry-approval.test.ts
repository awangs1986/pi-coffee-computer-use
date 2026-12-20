import {it,expect,vi} from 'vitest';
import {mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {fileURLToPath} from 'node:url';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {CodexSessionFactory} from '../src/host/codex-adapter.js';
import {ToolSessions} from '../src/host/tool-registry/service.js';
import {fixedTools,requestTool} from '../src/host/tool-registry/client.js';
import {workHint} from '../src/host/tool-registry/policy.js';
import {spawn} from 'node:child_process';
import {createInterface} from 'node:readline';
import {stripTypeScriptTypes} from 'node:module';

const fixture=fileURLToPath(new URL('./fixtures/fake-codex-app-server.mjs',import.meta.url));
const meta=(tool:string,params:object)=>({_meta:{codex_approval_kind:'mcp_tool_call',tool_name:tool,
 tool_params:params,tool_description:'untrusted description',persist:['session','always']}});
const search=meta('search',{query:'private label'});

async function setup(){
 const home=await mkdtemp(join(tmpdir(),'coffee-approval-'));
 const service=new ToolSessions();
 const http=createServer((req,res)=>void service.handle(req,res));
 http.listen(0,'127.0.0.1');await once(http,'listening');
 const url='http://127.0.0.1:'+(http.address() as {port:number}).port+'/coffee-tools';
 const launch=service.open(url,{scope:'demo',task:'a',mode:'control',isolated:true,current:async()=>true,target:async()=>undefined});
 const factory=new CodexSessionFactory({cliPath:process.execPath,commandArgs:[fixture],cwd:home,codexHome:home,
  mappingFile:join(home,'map.json'),desktopContext:async()=>launch,approvalPolicy:'on-request'});
 const session=await factory.create({sessionId:'sample'});
 const dialogs:any[]=[];
 let settled=0;
 session.onEvent((e:any)=>{if(e.type==='extension_ui_request')dialogs.push(e);if(e.type==='agent_settled')settled++;});
 async function issue(spec:object){
  const before=settled;dialogs.length=0;
  await session.prompt('fixture:registry:'+JSON.stringify(spec));
  await expect.poll(()=>dialogs.length>0||settled>before).toBe(true);
  return dialogs[0];
 }
 const response=async(n:number)=>{
  await expect.poll(()=>settled).toBe(n);
  return JSON.parse((await readFile(join(home,'registry-results'),'utf8')).trim().split('\n')[n-1]);
 };
 const handle=async()=>{
  const r=await requestTool(launch,'search',{query:'runner.inspect'});
  return JSON.parse(r.content[0].text).matches[0].handle;
 };
 return {session,issue,response,handle,end:()=>service.end('demo','a'),close:async()=>{
  await session.stop();await factory.close();service.close();http.close();http.closeAllConnections();
  await rm(home,{recursive:true,force:true});
 }};
}

it('maps only the current scoped tool approval to a one-use Web confirmation without exposing arguments',async()=>{
 const b=await setup();
 try{
  const handle=await b.handle();
  const q=await b.issue(meta('call',{handle,arguments:{}}));
  expect(q?.method).toBe('confirm');
  expect(q.message).toContain('runner.inspect');
  expect(JSON.stringify(q)).not.toContain(handle);
  expect(JSON.stringify(q)).not.toMatch(/untrusted|persist/);
  await b.session.respondUi({id:q.id,confirmed:true});
  expect(await b.response(1)).toEqual({action:'accept',content:{}});
  const read=await b.issue(search);
  expect(read.message).not.toContain('private label');
  await b.session.respondUi({id:q.id,confirmed:true});
  await b.session.respondUi({id:read.id,confirmed:false});
  expect(await b.response(2)).toEqual({action:'decline'});
  const cancelled=await b.issue(search);
  await b.session.respondUi({id:cancelled.id,confirmed:true,cancelled:true});
  expect(await b.response(3)).toEqual({action:'cancel'});
 }finally{await b.close();}
});

it('rejects stale, unsupported, malformed or unrelated approval requests without a Web dialog',async()=>{
 const b=await setup();
 try{
  let n=0;
  for(const change of [{turnId:'previous'},{mode:'url'},{serverName:'alias'},{environmentId:'other'},
   {requestedSchema:{type:'object',properties:{secret:{type:'string'}}}},{_meta:{}},meta('run',{}),
   meta('call',{handle:'foreign',arguments:{}})]){
   expect(await b.issue({...search,...change})).toBeUndefined();
   expect(await b.response(++n)).toEqual({action:'cancel'});
  }
 }finally{await b.close();}
});

it('does not forward a late approval after the registry turn was withdrawn',async()=>{
 const b=await setup();
 try{
  const q=await b.issue(meta('call',{handle:await b.handle(),arguments:{}}));
  b.end();
  await b.session.respondUi({id:q.id,confirmed:true});
  expect(await b.response(1)).toEqual({action:'cancel'});
 }finally{await b.close();}
});

it('keeps the same bounded MCP entry with zero and 100 additional capabilities, and marks only search read-only',async()=>{
 const root=await mkdtemp(join(tmpdir(),'coffee-fixed-'));
 const service=new ToolSessions();
 const http=createServer((req,res)=>void service.handle(req,res));
 http.listen(0,'127.0.0.1');await once(http,'listening');
 const url='http://127.0.0.1:'+(http.address() as {port:number}).port+'/coffee-tools';
 const sizes=[];
 try{
  for(const name of ['client','mcp'])await writeFile(join(root,name+'.mjs'),stripTypeScriptTypes(
    (await readFile('src/host/tool-registry/'+name+'.ts','utf8')).replace("'./client.js'","'./client.mjs'")));
  for(const n of [0,100]){
   const extensions=Array.from({length:n},(_,i)=>({
    definition:{name:'demo.tool'+i,entrypointId:'demo.tool'+i,version:1,providerId:'demo',effect:'read' as const,priority:1,scopes:['work' as const],
      timeoutMs:1000,description:'internal-catalog-only',aliases:['demo'],tags:['demo'],inputSchema:{type:'object',properties:{},additionalProperties:false}},
    load:async()=>{throw Error('search must not load providers');}
   }));
   const endpoint=service.open(url,{scope:'a',task:'sample',mode:'observe',current:async()=>true,target:async()=>undefined,extensions});
   const child=spawn(process.execPath,['mcp.mjs'],{cwd:root,env:{COFFEE_TOOLS_URL:url,COFFEE_TOOLS_TOKEN:endpoint.token,SystemRoot:process.env.SystemRoot},stdio:['pipe','pipe','inherit']});
   const lines=createInterface({input:child.stdout});
   let id=0;
   const request=async(method:string,params={})=>{
     const reply=once(lines,'line');
     child.stdin.write(JSON.stringify({jsonrpc:'2.0',id:++id,method,params})+'\n');
     return JSON.parse((await reply)[0]).result;
   };
   try{
    const init=await request('initialize');
    const {tools}=await request('tools/list');
    const entry=JSON.stringify([init.instructions,tools,workHint]);
    sizes.push(entry);
    expect(Buffer.byteLength(entry)).toBeLessThanOrEqual(1100);
    expect(tools).toEqual(fixedTools);
    expect(tools.map((t:any)=>t.name)).toEqual(['search','call']);
    expect(entry).not.toMatch(/internal-catalog-only|demo\.tool/);
    const found=await request('tools/call',{name:'search',arguments:{query:'demo',limit:5}});
    expect(JSON.parse(found.content[0].text).matches).toHaveLength(n?5:0);
    expect(Buffer.byteLength(found.content[0].text)).toBeLessThanOrEqual(8192);
   }finally{child.stdin.end();lines.close();child.kill();endpoint.dispose?.();}
  }
  expect(sizes[0]).toEqual(sizes[1]);
  const [,tools]=JSON.parse(sizes[0]);
  expect(tools[0].annotations).toMatchObject({readOnlyHint:true,openWorldHint:false});
  expect(tools[1].annotations?.readOnlyHint).not.toBe(true);
 }finally{service.close();http.close();http.closeAllConnections();await rm(root,{recursive:true,force:true});}
});

it('uses a granular default for the registry, keeps explicit never and other contexts unchanged',async()=>{
 const {coffeeApprovalPolicy}=await import('../src/host/codex/coffee-approvals.js');
 expect(coffeeApprovalPolicy(undefined,true)).toEqual({granular:{mcp_elicitations:true,
  rules:false,sandbox_approval:false,request_permissions:false,skill_approval:false}});
 expect(coffeeApprovalPolicy(undefined,false)).toBe('never');
 for(const policy of ['never','untrusted','on-request'] as const)expect(coffeeApprovalPolicy(policy,true)).toBe(policy);
});
it('distinguishes no-prompt policy from a declined MCP call without echoing provider text',async()=>{
 const {toolResultOf}=await import('../src/host/codex/translate.js');
 const result=(message:string)=>JSON.stringify(toolResultOf({type:'mcpToolCall',server:'coffee_tools',tool:'call',status:'failed',error:{message}}));
 expect(result('MCP tool call requires approval, but approval policy is never')).toContain('approval_required');
 expect(result('user rejected MCP tool call')).toContain('approval_not_granted');
 expect(result('user rejected MCP tool call /private/test-secret')).not.toContain('test-secret');
});

it('reports the bound Windows target before the lazy bridge opens, without connecting or claiming permission', async()=>{
 const {desktopCapabilities}=await import('../src/host/tool-registry/desktop.js');
 const service=new ToolSessions();
 const http=createServer((req,res)=>void service.handle(req,res));
 http.listen(0,'127.0.0.1');await once(http,'listening');
 const url='http://127.0.0.1:'+(http.address() as {port:number}).port+'/coffee-tools';
 let opens=0,state='unpaired';
 try{
  for(const purpose of ['testing','sshme'] as const){
   const access=desktopCapabilities('observe',{open:async()=>{opens++;return undefined;},status:async()=>({state})});
   let blocked=false,bound=true;
   const endpoint=service.open(url,{scope:'w',task:'a',mode:'observe',current:async()=>true,
    target:async()=>bound?{purpose,alias:'0123abcd',revision:'opaque',windows:true,blocked,
     match:async()=>async()=>true,connectSsh:async()=>{throw Error('status must not dial');}}:undefined,
    extensions:access.capabilities,dispose:access.dispose});
   const ask=async()=>{
    const invoke=async(name:string,args:object)=>JSON.parse((await requestTool(endpoint,name,args)).content[0].text);
    const match=(await invoke('search',{query:'desktop.status'})).matches[0];
    return invoke('call',{handle:match.handle,arguments:{}});
   };
   for(state of ['unpaired','disconnected']){
    expect(await ask()).toMatchObject({state:'unverified',purpose,access:'none',target:{alias:'0123abcd'},next:expect.stringContaining('desktop.inspect')});
   }
   blocked=true;
   expect(await ask()).toMatchObject({state:'blocked',access:'none'});
   blocked=false;
   for(state of ['disabled','stop_unknown','control'])expect(await ask()).toMatchObject({state});
   bound=false;state='unpaired';
   expect(await ask()).toMatchObject({state:'unpaired'});
   expect(opens).toBe(0);endpoint.dispose?.();
  }
 }finally{service.close();http.close();http.closeAllConnections();}
});

it('retains an unanswered approval over Host WS reconnect and consumes the reply once',async()=>{
 // The Linux UID diagnostic is unrelated to the WS transport. The Windows
 // test process doesn't have id(1) and must not claim owner or sudo rights.
 const execution=await import('../src/host/execution-capability.js');
 const capability=process.platform==='win32'?vi.spyOn(execution,'inspectExecutionCapability').mockResolvedValue({
   ownerUid:1,serviceUid:2,home:'',ownerEnvironment:false,passwordlessRoot:false
 }):undefined;
 const {HostServer}=await import('../src/host/server.js');
 const {WebSocket}=await import('ws');
 const home=await mkdtemp(join(tmpdir(),'registry-ws-'));
 const registry=new ToolSessions();
 const launch=registry.open('http://127.0.0.1:1/coffee-tools',{scope:'fixture',task:'job',mode:'observe',
   isolated:true,current:async()=>true,target:async()=>undefined});
 const factory=new CodexSessionFactory({cliPath:process.execPath,commandArgs:[fixture],cwd:home,codexHome:home,
  mappingFile:join(home,'map.json'),desktopContext:async()=>launch,approvalPolicy:'on-request'});
 const host=new HostServer({port:0,token:'test-only',factory});
 try{await host.start();}finally{capability?.mockRestore();}
 const sockets:InstanceType<typeof WebSocket>[]=[];
 async function connect(){
  const socket=new WebSocket('ws://127.0.0.1:'+host.address().port+'/host',{headers:{authorization:'Bearer test-only'}});
  sockets.push(socket);
  const frames:any[]=[];
  socket.on('message',b=>frames.push(JSON.parse(String(b))));
  const next=async(check:(f:any)=>boolean)=>{
   await expect.poll(()=>frames.find(check),{timeout:4500}).toBeTruthy();
   return frames.find(check);
  };
  const send=(msg:object)=>socket.send(JSON.stringify({v:1,...msg}));
  await once(socket,'open');send({type:'open',sessionId:'job'});await next(f=>f.type==='opened');
  return {socket,next,send};
 }
 try{
  const first=await connect();
  first.send({type:'prompt',requestId:'fixture',text:'fixture:registry:'+JSON.stringify(search)});
  const ask=(await first.next(f=>f.event?.method==='confirm')).event;
  expect(ask.id).toMatch(/^codex-mcp-/);
  expect(JSON.stringify(ask)).not.toContain('private label');
  first.socket.close();
  const second=await connect();
  expect((await second.next(f=>f.event?.id===ask.id)).event).toMatchObject({method:'confirm'});
  second.send({type:'ui_response',id:ask.id,confirmed:true,requestId:'one'});
  expect(await second.next(f=>f.requestId==='one')).toMatchObject({type:'ack'});
  await second.next(f=>f.event?.type==='agent_settled');
  second.send({type:'ui_response',id:ask.id,confirmed:true,requestId:'duplicate'});
  expect(await second.next(f=>f.requestId==='duplicate')).toMatchObject({type:'error',code:'unknown_ui_request'});
  const a=(await readFile(join(home,'registry-results'),'utf8')).trim().split('\n');
  expect(a.map(s=>JSON.parse(s))).toEqual([{action:'accept',content:{}}]);
 }finally{
  sockets.forEach(s=>s.close());await host.close();await factory.close();registry.close();
  await rm(home,{recursive:true,force:true});
 }
},18000);
