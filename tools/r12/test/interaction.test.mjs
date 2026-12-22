import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,cp,rm,readdir} from 'node:fs/promises';
import {existsSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';

async function loadDevice(t){
  const dir=await mkdtemp(join(tmpdir(),'r12-window-'));
  t.after(()=>rm(dir,{recursive:true,force:true,maxRetries:4}));
  const from=path=>resolve(import.meta.dirname,path);
  const base=from('../../deviceBase');
  if(existsSync(join(base,'desktop.mjs'))&&existsSync(from('../device/on-demand.mjs'))){
    await cp(base,dir,{recursive:true});
    await cp(from('../device'),dir,{recursive:true});
  }else{
    const runtime=from('../provider/dist/packages/desktop-runner');
    const zip=(await readdir(runtime)).filter(n=>/^coffee-\d+\.zip$/.test(n)).sort().at(-1);
    execFileSync('tar.exe',['-xf',join(runtime,zip),'-C',dir],{windowsHide:true});
  }
  return {dir,load:name=>import(pathToFileURL(join(dir,name+'.mjs')))};
}

async function setup(t){
  const {dir,load}=await loadDevice(t);
  const {Desktop}=await load('desktop');
  const {withWindowKeys}=await load('window-keys');
  const dispatch=[];
  const row={identity:'400/77/88201/2',handle:'400'};
  const state={identity:row.identity,provider:'omp',focused:true,display:'available',canSwitch:true,
    activity:{foreground:'400',focus:'77/3/183',lastInput:7},layout:'layout',commands:['key'],
    controls:[{id:'a',role:'textfield',name:'title',enabled:true,focused:true,actions:['set'],value:'first'}]};
  const device={async keys(step){dispatch.push(step);return {sent:true,released:true};}};
  const driver={
    ...withWindowKeys(row,true,device,async()=>structuredClone(state)),
    async command(step){dispatch.push(step);throw Error('provider_error');}
  };
  const app=new Desktop({dir,identity:row.identity,maxAccess:'control',driver});
  app.grant('g','control');
  t.after(()=>app.stop());
  const inspect=(query={})=>app.call('g',randomUUID(),'inspect',query);
  const run=(base,steps)=>app.call('g',randomUUID(),'run',{base,steps});
  return {inspect,run,state,dispatch,device,driver};
}

test('a focused control shortcut uses the observed released-key channel exactly once',async t=>{
  const f=await setup(t);
  const {view,controls}=await f.inspect();
  const result=await f.run(view,[{op:'key',ref:controls[0].id,key:'Ctrl+S'}]);
  assert.equal(result.status,'delivered');
  assert.equal(result.effect,'save_requested');
  assert.deepEqual(f.dispatch,[{op:'keys',keys:['Ctrl+S']}]);
});

test('physical shortcuts bound to a control expire with their window observation',async t=>{
  const f=await setup(t);
  const {view}=await f.inspect();
  const later=performance.now()+16000;
  t.mock.method(performance,'now',()=>later);
  const result=await f.run(view,[{op:'key',ref:'a',key:'Ctrl+S'}]);
  assert.equal(result.reason,'stale_view');
  assert.equal(f.dispatch.length,0);
});

test('a failed control rescan is distinguishable from a dispatch failure and never exposes driver output',async t=>{
  const f=await setup(t);
  const {view}=await f.inspect();
  f.driver.scan=async()=>{throw Error('provider_error');};
  const result=await f.run(view,[{op:'key',ref:'a',key:'Ctrl+S'}]);
  assert.equal(result.status,'refused');
  assert.equal(result.reason,'driver_scan_failed');
  assert.equal(result.sentThrough,0);
  assert.equal(f.dispatch.length,0);
});

const closeButton={id:'systemClose',name:'Close window',role:'button',enabled:true,actions:['invoke'],systemClose:true};
test('a UIA root window close action remains discoverable when AX supplies the rest of the controls',async t=>{
  const {load}=await loadDevice(t);
  const {withWindowsPatterns}=await load('native-driver');
  const identity='400/77/88201/2';
  const ax={identity,provider:'omp',controls:[{id:'ordinary',name:'Close window',role:'button',actions:['invoke']}]};
  const calls=[];
  const base={scan:async()=>({identity,controls:[closeButton]}),act:async step=>calls.push(step)};
  const driver=withWindowsPatterns(identity,async()=>ax,async()=>assert.fail('wrong worker'),base);
  const signal=new AbortController().signal;
  const state=await driver.scan(signal);
  const close=state.controls.find(c=>c.systemClose);
  assert.equal(close?.id,'w:systemClose');
  await driver.act({op:'invoke',ref:close.id},close,signal);
  assert.deepEqual(calls,[{op:'invoke',ref:'systemClose'}]);
});

async function closable(t){
  const f=await setup(t);
  f.state.controls=[{...closeButton,id:'w:systemClose',executor:'windows'}];
  f.driver.act=async step=>{
    f.dispatch.push(step);
    f.driver.scan=async()=>{throw Error('target_changed');};
    return {identity:f.state.identity,windowClosed:true};
  };
  f.close=async()=>f.run((await f.inspect()).view,[{op:'invoke',ref:'w:systemClose'}]);
  return f;
}
test('a positively confirmed native window close is verified without rescanning the destroyed handle',async t=>{
  const f=await closable(t);
  const r=await f.close();
  assert.equal(r.status,'verified');
  assert.equal(r.effect,'window_closed');
  assert.equal(r.sentThrough,1);
  assert.equal(r.verifiedThrough,1);
  assert.equal(r.nextView,undefined);
  assert.equal(f.dispatch.length,1);
});

test('close needs an observed UIA root ref and explicit foreground-capable grant, not a label',async t=>{
  const f=await closable(t);
  const r=await f.run((await f.inspect()).view,[{op:'invoke',find:{role:'button',name:'Close window'}}]);
  assert.equal(r.status,'refused');
  assert.equal(f.dispatch.length,0);
  f.state.canSwitch=false;
  assert.equal((await f.close()).status,'refused');
  assert.equal(f.dispatch.length,0);
});

test('close expires with the physical view even if the control identity was reused',async t=>{
  const f=await closable(t);
  const {view}=await f.inspect();
  const later=performance.now()+16000;
  t.mock.method(performance,'now',()=>later);
  assert.equal((await f.run(view,[{op:'invoke',ref:'w:systemClose'}])).reason,'stale_view');
  assert.equal(f.dispatch.length,0);
});

test('an originally unfocused edit cannot become a shortcut destination via an unobserved focus change',async t=>{
  const f=await setup(t);
  f.state.controls[0].focused=false;
  const {view}=await f.inspect();
  f.state.controls[0].focused=true;
  const result=await f.run(view,[{op:'key',ref:'a',key:'Ctrl+S'}]);
  assert.equal(result.status,'refused');
  assert.equal(result.reason,'control_lost');
  assert.equal(f.dispatch.length,0);
});

test('a rejected close, hidden parent, or reallocated HWND cannot confirm closure',async t=>{
  for(const response of [{},{windowClosed:false},{identity:'400/77/88202/2',windowClosed:true}]){
    const f=await closable(t);
    f.driver.act=async step=>{f.dispatch.push(step);return response;};
    const result=await f.close();
    assert.equal(result.status,'effect_unknown');
    assert.equal(result.reason,'no_readback');
    assert.equal(result.verifiedThrough,0);
    assert.equal(f.dispatch.length,1);
  }
});

test('missing keyboard release and focus changes never cause a second dispatch through AX',async t=>{
  for(const lostFocus of [true,false]){
    const f=await setup(t);
    const {view}=await f.inspect();
    if(lostFocus)f.state.activity.focus='77/3/999';
    f.device.keys=async step=>{f.dispatch.push(step);return {sent:true,released:false};};
    const result=await f.run(view,[{op:'key',ref:'a',key:'Ctrl+S'}]);
    assert.equal(result.status,lostFocus?'refused':'effect_unknown');
    assert.equal(f.dispatch.length,lostFocus?0:1);
  }
});

test('the bundled Windows PowerShell worker parses on Windows PowerShell 5.1 without starting it',async t=>{
  const {dir}=await loadDevice(t);
  const script=`$tokens=$null;$errors=$null
  $null=[System.Management.Automation.Language.Parser]::ParseFile((Join-Path $env:COFFEE_FIXTURE 'windows.ps1'),[ref]$tokens,[ref]$errors)
  if($errors.Count){throw $errors[0].Message}`;
  execFileSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',script],
    {env:{...process.env,COFFEE_FIXTURE:dir},windowsHide:true});
});

test('filtered controls must not authorize guessing a root close reference',async t=>{
  const f=await closable(t);
  const r=await f.inspect({query:'absent'});
  assert.deepEqual(r.controls,[]);
  const reply=await f.run(r.view,[{op:'invoke',ref:'w:systemClose'}]);
  assert.equal(reply.reason,'stale_ref');
  assert.equal(f.dispatch.length,0);
});

test('the live on-demand contract delivers only the selected system close to the Windows worker',async t=>{
  const {load,dir}=await loadDevice(t);
  const {EventEmitter}=await import('node:events');
  const {PassThrough}=await import('node:stream');
  const {OnDemand}=await load('on-demand');
  const {withWindowsPatterns}=await load('native-driver');
  const {windowWorker}=await load('windows');
  const child=Object.assign(new EventEmitter(),{
    stdin:new PassThrough(),stdout:new PassThrough(),exitCode:null,
    kill(){this.killed=true;this.stdout.end();this.emit('close');}
  });
  const row={identity:'400/77/88201/2',handle:'400',app:'Editor',title:'Example'};
  const activity={foreground:'400',focus:'77/3/183',lastInput:7};
  const scan={identity:row.identity,activity,display:'available',layout:'layout',controls:[closeButton]};
  const actions=[];
  child.stdin.on('data',line=>{
    const command=JSON.parse(line);
    if(command.method==='act')actions.push(command);
    const reply=command.method==='scan'?scan:{identity:row.identity,windowClosed:command.method==='act'};
    child.stdout.write(JSON.stringify(reply)+'\n');
  });
  const ui=windowWorker(child,{gestures:true});
  const ax=async()=>({identity:row.identity,controls:[],activity,canSwitch:true,provider:'omp'});
  const patterns=withWindowsPatterns(row.identity,ax,()=>assert.fail('unexpected AX input'),ui);
  const driver={...ui,...patterns};
  const broker=new OnDemand({dir,list:async()=>[row],open:()=>driver,report(){}});
  t.after(()=>broker.stop());
  assert.equal(broker.grant('g','control',true),true);
  const seen=await broker.call('g',randomUUID(),'inspect',{window:'Example'});
  const control=seen.controls.find(c=>c.systemClose);
  assert.equal(control.executor,'windows');
  const result=await broker.call('g',randomUUID(),'run',{base:seen.view,steps:[{op:'invoke',ref:control.id}]});
  assert.equal(result.status,'verified');
  assert.equal(result.effect,'window_closed');
  assert.deepEqual(actions,[{method:'act',op:'invoke',ref:'systemClose',name:'Close window'}]);
});

test('when AX omits an empty editor value the independently readable native edit receives multiline text',async t=>{
  const {load}=await loadDevice(t);
  const {withWindowsPatterns}=await load('native-driver');
  const identity='16/33/530/2', signal=new AbortController().signal;
  const ui={id:'42',enabled:true,name:'',role:'edit',value:'',actions:['set']};
  const ax={id:'ax-ref',enabled:true,role:'textfield',name:'',actions:['set'],valueTruncated:false};
  const d=withWindowsPatterns(identity,async()=>({identity,provider:'omp',controls:[ax]}),
    async()=>{throw Error('unreadable AX reference');},{
      scan:async()=>({identity,controls:[{...ui}]}),
      act:async(step,node)=>{assert.equal(step.ref,'42');assert.equal(node.value,'');ui.value=step.value;}
    });
  const initial=await d.scan(signal);
  const c=initial.controls.find(x=>x.executor==='windows'&&x.actions.includes('set'));
  assert.equal(c?.value,'');
  assert.equal(initial.controls.some(x=>x.id==='ax-ref'&&x.actions.includes('set')),false);
  await d.act({op:'set',ref:c.id,value:'first\r\nsecond'},c,signal);
  assert.equal((await d.scan(signal)).controls.find(x=>x.id===c.id).value,'first\r\nsecond');
});
