import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,cp,rm,readdir} from 'node:fs/promises';
import {existsSync} from 'node:fs';
import {spawn,execFileSync} from 'node:child_process';
import {once} from 'node:events';
import {join,resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {pathToFileURL} from 'node:url';

async function fixture(t,launch,options={}){
  const dir=await mkdtemp(join(tmpdir(),'r11-launch-'));
  t.after(()=>rm(dir,{recursive:true,force:true,maxRetries:4}));
  const from=path=>resolve(import.meta.dirname,path);
  const base=from('../../deviceBase');
  if(existsSync(join(base,'on-demand.mjs'))&&existsSync(from('../device/on-demand.mjs'))){
    await cp(base,dir,{recursive:true});
    await cp(from('../device'),dir,{recursive:true});
  }else{
    const runtime=from('../provider/dist/packages/desktop-runner');
    const zip=(await readdir(runtime)).filter(n=>/^coffee-\d+\.zip$/.test(n)).sort().at(-1);
    execFileSync('tar.exe',['-xf',join(runtime,zip),'-C',dir],{windowsHide:true});
  }
  const {OnDemand}=await import(pathToFileURL(join(dir,'on-demand.mjs')));
  const device=new OnDemand({dir,list:async()=>[],launch,...options});
  assert.equal(device.grant('lease','control',true),true);
  t.after(()=>device.stop());
  return device;
}

async function request(device,window='notepad'){
  const view=await device.call('lease','first','inspect',{window});
  assert.equal(view.reason,'app_not_running');
  return device.call('lease','launch-1','run',{base:view.view,steps:[{op:'launch',ref:view.launchRef}]});
}

async function worker(t){
  const child=spawn(process.execPath,['-e',"process.stdin.on('end',()=>process.exit());process.stdin.resume();setTimeout(()=>process.exit(),10000);"],
    {windowsHide:true,stdio:['pipe','ignore','ignore']});
  await once(child,'spawn');
  t.after(async()=>{
    if(child.exitCode===null){
      const exited=once(child,'exit');
      child.stdin.end();
      await exited;
    }
  });
  return child;
}

test('direct launch returns only the confirmed live child identity, not its path or current screen',async t=>{
  let actual;
  const device=await fixture(t,async()=>actual=await worker(t));
  const reply=await request(device);
  assert.equal(reply.status,'delivered');
  assert.equal(reply.launchProcess?.pid,actual.pid);
  const details=execFileSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',
    '$p=Get-Process -Id '+actual.pid+'; [PSCustomObject]@{pid=$p.Id;sessionId=$p.SessionId;createdAt=$p.StartTime.ToUniversalTime().Ticks.ToString()} |ConvertTo-Json -Compress'],
    {encoding:'utf8',windowsHide:true});
  assert.deepEqual(reply.launchProcess,JSON.parse(details));
});

test('an earlier worker, an exited launcher and a broker callback are never treated as owned new processes',async t=>{
  const earlier=await worker(t);
  await new Promise(resolve=>setTimeout(resolve,100));
  const exited=spawn(process.execPath,['-e','process.exit(0)'],{windowsHide:true,stdio:'ignore'});
  await once(exited,'exit');
  for(const returned of [earlier,exited,{pid:earlier.pid,sessionId:0,createdAt:'123456789012345678'}]){
    const reply=await request(await fixture(t,async()=>returned));
    assert.equal(reply.status,'delivered');
    assert.equal(Object.hasOwn(reply,'launchProcess'),false);
  }
});
