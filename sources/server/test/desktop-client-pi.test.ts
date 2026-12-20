import {createServer} from 'node:http';
import {randomUUID} from 'node:crypto';
import {once} from 'node:events';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {RpcClient,SessionManager} from '@earendil-works/pi-coding-agent';
import {desktopEnvironment} from '../src/host/desktop/client.js';
import {it,expect} from 'vitest';
import {RpcPiSessionFactory} from '../src/host/pi-adapter.js';
import {resolveHostPiExtensions} from '../src/host/pi-extensions.js';
import {clientFixture} from './desktop-client-fixture.js';

it('the Pi extension discovers and returns a fresh selected-window marker on new Work, later turns and native reopen after compaction',async()=>{
 const f=await clientFixture('pi');
 const agentDir=join(f.root,'agent'),cwd=join(f.root,'workspace');
 const tables:string[][]=[],observed:unknown[]=[],users:unknown[]=[];
 let step=0,chat=false,compacting=false;
 const chatMessages:unknown[]=[];
 const provider=createServer(async(req,res)=>{
  let body='';for await(const chunk of req)body+=chunk;
  const {tools,messages}=JSON.parse(body);
  if(compacting){
   res.writeHead(200,{'content-type':'text/event-stream',connection:'close'});
   for(const choice of [{index:0,delta:{role:'assistant',content:'Read the next marker in Editor.'},finish_reason:null},
     {index:0,delta:{},finish_reason:'stop'}])
    res.write('data: '+JSON.stringify({id:'summary',object:'chat.completion.chunk',created:1,model:'fixture',choices:[choice]})+'\n\n');
   res.end('data: [DONE]\n\n');return;
  }
  if(chat)chatMessages.push(messages);
  tables.push((tools??[]).map((t:any)=>t.function.name).filter((name:string)=>/^coffee_(desktop|tools)_/.test(name)).sort());
  const last=messages.at(-1);
  if(last.role==='user')users.push(last.content);
  const latest=last.role==='tool'?JSON.parse(last.content):undefined;
  const next=chat?undefined:step===0?{name:'coffee_tools_search',args:{query:'desktop.inspect'}}:
   step===1?{name:'coffee_tools_call',args:{handle:latest?.matches?.[0]?.handle,arguments:{window:'Editor'}}}:undefined;
  if(step===2)observed.push(latest);
  step++;
  const delta=next?{role:'assistant',tool_calls:[{index:0,id:'call-'+tables.length,type:'function',
   function:{name:next.name,arguments:JSON.stringify(next.args)}}]}:{role:'assistant',content:'done'};
  res.writeHead(200,{'content-type':'text/event-stream',connection:'close'});
  for(const choice of [{index:0,delta,finish_reason:null},{index:0,delta:{},finish_reason:next?'tool_calls':'stop'}])
   res.write('data: '+JSON.stringify({id:'fixture',object:'chat.completion.chunk',created:1,model:'fixture',choices:[choice]})+'\n\n');
  res.end('data: [DONE]\n\n');
 });
 provider.listen(0,'127.0.0.1');await once(provider,'listening');
 let session:Awaited<ReturnType<RpcPiSessionFactory['create']>>|undefined;
 try{
  await mkdir(agentDir);await mkdir(cwd);
  await writeFile(join(agentDir,'models.json'),JSON.stringify({providers:{fixture:{
   baseUrl:'http://127.0.0.1:'+(provider.address() as any).port+'/v1',api:'openai-completions',apiKey:'synthetic',
   models:[{id:'fixture',name:'fixture',reasoning:false,input:['text'],contextWindow:128000,maxTokens:4096}]
  }}}));
  await writeFile(join(agentDir,'settings.json'),JSON.stringify({
   compaction:{enabled:false,keepRecentTokens:20,reserveTokens:1024},retry:{enabled:false}}));
  const observer=join(f.root,'observe.mjs'),settled=join(f.root,'settled.txt');
  await writeFile(observer,`import {appendFileSync} from 'node:fs';
   export default pi=>{pi.events.on('pi-handoff:work',event=>{
    if(event.tool?.startsWith('coffee_tools_'))appendFileSync(${JSON.stringify(settled)},event.tool+' '+event.status+'\\n');
   });};`);
  const factoryFor=(mode:'work'|'chat')=>new RpcPiSessionFactory({agentDir,cwd,sessionDir:join(f.root,'sessions'),provider:'fixture',model:'fixture',
   args:['--offline','--no-skills','--no-extensions'],extensions:[...resolveHostPiExtensions({PI_COFFEE_SUBAGENTS:'off',PI_COFFEE_WEB:'off',
    PI_COFFEE_LSP:'off'}),observer],env:{PI_OFFLINE:'1',PI_COFFEE_INITIAL_MODE:mode,PI_COFFEE_SCHEDULER_DIR:join(f.root,'admission')}});
  const factory=factoryFor('work');
  const prompt='Read the current marker in Editor.';
  for(let turn=0;turn<4;turn++){
   if(turn===2){
    await session!.stop();session=undefined;
    const saved=(await SessionManager.listAll(join(f.root,'sessions'))).find(row=>row.id===f.task);
    expect(saved).toBeDefined();
    const native=new RpcClient({cliPath:resolve('node_modules/@earendil-works/pi-coding-agent/dist/cli.js'),
     cwd,provider:'fixture',model:'fixture',args:['--offline','--session',saved!.path,'--no-skills','--no-extensions',
      '-e',observer,'-e',resolve('src/host/pi-environment-extension.ts')],
     env:{PI_CODING_AGENT_DIR:agentDir,PI_OFFLINE:'1',PI_COFFEE_INITIAL_MODE:'work',...desktopEnvironment(f.open())}});
    try{
     await native.start();
     expect((await native.getState()).sessionId).toBe(f.task);
     compacting=true;
     await native.compact();
     compacting=false;
     expect((await native.getEntries()).entries.filter(e=>e.type==='compaction')).toHaveLength(1);
     expect(f.reads).toHaveLength(2);
     const marker=f.turn('sshme');
     step=0;
     await native.promptAndWait(prompt,undefined,12000);
     expect(observed.at(-1)).toMatchObject({purpose:'sshme',access:'view',controls:[{value:marker}]});
    }finally{await native.stop();}
    expect(f.reads).toHaveLength(3);
   }
   session??=await factory.create({sessionId:f.task,desktop:f.open(turn?100:0),requireExisting:turn>0});
   const purpose=turn===0?'testing':'sshme';
   const value=f.turn(purpose);
   step=0;
   await session.prompt(prompt);
   await expect.poll(()=>observed.length,{timeout:12000}).toBe(turn<2?turn+1:turn+2);
   await expect.poll(async()=>(await session!.getState()).isStreaming,{timeout:8000}).toBe(false);
   expect(observed.at(-1)).toMatchObject({purpose,access:'view',controls:[{value}]});
  }
  expect(users).toEqual(Array(5).fill([{type:'text',text:prompt}]));
  expect(tables).toEqual(Array(15).fill(['coffee_tools_call','coffee_tools_search']));
  expect(f.reads).toEqual(['testing','sshme','sshme','sshme','sshme']);
  expect(f.logins).toEqual(['testing']);
  await session!.stop();
  chat=true;
  const chatFactory=factoryFor('chat');
  const source=randomUUID(),cleared=randomUUID();
  for(const stage of ['new','reset','reopen']){
   session=stage==='reset'?await chatFactory.resetNative(source,{sessionId:cleared,cwd,workspaceSessionId:source}):
    await chatFactory.create({sessionId:stage==='new'?source:cleared,requireExisting:stage==='reopen',desktop:f.open()});
   const count=chatMessages.length;
   await session.prompt('Continue.');
   await expect.poll(()=>chatMessages.length,{timeout:10000}).toBe(count+1);
   await expect.poll(async()=>(await session!.getState()).isStreaming,{timeout:8000}).toBe(false);
   expect(tables.at(-1)).toEqual([]);
   expect(JSON.stringify(chatMessages.at(-1))).not.toMatch(/coffee_tools|coffee_desktop|placeholder|\/coffee-tools/);
   await session.stop();
   session=undefined;
  }
  expect(await readFile(settled,'utf8')).toBe('coffee_tools_search settled\ncoffee_tools_call settled\n'.repeat(5));
  expect(f.reads).toHaveLength(5);
  expect([...f.loads,...f.writes]).toEqual([]);
 }finally{await session?.stop();provider.closeAllConnections();provider.close();await f.close();}
},100000);
