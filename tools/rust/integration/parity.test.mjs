import test from 'node:test';
import {setImmediate as nextTurn,setTimeout as delay} from 'node:timers/promises';
import piTools from '../pi/computer-use.mjs';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {EventEmitter} from 'node:events';
import {PassThrough} from 'node:stream';
import {createInterface} from 'node:readline';
import {execFile} from 'node:child_process';
import {createComputerUse,bindCli} from '../../../crates/cu-provider/host/index.mjs';
const binary=process.env.CU_TEST_RUST_PROVIDER;
const cli=process.env.CU_TEST_RUST_CLI;
const options={skip:!binary||!cli,timeout:20000};
const release={assistant:'0.17.0',driver:'0.84.1',profile:'business',protocol:1,buildId:'b'.repeat(64)};
const binding={scope:'parity',task:'test',generation:1,mode:'control',target:{domain:'testing',revision:'test'}};
const crop={x:0,y:0,width:10,height:12};
async function fixture(t,extensions={},platform="windows",mode=binding.mode) {
  const root=await mkdtemp(join(tmpdir(),'parity-'));
  const f={connects:0,current:true,requests:[],writes:0};
  const controller=new AbortController();
  const reopen=()=>createComputerUse({root,release,binary,platform,current:()=>f.authorize?.()??f.current,signal:controller.signal,extensions,
    channel(){
      const n=++f.connects;
      const stdin=new PassThrough(),stdout=new PassThrough();
      const proc=Object.assign(new EventEmitter(),{stdin,stdout});
      stdout.once('end',()=>proc.emit('close',0));
      createInterface({input:stdin}).on('line',line=>{
        const {id,name,args}=JSON.parse(line);
        if(!id)return;
        f.requests.push({name,args});
        if (f.breakOn===name&&n===1) {f.onBreak?.();stdout.end();return;}
        let result;
        if(name==='open')result={platform,assistantVersion:release.assistant,profile:release.profile,
          driverVersion:release.driver,buildId:release.buildId,instance:'a'.repeat(64),workerId:'worker-'+n,...(args.previousWorker&&!f.unproved?{stoppedWorker:args.previousWorker}:{}),
          scheduler:{engine:'rust',version:release.assistant,protocol:1},executor:'cua',capabilities:{input:{foreground:true,background:true}}};
        if(name==='inspect')result={status:'observed',windowId:'win',access:args.requestControl?'control':'view',
          view:'v'+n,controls:[{id:'a',actions:['invoke'],enabled:true}],commands:['activate'],...f.observe};
        if(name==='run') { f.writes++;result={operationId:args.operationId,status:'verified',dispatch:'sent',effect:'postcondition',...f.outcome}; }
        if(name==='close')result={confirmed:true};
        const response=f.reply?.(name,args,n)??{result};
        if(name==='inspect'&&f.delay){
          setTimeout(()=>stdout.write(JSON.stringify({id,...response})+'\n'),f.delay);return;
        }
        stdout.write(JSON.stringify({id,...response})+'\n');
        if(name==='close')stdout.end();
      }).on('close',()=>stdout.end());
      return f.start?.(proc)??proc;
    }});
  const provider=reopen();
  f.reopen=reopen;
  t.after(async()=>{await provider.retire();await rm(root,{force:true,recursive:true});});
  f.provider=provider;
  f.session=await provider.open({...binding,mode});
  f.bind=async()=>{
    const bound=await bindCli(f.session,{signal:controller.signal});
    t.after(()=>bound.close());
    return (name,args={})=>new Promise((resolve,reject)=>{
      const child=execFile(cli,[name],{env:{...process.env,...bound.env}},(error,stdout)=>{
        if(error&&error.code!==1)return reject(error);
        try{resolve(JSON.parse(stdout));}catch(error){reject(error);}
      });
      child.stdin.end(JSON.stringify(args));
    });
  };
  return f;
}
test('CLI cannot acquire image or pixel authority from a disabled session',options,async t=>{
  const f=await fixture(t,{images:false});
  f.observe={image:{mimeType:'image/png',data:'untrusted'},frame:'f',commands:['click','key'],visual:{clickable:true}};
  const call=await f.bind();
  assert.equal((await f.session.inspect({window:'App'})).reason,'cli_already_bound');
  await call('inspect',{window:'Test'});
  const r=await call('inspect',{window:'win',image:true,region:crop,requestControl:true});
  assert.equal(r.image,undefined);
  assert.equal(r.result.frame,undefined);
  assert.ok(!r.result.commands.includes('click'));
  assert.equal(f.requests.at(-1).args.region,undefined);
  const pixel=await call('run',{base:r.result.view,steps:[{op:'click',frame:'f',x:1,y:1},{op:'waitChange'}]});
  assert.equal(pixel.reason,'images_disabled');
  assert.equal(f.writes,0);
});

test('invalid observations and revoked status never prepare a desktop',options,async t=>{
  const f=await fixture(t);
  for(const [args,reason] of [
    [{window:'A',requestControl:true},'inspect_first'],[{window:'x'.repeat(513)},'window_required'],
    [{window:'A',other:true},'invalid_arguments'],[{window:'A',requestControl:'yes'},'invalid_arguments'],
    [{window:'A',image:'yes'},'invalid_arguments'],[{window:'A',region:{...crop,x:32768}},'invalid_region']
  ])assert.equal((await f.session.inspect(args)).reason,reason);
  assert.equal(f.connects,0);
  f.current=false;
  assert.equal((await f.session.status()).reason,'binding_changed');
});

test('loss of the interactive desktop restarts only an observation on the same login',options,async t=>{
  const f=await fixture(t);
  await f.session.inspect({window:'Test'});
  await f.session.inspect({window:'win',requestControl:true});
  f.reply=(name,args,n)=>name==='inspect'&&n===1?{result:{status:'refused',reason:'desktop_session_changed'}}:null;
  const recovered=await f.session.inspect({window:'Test'});
  assert.equal(recovered.result.reconnected,true);
  assert.equal(f.requests.filter(c=>c.name==='open').at(-1).args.expectedInstance,'a'.repeat(64));
  assert.equal(f.connects,2);
  const stale=await f.session.run({base:'v1',steps:[{op:'invoke',ref:'a'}]},'prior');
  assert.equal(stale.result.dispatch,'not_sent');
  assert.equal(f.writes,0);
  assert.equal((await f.session.close()).confirmed,true);
});

test('resume consults durable latest pointer and retirement rechecks a settled Windows receipt',options,async t=>{
  const f=await fixture(t);
  async function write(id){
    await f.session.inspect({window:'App'});
    const control=await f.session.inspect({window:'win',requestControl:true});
    return await f.session.run({base:control.result.view,steps:[{op:'invoke',ref:'a'}]},id);
  }
  assert.equal((await write('first')).status,'ok');
  assert.equal((await f.session.resumeReceipt('first')).next,'inspect');
  f.outcome={status:'effect_unknown',dispatch:'sent',reason:'readback_missing'};
  assert.equal((await write('second')).status,'effect_unknown');
  assert.equal((await f.session.resumeReceipt('first')).next,'verify_only');
  await f.session.close();
  const next=await f.provider.open(binding);
  const proof={kind:'applicationEffect',outcome:'verified',evidenceId:'a'.repeat(64)};
  f.reply=(name,args)=>name==='resolveUncertain'?{result:{
    operationId:args.operationId,attestation:args.attestation,settled:true}}:null;
  assert.equal(await next.resolveUncertain('other',proof),false);
  assert.equal(await next.resolveUncertain('second',{...proof,outcome:'not_sent'}),false);
  assert.equal(await next.resolveUncertain('second',proof),true);
  assert.equal((await next.receipt('second')).result.status,'effect_unknown');
  assert.equal((await next.resumeReceipt('second')).next,'verify_only');
  await next.close();
  assert.equal((await f.provider.retire()).ready,true);
  assert.equal(f.writes,2);
});

test('retirement rechecks pending evidence after a second provider resolves the original write',options,async t=>{
  const f=await fixture(t);
  await f.session.inspect({window:'win'});
  const {result:{view}}=await f.session.inspect({window:'win',requestControl:true});
  f.outcome={status:'effect_unknown',dispatch:'sent',reason:'readback_missing'};
  assert.equal((await f.session.run({base:view,steps:[{op:'invoke',ref:'a'}]},'lost')).status,'effect_unknown');
  const held=await f.provider.retire();
  assert.equal(held.reason,'pending_receipt');
  const recovery=f.reopen();
  try {
    const next=await recovery.open(binding);
    f.reply=(name,args)=>name==='resolveUncertain'?{result:{
      operationId:args.operationId,attestation:args.attestation,settled:true}}:null;
    assert.equal(await next.resolveUncertain('lost',{kind:'applicationEffect',outcome:'verified',evidenceId:'a'.repeat(64)}),true);
  } finally {await recovery.retire();}
  const settled=await f.provider.retire();
  assert.equal(settled.ready,true);
  assert.deepEqual(settled.receipts,held.receipts);
  assert.equal(f.writes,1);
  await assert.rejects(f.provider.open(binding),/provider_retired/);
});

test('guidance distinguishes refused background and unresolved delivery and validates clicks',options,async t=>{
  const f=await fixture(t);
  const inspect=async (requestControl=true)=>(await f.session.inspect({window:'win',requestControl})).result;
  const invoke=async (view,id)=>f.session.run({base:view.view,steps:[{op:'invoke',ref:'a'}]},id);
  assert.equal((await inspect(false)).guidance.route,'control');
  const first=await inspect();
  assert.equal(first.guidance.route,'background');
  f.outcome={status:'refused',dispatch:'not_sent',reason:'background_unavailable'};
  assert.equal((await invoke(first,'declined')).status,'refused');
  const next=await inspect();
  assert.equal(next.guidance.route,'foreground');
  assert.deepEqual(next.guidance.actions,['activate']);
  assert.equal((await f.session.run({base:next.view,steps:[{op:'click',frame:'missing',x:1,y:2}]},'bad')).reason,'wait_change_required');
  assert.equal(f.writes,1);
  f.outcome={status:'effect_unknown',dispatch:'unknown',reason:'background_unavailable'};
  await invoke(await inspect(),'unresolved');
  assert.equal((await inspect(false)).guidance.reason,'resolve_previous_outcome');
  assert.equal((await f.session.close()).confirmed,true);
  assert.equal((await f.provider.retire()).reason,'pending_receipt');
});

test('a wrong-size or missing image never offers a clickable frame or forwards a pixel operation',options,async t=>{
  const f=await fixture(t);
  await f.session.inspect({window:'Test'});
  f.observe={image:{mimeType:'image/png',data:'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII='},
    frame:'f',commands:['click'],visual:{region:crop,focused:true,source:'cua',clickable:true}};
  const reply=await f.session.inspect({window:'win',requestControl:true,region:crop});
  assert.equal(reply.image,undefined);
  assert.equal(reply.result.frame,undefined);
  const r=await f.session.run({base:reply.result.view,steps:[{op:'click',x:0,y:0,frame:'f'},{op:'waitChange'}]},'wrong-image');
  assert.equal(r.reason,'fresh_frame_required');
  assert.equal(f.writes,0);
});

test('only a fresh, private application startup may wait for its first read-only window',options,async t=>{
  const f=await fixture(t,{linuxVirtual:{allowVirtual:true,display:'virtual',desktop:'xfce',maxSeconds:60,
    startup:[{executable:'/usr/bin/editor'}]}},'linux');
  let attempts=0;
  f.reply=name=>name==='inspect'&&++attempts===1?{result:{status:'refused',reason:'window_not_found',dispatch:'not_sent'}}:null;
  assert.equal((await f.session.inspect({window:'Test'})).status,'ok');
  assert.equal(attempts,2);
  assert.equal(f.connects,1);
  assert.equal(f.requests[0].args.allowReconnect,false);
  assert.equal(f.writes,0);
});

for(const unproved of [false,true]){
  test('broken RPC needs prior worker stop proof before replacement, proof '+!unproved,options,async t=>{
    const f=await fixture(t);
    await f.session.inspect({window:'Test'});
    f.breakOn='inspect';
    f.unproved=unproved;
    const restored=await f.session.inspect({window:'Test'});
    assert.equal(f.connects,2);
    const open=f.requests.filter(x=>x.name==='open').at(-1);
    assert.equal(open.args.previousWorker,'worker-1');
    assert.equal(open.args.expectedInstance,'a'.repeat(64));
    if(unproved){
      assert.equal(restored.reason,'stop_unknown');
      assert.equal((await f.session.close()).confirmed,false);
      assert.equal((await f.provider.retire()).reason,'stop_unknown');
    }else{
      assert.equal(restored.result.reconnected,true);
      assert.equal((await f.session.close()).confirmed,true);
    }
    assert.equal(f.writes,0);
  });
}

test('parallel Pi window reads both get their own result through the real CLI',options,async t=>{
  const f=await fixture(t);
  const bound=await bindCli(f.session,{signal:new AbortController().signal});
  const env={...bound.env,CU_CLI_BINARY:cli};
  const prior=new Map(Object.keys(env).map(key=>[key,process.env[key]]));
  t.after(async()=>{
    for(const [key,value] of prior)if(value===undefined)delete process.env[key];else process.env[key]=value;
    await bound.close();
  });
  Object.assign(process.env,env);
  const commands=new Map();
  piTools({registerTool(tool){commands.set(tool.name,tool);}});
  assert.equal(f.connects,0);
  const run=commands.get('cu_run');
  assert.match(run.description,/Windows[^.]*16|16[^.]*Windows/);
  assert.equal(run.parameters.properties.steps.maxItems,32);
  f.delay=120;
  f.reply=(name,args)=>name==='inspect'?{result:{status:'observed',access:'view',windowId:args.window}}:null;
  const inspect=commands.get('cu_inspect');
  const both=await Promise.all(['alpha','beta'].map(k=>inspect.execute(k,{window:k},new AbortController().signal)));
  assert.deepEqual(both.map(row=>JSON.parse(row.content[0].text).result?.windowId),['alpha','beta']);
  assert.equal(f.writes,0);
});

for (const path of ['API','CLI','session change','broken RPC','locked client','locked after broken RPC']) {
  test(path+' never reclaims a borrowed desktop after a client takeover',options,async t=>{
    const original={state:'active',instance:'a'.repeat(64),client:'original',locked:false};
    let sample=original, starts=0;
    const f=await fixture(t,{display:{allowReconnect:true,probe:async()=>sample,
      start(){starts++;throw Error('unexpected reconnect');}}});
    const call=path==='CLI'?await f.bind():(name,args)=>f.session[name](args,'old-write');
    const read=()=>call('inspect',{window:'Test'});
    assert.equal((await read()).status,'ok');
    const control=await call('inspect',{window:'win',requestControl:true});
    assert.equal(control.result.access,'control');
    const broken=path.endsWith('broken RPC');
    const replacement=path.startsWith('locked')?{...original,state:'locked',locked:true,client:'new'}:{...original,client:'new'};
    if(broken){
      f.breakOn='inspect';
      f.onBreak=()=>{sample=replacement;};
    }else if(path==='session change'){
      f.reply=name=>{
        if(name==='inspect'){
          sample={...original,client:'new'};
          return {result:{status:'refused',reason:'desktop_session_changed'}};
        }
      };
    }else sample=path==='CLI'?{...original,state:'taken-over'}:replacement;
    assert.notEqual((await read()).status,'ok');
    sample=original;
    assert.notEqual((await read()).status,'ok');
    await call('run',{base:control.result.view,steps:[{op:'invoke',ref:'a'}]});
    assert.deepEqual([f.connects,f.writes,starts],[1,0,0]);
    assert.equal((await f.session.close()).confirmed,!broken);
    if(broken) assert.equal((await f.provider.retire()).reason,'stop_unknown');
  });
}

test('retirement cuts off a stalled Host authorization before device startup',options,async t=>{
  const f=await fixture(t);
  const entered=Promise.withResolvers(), decision=Promise.withResolvers();
  f.authorize=()=>{entered.resolve();return decision.promise;};
  const observation=f.session.inspect({window:'App'});
  await entered.promise;
  try {
    const finish=Promise.all([observation,f.provider.retire()]);
    const completed=await Promise.race([finish,delay(1500,null,{ref:false})]);
    assert.ok(completed,'retirement waited on the authorization callback');
    const [reply,retirement]=completed;
    assert.notEqual(reply.status,'ok');
    assert.equal(retirement.receipts[0].confirmed,true);
  } finally {decision.resolve(true);}
  assert.equal(f.connects,0);
});

test('a late display start closes only the returned lease and cannot prove display return',options,async t=>{
  const entered=Promise.withResolvers(), start=Promise.withResolvers(), closed=Promise.withResolvers();
  const f=await fixture(t,{display:{allowReconnect:true,
    probe:()=>({state:'locked',locked:true,instance:'a'.repeat(64)}),
    start(){entered.resolve();return start.promise;}}});
  const call=await f.bind();
  const pending=call('inspect',{window:'App'});
  await entered.promise;
  const [reply,retirement]=await Promise.all([pending,f.provider.retire()]);
  assert.notEqual(reply.status,'ok');
  assert.equal(retirement.reason,'display_return_unconfirmed');
  assert.equal(retirement.receipts[0].displayReturned,false);
  start.resolve({close:()=>closed.resolve(true)});
  assert.equal(await Promise.race([closed.promise,nextTurn(false)]),true);
  assert.equal(f.connects,0);
});

test('a late device launch is closed locally without claiming a remote stop',options,async t=>{
  const f=await fixture(t);
  const entered=Promise.withResolvers(), launch=Promise.withResolvers();
  f.start=proc=>{entered.resolve(proc);return launch.promise;};
  const observation=f.session.inspect({window:'App'});
  const child=await entered.promise;
  const [reply,retirement]=await Promise.all([observation,f.provider.retire()]);
  assert.notEqual(reply.status,'ok');
  assert.equal(retirement.reason,'stop_unknown');
  assert.equal(retirement.receipts[0].confirmed,false);
  launch.resolve(child);
  await nextTurn();
  assert.equal(child.stdin.writableEnded,true);
  assert.deepEqual(f.requests,[]);
});

test('a stalled post-launch authorization cannot publish the device handle',options,async t=>{
  const f=await fixture(t);
  const entered=Promise.withResolvers(), gate=Promise.withResolvers();
  let child;
  f.start=proc=>{
    child=proc;
    f.authorize=()=>{entered.resolve();return gate.promise;};
    return proc;
  };
  const observation=f.session.inspect({window:'App'});
  await entered.promise;
  const [reply,retirement]=await Promise.all([observation,f.provider.retire()]);
  gate.resolve(true);
  await nextTurn();
  assert.notEqual(reply.status,'ok');
  assert.equal(retirement.reason,'stop_unknown');
  assert.equal(child.stdin.writableEnded,true);
  assert.deepEqual(f.requests,[]);
});

test('an unresponsive notification cannot stall a request or duplicate its failure report',options,async t=>{
  const entered=Promise.withResolvers(), notification=Promise.withResolvers();
  const f=await fixture(t,{onEvent(_,event){entered.resolve(event);return notification.promise;}});
  t.mock.timers.enable({apis:['setTimeout']});
  const pending=f.session.inspect({window:''});
  const {eventId}=await entered.promise;
  t.mock.timers.tick(30000);
  const reply=await Promise.race([pending,nextTurn(null)]);
  notification.resolve();
  t.mock.timers.reset();
  assert.equal(reply?.result.eventId,eventId);
  assert.equal((await f.session.events({eventId})).length,1);
});

for (const platform of ['linux','macos']) {
  test(platform+' recovers read access after a transient host interruption, never the old control', options, async t=>{
    const f=await fixture(t,{},platform);
    const read=()=>f.session.inspect({window:'Test'});
    await read();
    await f.session.inspect({window:'win',requestControl:true});
    let checks=0;
    Object.defineProperty(f,'current',{get(){
      if(++checks===2)throw Error('temporary callback failure');
      return true;
    }});
    assert.equal((await f.session.inspect({window:'win',requestControl:true})).reason,'inspect_first');
    assert.equal((await f.session.status()).result.state,'interrupted');
    const restored=await read();
    assert.equal(restored.result.access,'view');
    assert.equal((await f.session.status()).result.state,'connected');
    const old=await f.session.run({base:'v1',steps:[{op:'invoke',ref:'a'}]},'stale');
    assert.equal(old.result.dispatch,'not_sent');
    assert.deepEqual([f.connects,f.writes],[1,0]);
  });
}

test('an invalidated Linux session asks for a new binding rather than reviving an old view', options, async t=>{
  const f=await fixture(t,{},'linux');
  await f.session.inspect({window:'Test'});
  f.reply=name=>name==='inspect'?{result:{status:'refused',reason:'desktop_session_changed'}}:null;
  const response=await f.session.inspect({window:'Test'});
  assert.equal(response.reason,'rebind_required');
  assert.equal(f.requests.filter(r=>r.name==='close').length,1);
  assert.equal(f.connects,1);
});

for (const policy of [{display:'virtual'}, {display:'original',whenLoggedOut:'virtual'}]) {
  test('Linux '+policy.display+' preserves pending read access without startup side effects', options, async t=>{
    const startup=[{executable:'/usr/bin/editor',args:[]}];
    const f=await fixture(t,{linuxVirtual:{allowVirtual:true,desktop:'xfce',...policy,startup}},'linux');
    const read=s=>s.inspect({window:'Test'});
    await read(f.session);
    assert.deepEqual(f.requests[0].args.virtualDesktop.startup,startup);
    const v=await f.session.inspect({window:'win',requestControl:true});
    f.outcome={status:'effect_unknown',dispatch:'unknown'};
    await f.session.run({base:v.result.view,steps:[{op:'invoke',ref:'a'}]},'prior');
    await f.session.close();
    const again=await f.provider.open(binding);
    const observation=await read(again);
    assert.equal(observation.result.guidance.route,'blocked');
    await read(again);
    const opens=f.requests.filter(r=>r.name==='open');
    assert.equal(opens.length,2);
    assert.deepEqual(opens[1].args.virtualDesktop.startup??[],[]);
    assert.equal(f.writes,1);
  });
}

for (const path of ['API','CLI']) {
  test(path+' keeps foreground guidance after verified activation of the same window',options,async t=>{
    const f=await fixture(t);
    let operation=0;
    const call=path==='CLI'?await f.bind():(name,args)=>f.session[name](args,'action-'+(++operation));
    const inspect=async()=> (await call('inspect',{window:'win',requestControl:true})).result;
    const run=(view,step)=>call('run',{base:view.view,steps:[step]});
    await call('inspect',{window:'App'});
    f.outcome={status:'refused',dispatch:'not_sent',reason:'background_unavailable'};
    await run(await inspect(),{op:'invoke',ref:'a'});
    const offered=await inspect();
    assert.deepEqual(offered.guidance.actions,['activate']);
    f.outcome={effect:'focused'};
    assert.equal((await run(offered,{op:'activate'})).status,'ok');
    f.observe={focused:true,commands:['type','key']};
    const focused=await inspect();
    assert.equal(focused.guidance.route,'foreground');
    assert.deepEqual(focused.guidance.actions,['type','key']);
    f.current=false;
    assert.equal((await call('status',{})).reason,'binding_changed');
    f.current=true;
    assert.equal((await call('inspect',{window:'win'})).reason,'binding_changed');
    assert.equal((await inspect()).reason,'binding_changed');
    assert.equal((await run(focused,{op:'key',key:'tab'})).reason,'binding_changed');
    assert.deepEqual(f.requests.filter(r=>r.name==='run').map(r=>r.args.steps[0].op),['invoke','activate']);
    assert.equal((await f.session.close()).confirmed,true);
    assert.equal(f.requests.filter(r=>r.name==='close').length,1);
  });
}

test('a stale element or an invalid control asks for observation without foreground fallback',options,async t=>{
  const f=await fixture(t);
  await f.session.inspect({window:'App'});
  const control=()=>f.session.inspect({window:'win',requestControl:true});
  for(const reason of ['stale_element','control_changed','not_actionable']){
    const {result}=await control();
    f.outcome={status:'refused',dispatch:'not_sent',reason};
    const reply=await f.session.run({base:result.view,steps:[{op:'invoke',ref:'a'}]},reason);
    assert.deepEqual(reply.result.guidance?.actions,['inspect']);
    assert.equal((await control()).result.guidance.route,'background');
  }
  assert.equal(f.writes,3);
});

test('foreground suggestions expire on ambiguity or window change',options,async t=>{
  const f=await fixture(t);
  const control=()=>f.session.inspect({window:'win',requestControl:true});
  await f.session.inspect({window:'App'});
  f.outcome={status:'refused',dispatch:'not_sent',reason:'background_occluded'};
  for(const change of ['window','ambiguity']){
    const view=await control();
    await f.session.run({base:view.result.view,steps:[{op:'invoke',ref:'a'}]},change);
    assert.equal((await control()).result.guidance.route,'foreground');
    if(change==='window') f.observe={windowId:'other'};
    if(change==='ambiguity') f.observe={status:'refused',reason:'ambiguous_window'};
    await f.session.inspect({window:'App'});
    f.observe={};
    assert.equal((await control()).result.guidance.route,'background',change);
  }
  assert.equal(f.writes,2);
});

test('background-only and empty command lists cannot offer foreground input',options,async t=>{
  for(const mode of ['background','control']){
    const f=await fixture(t,{},'windows',mode);
    await f.session.inspect({window:'App'});
    const control=()=>f.session.inspect({window:'win',requestControl:true});
    const view=await control();
    f.outcome={status:'refused',dispatch:'not_sent',reason:'background_uipi_blocked'};
    await f.session.run({base:view.result.view,steps:[{op:'invoke',ref:'a'}]},'declined');
    if(mode==='control') f.observe={commands:[]};
    const {guidance}=(await control()).result;
    assert.equal(guidance.route,mode==='control'?'observe':'blocked');
    assert.deepEqual(guidance.actions,mode==='control'?['inspect']:[]);
    assert.equal(f.writes,1);
  }
});

for (const [path,reason] of [['API','desktop_resume_timeout'],['CLI','mac_accessibility_required'],['API','binding_changed']]) {
  test(path+' preserves the Mac resume failure and retires the unusable worker: '+reason,options,async t=>{
    const f=await fixture(t,{macReconnect:true},'macos');
    const call=path==='CLI'?await f.bind():(name,args)=>f.session[name](args,'old-write');
    const read=()=>call('inspect',{window:'Editor'});
    assert.equal((await read()).status,'ok');
    const control=await call('inspect',{window:'win',requestControl:true});
    assert.equal(control.result.access,'control');
    f.observe={status:'refused',reason:'fresh_selector_required',dispatch:'not_sent'};
    assert.equal((await call('inspect',{window:'win'})).reason,'fresh_selector_required');
    f.observe={status:'refused',reason,dispatch:'not_sent'};
    const failed=await read();
    assert.equal(failed.reason,reason);
    const before=f.requests.length;
    f.observe={}; // The owner unlocks later. The original driver is gone.
    assert.notEqual((await read()).status,'ok');
    assert.notEqual((await call('inspect',{window:'win',requestControl:true})).status,'ok');
    await call('run',{base:control.result.view,steps:[{op:'invoke',ref:'a'}]});
    assert.deepEqual([f.requests.length,f.connects,f.writes],[before,1,0]);
    assert.equal(failed.result.recovery,reason==='binding_changed'?undefined:'rebind_required');
    assert.equal(f.requests.filter(r=>r.name==='close').length,1);
    assert.equal((await f.session.close()).confirmed,true);
  });
}

test('Mac admission preserves lock, timeout and cancelled-wait reasons before a worker starts',options,async t=>{
  for(const [error,reason] of [['desktop_session_locked','desktop_session_locked'],
    ['desktop_resume_timeout','desktop_resume_timeout'],['desktop_session_cancelled','binding_changed']]){
    const f=await fixture(t,{macReconnect:error!=='desktop_session_locked'},'macos');
    f.reply=name=>name==='open'?{error,workerStarted:false}:null;
    const reply=await f.session.inspect({window:'Editor'});
    assert.equal(reply.reason,reason);
    assert.equal(reply.result.dispatch,'not_sent');
    assert.deepEqual(f.requests.map(r=>r.name),['open']);
    assert.equal((await f.session.close()).confirmed,true);
  }
});

test('explicit revocation blocks a late Host notification even after its earlier grant resolves',options,async t=>{
  const notified=[];
  const f=await fixture(t,{onEvent(_,event){notified.push(event.eventId);}});
  const waiting=Promise.withResolvers(), earlier=Promise.withResolvers();
  f.authorize=()=>{waiting.resolve();return earlier.promise;};
  // Selector validation is local. Only delivery of the resulting report awaits authorization.
  const report=f.session.inspect({window:''});
  await waiting.promise;
  f.authorize=()=>false;
  assert.equal((await f.session.status()).reason,'binding_changed');
  earlier.resolve(true);
  assert.ok((await report).result.eventId);
  assert.deepEqual(notified,[]);
});
