import {test} from 'node:test';
import assert from 'node:assert/strict';

function seat(phase='active',client=''){
  const active=phase==='active';
  return {Login:'1'.repeat(64),Instance:'2'.repeat(64),Ownership:'matched',
    Connection:phase==='disconnected'?'disconnected':'active',
    Lock:active?'unlocked':'locked',Display:'unknown',Console:phase!=='disconnected'&&!client,
    Client:client,Reason:'desktop_session_'+phase};
}

async function fixture(initial,options={}){
  const {createDisplayOperator}=await import('../provider/display.mjs');
  const controller=new AbortController();
  const signal=controller.signal;
  const binding={scope:'scope',task:'task',generation:'generation',turn:'turn',target:{alias:'desk',revision:'1'.repeat(64),purpose:'testing'},current:async()=>true,signal};
  const f={row:initial,started:0,closed:0,binding,controller};
  const target={...binding.target,windows:true,valid:async()=>true,runner:{
    run:async()=>({code:0,stdout:JSON.stringify(f.row)})}};
  const start=async client=>{
    f.started++;
    f.row=seat('active',client);
    return {active:()=>f.closed<f.started,close:async()=>{f.closed++;f.row=seat('disconnected');}};
  };
  const selected=options.target??target,readSeat=selected.runner.run;
  selected.runner.run=async request=>{
    // Emulate only the remote PowerShell response, including a damaged cache.
    if(request.command.includes('Write-Output \'installed\''))return {code:0,stdout:f.preflightFailure??'installed'};
    if(request.command.includes('Write-Output \'verified\''))return {code:0,stdout:f.corrupt?'desktop_hash_mismatch':'verified'};
    f.probes=(f.probes??0)+1;
    return readSeat(request);
  };
  const prepare=createDisplayOperator({target,start,...options});
  return {f,prepare:()=>prepare(binding,signal)};
}

test('an existing active desktop is borrowed without RDP and released once',async()=>{
  const {f,prepare}=await fixture(seat());
  const lease=await prepare();
  assert.equal(lease.ready,true);
  assert.equal(await lease.current(),true);
  assert.equal(await lease.release(),true);
  assert.equal(await lease.current(),false);
  assert.equal(f.started,0);
  assert.equal(f.closed,0);
});

test('lock, disconnect and vacant login need distinct Host permissions',async()=>{
  for(const [row,reason] of [[seat('locked'),'desktop_locked'],[seat('disconnected'),'desktop_session_disconnected'],
    [{Reason:'desktop_login_required',Login:null,Instance:null,Connection:'unknown',Lock:'unknown',Ownership:'vacant',Display:'unknown'},'desktop_login_required']]){
    const {f,prepare}=await fixture(row);
    assert.deepEqual(await prepare(),{ready:false,reason});
    assert.equal(f.started,0);
  }
});

test('authorized reconnect holds a matching locked or disconnected session, verifies the protected return',async()=>{
  for(const initial of [seat('disconnected'),seat('locked')]){
    const {f,prepare}=await fixture(initial,{allowReconnect:true});
    const lease=await prepare();
    assert.equal(lease.ready,true);
    assert.equal(await lease.current(),true);
    assert.match(f.row.Client,/^PC[a-f0-9]{12}$/);
    assert.equal(f.started,1);
    assert.deepEqual(await Promise.all([lease.release(),lease.release()]),[true,true]);
    assert.equal(f.closed,1);
    assert.equal(await lease.current(),false);
  }
});

test('authorization must be current on entry, and owner, shell and client changes retire the lease',async()=>{
  for(const change of ['denied','target','aborted','client','shell','login','lock']){
    const {f,prepare}=await fixture(seat('disconnected'),{allowReconnect:true});
    if(change==='denied')f.binding.current=async()=>false;
    if(change==='target')f.binding.target.revision='wrong';
    if(change==='aborted')f.controller.abort();
    const lease=await prepare();
    if(['denied','target','aborted'].includes(change)){
      assert.equal(lease.ready,false,change);
      assert.equal(f.started,0);
      continue;
    }
    const saved=f.row;
    const diff={client:{Client:'HUMAN'},shell:{Instance:'9'.repeat(64)},login:{Login:'3'.repeat(64)},lock:{Lock:'locked'}}[change];
    f.row={...saved,...diff};
    assert.equal(await lease.current(),false,change);
    f.row=saved;
    assert.equal(await lease.current(),false,change);
    await lease.release();
    assert.equal(f.started,1);
  }
});

test('new login needs separate permission and a fresh matched shell',async()=>{
  const vacant={Reason:'desktop_login_required',Login:null,Instance:null,Connection:'unknown',Lock:'unknown',
    Ownership:'vacant',Display:'unknown',Console:false,Client:''};
  const denied=await fixture(vacant,{allowReconnect:true});
  assert.equal((await denied.prepare()).ready,false);
  assert.equal(denied.f.started,0);
  const {f,prepare}=await fixture(vacant,{allowLogin:true});
  const lease=await prepare();
  assert.equal(lease.ready,true);
  assert.equal(lease.newLogin,true);
  assert.equal(await lease.current(),true);
  assert.equal(await lease.release(),true);
  assert.equal(f.closed,1);
});

test('WTS handoff may still be pending at first observation and return',async()=>{
  const source=seat('disconnected');
  const {f,prepare}=await fixture(source,{allowReconnect:true,
    start:async(client)=>{
      setTimeout(()=>{f.row=seat('active',client);},25);
      return {active:()=>true,close:async()=>{
        setTimeout(()=>{f.row=seat('disconnected');},25);
      }};
    }});
  const lease=await prepare();
  assert.equal(lease.ready,true);
  assert.equal(await lease.release(),true);
});

test('an active RDP client must not be displaced by recovery on a changed seat',async()=>{
  let calls=0,started=false;
  const {prepare}=await fixture(seat('disconnected'),{allowReconnect:true,
    target:{purpose:'testing',windows:true,revision:'1'.repeat(64),alias:'desk',valid:async()=>true,runner:{
      run:async()=>({code:0,stdout:JSON.stringify(++calls===1?seat('disconnected'):seat('active','human'))})}},
    start:async()=>{started=true;throw Error('should not start');}});
  assert.equal((await prepare()).ready,false);
  assert.equal(started,false);
});

test('FreeRDP rejects incomplete device registration before consulting credentials',async()=>{
  const {freeRdpConnector}=await import('../provider/display.mjs');
  let requested=false;
  const reg={host:'192.0.2.1',user:'fixture',domain:'VM',fingerprint:'1'.repeat(64),
    password:async()=>{requested=true;return 'fixture';}};
  for(const change of [{host:'not a host'},{fingerprint:''},{user:'bad user'},{domain:''},{password:null}])
    assert.throws(()=>freeRdpConnector({...reg,...change}),/Invalid/);
  const start=freeRdpConnector(reg);
  const stopped=AbortSignal.abort();
  await assert.rejects(start('PC012345abcdef',stopped),/unavailable/);
  assert.equal(requested,false);
});

test('an outstanding connection cannot be silently borrowed by another task',async()=>{
  const {f,prepare}=await fixture(seat('disconnected'),{allowReconnect:true});
  const [a,b]=await Promise.all([prepare(),prepare()]);
  assert.equal(a.ready,true);
  assert.deepEqual(b,{ready:false,reason:'display_busy'});
  assert.equal(await a.release(),true);
  const next=await prepare();
  assert.equal(next.ready,true);
  await next.release();
  assert.equal(f.closed,2);
});

test('a lost child refuses the next action and its unconfirmed release blocks reuse',async()=>{
  let connected=true;
  const {f,prepare}=await fixture(seat('disconnected'),{allowReconnect:true,start:async client=>{
    f.row=seat('active',client);
    return {active:()=>connected,close:async()=>{throw Error('private details');}};
  }});
  const lease=await prepare();
  connected=false;
  assert.equal(await lease.current(),false);
  assert.equal(await lease.release(),false);
  assert.equal((await prepare()).reason,'display_busy');
});

test('a damaged cached package is rejected before WTS or FreeRDP can execute',async()=>{
  const {f,prepare}=await fixture(seat('disconnected'),{allowReconnect:true});
  f.corrupt=true;
  assert.deepEqual(await prepare(),{ready:false,reason:'desktop_hash_mismatch'});
  assert.equal(f.started,0);
  assert.equal(f.probes??0,0);
});

test('a target changed during preparation is not mislabeled as an invalid package',async()=>{
  const {f,prepare}=await fixture(seat('disconnected'),{allowReconnect:true});
  f.preflightFailure='desktop_target_changed';
  assert.deepEqual(await prepare(),{ready:false,reason:'desktop_session_changed'});
  assert.equal(f.started,0);
});
