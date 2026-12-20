// Run from the private evaluator directory with the current freshly built server checkout.
import {strict as assert} from 'node:assert';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {spawn} from 'node:child_process';
import {ToolSessions} from './server/dist/src/host/tool-registry/service.js';
import {ToolRegistry} from './server/dist/src/host/tool-registry/registry.js';
const sessions=new ToolSessions();
const web=createServer(async(req,res)=>{
 try{await sessions.handle(req,res);}catch{res.writeHead(400);res.end('{}');}
});
web.listen(0,'127.0.0.1');await once(web,'listening');
const root='http://127.0.0.1:'+web.address().port+'/coffee-tools';
const plan={name:'sample.observe',providerId:'fixture',entrypointId:'demo',version:1,effect:'read',scopes:['work'],aliases:['fixture'],tags:[],priority:1,description:'Check mock value',timeoutMs:3000,inputSchema:{type:'object',properties:{},additionalProperties:false}};
let started=0,stopped=0;
const children=new Set();
const start=async()=>{
 const proc=spawn(process.execPath,['-e',`process.stdin.resume();process.stdout.write('ready\\n');process.stdin.on('data',()=>process.stdout.write('ok\\n'));`],{stdio:['pipe','pipe','ignore']});
 started++;children.add(proc);
 const exited=once(proc,'exit').then(()=>{stopped++;children.delete(proc);});
 await once(proc.stdout,'data');
 return {invoke:async()=>{
  const answer=once(proc.stdout,'data');proc.stdin.write('one\n');await answer;
  return {status:'verified'};
 },close:async()=>{proc.kill();await exited;}};
};
const bindings=(scope,mode)=>({scope,task:'check',mode,current:async()=>true,
 target:async()=>({purpose:'testing',alias:'sample',revision:'r1',windows:true}),
 extensions:[{definition:plan,load:start}]});
const open=scope=>sessions.open(root,bindings(scope,scope==='A'?'control':'observe'));
const post=async(ctx,tool,args)=>{
 const res=await fetch(root,{method:'POST',redirect:'error',headers:{authorization:'Bearer '+ctx.token,'content-type':'application/json'},body:JSON.stringify({tool,args})});
 return {code:res.status,body:await res.json()};
};
const records=[];
const save=(id,o)=>{records.push({id,...o});};
try{
 const A=open('A'),B=open('B');
 try{
  const denied=await post({token:'invalid'},'search',{query:'runner.inspect'});
  assert.equal(denied.code,403);
  const query=await post(A,'search',{query:'runner.inspect'}),match=query.body.matches[0];
  const args={handle:match.handle,arguments:{}};
  const other=await post(B,'call',args);
  assert.equal(other.body.reason,'stale_handle');
  const report=await post(A,'call',args);
  assert.equal(report.body.state,'unverified');
  const hidden=await post(B,'search',{query:'runner.exec'});
  assert.equal(hidden.body.matches.length,0);
  assert.equal(started,0);
  save('D03',{denied:denied.code,foreign:other.body.reason,filtered:hidden.body.matches.length,loads:started,queryCode:query.code,logicalName:match.name,report:report.body});
  sessions.end('A','check');
  const expired=await post(A,'call',args);
  assert.equal(expired.code,403);
  sessions.begin('A','check');
  assert.equal((await post(A,'call',args)).body.reason,'stale_handle');
  save('settlement',{afterTurn:expired.code,newTurn:'stale_handle'});
  for(const [q,limit] of [[' ',3],['z'.repeat(257),3],['fixture',6]]){
   assert.equal((await post(A,'search',{query:q,limit})).body.reason,'invalid_query');
  }
  save('D02',{oversize:'invalid_query',empty:'invalid_query',sixResults:'invalid_query'});
 }finally{A.dispose();B.dispose();}
 const active={turn:'one',target:'test',mode:'control',current:async()=>true};
 const handlers={demo:start,missing:async()=>{throw Error('missing');},
  startup:async()=>{await new Promise(r=>setTimeout(r,75));return {invoke:async()=>{throw Error('late dispatch');}};},
  handshake:async()=>({close(){}}),disconnect:async()=>({invoke:async()=>{throw Error('no receipt');}})};
 const list=new ToolRegistry('work',handlers,250);
 for(const e of Object.keys(handlers))assert(list.register({...plan,name:'demo.'+e,entrypointId:e,timeoutMs:e==='startup'?25:3000}));
 const invoke=async key=>{
  const handle=list.search({query:'demo.'+key},active).matches[0].handle;
  const t=performance.now();
  const {reason,status,dispatch,stage}=await list.call({handle,arguments:{}},active);
  return {reason,status,dispatch,stage,elapsedMs:Math.round(performance.now()-t)};
 };
 try{
  const cold=await invoke('demo'),warm=await invoke('demo');
  assert.equal(cold.status,'verified');assert.equal(started,1);
  const cases={};
  for(const name of ['missing','handshake','startup','disconnect']){
   cases[name]=await invoke(name);
   assert.equal(cases[name].dispatch,name==='disconnect'?'unknown':'not_sent');
   assert.equal(cases[name].stage,({missing:'load',startup:'startup_timeout',handshake:'handshake',disconnect:'dispatch'})[name]);
  }
  for(let t=0;t<200&&stopped<1;t++)await new Promise(r=>setTimeout(r,10));
  assert.equal(stopped,1);
  const restart=await invoke('demo');
  assert.equal(restart.status,'verified');assert.equal(started,2);
  list.unregister('demo.demo','fixture');
  for(let t=0;t<200&&stopped<2;t++)await new Promise(r=>setTimeout(r,10));
  assert.equal(stopped,2);
  save('D09',{cold,warm,restart,cases,started,stopped});
 }finally{await list.close();}
 console.log(JSON.stringify(records,null,2));
}finally{
 sessions.close();web.closeAllConnections();web.close();
 for(const child of children)child.kill();
}
