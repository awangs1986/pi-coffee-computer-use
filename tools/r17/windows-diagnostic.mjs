// Diagnostic only. Windows Node 22.23.5, --experimental-transform-types.
// Run from a fresh, isolated Server candidate root. Never load a real runner,
// credential, target, approved-exit file, UI driver, FreeRDP or live IPC socket.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {once} from 'node:events';
import {mkdtemp, readdir, readFile} from 'node:fs/promises';
import {existsSync} from 'node:fs';
import {createServer,request} from 'node:http';
import {registerHooks} from 'node:module';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {fork} from 'node:child_process';
import {fileURLToPath} from 'node:url';

if(process.platform!=='win32')throw Error('Windows-only diagnostic');
const log=x=>console.log(JSON.stringify(x));
const same=()=>true;
function post(socketPath,path,body){
  return new Promise((resolve,reject)=>{
    const req=request({socketPath,path,method:'POST',agent:false,
      signal:AbortSignal.timeout(5000),headers:{'content-type':'application/json'}},res=>{
      let result='';
      res.on('error',reject).on('data',chunk=>{result+=chunk;}).on('end',()=>{
        try{assert.equal(res.statusCode,200);resolve(JSON.parse(result));}catch(e){reject(e);}
      });
    });
    req.on('error',reject).end(JSON.stringify(body));
  });
}
if(process.argv[2]==='caller'){
  process.once('message',async({pipe,body})=>{
    const result=await post(pipe,'/display',body);
    assert.equal(result.id,body.id);
    assert.equal(result.state,'ready');
    process.disconnect();
  });
}else{
  registerHooks({resolve(specifier,context,next){
    if(specifier.startsWith('.')&&specifier.endsWith('.js')&&context.parentURL?.startsWith('file:')){
      const ts=new URL(specifier.replace(/\.js$/,'.ts'),context.parentURL);
      if(existsSync(ts))return next(ts.href,context);
    }
    return next(specifier,context);
  }});
  await main();
}
async function main(){
  const {DesktopBridge}=await import('./packages/desktop-runner/bridge.ts');
  const {DesktopOperations}=await import('./packages/desktop-runner/operations.ts');
  const {configuredConsole,validConsolePermit}=await import('./packages/desktop-runner/console-broker.ts');
  const {ToolSessions}=await import('./src/host/tool-registry/service.ts');
  const {toolPolicy}=await import('./src/host/tool-registry/policy.ts');
  const {requestTool}=await import('./src/host/tool-registry/client.ts');
  const {desktopCapabilities}=await import('./src/host/tool-registry/desktop.ts');
  const {listenJobDisplay}=await import('./src/host/desktop/job-display.ts');
  const {probe}=await import('./src/host/desktop/vm-console.ts');
  const root=await mkdtemp(join(tmpdir(),'coffee-r17-diag-'));
  const runId=randomUUID();
  log({runId,kind:'windows-local-synthetic',node:process.version,rdp:false,gui:false,formal:false});
  const task='fixture',generation='g1';
  const retained={login:'a'.repeat(64),instance:'b'.repeat(64)};
  const revision='f'.repeat(64);
  const configuredScope='sample';
  const policy=toolPolicy('sample/fixture=observe,default/fixture=observe');
  function fixture(scenario,ttl=60000){
    const socket='\\\\.\\pipe\\coffee-fixture-'+randomUUID();
    const permit={scope:scenario==='empty-scope'?'default':configuredScope,task,generation,
      revision,identity:'fixture-only',expiresAt:Date.now()+ttl};
    const config=JSON.stringify({...permit,retained,display:'managed'});
    const events=[],requests=[];
    let client='',checks=0,starts=0,ends=0,ssh=0,probes=0,identityMatch=false;
    const target={purpose:'testing',windows:true,revision,alias:'f17ea000',valid:async()=>true,
      match:async()=>{throw Error('No real desktop allowed');},
      connectSsh:async channel=>{
        ssh++;
        identityMatch=channel.instance===retained.instance&&channel.expectedLogin===retained.login;
        // Deliberate boundary. Never request a window, accept an approval or send input.
        throw Error(identityMatch?'desktop_component_unavailable':'desktop_session_locked');
      },
      runner:{stateRoot:root,workdir:'',run:async op=>{
        assert.equal(op.command,probe);
        probes++;
        if(scenario==='no-probe')return {code:1,stdout:'',stderr:''};
        return {code:0,stderr:'',stdout:JSON.stringify({
          Login:retained.login,Instance:scenario==='changed-shell'?'c'.repeat(64):retained.instance,
          Ownership:'matched',Console:false,Client:client,Display:'unknown',
          Connection:client?'active':'disconnected',Lock:client?'unlocked':'locked',
          Reason:client?'desktop_session_active':'desktop_session_disconnected'
        })};
      }}};
    const start=async()=>{
      const service=await listenJobDisplay(socket,{permit,retained,target,
        journal:join(root,randomUUID()+'.sqlite'),authorize:same,
        report:row=>events.push(row.event),
        approvedExit:async()=>{checks++;return scenario!=='no-exit'&&(scenario!=='lost-exit'||checks===1);},
        start:async name=>{
          starts++;
          if(scenario==='unknown')throw Error('synthetic lost connector result');
          client=name;
          return {active:()=>!!client,close:async()=>{ends++;client='';}};
        }});
      service.on('request',req=>requests.push(req.url));
      return service;
    };
    return {socket,permit,config,target,start,events,requests,
      stats:()=>({probes,checks,starts,ends,ssh,identityMatch})};
  }
  const zero={probes:0,checks:0,starts:0,ends:0,ssh:0,identityMatch:false};
  async function close(server){if(server)await new Promise(resolve=>server.close(resolve));}
  const cases=[
    // Scenario, preflight reason, service requests, exit checks, simulated starts, next boundary.
    ['ordinary','desktop_session_locked',0,0,0,1],
    ['empty-scope','desktop_busy',0,0,0,0],
    ['stale-generation','desktop_busy',0,0,0,0],
    ['no-listener','desktop_rdp_unavailable',0,0,0,0],
    ['no-probe','desktop_rdp_unavailable',1,0,0,0],
    ['changed-shell','desktop_rdp_unavailable',1,0,0,0],
    ['no-exit','desktop_rdp_denied',1,1,0,0],
    ['lost-exit','desktop_rdp_denied',1,2,0,0],
    ['unknown','desktop_rdp_unconfirmed',1,2,1,0],
    ['registered','desktop_session_unknown',1,2,1,1]
  ];
  const stages={
    'empty-scope':'reservation_blocked','stale-generation':'reservation_blocked',
    'no-listener':'service_unreachable','no-probe':'preflight_refused','changed-shell':'preflight_refused',
    'no-exit':'exit_not_confirmed','lost-exit':'exit_not_confirmed',
    unknown:'result_unknown',registered:'assistant_unavailable'
  };
  let failures=0;
  for(const [scenario,expected,opens,checks,starts,ssh] of cases){
    const f=fixture(scenario);
    const scope=scenario==='empty-scope'?'':configuredScope;
    const mode=policy(scope,task);
    assert.equal(mode,'observe');
    assert.equal(validConsolePermit({...f.permit,scope:''}),false);
    const who={scope,task,generation:scenario==='stale-generation'?'g2':generation};
    const requestRoot=join(root,randomUUID());
    const broker=()=>configuredConsole(f.config,f.socket,{requestRoot});
    const managed=scenario==='ordinary'?undefined:broker();
    const service=scenario==='no-listener'?undefined:await f.start();
    const operations=new DesktopOperations(root);
    const bridge=new DesktopBridge({root,operations,bind:'127.0.0.1',port:0,ssh:'registry',manual:false,managed});
    const tools=new ToolSessions();
    const api=createServer((req,res)=>void tools.handle(req,res));
    try{
      await bridge.start();
      const access=desktopCapabilities(mode,{open:async()=>{
        const channel=bridge.openAgent({...who,engine:'codex',registry:true,current:async()=>true});
        bridge.select(scope,task,f.target);
        return channel;
      },status:()=>bridge.status(scope,task)});
      api.listen(0,'127.0.0.1');await once(api,'listening');
      const ctx=tools.open('http://127.0.0.1:'+api.address().port+'/coffee-tools',{
        ...who,mode,isolated:true,current:async()=>true,target:async()=>f.target,
        extensions:access.capabilities,dispose:access.dispose});
      const invoke=async(name,args)=>{
        const found=await requestTool(ctx,'search',{query:'desktop.'+name});
        const item=JSON.parse(found.content[0].text).matches.find(m=>m.name==='desktop.'+name);
        assert.ok(item,'missing '+name);
        const res=await requestTool(ctx,'call',{handle:item.handle,arguments:args});
        return JSON.parse(res.content[0].text);
      };
      await invoke('status',{});
      assert.deepEqual(f.stats(),zero);assert.equal(f.requests.length,0);
      const reply=await invoke('inspect',{window:'SyntheticWindow'});
      const claim=await readdir(requestRoot).catch(e=>{if(e.code==='ENOENT')return [];throw e;});
      const id=claim.find(k=>/^[a-f0-9]{64}$/.test(k));
      let lookup='none',unsent=false;
      if(id){
        const original=await readFile(join(requestRoot,id),'utf8');
        if(claim.includes(id+'.unsent'))unsent=await readFile(join(requestRoot,id+'.unsent'),'utf8')===original;
        lookup=await broker().reconcile(who);
      }
      const status=await invoke('status',{});
      const stats=f.stats();
      log({scenario,reason:reply.reason,phase:reply.phase,guiDispatch:reply.dispatch,
        displayStage:reply.availability?.displayStage??null,sshReported:reply.availability?.ssh,
        sessionReported:reply.availability?.session,action:reply.sessionAction??null,
        ipc:f.requests,events:f.events,lookup,unsent,...stats});
      assert.equal(reply.reason,expected);
      assert.equal(reply.dispatch,'not_sent');assert.equal(reply.canReplay,false);
      assert.equal(f.requests.filter(x=>x==='/display').length,opens);
      assert.equal(stats.checks,checks);assert.equal(stats.starts,starts);assert.equal(stats.ssh,ssh);
      assert.equal(stats.identityMatch,scenario==='registered');
      assert.equal(unsent,scenario==='no-listener');
      assert.equal(lookup,scenario==='unknown'?'unknown':opens||unsent?'released':'none');
      assert.equal(stats.ends,scenario==='registered'?1:0);
      if(scenario==='registered')assert.ok(f.events.includes('healthy'));
      assert.equal(reply.availability.displayStage,stages[scenario]);
      assert.equal(status.availability.displayStage,stages[scenario]);
      if(stages[scenario]){
        assert.equal(reply.availability.ssh,'unknown');
        assert.equal(reply.availability.session,'unknown');
        assert.equal(reply.availability.assistant,'unknown');
        assert.equal(reply.sessionAction,'verify_session');
        assert.equal(status.sessionAction,'verify_session');
        assert.doesNotMatch(reply.next,/ask the user to sign in/i);
        assert.equal(status.next,reply.next);
      }else assert.equal(reply.sessionAction,'wait_for_user');
    }catch(e){
      failures++;log({scenario,error:e.code??e.name,detail:e.message.slice(0,135),location:e.stack.split('\n').find(s=>s.includes('at main'))?.split('mjs:').at(-1)});
    }finally{tools.close();api.closeAllConnections();await close(api);await bridge.close();await close(service);}
  }
  for(const [scenario,ttl,terminal] of [['expiry',3500,'expired'],['caller-exit',45000,'lost']]){
    const f=fixture(scenario,ttl);
    const server=await f.start();
    const id=randomUUID();
    const lookup=()=>post(f.socket,'/lookup',{...f.permit,id});
    try{
      const child=fork(fileURLToPath(import.meta.url),['caller'],{stdio:['ignore','ignore','inherit','ipc']});
      const exit=once(child,'exit');
      child.send({pipe:f.socket,body:{...f.permit,retained,id}});
      assert.equal((await exit)[0],0);
      assert.equal((await lookup()).state,'held');
      assert.equal(f.stats().ends,0);
      const end=Date.now()+22000;
      while(!f.events.includes('released')&&Date.now()<end)await delay(100);
      const after=await lookup();
      log({scenario,heldAfterCallerExit:true,lookup:after.state,events:f.events,ipc:f.requests,...f.stats()});
      assert.equal(after.id,id);assert.equal(after.state,'released');
      assert.ok(f.events.includes(terminal));
      assert.equal(f.stats().starts,1);assert.equal(f.stats().ends,1);
      assert.equal(f.requests.filter(x=>x==='/display').length,1);
      assert.equal(f.stats().probes,5);
    }catch(e){failures++;log({scenario,error:e.code??e.name,detail:e.message.slice(0,135)});}
    finally{await close(server);}
  }
  log({runId,total:cases.length+2,failures,formal:false});
  if(failures)process.exitCode=1;
}
