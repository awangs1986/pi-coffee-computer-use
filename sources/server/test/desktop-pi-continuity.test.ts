import {desktopCapabilities} from '../src/host/tool-registry/desktop.js';
import {ToolSessions} from '../src/host/tool-registry/service.js';
import {expect,it} from 'vitest';
import {createServer} from 'node:http';
import {mkdtemp,mkdir,writeFile,rm,readdir,readFile} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {RpcPiSessionFactory} from '../src/host/pi-adapter.js';
import {resolveHostPiExtensions} from '../src/host/pi-extensions.js';
import {DesktopBridge} from '../packages/desktop-runner/bridge.js';
import {desktopRequest} from '../src/host/desktop/client.js';
import {clientFixture} from './desktop-client-fixture.js';

it.each([false,true])('keeps Pi desktop discovery through manual Handoff and resume without granting the summary a window, registry=%s',async registry=>{
 const fixture=registry?await clientFixture('pi'):undefined;
 const root=await mkdtemp(join(tmpdir(),'coffee-pi-continuity-'));
 const agentDir=join(root,'pi'),cwd=join(root,'workspace'),sessionId=fixture?.task??randomUUID();
 let returnedStatus=false;
 let markerStep:number|undefined,observed:unknown;
 const inventories:string[][]=[],synthesis:string[][]=[];
 const endpoint=createServer(async(req,res)=>{
  let raw='';for await(const chunk of req)raw+=chunk;
  const body=JSON.parse(raw);
  const summary=body.messages.some((m:any)=>String(m.content).startsWith('PI_HANDOFF_SYNTHESIS'));
  (summary?synthesis:inventories).push((body.tools??[]).map((t:any)=>t.function.name).filter((n:string)=>n.startsWith('coffee_desktop_')||n.startsWith('coffee_tools_')).sort());
  if(body.messages.some((m:any)=>m.role==='tool'&&m.tool_call_id==='desktop-call'&&JSON.stringify(m.content).includes(registry?'runner.inspect':'unpaired')))returnedStatus=true;
  const first=!summary&&inventories.length===1;
  let call=first?{name:registry?'coffee_tools_search':'coffee_desktop_status',arguments:registry?'{"query":"runner.inspect"}':'{}'}:undefined;
  if(!summary&&markerStep!==undefined){
   const last=body.messages.at(-1);
   const latest=last?.role==='tool'?JSON.parse(last.content):undefined;
   if(markerStep===0)call={name:'coffee_tools_search',arguments:JSON.stringify({query:'desktop.inspect'})};
   else if(markerStep===1)call={name:'coffee_tools_call',arguments:JSON.stringify({
    handle:latest?.matches?.[0]?.handle,arguments:{window:'Editor'}})};
   else observed=latest;
   markerStep=call?markerStep+1:undefined;
  }
  const sources=summary?JSON.parse(body.messages.find((m:any)=>m.role==='user').content).sources:[];
  const content=summary?JSON.stringify({status:'active',nextAction:'Continue the test',claims:[{id:'next',kind:'nextAction',text:'Continue the test',
   refs:[sources.find((s:any)=>s.role==='user').id]}],steps:[],exactValues:[]}):'Keep the current fixture. '.repeat(150);
  res.writeHead(200,{'content-type':'text/event-stream'});
  const delta=call?{role:'assistant',tool_calls:[{index:0,id:first?'desktop-call':'marker-'+inventories.length,type:'function',function:call}]}:{role:'assistant',content};
  for(const choice of [{index:0,delta,finish_reason:null},{index:0,delta:{},finish_reason:call?'tool_calls':'stop'}])
   res.write('data: '+JSON.stringify({id:'fixture',object:'chat.completion.chunk',created:1,model:'fixture',choices:[choice]})+'\n\n');
  res.end('data: [DONE]\n\n');
 });
 await new Promise<void>(r=>endpoint.listen(0,'127.0.0.1',r));
 const bridge=new DesktopBridge({root:join(root,'bridge'),port:0,bind:'127.0.0.1'});
 const launch=()=>fixture?fixture.open():bridge.openAgent({scope:'test',task:sessionId,generation:'work',engine:'pi',current:async()=>true})!;
 let session:Awaited<ReturnType<RpcPiSessionFactory['create']>>|undefined;
 try{
  await bridge.start();
  await mkdir(agentDir);await mkdir(cwd);
  await writeFile(join(agentDir,'models.json'),JSON.stringify({providers:{fixture:{baseUrl:'http://127.0.0.1:'+(endpoint.address() as any).port+'/v1',
   api:'openai-completions',apiKey:'synthetic',models:[{id:'fixture',name:'fixture',reasoning:false,input:['text'],contextWindow:1000000,maxTokens:4096}]}}}));
  await writeFile(join(agentDir,'settings.json'),JSON.stringify({compaction:{enabled:false,keepRecentTokens:20,reserveTokens:1024},retry:{enabled:false}}));
  const factory=new RpcPiSessionFactory({agentDir,cwd,sessionDir:join(root,'sessions'),provider:'fixture',model:'fixture',
   args:['--offline','--no-skills','--no-extensions'],extensions:resolveHostPiExtensions({PI_COFFEE_SUBAGENTS:'off',PI_COFFEE_WEB:'off',PI_COFFEE_LSP:'off'}),
   env:{PI_OFFLINE:'1',PI_COFFEE_INITIAL_MODE:'work',PI_COFFEE_SCHEDULER_DIR:join(root,'admission')}});
  let ctx=launch();
  session=await factory.create({sessionId,desktop:ctx});
  const prompt=async(read=false)=>{
   const marker=read?fixture?.turn('sshme'):undefined;
   if(marker){markerStep=0;observed=undefined;}
   const count=inventories.length;
   await session!.prompt(marker?'Read the current marker in Editor.':'Reply with the test marker.');
   await expect.poll(()=>inventories.length,{timeout:8000}).toBeGreaterThan(count);
   await expect.poll(async()=>(await session!.getState()).isStreaming,{timeout:8000}).toBe(false);
   expect(inventories.at(-1)).toEqual(registry?['coffee_tools_call','coffee_tools_search']:['coffee_desktop_inspect','coffee_desktop_run','coffee_desktop_status']);
   if(registry)expect((await desktopRequest(ctx,'search',{query:'测试机'})).matches[0].name).toBe('runner.inspect');
   else expect(await desktopRequest(ctx,'status',{})).toMatchObject({state:'unpaired',ready:true});
   expect(bridge.pending('test',sessionId)).toBeUndefined();
   if(marker)expect(observed).toMatchObject({status:'observed',purpose:'sshme',access:'view',controls:[{value:marker}]});
  };
  await prompt();await prompt(true);
  expect(returnedStatus).toBe(true);
  try{await session.compact!();}
  catch(error){
   // Categorize only the plugin error in this isolated synthetic session.
   // Never print generated messages, paths or raw history.
   const dir=join(root,'sessions');
   for(const file of await readdir(dir,{recursive:true}).catch(()=>[])){
    if(!file.endsWith('.jsonl'))continue;
    for(const line of (await readFile(join(dir,file),'utf8')).split('\n')){
     if(!line.includes('pi-handoff-error'))continue;
     let row;
     try{row=JSON.parse(line);}catch{continue;}
     if(row.customType==='pi-handoff-error'&&/\bEPERM\b.*\bfsync\b/i.test(String(row.content)))
      throw new Error('Pi Handoff cancelled (EPERM: fsync)',{cause:error});
    }
   }
   throw error;
  }
  expect(synthesis).toEqual([[]]);
  if(fixture)expect(fixture.reads).toEqual(['sshme']);
  await prompt(true);
  await session.stop();
  await expect(desktopRequest(ctx,registry?'search':'status',{})).rejects.toThrow();
  ctx=launch();
  session=await factory.create({sessionId,desktop:ctx,requireExisting:true});
  await prompt(true);
  if(fixture){
   expect(fixture.reads).toEqual(['sshme','sshme','sshme']);
   expect(fixture.writes).toEqual([]);
  }
 }finally{
  await session?.stop();await fixture?.close();await bridge.close();endpoint.closeAllConnections();endpoint.close();
  await rm(root,{recursive:true,force:true});
 }
},45000);

it.each([[true,true],[false,true],[true,false],[false,false]])(
 'the actual Pi extension handles both image exits, vision=%s registry=%s',async(vision,registry)=>{
 const tools=new ToolSessions();
 const root=await mkdtemp(join(tmpdir(),'coffee-pi-imaging-'));
 const agentDir=join(root,'pi'),cwd=join(root,'workspace'),sessionId=randomUUID();
 const calls:string[]=[],requests:string[]=[];
 const pixel='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
 const endpoint=createServer(async(req,res)=>{
  if(req.url==='/coffee-tools')return tools.handle(req,res);
  const chunks=[];for await(const data of req)chunks.push(data);
  const body=JSON.parse(Buffer.concat(chunks).toString());
  if(req.url==='/desktop'){
   if(body.tool==='registered'){res.end('{}');return;}
   calls.push(body.tool);
   res.setHeader('content-type','application/json');
   res.end(JSON.stringify({status:body.tool==='inspect'?'observed':'verified',view:'view1',access:'control',
     controls:[{name:'TEXT-OK'}],frame:'private-frame',visual:{clickable:true},image:{mimeType:'image/png',data:pixel}}));
   return;
  }
  const n=requests.length;
  requests.push(JSON.stringify(body.messages));
  const step=registry?Math.floor(n/2):n;
  const operation=step===0?'inspect':'run';
  const args=step===0?{window:'Sample',requestControl:true,image:true}:
    {base:'view1',steps:[{op:'check',ref:'b',value:true}],evidence:'final'};
  const latest=body.messages.findLast((m:any)=>m.role==='tool')?.content;
  const handle=registry&&n%2?JSON.parse(latest).matches[0].handle:undefined;
  const next=step>=2?undefined:!registry?{name:'coffee_desktop_'+operation,args}:
    n%2?{name:'coffee_tools_call',args:{handle,arguments:args}}:
    {name:'coffee_tools_search',args:{query:'desktop.'+operation}};
  const delta=next?{role:'assistant',tool_calls:[{index:0,id:'step'+n,type:'function',function:{name:next.name,arguments:JSON.stringify(next.args)}}]}:
    {role:'assistant',content:'done'};
  res.writeHead(200,{'content-type':'text/event-stream'});
  for(const choice of [{index:0,delta,finish_reason:null},{index:0,delta:{},finish_reason:next?'tool_calls':'stop'}])
   res.write('data: '+JSON.stringify({id:'fixture'+n,object:'chat.completion.chunk',created:1,model:'fixture',choices:[choice]})+'\n\n');
  res.end('data: [DONE]\n\n');
 });
 await new Promise<void>(r=>endpoint.listen(0,'127.0.0.1',r));
 const url='http://127.0.0.1:'+(endpoint.address() as any).port;
 let session:Awaited<ReturnType<RpcPiSessionFactory['create']>>|undefined;
 try{
  await mkdir(agentDir);await mkdir(cwd);
  await writeFile(join(agentDir,'models.json'),JSON.stringify({providers:{fixture:{baseUrl:url+'/v1',
    api:'openai-completions',apiKey:'synthetic',models:[{id:'fixture',name:'fixture',reasoning:false,
      input:vision?['text','image']:['text'],contextWindow:1000000,maxTokens:4096}]}}}));
  const factory=new RpcPiSessionFactory({agentDir,cwd,sessionDir:join(root,'sessions'),provider:'fixture',model:'fixture',
   args:['--offline','--no-skills','--no-extensions'],extensions:resolveHostPiExtensions({PI_COFFEE_SUBAGENTS:'off',PI_COFFEE_WEB:'off',PI_COFFEE_LSP:'off'}),
   env:{PI_OFFLINE:'1',PI_COFFEE_INITIAL_MODE:'work',PI_COFFEE_SCHEDULER_DIR:join(root,'admission')}});
  const endpointInfo={url:url+'/desktop',token:'fixture',access:'session' as const,reportToolsReady(){}};
  const desktop=desktopCapabilities('control',{open:async()=>endpointInfo,status:async()=>({state:'ready'})});
  const ctx=registry?tools.open(url+'/coffee-tools',{task:sessionId,scope:'demo',mode:'control',
   extensions:desktop.capabilities,dispose:desktop.dispose,current:async()=>true,
   target:async()=>({purpose:'testing',windows:true,revision:'one',match:async()=>async()=>true})}):endpointInfo;
  session=await factory.create({sessionId,desktop:ctx});
  await session.prompt('Read the sample.');
  await expect.poll(()=>requests.length,{timeout:15000}).toBe(registry?5:3);
  expect(calls).toEqual(['inspect','run']);
  for(const step of [1,2]){
   const n=registry?step*2:step;
   expect(requests[n]).toContain('TEXT-OK');
   expect(requests[n].split(pixel).length-1).toBe(vision?step:0);
   if(!vision){
    expect(requests[n]).toContain('model_image_unsupported');
    expect(requests[n]).not.toContain('private-frame');
   }
  }
 }finally{tools.close();await session?.stop();endpoint.closeAllConnections();endpoint.close();await rm(root,{recursive:true,force:true});}
},45000);
