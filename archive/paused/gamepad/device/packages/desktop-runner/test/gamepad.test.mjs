import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {Desktop} from '../desktop.mjs';

async function fixture(t){
  const dir=await mkdtemp(join(tmpdir(),'pads-'));
  t.after(()=>rm(dir,{force:true,recursive:true}));
  const commands=[];
  const driver={
    scan:async()=>({identity:'arena',controls:[]}),
    pads:{
      status:()=>({available:true,indices:[]}),
      async execute(command){
        commands.push(command);
        return {indices:[1,3],neutral:true};
      }
    }
  };
  const desktop=new Desktop({driver,identity:'arena',maxAccess:'control',dir});
  desktop.grant('arena1','control');
  const observe=()=>desktop.call('arena1','observe','inspect',{});
  const run=(id,base,step)=>desktop.call('arena1',id,'run',{base,steps:[{op:'gamepad',...step}]});
  return {desktop,driver,commands,observe,run};
}
test('inspect advertises gamepads and open returns actual slots once under the current grant',async t=>{
  const {commands,observe,run}=await fixture(t);
  const snapshot=await observe();
  assert.equal(snapshot.gamepad?.available,true);
  const request={action:'open',count:2};
  const result=await run('one',snapshot.view,request);
  assert.equal(result.status,'delivered');
  assert.deepEqual(result.gamepad.indices,[1,3]);
  assert.equal((await run('one',snapshot.view,request)).replay,true);
  assert.equal(commands.length,1);
});

test('one timeline drives independent pads, releases omitted controls and rejects invalid batches before input',async t=>{
  const {commands,observe,run,desktop,driver}=await fixture(t);
  driver.pads.status=()=>({available:true,indices:[1,3]});
  const {view}=await observe();
  const first={ms:100,pad1:{buttons:['A','LB'],lx:12000},pad2:{buttons:['B'],rt:180}};
  for(const last of [{ms:0},{ms:100,pad1:{lx:32768}},{ms:100,pad2:{buttons:['Bogus']}},
    {ms:100,pad3:{}},{ms:60,pad1:{buttons:['Up','Down']}},{ms:80,pad1:{lt:-1}}]){
    assert.equal((await run('bad',view,{action:'play',frames:[first,last]})).status,'refused');
  }
  assert.equal(commands.length,0);
  const result=await run('play',view,{action:'play',frames:[first,{ms:55,pad2:{ly:-999}}]});
  assert.equal(result.status,'delivered');
  assert.deepEqual(commands[0].frames,[
    {ms:100,pads:[{buttons:4352,lx:12000},{buttons:8192,rt:180}]},
    {ms:55,pads:[{buttons:0},{buttons:0,ly:-999}]}
  ]);
  assert.equal(result.gamepad.neutral,true);
  assert.equal((await run('old',view,{action:'close'})).reason,'stale_view');
  desktop.stop();
  assert.equal((await run('late',result.nextView,{action:'open',count:1})).status,'refused');
});

test('stop during a batch releases devices and never reports or retries uncertain input',async t=>{
  const {desktop,driver,observe,run}=await fixture(t);
  driver.pads.status=()=>({available:true,indices:[1]});
  let released=false,started;
  const ready=new Promise(resolve=>{started=resolve;});
  driver.pads.stop=()=>{released=true;};
  driver.pads.execute=(_,signal)=>new Promise((resolve,reject)=>{
    signal.addEventListener('abort',()=>reject(Error('cancelled')),{once:true});
    started();
  });
  const {view}=await observe();
  const result=run('stop',view,{action:'play',frames:[{ms:500,pad1:{buttons:['A']}}]});
  await ready;
  desktop.stop();
  assert.equal((await result).status,'effect_unknown');
  assert.equal(released,true);
});

test('single player batches reject pad2 before sending and require a new observation after delivery',async t=>{
  const {driver,commands,observe,run}=await fixture(t);
  driver.pads.status=()=>({available:true,indices:[2]});
  const {view}=await observe();
  const invalid=await run('two',view,{action:'play',frames:[{ms:120,pad2:{rt:255}}]});
  assert.equal(invalid.reason,'gamepad_count');
  assert.equal(commands.length,0);
  const fresh=await observe();
  const sent=await run('single',fresh.view,{action:'play',frames:[{ms:35,pad1:{lx:-1500}}]});
  assert.equal(sent.nextView,undefined);
  assert.equal(sent.status,'delivered');
});

test('prelaunch attaches neutral devices to exactly one explicitly selected game under the same grant',async t=>{
  const {OnDemand}=await import('../on-demand.mjs');
  const dir=await mkdtemp(join(tmpdir(),'coffee-launch-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const rows=['launcher','arena','other'].map(title=>({identity:title,title,app:title}));
  const client=new OnDemand({dir,list:async()=>rows,report(){},open:row=>{
    let indices=[];
    return {
      scan:async()=>({identity:row.identity,controls:[]}),close(){},
      pads:{status:()=>({available:true,indices}),stop(){indices=[];},
        async execute(){indices=[0,1];return {indices,neutral:true};}}
    };
  }});
  client.grant('lease','control');
  const inspect=window=>client.call('lease','inspect','inspect',{window});
  const start=await inspect('launcher');
  const result=await client.call('lease','before','run',{base:start.view,steps:[{op:'gamepad',action:'open',count:2,beforeLaunch:true}]});
  assert.equal(result.status,'delivered');
  assert.deepEqual((await inspect('arena')).gamepad.indices,[0,1]);
  assert.deepEqual((await inspect('other')).gamepad.indices,[]);
  client.stop();
});
