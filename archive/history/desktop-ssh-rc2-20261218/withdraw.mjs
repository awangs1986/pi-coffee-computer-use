// Exercise rollback decisions through the public task channel on Windows.
// Synthetic endpoints only. Does not install a binary or acquire a Windows desktop.
import assert from 'node:assert/strict';
import {tmpdir} from 'node:os';
import {mkdtemp,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {PassThrough} from 'node:stream';
import {pathToFileURL} from 'node:url';
if(process.platform!=='win32')throw Error('Windows only');
const get=f=>import(pathToFileURL(join(process.cwd(),'dist',f)).href);
const {DesktopBridge}=await get('packages/desktop-runner/bridge.js');
const {DesktopOperations}=await get('packages/desktop-runner/operations.js');
const {SshWire}=await get('packages/desktop-runner/ssh-wire.mjs');
const {desktopRequest}=await get('src/host/desktop/client.js');
const results=[];
async function exercise(mode){
 const scope='fixture',task='one',generation='test';
 const root=await mkdtemp(join(tmpdir(),'coffee-withdraw-'));
 const operations=new DesktopOperations(root);
 const bridge=new DesktopBridge({root,bind:'127.0.0.1',port:0,ssh:'all',manual:false,operations});
 await bridge.start();
 const ticket=Promise.withResolvers(),transferring=Promise.withResolvers(),marker=randomUUID();
 let writes=0,opens=0,device;
 const cli=bridge.openAgent({scope,task,engine:'codex',generation,current:async()=>true,changed:r=>{if(r)ticket.resolve(r);}});
 cli.reportToolsReady(true);
 const target={windows:true,alias:'153',purpose:'testing',revision:'bound',valid:async()=>true,
  launch:async()=>{throw Error('Wrong channel');},match:async m=>{assert.equal(m,marker);return async()=>true;},
  connectSsh:async()=>{
   opens++;
   const a=new PassThrough(),b=new PassThrough();
   device=new SshWire(a,b,'device');
   const host=new SshWire(b,a,'host');
   const abort=new AbortController();
   device.on('message',raw=>{
    const msg=JSON.parse(raw);
    const reply=body=>device.send(JSON.stringify({epoch:msg.epoch,grant:msg.grant,id:msg.id,...body}));
    if(msg.type==='grant')reply({type:'granted'});
    if(msg.type==='stop'){abort.abort();reply({type:'stopped'});}
    if(msg.type!=='call')return;
    if(msg.tool==='run'){writes++;host.terminate();return;}
    if(mode==='transfer'){
     b.once('data',()=>transferring.resolve());
     const data=Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),Buffer.alloc(180000,19)]);
     void device.upload(msg.id,{data,mimeType:'image/png'},abort.signal).catch(()=>{});
     return;
    }
    reply({type:'result',result:{status:'observed',view:'one'}});
   });
   setImmediate(()=>device.send(JSON.stringify({v:2,marker,window:'Window',maxAccess:'control'})));
   return host;
  }};
 bridge.select(scope,task,target);
 try{
  let pending,grant;
  if(mode!=='idle'){
   pending=desktopRequest(cli,'inspect',{requestControl:true,window:'Window',image:mode==='transfer'});
   const request=await ticket.promise;
   if(mode!=='approval'){
    grant=await bridge.handle(scope,{action:'connect',conversationId:task,access:'control',requestId:request.id,confirmed:true,...request.auto},async()=>true);
    if(mode==='transfer')await transferring.promise;
    else{
     assert.equal((await pending).status,'observed');
     if(mode==='offline'){
      device.terminate();
      await new Promise(resolve=>setImmediate(resolve));
     }else{
      const action=await desktopRequest(cli,'run',{base:'one',steps:[{op:'menu',value:'save'}]});
      assert.equal(action.status,'effect_unknown');
     }
    }
   }
  }
  const decision=await bridge.withdraw(scope,task);
  if(mode==='approval'||mode==='transfer')assert.notEqual((await pending).status,'observed');
  if(mode==='approval'){
   const request=await ticket.promise;
   await assert.rejects(bridge.handle(scope,{action:'connect',conversationId:task,access:'control',requestId:request.id,confirmed:true,...request.auto},async()=>true));
  }
  if(mode==='offline'||mode==='lost-receipt')assert.equal(decision.confirmed,false);
  else assert.equal(decision.confirmed,true);
  if(mode==='lost-receipt'){
   assert.equal(decision.lastOperation.status,'effect_unknown');
   const saved=await new DesktopOperations(root).last({scope,task,generation});
   assert.equal(saved.status,'effect_unknown');
  }
  assert.equal(bridge.pending(scope,task),undefined);
  assert.equal(writes,mode==='lost-receipt'?1:0);
  assert.equal(opens,mode==='idle'?0:1);
  assert.equal((await bridge.handle(scope,{action:'list',conversationId:task})).active,null);
  results.push({mode,confirmed:decision.confirmed,effect:decision.lastOperation?.status??'none',writes,opens,active:false});
 }finally{device?.terminate();await bridge.close();await rm(root,{recursive:true,force:true});}
}
for(const mode of ['idle','approval','transfer','offline','lost-receipt'])await exercise(mode);
console.log(JSON.stringify({scope:'Windows simulated desktop rollback',results}));
