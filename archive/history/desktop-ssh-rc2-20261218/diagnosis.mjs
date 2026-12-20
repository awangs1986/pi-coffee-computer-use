// Isolated actor names and synthetic markers. No fixture has a real device or credentials.
import assert from 'node:assert/strict';
import {pathToFileURL} from 'node:url';
import {join} from 'node:path';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {randomUUID} from 'node:crypto';
if(process.platform!=='win32')throw Error('Windows only');
const api=path=>import(pathToFileURL(join(process.cwd(),'dist',path)).href);
const {DesktopBridge}=await api('packages/desktop-runner/bridge.js');
const {DesktopOperations}=await api('packages/desktop-runner/operations.js');
const {desktopRequest}=await api('src/host/desktop/client.js');
const root=await mkdtemp(join(tmpdir(),'coffee-diag-'));
const operations=new DesktopOperations(root);
const bridge=new DesktopBridge({root,bind:'127.0.0.1',port:0,ssh:'all',manual:false,operations});
const scope='first',task='private',generation='demo',identity={scope,task,generation};
const canary='not-for-retention-'+randomUUID();
const logs=async(s,t,action='diagnostics')=>(await bridge.handle(s,{action,conversationId:t})).entries;
const run=async(s,t)=>{
 const ctx=bridge.openAgent({scope:s,task:t,generation,engine:'codex',current:async()=>true});
 ctx.reportToolsReady(true);
 bridge.select(s,t,{purpose:'testing',revision:canary,windows:true,
  valid:async()=>true,match:async()=>async()=>true,
  connectSsh:async()=>{throw Error('desktop_session_disconnected');}});
 const result=await desktopRequest(ctx,'inspect',{window:canary,image:true});
 assert.equal(result.reason,'desktop_session_disconnected');
 return ctx;
};
try{
 await bridge.start();
 const ctx=await run(scope,task);
 const first=await logs(scope,task);
 assert.equal(first.length,1);assert.equal(first[0].phase,'session');
 assert(!JSON.stringify(first).includes(canary));
 assert(!JSON.stringify(first).includes(ctx.token));
 assert(!JSON.stringify(first).includes('image'));
 assert.equal((await logs('second',task)).length,0);
 assert.equal((await logs(scope,'other')).length,0);
 await run('second',task);await run(scope,'other');
 const operation=await operations.reserve(identity,randomUUID(),randomUUID(),'approved',{base:'approved',steps:[{op:'menu',value:'save'}]});
 assert(operation.operation);
 const state=await desktopRequest(ctx,'status',{});
 assert.equal(state.lastOperation.status,'effect_unknown');
 await logs(scope,task,'clear_diagnostics');
 assert.equal((await logs(scope,task)).length,0);assert.equal((await logs('second',task)).length,1);
 assert.equal((await logs(scope,'other')).length,1);
 const unchanged=await desktopRequest(ctx,'status',{});
 assert.equal(unchanged.lastOperation.id,state.lastOperation.id);
 assert.equal((await operations.reserve(identity,randomUUID(),randomUUID(),'next',{base:'next',steps:[]})).reason,'effect_unknown');
 console.log(JSON.stringify({code:'W09',status:'PASS',trace:'W09-'+randomUUID(),evidence:{source:'153',mode:'Windows API with synthetic identities',unintendedReads:0,unrelatedRowsKept:2,clearedRows:1,unknownReceiptRetained:true,replayDenied:true}}));
}finally{await bridge.close();await rm(root,{recursive:true,force:true});}
