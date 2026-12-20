// Independent HTTP counters for the registry, not a desktop qualification.
import {createServer} from 'node:http';
import {strict as assert} from 'node:assert';
import {once} from 'node:events';
import {ToolRegistry} from './server/dist/src/host/tool-registry/registry.js';
const counts={primary:0,backup:0,other:0},probes=[];
let failure=false;
const servers=[];
async function receiver(name){
 const app=createServer((_req,res)=>{
  counts[name]++;
  res.setHeader('content-type','application/json');
  res.end(JSON.stringify(failure&&name==='primary'?
   {status:'refused',reason:failure,dispatch:'not_sent',stage:'load'}:
   {status:'observed',stage:'verify',dispatch:'sent'}));
 });
 app.listen(0,'127.0.0.1');await once(app,'listening');servers.push(app);
 return async()=>({probe:async()=>{probes.push(name);return !failure;},
  invoke:async(_args,signal)=>await (await fetch('http://127.0.0.1:'+app.address().port,{signal})).json()});
}
let time=1;
const table=(loader)=>new ToolRegistry('work',loader,60000,()=>time);
const A=table({primary:await receiver('primary'),backup:await receiver('backup')});
const B=table({primary:await receiver('other')});
const active={turn:'one',mode:'control',target:'test',current:async()=>true};
function register(registry,key,priority){
 assert(registry.register({name:'example.observe',version:1,providerId:key,entrypointId:key,priority,
  risk:'observe',capabilities:['readback'],description:'Read an isolated sample.',aliases:[],scopes:['work'],timeoutMs:3000,
  inputSchema:{type:'object',properties:{},additionalProperties:false},
  resultSchema:{type:'object',properties:{status:{type:'string'}},required:['status'],additionalProperties:true}}));
}
try{
 register(A,'primary',5);register(A,'backup',1);register(B,'primary',5);
 const action=table=>{const {matches}=table.search({query:'example.observe'},active);
  assert.equal(matches.length,1);return ()=>table.call({handle:matches[0].handle,arguments:{}},active);};
 const callA=action(A),callB=action(B);
 assert.equal((await callA()).provider,'primary');
 failure='declined';assert.equal((await callA()).reason,'declined');
 assert.deepEqual(counts,{primary:2,backup:0,other:0});
 failure='provider_unavailable';
 for(let i=0;i<3;i++){
  const response=await callA();
  assert.equal(response.provider,'backup');assert.equal(response.switchedFrom,'primary');
  assert.equal(response.switchReason,failure);assert.equal(response.stage,'verify');
 }
 assert.equal((await callB()).provider,'primary');
 await callA();
 assert.deepEqual(counts,{primary:5,backup:4,other:1});
 failure=false;time+=60001;
 assert.equal((await callA()).reason,'recovered_inspect_again');
 assert.deepEqual(counts,{primary:5,backup:4,other:1});
 assert.deepEqual(probes,['primary']);
 assert.equal((await callA()).provider,'primary');
 assert.deepEqual(counts,{primary:6,backup:4,other:1});
 console.log(JSON.stringify({separateReceivers:3,counts,probes:probes.length,switchedAfterDenial:false,
  reusedFailedRequestOnRecovery:false,cooldownMs:60000,simulatedTime:true}));
}finally{
 await A.close();await B.close();for(const s of servers){s.closeAllConnections();s.close();}
}
