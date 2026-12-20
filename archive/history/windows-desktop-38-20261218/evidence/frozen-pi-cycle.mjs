// Run beside server (built candidate) and device (unpacked device source).
// Only loopback synthesis. No actual computer, input or provider credentials.
import {strict as assert} from 'node:assert';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {randomUUID} from 'node:crypto';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';
import {mkdtemp,writeFile,mkdir,rm} from 'node:fs/promises';
import {ToolSessions} from './server/dist/src/host/tool-registry/service.js';
import {desktopCapabilities} from './server/dist/src/host/tool-registry/desktop.js';
import {RpcPiSessionFactory} from './server/dist/src/host/pi-adapter.js';
import {resolveHostPiExtensions} from './server/dist/src/host/pi-extensions.js';
import {desktopRequest} from './server/dist/src/host/desktop/client.js';
import {OnDemand} from './device/on-demand.mjs';
const root=await mkdtemp(join(tmpdir(),'mock-client-'));
const cwd=join(root,'workspace'),agentDir=join(root,'pi'),sessionId=randomUUID();
await mkdir(cwd);await mkdir(agentDir);
const tools=new ToolSessions(),table=['coffee_tools_call','coffee_tools_search'];
let session,ctx,grant,step,index=0,state=false,captures=0,summaries=0,images=0,actions=0,checks=0,failed;
const ledger=[],views=[];
const service=new OnDemand({dir:root,list:async()=>[{identity:'sample',app:'fixture',title:'Settings'}],report(){},
 open(){return {scan:async()=>({identity:'sample',controls:[{id:'toggle',role:'checkbox',value:state,name:'Demo',actions:['set']}]}),
 act:async(s)=>{actions++;state=s.value;},capture:async()=>{captures++;throw Error('no image expected')},close(){}};}});
const api=createServer(async(req,res)=>{
 try{
  if(req.url==='/coffee-tools')return tools.handle(req,res);
  const buf=[];for await(const b of req)buf.push(b);
  const body=JSON.parse(Buffer.concat(buf));
  if(req.url==='/device'){
   const {tool,args}=body;
   if(tool==='inspect'){
    assert.equal(args.window,'Settings');assert.equal(args.requestControl,true);
    service.stop();grant=randomUUID();
    assert(service.grant(grant,'control'));
   }
   const {requestControl,...input}=args;
   const report=await service.call(grant,randomUUID(),tool,input);
   if(tool==='inspect'){assert.equal(report.status,'observed');views.push(report.view);}
   else assert.equal(report.status,'verified');
   res.writeHead(200,{'content-type':'application/json'});res.end(JSON.stringify({...report,access:'control'}));return;
  }
  const msgs=body.messages;
  const summary=msgs.some(m=>String(m.content).startsWith('PI_HANDOFF_SYNTHESIS'));
  assert.deepEqual((body.tools??[]).map(t=>t.function.name).filter(x=>x.startsWith('coffee_')).sort(),summary?[]:table);
  images+=(JSON.stringify(msgs).match(/"image_url"/g)??[]).length;
  let call,text;
  if(summary){
   summaries++;
   const sources=JSON.parse(msgs.find(m=>m.role==='user').content).sources;
   text=JSON.stringify({status:'active',nextAction:'Review sample',claims:[{id:'next',kind:'nextAction',text:'Review sample',refs:[sources.find(x=>x.role==='user').id]}],steps:[],exactValues:[]});
  }else{
   const n=step++;
   const last=()=>JSON.parse(msgs.findLast(m=>m.role==='tool').content);
   if(n===0||n===2){
    if(n===2)assert.equal(last().view,views.at(-1));
    call={name:'coffee_tools_search',arguments:JSON.stringify({query:n?'desktop.run':'desktop.inspect'})};
   }else if(n===1||n===3){
    const handle=last().matches[0].handle;
    const args=n===1?{window:'Settings',requestControl:true}:{base:views.at(-1),steps:[{op:'set',ref:'toggle',value:true}]};
    call={name:'coffee_tools_call',arguments:JSON.stringify({handle,arguments:args})};
   }else{
    assert.equal(last().status,'verified');assert.equal(last().verifiedThrough,1);assert.equal(last().changes[0].value,true);
    checks++;text='Completed the mock switch with a new readback. '.repeat(110);
   }
  }
  const delta=call?{role:'assistant',tool_calls:[{index:0,id:'step'+index+'_'+step,type:'function',function:call}]}:{role:'assistant',content:text};
  res.writeHead(200,{'content-type':'text/event-stream'});
  for(const choice of [{index:0,delta,finish_reason:null},{index:0,delta:{},finish_reason:call?'tool_calls':'stop'}])
    res.write('data: '+JSON.stringify({id:'fixture',object:'chat.completion.chunk',created:1,model:'fixture',choices:[choice]})+'\n\n');
  res.end('data: [DONE]\n\n');
 }catch(error){failed=error;res.writeHead(400);res.end('{}');}
});
api.listen(0,'127.0.0.1');await once(api,'listening');
const url='http://127.0.0.1:'+api.address().port;
const open=async resume=>{
 const desk=desktopCapabilities('control',{open:async()=>({url:url+'/device',token:'mock',access:'session',reportToolsReady(){}}),status:async()=>({state:'ready'})});
 ctx=tools.open(url+'/coffee-tools',{scope:'test',task:sessionId,mode:'control',extensions:desk.capabilities,dispose:desk.dispose,current:async()=>true,target:async()=>({purpose:'testing',windows:true,revision:'x',match:async()=>async()=>true})});
 const factory=new RpcPiSessionFactory({agentDir,cwd,sessionDir:join(root,'sessions'),provider:'fixture',model:'fixture',
   args:['--offline','--no-skills','--no-extensions'],extensions:resolveHostPiExtensions({PI_COFFEE_SUBAGENTS:'off',PI_COFFEE_WEB:'off',PI_COFFEE_LSP:'off'}),
   env:{PI_OFFLINE:'1',PI_COFFEE_INITIAL_MODE:'work',PI_COFFEE_SCHEDULER_DIR:join(root,'admission')}});
 session=await factory.create({sessionId,desktop:ctx,requireExisting:resume});
};
async function turn(stage){
 tools.begin('test',sessionId);state=false;step=0;index++;
 if(views.length){
  const search=await desktopRequest(ctx,'search',{query:'desktop.run'});
  const stale=await desktopRequest(ctx,'call',{handle:search.matches[0].handle,arguments:{base:views.at(-1),steps:[{op:'set',ref:'toggle',value:true}]}});
  assert.equal(stale.status,'refused');
 }
 await session.prompt('Check the switch and verify the result.');
 for(let t=0;t<500;t++){if(failed)throw failed;if(checks===index&&!(await session.getState()).isStreaming)break;await wait(50);}
 assert.equal(actions,index);assert.equal(checks,index);assert.equal(images,0);assert.equal(captures,0);
 assert.equal(new Set(views).size,index);
 ledger.push({stage,step,actions,checks,captures,images});
 service.stop();tools.end('test',sessionId);
}
try{
 await writeFile(join(agentDir,'models.json'),JSON.stringify({providers:{fixture:{baseUrl:url+'/v1',api:'openai-completions',apiKey:'synthetic',models:[{id:'fixture',name:'fixture',reasoning:false,input:['text','image'],contextWindow:1000000,maxTokens:4096}]}}}));
 await writeFile(join(agentDir,'settings.json'),JSON.stringify({compaction:{enabled:false,keepRecentTokens:20,reserveTokens:1024},retry:{enabled:false}}));
 await open(false);await turn('new');await turn('continue');await session.compact();assert.equal(summaries,1);
 await turn('handoff');await session.stop();await open(true);await turn('resume');
 console.log(JSON.stringify({simulated:true,ledger,summaries,oldViewsRejected:3}));
}finally{service.stop();tools.close();await session?.stop();api.closeAllConnections();api.close();await rm(root,{recursive:true,force:true});}
