import {existsSync,readFileSync,writeFileSync,readdirSync,realpathSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {setTimeout as delay} from 'node:timers/promises';
import {CodexSessionFactory} from '/candidate/server/dist/src/host/codex-adapter.js';
import {admit} from './policy.mjs';
import {k,run,stats,log,active,begin,out,digest,review,json,cwd,context,assert} from './route.mjs';
const root='/state/results/',model='gpt-6.3-astra',effort='low',cli='/candidate/runtime/node_modules/.bin/codex',mcp='/candidate/server/dist/src/host/tool-registry/mcp.js';
const lock=json('/build-lock.json'),proto=json('/framework/protocol/questions.json');
const question=proto.common+'\n\n'+proto.tasks.find(t=>t.id===k).prompt;
let factory,session,end,timeout,watch;
let count=0,answer='',status,usage,t0,aborted,admitted=false;
const claim=root+'sent-'+k+'.json';
function children(pid){
 const ids=new Set();
 try{for(const tid of readdirSync('/proc/'+pid+'/task'))for(const id of readFileSync('/proc/'+pid+'/task/'+tid+'/children','utf8').trim().split(/\s+/).filter(Boolean))ids.add(id)}catch{}
 return [...ids].flatMap(id=>{try{return [{exe:realpathSync('/proc/'+id+'/exe'),args:readFileSync('/proc/'+id+'/cmdline','utf8').split('\0').filter(Boolean)},...children(id)]}catch{return []}})
}
const fatal=why=>{if(aborted)return;aborted=why;log('aborting',{why});if(admitted)void session?.abort().catch(()=>{});setTimeout(()=>end?.(),2500).unref()};
export async function start(){
 const cal=json(root+'calibrated.json'),ret=json(root+'CAL-end.json');
 assert(cal.released&&cal.stats.matched&&ret.closed&&!ret.live&&json(root+'matrix-out.json').filter(x=>x.matched===true).length===46,'preflight');
 const cals=readFileSync(cal.out+'/events.ndjson','utf8').trim().split('\n').map(x=>JSON.parse(x));
 assert(cals[0].distribution===lock.distribution.sha256&&cals.some(x=>x.type==='stop'&&x.ack),'calibration variant mismatch');
 const boot=json(root+k+'-start.json');
 if(k==='R01')assert(json(root+'R00-review.json').passed===true,'R00 not passed');
 assert(!existsSync(claim)&&await active()&&boot.code!==ret.code&&boot.sample!==ret.sample,'duplicate or stale');
 assert(!process.env.CODEX_HOME,'unexpected home override');
 const bin=Object.keys(lock.assetsAndModules).find(p=>p.endsWith('/bin/codex')),binpath='/candidate/'+bin;
 const cliOK=digest(readFileSync(binpath))===lock.assetsAndModules[bin]&&digest(readFileSync('/candidate/bin/node'))===lock.assetsAndModules['bin/node'];
 assert(cliOK,'native binary drift');
 const ver=execFileSync(cli,['--version'],{encoding:'utf8',timeout:10000}).trim();
 assert(ver.endsWith(lock.codexStableB),'cli release');
 const auth=execFileSync(cli,['login','status'],{encoding:'utf8',stdio:'pipe',timeout:12000});
 log('controller',{ver,controller:'123',auth:'status_exit_0',executable:lock.assetsAndModules[bin],sample:digest(boot.sample).slice(0,16),protocol:digest(readFileSync('/framework/protocol/questions.json'))});
 factory=new CodexSessionFactory({cwd,mappingFile:out+'/mapping.json',cliPath:cli,model,reasoningEffort:effort,sandbox:'read-only',approvalPolicy:'on-request',desktopContext:context,
 args:['-c','features.memories=false','-c','features.multi_agent=false','-c','features.multi_agent_v2=false','-c','features.unified_exec=false','-c','features.shell_tool=false','-c','features.hooks=false','-c','features.plugins=false','-c','features.apps=false','-c','features.browser_use=false','-c','features.code_mode=false','-c','features.image_generation=false','-c','features.request_permissions_tool=false','-c','web_search="disabled"','-c','mcp_servers.node_repl.enabled=false','-c','mcp_servers.coffee_tools.enabled=true','-c','project_doc_max_bytes=0','-c','model_reasoning_effort="low"','-c','model="gpt-6.3-astra"']});
 const native=factory.nativeServer.bind(factory);factory.nativeServer=async opt=>{const svc=await native(opt),start=svc.start.bind(svc);svc.start=async(...a)=>{try{return await start(...a)}catch(e){const err=String(svc.stderrTail??'');console.error('CLI start reason',err.replace(/([A-Za-z0-9_=-]{28,})/g,'[hidden]').slice(-580));throw e}};return svc};
 const s=await factory.connection(),req=s.request.bind(s);
 const request=s.dispatchServerRequest.bind(s);
 s.dispatchServerRequest=r=>{
  if(r.method==='mcpServer/elicitation/request'){
   const x=r.params?._meta,params=x?.tool_params?.arguments;
   log('elicitation',{server:r.params.serverName,kind:x?.codex_approval_kind,tool:x?.tool_name,window:params?.window,control:params?.requestControl,steps:params?.steps?.map(t=>({op:t.op,ref:t.ref,find:t.find?.name}))});
  }
  return request(r)
 };
 const login=await req('getAuthStatus',{},15000);
 const cfg=(await req('config/read',{cwd,includeLayers:false})).config;
 const enabled=Object.entries(cfg.mcp_servers??{}).filter(([name,o])=>o.enabled!==false).map(([n])=>n);
 const conf=cfg.mcp_servers?.coffee_tools,only=conf?.command===process.execPath&&conf?.args?.length===1&&conf.args[0]===mcp;
 const fx=Object.fromEntries(['computer_use','shell_tool','multi_agent','plugins','browser_use','apps','code_mode','unified_exec'].map(n=>[n,cfg.features?.[n]]));
 log('config',{login:!!login.authMethod,enabled,only,fx,model:cfg.model,effort:cfg.model_reasoning_effort,mcp:digest(readFileSync(mcp))});
 assert(login.authMethod&&only&&enabled.includes('coffee_tools')&&Object.values(fx).every(v=>v===false),'profile or login mismatch');
 if(process.argv[3]==='meta')return true;
 let actual;
 s.request=async (m,p,...more)=>{
  if(m==='thread/start')assert(!actual,'extra thread');
  if(m==='turn/start'){
   assert(!admitted&&!existsSync(claim)&&await active()&&stats.ready&&p.model===model&&p.effort===effort&&p.serviceTier==='default','turn drift');
   t0=Date.now();writeFileSync(claim,JSON.stringify({out,run,k,at:new Date(),prompt:digest(question)}),{flag:'wx'});admitted=true;
   log('submission',{model:p.model,effort:p.effort,tier:p.serviceTier,promptDigest:digest(question)});
   timeout=setTimeout(()=>fatal('time limit'),240000);
  }
  const result=await req(m,p,...more);
  if(m==='thread/start'){actual={model:result.model,effort:result.reasoningEffort,tier:result.serviceTier,context:digest(result.thread.id).slice(0,14)};log('thread',actual)}
  return result;
 }
 session=await factory.create({sessionId:'m179p-'+k.toLowerCase()});
 const threadId=session.threadId;
 const all=[];let cursor;
 do{
  const resp=await req('mcpServerStatus/list',{threadId,detail:'toolsAndAuthOnly',...(cursor?{cursor}:{})},10000);
  all.push(...resp.data);cursor=resp.nextCursor;
 }while(cursor&&all.length<128)
 const inventory=all.map(t=>({name:t.name,tools:Object.keys(t.tools??{}).sort(),failed:!!t.toolsError}));
 const tree=children(s.child.pid),entries=tree.filter(t=>t.args.includes(mcp)&&t.exe===process.execPath);
 const normal=realpathSync('/proc/'+s.child.pid+'/exe')===binpath||tree.some(t=>t.exe===binpath);
 log('inventory',{inventory,entries:entries.length,normal,ready:stats.ready,model:session.model,effort:session.effort,speed:session.speed});
 const eligible=inventory.filter(t=>t.tools.length);
 assert(eligible.length===1&&eligible[0].name==='coffee_tools'&&eligible[0].tools.join(',')==='call,search'&&entries.length>=1&&normal,'inventory or native process mismatch');
 assert(stats.ready&&actual?.model===model&&actual?.effort===effort&&session.model===model&&session.effort===effort&&session.speed==='standard','model or effort');
 const matrix=admit({phase:'admit',strict:false,main:lock.distribution.sha256,head:cals[0].distribution,fresh:existsSync(root+'freeze.json'),bundle:cliOK,process:normal,realpath:entries.length===1,onlyCandidate:only,newContext:!existsSync(claim),targets:['153'],auth:login.authMethod?'ok':'no',epoch:run,authEpoch:run,online:await active(),gui:cals[0].target,witness:cal.stats.matched,handler:stats.ready,leaseEpoch:run,budget:1,model:actual.model,effort:actual.effort,tier:session.speed,device:lock.assistant});
 log('admit',{decision:matrix});assert(matrix[0]==='ALLOW_ONE','admission');
 const completed=new Promise(ok=>{end=ok});
 s.subscribe(threadId,{notification:(m,p)=>{
  if(m==='thread/tokenUsage/updated')usage=p.tokenUsage?.total;
  if(m==='model/rerouted')fatal('model reroute');
  if(m==='item/started'&&p.item?.type==='mcpToolCall'){
   const x=p.item;log('mcp',{tool:x.tool,server:x.server,id:digest(x.id).slice(0,12)});
   if(x.server!=='coffee_tools'||!['call','search'].includes(x.tool))fatal('unapproved path');
  }
  if(m==='turn/completed'){status=p.turn?.status;log('completed',{status,usage,ms:Date.now()-t0,code:p.turn?.error?.codexErrorInfo?.type})}
  if(m==='error'){log('upstream',{retry:p.willRetry,reason:String(p.error?.message??'').replace(/https?:\S+/g,'[url]').slice(0,150)});if(/rate.limit|quota|capacity|429|usage.limit/i.test(p.error?.message??''))fatal('capacity')}
 },request:()=>false,exit:()=>{if(admitted&&!status)fatal('exit')}});
 session.onEvent(e=>{
  if(e.type==='tool_execution_start'){if(++count>32)fatal('budget');log('nativeTool',{number:count,name:e.toolName})}
  if(e.type==='message_end'&&e.message?.role==='assistant'&&e.text)answer=e.text;
  if(e.type==='extension_ui_request'){
   const allowed=e.method==='confirm'&&e.id?.startsWith('codex-mcp-')&&e.message?.match(/^本次操作为 (desktop\.(?:inspect|status|run)|runner\.inspect|search)（/);
   if(!allowed||allowed[1]==='desktop.run'&&k!=='R01'){fatal('out of scope approval');return}
   void review('MCP',allowed[1]).then(ok=>session.respondUi({id:e.id,confirmed:ok,cancelled:!ok})).catch(()=>fatal('review error'));
  }
  if(e.type==='agent_settled')end();
 });
 watch=setInterval(()=>{if(existsSync(root+'cancel'))fatal('cancelled')},400);
 begin();
 const r=await session.prompt(question);
 log('accepted',{native:!!r?.nativeRunId,turn:r?.nativeRunId?digest(r.nativeRunId).slice(0,16):undefined});
 await completed;await delay(130);
 log('result',{answer:answer.slice(-550),status,aborted,count,ms:Date.now()-t0,usage});
 writeFileSync(out+'/result.json',JSON.stringify({run,k,out,actual,count,answer,status,aborted,usage,ms:Date.now()-t0,stats}));
 return status==='completed'&&!aborted;
}
export async function close(){clearTimeout(timeout);clearInterval(watch);await session?.stop();await factory?.close()}

