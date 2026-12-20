import {desktopEvaluation} from './lib/desktop-profile.mjs';
// The native CLI talks only to this loopback fixture with a fresh home.
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {mkdtemp,mkdir,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {CodexSessionFactory} from '../dist/src/host/codex-adapter.js';
import {desktopCapabilities} from '../dist/src/host/tool-registry/desktop.js';
import {ToolSessions} from '../dist/src/host/tool-registry/service.js';

const registry=new ToolSessions();
const root=await mkdtemp(join(tmpdir(),'coffee-tools-native-'));
let step=0,receipts=0,failure,exercise=false,operations=0;
const region={x:2,y:3,width:1,height:1};
const image={mimeType:'image/png',data:'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='};
const pictures=[];
const requests=[],budgets=[];
let loads=0,compacting=false,postCompact=false,observations=0;
function extra(count){
 return Array.from({length:count},(_,i)=>({
  definition:{name:'sentinel.tool'+i,version:1,providerId:'dummy',entrypointId:'dummy'+i,effect:'read',priority:0,timeoutMs:1000,
   aliases:[],tags:[],scopes:['work'],description:'NOT_EXPOSED_'+i+'x'.repeat(900),inputSchema:{type:'object',properties:{},additionalProperties:false}},
  load:async()=>{loads++;throw Error('Unexpected launch');}
 }));
}
function findHandle(value,name){
 if(typeof value==='string'){try{return findHandle(JSON.parse(value),name);}catch{return;}}
 if(value&&typeof value==='object'){
  if(value.name===name&&value.handle)return value.handle;
  for(const child of Object.values(value).reverse()){const found=findHandle(child,name);if(found)return found;}
 }
}
const http=createServer(async(req,res)=>{
 if(req.url==='/coffee-tools')return registry.handle(req,res);
 if(req.url==='/observe'){
  const chunks=[];for await(const block of req)chunks.push(block);
  const {tool,args}=JSON.parse(Buffer.concat(chunks));
  const inspect=tool==='inspect';
  if(inspect){
   if(args.window!=='Sample'||!args.requestControl||!!args.image!==postCompact)failure='unexpected observation';
   observations++;
  }else{
   if(tool!=='run'||args.base!=='view-'+observations||args.steps?.[0]?.ref!=='switch'||
     args.steps[0].op!=='set'||(args.evidence==='final')!==postCompact)failure='unexpected desktop input';
   operations++;
  }
  if(postCompact&&args.region?.x!==2)failure='region lost';
  const receipt=inspect?{status:'observed',view:'view-'+observations,access:'control',controls:[{id:'switch',value:false}]}:
   {status:'verified',verifiedThrough:1,changes:[{id:'switch',value:true}],receipt:'verified-'+operations};
  res.writeHead(200,{'content-type':'application/json'});
  res.end(JSON.stringify(postCompact?{...receipt,image,visual:{region,clickable:false}}:receipt));return;
 }
 if(!req.url.endsWith('/responses'))return res.writeHead(404).end();
 const chunks=[];for await(const chunk of req)chunks.push(chunk);
 const body=JSON.parse(Buffer.concat(chunks));
 const input=JSON.stringify(body.input);
 const end=exercise?4:2,n=compacting?end:step++%(end+1),id=compacting?'summary':'req_'+step;
 if(compacting&&JSON.stringify(body.tools??[]).includes('mcp__coffee_tools'))failure='summary has tools';
 if(n===0){
  const first=JSON.stringify(body);
  if(first.includes('NOT_EXPOSED_')||first.includes('sentinel.tool'))failure='catalog leaked';
  const summary=body.input.flatMap(item=>Array.isArray(item.content)?item.content:[])
    .flatMap(block=>block.text?.split('\n')??[]).filter(line=>line.includes('mcp__coffee_tools')||line.includes('Use Coffee Tools'));
  const visible=JSON.stringify([body.tools?.filter(t=>JSON.stringify(t).includes('coffee_tools')),summary]);
  if(!visible.includes('mcp__coffee_tools'))failure='empty measurement';
  if(!exercise)budgets.push({bytes:Buffer.byteLength(visible),sha:createHash('sha256').update(visible).digest('hex')});
 }
 if(n===0)requests.push({registry:JSON.stringify(body).includes('mcp__coffee_tools'),legacy:input.includes('mcp__coffee_desktop')});
 const name=exercise?n>=2?'desktop.run':'desktop.inspect':'runner.inspect';
 const handle=n%2?findHandle(body.input,name):undefined;
 if(n%2&&!handle)failure='lookup did not reach the native turn';
 if(n===2&&!compacting&&!exercise&&input.includes('probe-target'))receipts++;
 if(exercise&&(n===2||n===4)){
  if(!input.includes(n===2?'view-'+observations:'verified-'+operations))failure='missing desktop receipt';
  const received=(input.match(/"type":"input_image"/g)??[]).length;
  pictures.push(received);
  if(received!==(postCompact?n/2:0))failure='unexpected pictures '+pictures.join(',');
 }
 const args=n%2===0?{query:name}:{handle,arguments:!exercise?{}:n===1?
   {window:'Sample',requestControl:true,...(postCompact?{image:true,region}:{})}:
   {base:'view-'+observations,steps:[{op:'set',ref:'switch',value:true}],...(postCompact?{evidence:'final',region}:{})}};
 const response={id,object:'response',created_at:1,status:'in_progress',model:body.model,output:[]};
 const item=n!==end?{type:'function_call',id:'fc_'+id,call_id:'call_'+id,namespace:'mcp__coffee_tools',name:n%2===0?'search':'call',arguments:JSON.stringify(args)}:
  {type:'message',id:'msg_'+id,role:'assistant',status:'completed',content:[{type:'output_text',text:'done',annotations:[]}]};
 res.writeHead(200,{'content-type':'text/event-stream'});let sequence=0;
 const emit=(type,data)=>res.write('event: '+type+'\ndata: '+JSON.stringify({type,sequence_number:sequence++,...data})+'\n\n');
 emit('response.created',{response});
 emit('response.output_item.added',{output_index:0,item:n!==end?{...item,arguments:''}:{...item,status:'in_progress',content:[]}});
 if(n!==end){
  emit('response.function_call_arguments.delta',{item_id:item.id,output_index:0,delta:item.arguments});
  emit('response.function_call_arguments.done',{item_id:item.id,output_index:0,arguments:item.arguments});
 }else emit('response.output_text.delta',{item_id:item.id,output_index:0,content_index:0,delta:'done'});
 emit('response.output_item.done',{output_index:0,item});
 emit('response.completed',{response:{...response,status:'completed',output:[item]}});res.end();
});
await new Promise(resolve=>http.listen(0,'127.0.0.1',resolve));
const url='http://127.0.0.1:'+http.address().port;
const config={...desktopEvaluation,model_provider:'fixture','model_providers.fixture.name':'fixture',
 'model_providers.fixture.base_url':url+'/v1','model_providers.fixture.wire_api':'responses','model_providers.fixture.requires_openai_auth':false,
 'mcp_servers.coffee_tools.tools.search.approval_mode':'approve','mcp_servers.coffee_tools.tools.call.approval_mode':'approve'};
let thread;
try{
 await mkdir(join(root,'codex'));
 for(let attempt=0;attempt<4;attempt++){
  let launched;
  const desktop=desktopCapabilities('control',{status:async()=>({state:'ready'}),open:async()=>({url:url+'/observe',access:'session',token:'fixture',reportToolsReady(){}})});
  const factory=new CodexSessionFactory({cwd:root,codexHome:join(root,'codex'),cliPath:process.argv[2],sandbox:'read-only',approvalPolicy:'never',
   desktopContext:async()=>launched=registry.open(url+'/coffee-tools',{scope:'demo',task:'test',mode:'control',extensions:[...extra([0,10,100,100][attempt]),...desktop.capabilities],dispose:desktop.dispose,current:async()=>true,
    target:async()=>({purpose:'testing',alias:'probe-target',revision:'test',windows:true})}),
   args:Object.entries(config).flatMap(([k,v])=>['-c',k+'='+JSON.stringify(v)])});
  try{
   const session=await factory.create({sessionId:attempt===3?thread:'probe-'+attempt,requireExisting:attempt===3});
   if(attempt===3)assert.equal(session.threadId,thread);
   thread=session.threadId;
   let done=false;
   session.onEvent(e=>{if(e.type==='agent_settled')done=true;});
   await session.prompt('Check the current test environment.');
   for(let t=0;t<600&&!done;t++)await new Promise(resolve=>setTimeout(resolve,25));
   assert(done,'native turn did not settle');assert(!failure,failure);
   assert.deepEqual(requests.at(-1),{registry:true,legacy:false});
   assert.equal(receipts,attempt+1);
   const expected=[0,10,100,100][attempt];
   const found=await fetch(launched.url,{method:'POST',headers:{authorization:'Bearer '+launched.token,'content-type':'application/json'},
    body:JSON.stringify({tool:'search',args:{query:'sentinel.tool'+Math.max(expected-1,0)}})});
   assert.equal((await found.json()).matches.length,expected?1:0);
   const exerciseWindow=async()=>{
    exercise=true;step=0;
    registry.begin('demo','test');
    done=false;
    await session.prompt('Check the sample switch and verify the change.');
    for(let t=0;t<1200&&!done;t++)await new Promise(resolve=>setTimeout(resolve,25));
    assert(done,'desktop turn did not settle');assert(!failure,failure);
    assert.deepEqual(requests.at(-1),{registry:true,legacy:false});
    exercise=false;step=0;
   };
   if(attempt===0||attempt===3)await exerciseWindow();
   if(attempt===3){
    compacting=true;
    await session.compact();
    compacting=false;postCompact=true;
    await exerciseWindow();
    assert.equal(observations,3);assert.equal(operations,3);
   }
   await session.stop();
  }finally{await factory.close();}
 }
 assert.equal(loads,0);
 assert.equal(new Set(budgets.map(b=>b.sha)).size,1,'initial declaration changed');
 console.log('COFFEE_TOOLS_NATIVE_OK',JSON.stringify({sizes:[0,10,100,'resume'],budgets,loads,postCompact,observations,operations,pictures}));
}finally{registry.close();http.close();await rm(root,{recursive:true,force:true});}
