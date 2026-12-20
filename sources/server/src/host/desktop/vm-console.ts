import type {Target} from '../../../packages/desktop-runner/agents.js';
import {validExisting,type ExistingLogin,type ConsolePermit} from '../../../packages/desktop-runner/dedicated.js';
import {listenConsole,type ConsoleServiceOptions} from '../../../packages/desktop-runner/console-service.js';
import {readSessionProbe} from '../../../packages/desktop-runner/session-probe.js';
import {sshPackages} from './ssh-packages.js';

// The runner only reads session metadata. A physical seat in the guest is
// distinct from an RDP client. Neither proves a window is actually readable.
const [,bundle,manifest]=sshPackages.primary;
export const probe=String.raw`& (Get-Process -Id $PID).Path -NoProfile -NonInteractive -ExecutionPolicy RemoteSigned -Command {
$ErrorActionPreference='Stop'
$ProgressPreference='SilentlyContinue'
$app=Join-Path $env:LOCALAPPDATA '.coffee-desktop/assistant-${bundle.slice(0,16)}'
$map=Join-Path $app 'files.json'
if((Get-FileHash -Algorithm SHA256 -LiteralPath $map).Hash -ne '${manifest}'){throw 'manifest'}
$source=Join-Path $app 'session.ps1'
$expected=([IO.File]::ReadAllText($map)|ConvertFrom-Json).'session.ps1'
if((Get-FileHash -Algorithm SHA256 -LiteralPath $source).Hash -ne $expected){throw 'source'}
. $source
Add-Type -TypeDefinition @'
using System.Runtime.InteropServices;
public static class CoffeeConsoleSeat {
 [DllImport("wtsapi32.dll", CharSet=CharSet.Unicode)]
 static extern bool WTSQuerySessionInformationW(System.IntPtr server,int id,int field,out System.IntPtr ptr,out int size);
 [DllImport("wtsapi32.dll")] static extern void WTSFreeMemory(System.IntPtr ptr);
 public static string Client(int id) {
  System.IntPtr p; int n;
  if(!WTSQuerySessionInformationW(System.IntPtr.Zero,id,10,out p,out n))return "";
  try{return n>2 && n<=512 ? Marshal.PtrToStringUni(p) : "";}finally{WTSFreeMemory(p);}
 }
 [DllImport("kernel32.dll")] public static extern uint WTSGetActiveConsoleSessionId();
}
'@
$before=[CoffeeConsoleSeat]::WTSGetActiveConsoleSessionId()
$s=Get-CoffeeSession
$after=[CoffeeConsoleSeat]::WTSGetActiveConsoleSessionId()
if(!$s.Reason){$s.Reason='desktop_session_active'}
$seat=$s.Id -gt 0 -and $s.Id -eq $before -and $before -eq $after
$s | Select-Object Reason,Login,Instance,Connection,Lock,Display,Ownership,@{n='Console';e={$seat}},@{n='Client';e={[CoffeeConsoleSeat]::Client($s.Id)}} | ConvertTo-Json -Compress
}`;

export async function checkVmConsole(target:Target,permit:ConsolePermit,expected:ExistingLogin,signal?:AbortSignal){
 const denied=(reason:string)=>({available:false,reason} as const);
 const valid=async()=>!signal?.aborted&&target.windows&&target.purpose==='testing'&&!target.blocked&&
   target.revision===permit.revision&&await target.valid?.()&&!signal?.aborted&&Date.now()<permit.expiresAt;
 try{
  if(!validExisting(expected)||!target.runner||!await valid())return denied('target_changed');
  const result=await target.runner.run({kind:'exec',environment:'windows',desktopSetup:true,
   desktopTimeoutMs:8000,command:probe,signal});
  if(result.code!==0||result.stdout.length>2048)return denied('desktop_console_probe_failed');
  if(!await valid())return denied('target_changed');
  const snapshot=readSessionProbe(result.stdout);
  if(snapshot.reason!=='desktop_session_active')return denied(snapshot.reason);
  if(JSON.parse(result.stdout).Console!==true||snapshot.login!==expected.login||snapshot.instance!==expected.instance)
    return denied('desktop_console_mismatch');
  return {available:true,reason:'console_present'} as const;
 }catch{return denied('desktop_console_probe_failed');}
}

type VmOptions=Pick<ConsoleServiceOptions,'permit'|'authorize'|'report'|'revoked'> & {
 target:Target;retained:ExistingLogin;journal:string;onProbe?:(reason:string)=>void;
};

// Run in the operator's independent IPC service. Only borrow an already
// active VM console. There is no logon, power-policy change or GUI action.
export async function listenVmConsole(socket:string,options:VmOptions){
 const {target,authorize,report,revoked,journal}=options;
 const permit=Object.freeze({...options.permit});
 const retained=Object.freeze({...options.retained});
 if(!target.windows||target.purpose!=='testing'||target.blocked||target.revision!==permit.revision||
    !target.runner||!target.valid||!validExisting(retained))throw Error('Invalid VM console registration');
 async function borrow(_ticket:unknown,signal:AbortSignal){
  let ended=false;
  let polling:Promise<boolean>|undefined;
  // A heartbeat and a concurrent operation may share an in-flight observation.
  // Never extend the result to a later health request.
  const current=async()=>{
   if(ended||signal.aborted)return false;
   polling??=checkVmConsole(target,permit,retained,signal).then(r=>{
    try{options.onProbe?.(r.reason);}catch{/* Telemetry has no authority. */}
    return r.available;
   }).finally(()=>{polling=undefined;});
   return await polling&&!ended&&!signal.aborted;
  };
  return {...retained,ownership:'borrowed' as const,
   current,
   release:async(action?:'reservation'|'managed')=>{
    if(action!=='reservation')throw Error('Not an owned display');
    ended=true;
   }};
 }
 return listenConsole(socket,{purpose:'testing',permit,retained,authorize,report,revoked,heartbeatMs:15000,
  prepare:borrow,recovery:{file:journal,lookup:borrow}});
}
