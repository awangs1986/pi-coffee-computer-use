import {it,expect} from 'vitest';
import {ToolRegistry,type Definition} from '../src/host/tool-registry/registry.js';
const active={turn:'one',target:'test@v1',mode:'control' as const};
function sample(name:string,version=1):Definition{
 return {name,version,providerId:'fixture',priority:0,effect:'read',entrypointId:'fake',
   scopes:['work'],aliases:['测试样本'],tags:['fixture'],description:'read '+name,
   inputSchema:{type:'object',properties:{},additionalProperties:false},timeoutMs:1000};
}
const entries={fake:async()=>({invoke:async()=>({status:'verified',answer:42})})};
it('adds, isolates invalid declarations, updates and withdraws only the affected capability',async()=>{
 const tools=new ToolRegistry('work',entries);
 const A=sample('probe.first'),B=sample('probe.other');
 expect(tools.register(A)).toBe(true);
 expect(tools.register(A)).toBe(false);
 expect(tools.register({...A,name:'bad',entrypointId:'./workspace'})).toBe(false);
 expect(tools.register(B)).toBe(true);
 const find=(name:string)=>tools.search({query:name},active).matches![0].handle;
 const a=find(A.name),b=find(B.name);
 expect(await tools.call({handle:a,arguments:{}},active)).toMatchObject({answer:42});
 tools.unregister(A.name,A.providerId);
 expect(tools.register(sample(A.name,2))).toBe(true);
 expect(await tools.call({handle:a,arguments:{}},active)).toMatchObject({status:'refused'});
 expect(await tools.call({handle:b,arguments:{}},active)).toMatchObject({answer:42});
 tools.unregister(B.name,B.providerId);
 expect(tools.search({query:B.name},active).matches).toEqual([]);
 await tools.close();
});

it('returns ranked bilingual matches without exposing an entire catalog or partial definitions',()=>{
 const tools=new ToolRegistry('work',entries);
 for(let n=0;n<10;n++)tools.register({...sample('runner.exec'+n),aliases:['运行单测','run tests'],tags:['test','测试']});
 tools.register({...sample('desktop.inspect'),aliases:['远端窗口','remote window'],tags:['窗口']});
 tools.register({...sample('different.scope'),scopes:['shared'],aliases:['远端窗口']});
 for(const query of ['请运行单测','RUN TESTS']){
   const result=tools.search({query},active);
   expect(result.matches).toHaveLength(3);
   expect(result.matches![0].name).toBe('runner.exec0');
 }
 expect(tools.search({query:'远端窗口'},active).matches.map(m=>m.name)).toEqual(['desktop.inspect']);
 expect(tools.search({query:'unrelated'},active)).toMatchObject({matches:[],reason:'no_match'});
 expect(tools.search({query:'测试',limit:6},active).reason).toBe('invalid_query');
 tools.register({...sample('large.schema'),description:'长'.repeat(3000)});
 const huge=tools.search({query:'large.schema'},active);
 expect(Buffer.byteLength(JSON.stringify(huge))).toBeLessThanOrEqual(8192);
 expect(huge.matches).toHaveLength(0);
 expect(huge.next).toBeTruthy();
});

it('rejects stale or foreign handles, authorization changes and malformed arguments before delivery',async()=>{
 const tools=new ToolRegistry('work',entries);
 tools.register(sample('probe.first'));
 const handle=tools.search({query:'probe.first'},active).matches[0].handle;
 for(const change of [{turn:'two'},{target:'test@v2'},{mode:'observe' as const},{current:async()=>false}]){
  expect(await tools.call({handle,arguments:{}},{...active,...change})).toMatchObject({status:'refused',dispatch:'not_sent'});
 }
 for(const x of [{arguments:{device:'other'}},{arguments:[],provider:'x'},{arguments:{},account:'x'}]){
  expect(await tools.call({handle,...x},active)).toMatchObject({status:'refused'});
 }
 const sibling=new ToolRegistry('work',entries);sibling.register(sample('probe.first'));
 expect(await sibling.call({handle,arguments:{}},active)).toMatchObject({status:'refused'});
});

it('keeps catalog reads lazy, coalesces cold starts and retires idle providers',async()=>{
 const starts:string[]=[],closed:string[]=[];
 const tools=new ToolRegistry('work',{fake:async d=>{
  starts.push(d.name);
  if(d.name==='broken.plugin')throw Error('private startup detail');
  return {invoke:async()=>({status:'verified'}),close:()=>{closed.push(d.name);}};
 }},20);
 for(const name of ['good.plugin','broken.plugin','unused.plugin']) tools.register(sample(name));
 const find=(name:string)=>({handle:tools.search({query:name},active).matches[0].handle,arguments:{}});
 const ok=find('good.plugin'),broken=find('broken.plugin');
 expect(starts).toEqual([]);
 await Promise.all([tools.call(ok,active),tools.call(ok,active)]);
 expect(starts).toEqual(['good.plugin']);
 expect(await tools.call(broken,active)).toMatchObject({reason:'provider_unavailable',dispatch:'not_sent'});
 await expect.poll(()=>closed).toEqual(['good.plugin']);
 expect(await tools.call(ok,active)).toMatchObject({status:'verified'});
 expect(starts).toEqual(['good.plugin','broken.plugin','good.plugin']);
 await tools.close();
});

it('switches one time only before dispatch and never forwards an uncertain action',async()=>{
 let count=0,fail=true;
 const tools=new ToolRegistry('work',{primary:async()=>({invoke:async()=>{
  if(fail)return {status:'refused',dispatch:'not_sent',reason:'provider_unavailable'};
  throw Error('lost receipt');
 }}),backup:async()=>({invoke:async()=>({status:'verified',hit:++count})})});
 for(const providerId of ['primary','backup']){
  tools.register({...sample('sample.observe'),entrypointId:providerId,providerId,priority:providerId==='primary'?10:0});
 }
 const handle=tools.search({query:'sample.observe'},active).matches[0].handle;
 expect(await tools.call({handle,arguments:{}},active)).toMatchObject({status:'verified',provider:'backup',hit:1});
 fail=false;
 expect(await tools.call({handle,arguments:{}},active)).toMatchObject({reason:'effect_unknown',canReplay:false});
 expect(count).toBe(1);
 await tools.close();
});

it('after three infrastructure failures waits one minute and runs only a read-only health check',async()=>{
 let available=false,started=0,probes=0,time=100;
 const tools=new ToolRegistry('work',{fake:async()=>({probe:async()=>{probes++;return available;},invoke:async()=>{
  started++;return available?{status:'verified'}:{reason:'provider_unavailable',dispatch:'not_sent'};
 }})},60000,()=>time);
 tools.register(sample('report.status'));
 const handle=tools.search({query:'report.status'},active).matches[0].handle;
 const request=()=>tools.call({handle,arguments:{}},active);
 for(let i=0;i<4;i++)await request();
 expect(started).toBe(3);
 time+=60001;available=true;
 await request();
 expect([probes,started]).toEqual([1,3]);
 expect(await request()).toMatchObject({status:'verified'});
 await tools.close();
});

it('quarantines malformed schemas and reports an invalid provider response without returning raw contents',async()=>{
 const tools=new ToolRegistry('work',{fake:async()=>({invoke:async()=>({secret:'never return this'})})});
 const read=sample('probe.schema');
 expect(tools.register({...read,inputSchema:{type:'object',properties:{extra:{type:'nonsense'}},additionalProperties:false}})).toBe(false);
 expect(tools.register({...read,inputSchema:{...read.inputSchema,required:['missing']}})).toBe(false);
 expect(tools.register({...read,resultSchema:{type:'object',properties:{ready:{type:'boolean'}},required:['ready'],additionalProperties:false}})).toBe(true);
 const handle=tools.search({query:read.name},active).matches[0].handle;
 const result=await tools.call({handle,arguments:{}},active);
 expect(result).toMatchObject({status:'error',reason:'invalid_result',canReplay:false});
 expect(JSON.stringify(result)).not.toContain('never return this');
 await tools.close();
});

it('uses one stable operation identity for retries and refuses conflicting calls before a second dispatch',async()=>{
 const received:string[]=[];
 const tools=new ToolRegistry('work',{fake:async()=>({invoke:async(_args,_signal,id)=>{
  received.push(id);return {status:'verified',operationId:id,detail:'not for replay'};
 }})});
 const action={...sample('test.submit'),effect:'write' as const,inputSchema:{type:'object',properties:{input:{type:'string'}},additionalProperties:false}};
 tools.register(action);
 const {handle}=tools.search({query:action.name},active).matches[0];
 const call=(input:string)=>tools.call({handle,arguments:{input}},{...active,callId:'native-1'});
 const responses=await Promise.all([call('one'),call('one')]);
 expect(received).toHaveLength(1);
 expect(responses[0].operationId).toBe(received[0]);
 expect((await call('changed')).reason).toBe('operation_conflict');
 expect(await call('one')).toMatchObject({status:'verified',replay:true,canReplay:false});
 expect(JSON.stringify(await call('one'))).not.toContain('not for replay');
 expect(received).toHaveLength(1);
 await tools.close();
});

it('accepts the declarative manifest vocabulary, rejects policy conflicts and never loads during discovery',async()=>{
 let loads=0;
 const tools=new ToolRegistry('work',{fake:async d=>{
  loads++;
  expect(d.effect).toBe('write');
  return {invoke:async()=>({status:'verified'})};
 }});
 const {effect:_,tags:__,...base}=sample('asset.publish');
 const manifest={...base,risk:'write' as const,capabilities:['release-assets'],
   resultSchema:{type:'object',properties:{status:{type:'string'}},required:['status'],additionalProperties:false}};
 for(const invalid of [{entrypointId:'workspace.tool'},{risk:'invalid'},{effect:'read'},{capabilities:[4]},
  {command:'ignored'},{resultSchema:undefined},{scopes:[]},{aliases:['']}])
  expect(tools.register({...manifest,...invalid} as any)).toBe(false);
 expect(tools.register(manifest)).toBe(true);
 expect(tools.search({query:'release-assets'},{...active,mode:'observe'}).matches).toHaveLength(0);
 const hit=tools.search({query:'release-assets'},active).matches[0];
 expect(hit).toMatchObject({name:manifest.name,effect:'write'});
 expect(loads).toBe(0);
 expect(await tools.call({handle:hit.handle,arguments:{}},active)).toMatchObject({status:'verified'});
 expect(loads).toBe(1);
 await tools.close();
});

it('keeps faulty loaders isolated and distinguishes boot timeouts, bad handshakes and lost replies',async()=>{
 const events:string[]=[];
 const table=new ToolRegistry('work',{
  missing:async()=>{throw Error('private boot detail');},
  handshake:async()=>({close(){events.push('handshake_closed');}} as any),
  late:async(_definition,signal)=>new Promise((_,reject)=>{
   signal.addEventListener('abort',()=>{events.push('late_cancelled');reject(Error('timeout'));},{once:true});
  }),
  drop:async()=>({invoke:async()=>{events.push('sent');throw Error('private error');},close(){events.push('closed');}}),
  ...entries
 });
 try{
  for(const [name,stage,dispatch] of [['missing','load','not_sent'],['handshake','handshake','not_sent'],
    ['late','startup_timeout','not_sent'],['drop','dispatch','unknown']]){
   const d={...sample('case.'+name),entrypointId:name,timeoutMs:name==='late'?40:2000};
   expect(table.register(d)).toBe(true);
   const {handle}=table.search({query:d.name},active).matches[0];
   const reply=await table.call({handle,arguments:{}},active);
   expect(reply).toMatchObject({stage,dispatch,canReplay:false});
   expect(JSON.stringify(reply)).not.toMatch(/private/);
  }
  table.register(sample('still.healthy'));
  const {handle}=table.search({query:'still.healthy'},active).matches[0];
  expect(await table.call({handle,arguments:{}},active)).toMatchObject({answer:42});
  expect(events).toEqual(['handshake_closed','late_cancelled','sent','closed']);
 }finally{await table.close();}
});
