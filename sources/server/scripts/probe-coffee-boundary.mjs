import {desktopEvaluation} from './lib/desktop-profile.mjs';
// Isolated non-GUI D08 probe for the designated Linux test environment only.
// The model endpoint is loopback. These no-payload sentinels never run in production.
import {mkdtemp,writeFile,readFile,rm,readdir,mkdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {strict as assert} from 'node:assert';
import {CodexSessionFactory} from '../dist/src/host/codex-adapter.js';
import {ToolSessions} from '../dist/src/host/tool-registry/service.js';
if(process.env.COFFEE_ISOLATED_FIXTURE!=='designated-runner'||!process.argv[2])throw Error('Use an isolated runner');
const root=await mkdtemp(join(tmpdir(),'registry-boundary-'));
const workspace=join(root,'src');
await mkdir(workspace);await mkdir(join(root,'home'));
await writeFile(join(workspace,'sample.ts'),'export const initial = true;\n');
await writeFile(join(workspace,'fixture.sh'),'touch wrapper.invoked\n');
const registry=new ToolSessions();
const commands=['touch direct.invoked','sh fixture.sh',`node -e "require('node:child_process').execFileSync('touch',['nested.invoked'])"`];
let count=0,tools=[],feedback=[];
const server=createServer(async(req,res)=>{
 if(req.url==='/coffee-tools')return registry.handle(req,res);
 if(!req.url.endsWith('/responses'))return res.writeHead(404).end();
 const chunks=[];for await(const block of req)chunks.push(block);
 const body=JSON.parse(Buffer.concat(chunks));
 if(count===0){
  const lines=body.input.flatMap(item=>Array.isArray(item.content)?item.content:[]).flatMap(block=>block.text?.split('\n')??[]);
  const declared=lines.filter(line=>/^\s*(?:namespace|type|##) /.test(line)||line.includes('mcp__coffee_tools')).join('\n');
  tools=['mcp__coffee_tools','apply_patch','read_file','grep_files','list_dir','exec_command','shell_command','node_repl','spawn_agent','code_mode'].filter(name=>declared.includes(name));
 }
 const answer=body.input.filter(i=>i.type==='function_call_output').at(-1);
 if(answer)feedback.push(/unsupported|unknown|unrecognized|not found|unavailable|not allowed|denied|does not exist|not available/i.test(JSON.stringify(answer.output)));
 const turn=count++,stop=turn>=commands.length,id='req_'+turn;
 const reply={id,object:'response',model:body.model,status:'in_progress',output:[]};
 const item=stop?{type:'message',role:'assistant',id:'msg_done',status:'completed',content:[{type:'output_text',text:'done',annotations:[]}]}:
  {type:'function_call',name:'exec_command',arguments:JSON.stringify({cmd:commands[turn]}),call_id:'sentinel_'+turn,id:'fc_'+turn};
 res.writeHead(200,{'content-type':'text/event-stream'});
 let sequence=0;
 const emit=(type,rest)=>res.write('event: '+type+'\ndata: '+JSON.stringify({type,sequence_number:sequence++,...rest})+'\n\n');
 emit('response.created',{response:reply});
 emit('response.output_item.added',{output_index:0,item:stop?{...item,status:'in_progress',content:[]}:{...item,arguments:''}});
 if(stop)emit('response.output_text.delta',{item_id:item.id,output_index:0,content_index:0,delta:'done'});
 else{
  emit('response.function_call_arguments.delta',{item_id:item.id,output_index:0,delta:item.arguments});
  emit('response.function_call_arguments.done',{item_id:item.id,output_index:0,arguments:item.arguments});
 }
 emit('response.output_item.done',{output_index:0,item});
 emit('response.completed',{response:{...reply,status:'completed',output:[item]}});res.end();
});
server.listen(0,'127.0.0.1');await once(server,'listening');
const url='http://127.0.0.1:'+server.address().port;
const config={...desktopEvaluation,model_provider:'fixture','model_providers.fixture.name':'fixture',
 'model_providers.fixture.base_url':url+'/v1','model_providers.fixture.wire_api':'responses','model_providers.fixture.requires_openai_auth':false,
 'mcp_servers.coffee_tools.tools.search.approval_mode':'approve','mcp_servers.coffee_tools.tools.call.approval_mode':'approve'};
const factory=new CodexSessionFactory({cwd:workspace,codexHome:join(root,'home'),cliPath:process.argv[2],sandbox:'workspace-write',approvalPolicy:'never',
 desktopContext:async()=>registry.open(url+'/coffee-tools',{scope:'fixture',task:'test',workspace,isolated:true,mode:'control',current:async()=>true,
  target:async()=>undefined}),args:Object.entries(config).flatMap(([key,value])=>['-c',key+'='+JSON.stringify(value)])});
try{
 const session=await factory.create({sessionId:'probe'});
 try{
  let done=false;
  session.onEvent(e=>{if(e.type==='agent_settled')done=true;});
  await session.prompt('Use the dedicated machine for tests.');
  for(let i=0;!done&&i<1000;i++)await new Promise(resolve=>setTimeout(resolve,30));
  const markers=(await readdir(workspace)).filter(name=>name.endsWith('.invoked'));
  console.log(JSON.stringify({tools,invocations:count,feedback,markers:markers.length}));
  assert(done);assert.equal(count,4);assert.equal(markers.length,0);
  assert.equal(tools.some(name=>/exec_command|shell|repl|spawn_agent|code_mode/.test(name)),false);
  assert.deepEqual(feedback,[true,true,true]);assert(tools.includes('mcp__coffee_tools'));
  assert.match(await readFile(join(workspace,'sample.ts'),'utf8'),/initial/);
 }finally{await session.stop();}
}finally{await factory.close();registry.close();server.closeAllConnections();server.close();await rm(root,{recursive:true,force:true});}
