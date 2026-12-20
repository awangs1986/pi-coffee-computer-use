// Explicit Windows/WSL fixture only. Never touch an actual user's pairing.
import assert from 'node:assert/strict';
import {promisify} from 'node:util';
import {execFile,execFileSync} from 'node:child_process';
import {mkdtemp,rm,readFile,copyFile,writeFile,mkdir} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {X509Certificate,createPrivateKey} from 'node:crypto';
import {launchWindows} from '../dist/src/host/desktop/launch.js';
import {pairWindows} from '../dist/src/host/desktop/enrollment.js';
import {desktopRequest} from '../dist/src/host/desktop/client.js';
import {DesktopBridge} from '../dist/packages/desktop-runner/bridge.js';

const local=await mkdtemp(join(tmpdir(),'coffee-enroll-'));
const shell='/mnt/c/Windows/System32/WindowsPowerShell/v1.0/powershell.exe';
const temp=execFileSync(shell,['-NoProfile','-NonInteractive','-Command','[IO.Path]::GetTempPath()'],{cwd:'/mnt/c',encoding:'utf8'}).trim();
const root=await mkdtemp(join(execFileSync('wslpath',['-u',temp],{encoding:'utf8'}).trim(),'coffee-pair-fixture-'));
const profile=execFileSync('wslpath',['-w',root],{encoding:'utf8'}).trim();
let bridge=new DesktopBridge({root:local,bind:process.env.COFFEE_DESKTOP_TEST_IP||'127.0.0.1',port:0});
try{
 await bridge.start();
 const exec=async (script,input)=>{
  const command="$ErrorActionPreference='Stop'; $env:LOCALAPPDATA='"+profile+"'; "+script;
  const encoded=Buffer.from(command,'utf16le').toString('base64');
  assert.ok(encoded.length<7100,'command too long for Windows SSH');
  const execution=promisify(execFile)(shell,['-NoProfile','-NonInteractive','-EncodedCommand',encoded],{cwd:root,encoding:'utf8',timeout:45000});
  execution.child.stdin.on('error',()=>{});
  execution.child.stdin.end(input);
  try{return (await execution).stdout;}catch{throw Error('Fixture PowerShell failed');}
 };
 let a=bridge.enrollment('a'),b=bridge.enrollment('b');
 const profileFile=slot=>join(root,'.coffee-desktop','profiles',slot,'device.json');
 const first=await Promise.all([pairWindows(exec,a),pairWindows(exec,bridge.enrollment('a'))]);
 const id=first[0];
 assert.equal(first[1],id);
 const config=JSON.parse(await readFile(profileFile(a.slot),'utf8'));
 assert.equal(config.id,id);
 assert.ok(new X509Certificate(config.cert).checkPrivateKey(createPrivateKey(config.key)));
 let interrupted=false;
 await assert.rejects(pairWindows(async code=>{
  const output=await exec(code);
  if(output.trim()==='paired'){interrupted=true;throw Error('lost acknowledgement');}
  return output;
 },b),/desktop_ssh_failed/);
 assert.ok(interrupted);
 assert.equal((await bridge.handle('b',{action:'list'})).devices.length,0);
 const otherConfig=JSON.parse(await readFile(profileFile(b.slot),'utf8'));
 const second=otherConfig.id;
 assert.notEqual(id,second);
 const port=bridge.port,slot=b.slot;
 await bridge.close();
 bridge=new DesktopBridge({root:local,bind:process.env.COFFEE_DESKTOP_TEST_IP||'127.0.0.1',port});
 await bridge.start();
 a=bridge.enrollment('a');
 b=bridge.enrollment('b');
 assert.equal(b.slot,slot);
 assert.equal(await pairWindows(exec,b),second);
 const otherHost=new DesktopBridge({root:join(local,'other-host'),bind:'127.0.0.1',port:0});
 try{
  await otherHost.start();
  const remote=otherHost.enrollment('a');
  assert.notEqual(remote.slot,a.slot);
  const remoteId=await pairWindows(exec,remote);
  assert.notEqual(remoteId,id);
  assert.equal(await pairWindows(exec,remote),remoteId);
 }finally{await otherHost.close();}
 let beforeWrite=0;
 const interruptedIssue=bridge.enrollment('first-write');
 await assert.rejects(pairWindows(async code=>{
  if(code.includes("Write-Output 'paired'")){beforeWrite++;throw Error('transport unavailable');}
  return exec(code);
 },interruptedIssue),/desktop_ssh_failed/);
 assert.equal(beforeWrite,1);
 const resumed=await pairWindows(exec,interruptedIssue);
 assert.equal((await bridge.handle('first-write',{action:'list'})).devices[0].id,resumed);
 const records=JSON.parse(await readFile(join(local,'devices.json'),'utf8'));
 assert.equal(records.filter(item=>item.scope==='first-write').length,1);
 for(let n=0;n<10;n++){
  assert.equal(await pairWindows(exec,a),id);
  assert.equal(await pairWindows(exec,b),second);
 }
 const list=await bridge.handle('a',{action:'list'});
 assert.equal(list.devices.length,1);
 assert.equal((await bridge.handle('b',{action:'list'})).devices.length,1);
 await bridge.handle('b',{action:'forget',device:second});
 await assert.rejects(pairWindows(exec,b),/desktop_profile_revoked/);
 assert.equal(await pairWindows(exec,a),id);
 const other=bridge.enrollment('other');
 await mkdir(join(root,'.coffee-desktop','profiles',other.slot));
 await copyFile(profileFile(a.slot),profileFile(other.slot));
 await assert.rejects(pairWindows(exec,other),/desktop_profile_identity/);
 const broken=bridge.enrollment('broken');
 await mkdir(join(root,'.coffee-desktop','profiles',broken.slot));
 await writeFile(profileFile(broken.slot),'{',{flag:'wx'});
 await assert.rejects(pairWindows(exec,broken),/desktop_profile_invalid/);
 await assert.rejects(pairWindows(async()=> 'unexpected output',a),/desktop_probe_response/);
 for(const [name,values,reason] of [
  ['orphan',{id:'00000000-0000-0000-0000-000000000000'},/desktop_profile_missing/],
  ['changed',{cert:otherConfig.cert},/desktop_profile_certificate/],
  ['url',{url:'wss://unexpected.invalid'},/desktop_profile_endpoint/]
 ]){
  const issuer=bridge.enrollment(name);
  const file=profileFile(issuer.slot);
  await mkdir(join(root,'.coffee-desktop','profiles',issuer.slot));
  const data=JSON.stringify({...config,...values});
  await writeFile(file,data,{flag:'wx'});
  await assert.rejects(pairWindows(exec,issuer),reason);
  assert.ok(await readFile(file,'utf8')===data);
 }
 const legacy=join(root,'.coffee-desktop','device.json');
 await copyFile(profileFile(a.slot),legacy);
 await rm(profileFile(a.slot));
 let chosen='not-legacy';
 assert.equal(await pairWindows(exec,a,value=>{chosen=value;}),id);
 assert.equal(chosen,undefined);
 const alternate=await pairWindows(exec,bridge.enrollment('alternate'));
 assert.notEqual(alternate,id);
 assert.equal(JSON.parse(await readFile(legacy,'utf8')).id,id);
 if(process.argv.includes('--launch')){
  const result=await launchWindows(id,async op=>{
   if(op.kind==='upload'){
    if(process.argv.includes('--stream')||process.argv.includes('--parts'))return {code:255,stderr:'SFTP offline'};
    const destination=execFileSync('wslpath',['-u',op.remote],{encoding:'utf8'}).trim();
    assert.ok(destination.startsWith(root+'/'));
    await copyFile(op.local,destination);
    return {code:0};
   }
   assert.equal(op.kind,'exec');
   if(op.desktopInput&&process.argv.includes('--parts'))return {code:255,stderr:'stdin offline'};
   if(op.command.includes('FromBase64String')&&process.argv.includes('--stream'))throw Error('Unexpected parts fallback');
   return {code:0,stdout:await exec(op.command,op.desktopInput)};
  });
  assert.equal(result,undefined);
  for(let n=0;n<90;n++){
   if((await bridge.handle('a',{action:'list'})).devices[0]?.online)break;
   await new Promise(done=>setTimeout(done,250));
  }
  console.log('stage',await readFile(join(root,'.coffee-desktop','launch-status'),'utf8').catch(()=>'unavailable'));
  assert.equal((await bridge.handle('a',{action:'list'})).devices[0].online,true,'Windows companion did not connect');
  console.log('WINDOWS_START_OK visible interactive companion connected');
  if(process.argv.includes('--fixture')){
   await copyFile('scripts/desktop-test-window.ps1',join(root,'fixture.ps1'));
   await exec(`
$path=Join-Path $env:LOCALAPPDATA 'fixture.ps1'
$name='Coffee test ${id}'
$a=New-ScheduledTaskAction -Execute (Get-Process -Id $PID).Path -Argument ('-NoProfile -NonInteractive -Sta -ExecutionPolicy RemoteSigned -File "'+$path+'" -TestId ${id}')
$p=New-ScheduledTaskPrincipal -UserId ([Security.Principal.WindowsIdentity]::GetCurrent().Name) -LogonType Interactive -RunLevel Limited
Register-ScheduledTask -Action $a -Principal $p -TaskName $name|Out-Null
try{Start-ScheduledTask -TaskName $name;Start-Sleep -Seconds 3}finally{Unregister-ScheduledTask -TaskName $name -Confirm:$false}`);
   const user='a',task='fixture';
   const agent=bridge.openAgent({scope:user,task,engine:'codex',generation:'one',current:async()=>true});
   agent.reportToolsReady(true);
   bridge.select(user,task,{device:id,windows:true,revision:'one',purpose:'testing',launch:async()=>undefined,
    match:async marker=>{assert.equal(await readFile(join(root,'.coffee-desktop',marker),'utf8'),'');return async()=>true;}});
   const reply=desktopRequest(agent,'inspect',{window:'PI Coffee fixture '+id,requestControl:true});
   for(let i=0;i<80&&!bridge.pending(user,task);i++)await new Promise(done=>setTimeout(done,50));
   const ticket=bridge.pending(user,task);
   assert.equal(ticket?.auto?.device,id);
   const grant=await bridge.handle(user,{action:'connect',confirmed:true,conversationId:task,...ticket.auto,access:ticket.access,requestId:ticket.id,purpose:'testing'},async()=>true,undefined,'codex');
   const view=await reply;
   assert.equal(view.status,'observed',view.reason);
   const button=view.controls.find(c=>c.name==='Verify');
   assert.ok(button);
   const result=await desktopRequest(agent,'run',{base:view.view,steps:[{op:'invoke',ref:button.id},{op:'wait',find:{name:'Done',role:button.role},timeoutMs:2500}]});
   assert.equal(result.status,'verified',result.reason);
   const second=await desktopRequest(agent,'inspect',{window:'PI Coffee second '+id});
   assert.ok(second.controls?.some(c=>c.name==='Second'),'second window not observed');
   assert.notEqual(second.view,view.view);
   await bridge.handle(user,{action:'stop',conversationId:task,grant:grant.id});
   assert.equal((await desktopRequest(agent,'inspect',{})).reason,'desktop_stopped');
   console.log('WINDOWS_WINDOW_OK exact selection, verified fixture action, stop');
  }
 }
 console.log('WINDOWS_PAIR_OK concurrent first, interrupted install, restart, 20 alternations, two Hosts, legacy, malformed and revoked profiles');
}finally{
 await bridge.close();await new Promise(done=>setTimeout(done,1300));
 await rm(local,{recursive:true,force:true});
 await rm(root,{recursive:true,force:true,maxRetries:4,retryDelay:500});
}
