// Independent acceptance observer. Run with Node from the compiled Server checkout on Windows.
import {pathToFileURL} from 'node:url';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {once} from 'node:events';
if(process.platform!=='win32')throw Error('Windows only');
const source=pathToFileURL(join(process.cwd(),'dist','src','host','tool-registry')+'/');
const load=x=>import(new URL(x+'.js',source));
const {ToolSessions}=await load('service');
const {ToolRegistry}=await load('registry');
const {desktopCapabilities}=await load('desktop');
const {requestTool}=await load('client');
const sess=new ToolSessions();
let activations=0,deliveries=0,wrong=0;
const target=async()=>({purpose:'testing',revision:'first',windows:true,valid:async()=>true,match:async()=>{wrong++;throw Error()}});
const svc=createServer((req,res)=>void sess.handle(req,res));
svc.listen(0,'127.0.0.1');await once(svc,'listening');
const url='http://127.0.0.1:'+svc.address().port+'/coffee-tools';
const make=(name,entrypointId,version=1)=>({name,entrypointId,version,priority:1,providerId:'observer',aliases:[name],
    scopes:['work'],effect:'read',timeoutMs:1200,tags:['qa'],description:'Independent observer probe',
    inputSchema:{type:'object',properties:{},additionalProperties:false}});
const probe={definition:make('quality.test','probe'),load:async()=>({invoke:async()=>{deliveries++;return {status:'verified'};}})};
const open=(scope,task,mode='control',binding=target)=>{
 const routes=desktopCapabilities(mode,{status:async()=>({state:'unverified'}),open:async()=>{activations++;throw Error();}});
 return sess.open(url,{scope,task,mode,target:binding,current:async()=>true,extensions:[...routes.capabilities,probe],dispose:routes.dispose});
};
const call=async(ctx,tool,args)=>JSON.parse((await requestTool(ctx,tool,args)).content[0].text);
const search=(ctx,query)=>call(ctx,'search',{query,limit:5});
const invoke=(ctx,handle,args={})=>call(ctx,'call',{handle,arguments:args});
const scope={turn:'sample',target:'one',mode:'control'};
const results=[];
async function measure(code,fn){
 const trace=code+'-'+randomUUID();
 try{const evidence=await fn();results.push({code,trace,status:'PASS',evidence});}
 catch(e){results.push({code,trace,status:'FAIL',cause:e.code??e.name,site:e.stack?.split('\n').filter(s=>s.includes('review.mjs:')).map(s=>s.match(/review\.mjs:\d+[:0-9]*/)?.[0])});process.exitCode=1;}
}
await measure('D02',async()=>{
 const queries=['运行单测','远端窗口','保存记事本','发送构建包','run tests','remote window','save','send a build','zzz nonsense','x'.repeat(257),'desktop.run'];
 let bytes=0,count=0;
 const sets={};
 for(const mode of ['observe','control']){
  const ctx=open('alpha','search',mode);
  const grid=[];
  for(const query of queries){
   const a=await search(ctx,query),b=await search(ctx,query);
   const names=a.matches.map(v=>v.name);
   assert.deepEqual(names,b.matches.map(v=>v.name));
   if(mode==='observe')assert(!a.matches.some(x=>x.effect==='write'));
   if(query==='zzz nonsense')assert(a.reason==='no_match'&&a.next&&names.length===0);
   if(query.length===257)assert(a.reason==='invalid_query');
   count=Math.max(count,names.length);bytes=Math.max(bytes,Buffer.byteLength(JSON.stringify(a)));
   grid.push(names);
  }
  sets[mode]=grid;
 }
 for(const [n,x]of ['runner.exec','desktop.inspect','desktop.run','runner.transfer','runner.exec','desktop.inspect','desktop.run','runner.transfer'].entries())
  assert(sets.control[n].includes(x));
 assert(!sets.observe.at(-1).length&&sets.control.at(-1)[0]==='desktop.run');
 assert(bytes<=8192&&count<=5);assert.equal(activations,0);assert.equal(deliveries,0);
 return {queries:queries.length,repetitions:2,accessModes:2,maxBytes:bytes,maxMatches:count,starts:activations};
});
await measure('D03',async()=>{
 let revision='one';
 const client=()=>open('alpha','calls','control',async()=>({...await target(),revision,match:async()=>{wrong++;throw Error();}}));
 const a=client(),b=open('beta','calls'),c=open('alpha','different');
 const handle=async who=>(await search(who,'quality.test')).matches[0].handle;
 const h=await handle(a);
 assert.equal((await invoke(a,h)).status,'verified');
 assert.equal((await invoke(a,h)).status,'verified');
 let denied=0;
 const deny=async(who,key,args)=>{assert.equal((await invoke(who,key,args)).status,'refused');denied++;};
 await deny(a,h,{device:'other'});await deny(a,await handle(c));await deny(b,h);
 revision='different';await deny(a,h);
 const h2=await handle(a);sess.begin('alpha','calls');await deny(a,h2);
 const h3=await handle(a);await deny(client(),h3);
 const catalog=new ToolRegistry('work',{probe:probe.load});
 try{
  assert(catalog.register(probe.definition));
  const key=catalog.search({query:'quality.test'},scope).matches[0].handle;
  catalog.unregister('quality.test','observer');
  assert(catalog.register(make('quality.test','probe',2)));
  assert.equal((await catalog.call({handle:key,arguments:{}},scope)).status,'refused');denied++;
 }finally{await catalog.close();}
 assert.equal(deliveries,2);assert.equal(wrong,0);
 return {deliveries,rejectedBeforeDispatch:denied,foreignAccesses:wrong};
});
await measure('D09',async()=>{
 let healthy=0,bad=0,unused=0;
 const registry=new ToolRegistry('work',{
  first:async()=>{healthy++;return {invoke:async()=>({status:'verified'})};},
  never:async()=>{unused++;throw Error();},
  broken:async()=>{bad++;throw Error();}});
 try{
  const good=make('probe.good','first');
  assert(registry.register(good));assert(!registry.register(good));
  assert(!registry.register(make('probe.invalid','missing')));
  assert(registry.register(make('probe.unused','never')));
  assert(registry.register(make('probe.failing','broken')));
  const run=async query=>registry.call({handle:registry.search({query},scope).matches[0].handle,arguments:{}},scope);
  assert.equal((await run('probe.good')).status,'verified');
  assert.equal(bad,0);
  const fail=await run('probe.failing');assert.equal(fail.reason,'provider_unavailable');
  for(let n=0;n<4;n++)assert.equal((await run('probe.good')).status,'verified');
  assert.equal(healthy,1);assert.equal(unused,0);assert.equal(bad,1);
  return {healthyStarts:healthy,brokenStarts:bad,unusedStarts:unused,healthyCalls:5};
 }finally{await registry.close();}
});
sess.close();svc.closeAllConnections();svc.close();
console.log(JSON.stringify({scope:'compiled-windows-public-registry',results}));
