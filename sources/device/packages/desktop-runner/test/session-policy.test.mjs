import {powerShellExecutable} from '../windows.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {sessionReason} from '../session.mjs';

test('display loss survives the driver boundary',()=>{
 assert.equal(sessionReason('desktop_display_unavailable'),'desktop_display_unavailable');
});
test('Windows session selection distinguishes lack of login, shell restart, lock and disconnected desktop',
 {skip:process.platform!=='win32'},()=>{
 const ps=`
 $ErrorActionPreference='Stop'
 . .\\session.ps1
 $states=@(
  [CoffeeSession]::Classify(0,0,$true,$false,'')
  [CoffeeSession]::Classify(0,0,$false,$false,'')
  [CoffeeSession]::Classify(0,0,$true,$true,'')
  [CoffeeSession]::Classify(1,0,$false,$true,'')
  [CoffeeSession]::Classify(1,1,$false,$true,'')
  [CoffeeSession]::Classify(1,0,$false,$false,'')
  [CoffeeSession]::Classify(1,0,$false,$false,'desktop_session_locked')
  [CoffeeSession]::Classify(1,0,$false,$false,'desktop_session_disconnected')
  [CoffeeSession]::Classify(2,1,$false,$false,'')
  [CoffeeSession]::Classify(0,1,$true,$false,'')
  [CoffeeSession]::Classify(1,1,$false,$false,'')
  [CoffeeSession]::DisplayReason(1,1920,1080)
  [CoffeeSession]::DisplayReason(0,1920,1080)
  [CoffeeSession]::DisplayReason(1,0,1080)
 )
 ConvertTo-Json -InputObject $states -Compress`;
 const data=execFileSync(powerShellExecutable(),['-NoProfile','-NonInteractive','-ExecutionPolicy','RemoteSigned','-EncodedCommand',Buffer.from(ps,'utf16le').toString('base64')],
 {cwd:fileURLToPath(new URL('../',import.meta.url)),encoding:'utf8',timeout:15000});
 const unknown='desktop_session_unknown';
 assert.deepEqual(JSON.parse(data.trim()),['desktop_login_required',unknown,unknown,unknown,unknown,'desktop_shell_pending',
  'desktop_session_locked','desktop_session_disconnected',unknown,unknown,'','','desktop_display_unavailable','desktop_display_unavailable']);
});

test('PowerShell fallback ignores relative executables and supports version-independent WindowsApps and custom PATH',async()=>{
 const {selectPowerShell}=await import('../windows.mjs');
 const env={LOCALAPPDATA:'C:\\Account',SystemRoot:'C:\\Windows',PATH:'.;custom;"D:\\PowerShell 7"'};
 const alias='C:\\Account\\Microsoft\\WindowsApps\\pwsh.exe',portable='D:\\PowerShell 7\\pwsh.exe';
 assert.equal(selectPowerShell(env,file=>file===alias),alias);
 assert.equal(selectPowerShell(env,file=>file===portable),portable);
 assert.throws(()=>selectPowerShell(env,file=>!file.includes(':')),/desktop_powershell_unavailable/);
});

test('PowerShell 7 can compile the session, pipe, driver and stop panel before any GUI access',
 {skip:process.platform!=='win32'||!process.env.COFFEE_ACCEPTANCE_PWSH,timeout:30000},()=>{
 const script=`
 $ErrorActionPreference='Stop'
 . .\\session.ps1
 Add-Type -Path (Resolve-Path .\\ssh-pipe.cs)
 foreach($part in @(@('picker.ps1','$win=New-Object StopPanel'),@('windows.ps1','$target=[IntPtr]$Window'))){
   $source=[IO.File]::ReadAllText((Join-Path $pwd.Path $part[0]))
   $boundary=$source.IndexOf($part[1],[StringComparison]::Ordinal)
   if($boundary -lt 1){throw 'unexpected script structure'}
   $types=$source.Substring(0,$boundary).Replace('$PSScriptRoot',$pwd.Path)
   . ([scriptblock]::Create($types))
 }
 [Console]::WriteLine([CoffeeSession].Name+'/'+[CoffeePipe].Name+'/'+[StopPanel].Name+'/'+[VisualGuard].Name+'/'+[CoffeeAccessible].Name)`;
 const out=execFileSync(process.env.COFFEE_ACCEPTANCE_PWSH,['-NoProfile','-NonInteractive','-ExecutionPolicy','RemoteSigned',
  '-EncodedCommand',Buffer.from(script,'utf16le').toString('base64')],{cwd:import.meta.dirname+'/..',timeout:26000,encoding:'utf8'});
 assert.equal(out.trim(),'CoffeeSession/CoffeePipe/StopPanel/VisualGuard/CoffeeAccessible');
});

function preflight(script) {
 const ps=`
 $ErrorActionPreference='Stop'
 . .\\session.ps1
 function Get-CimInstance { throw 'unexpected live OS query in fixture' }
 function Start-Sleep([int]$Milliseconds) {
   if($Milliseconds -ne 750){throw 'unexpected delay'}
   $script:waits++
 }
 function Get-CoffeeDisplayReason([int]$id) {
   if($id -ne 2 -or $connection -ne 0 -or $flag -ne 1 -or $selection){throw 'unexpected display probe'}
   $displayReason
 }
 function Get-CoffeeWindowsSample {
   if($selection -eq 'desktop_session_unknown'){return [pscustomobject]@{Reason=$selection}}
   [pscustomobject]@{Sid='private-account';Id=2;Shell=$shell;Reason=$selection
     State=[CoffeeSession+State]@{Level=1;Session=2;Connection=$connection;Flags=$flag;LogonTime=$time}
   }
 }
 $shell=[pscustomobject]@{ProcessId=42;CreationDate=[datetime]'2026-01-02'}
 $selection=''
 $time=133900000000000001L
 ${script}
 ConvertTo-Json -InputObject $results -Compress`;
 const data=execFileSync(powerShellExecutable(),['-NoProfile','-NonInteractive','-ExecutionPolicy','RemoteSigned',
   '-EncodedCommand',Buffer.from(ps,'utf16le').toString('base64')],
   {cwd:import.meta.dirname+'/..',windowsHide:true,encoding:'utf8',timeout:15000});
 assert.doesNotMatch(data,/private-account|2026-01-02|13390000000000000/);
 return JSON.parse(data);
}

test('disconnected Explorer retains the independent WTS lock state and only an unlocked session may recheck',
 {skip:process.platform!=='win32'},()=>{
 const rows=preflight(`
 $connection=4
 $results=foreach($flag in 1,0,-1) {
   $script:waits=0
   $answer=Resolve-CoffeeSession
   [pscustomobject]@{sample=$answer; waits=$script:waits}
 }`);
 assert.deepEqual(rows.map(({sample,waits})=>[sample.Reason,sample.Connection,sample.Lock,sample.Ownership,waits]),[
   ['desktop_session_disconnected','disconnected','unlocked','matched',1],
   ['desktop_session_disconnected','disconnected','locked','matched',0],
   ['desktop_session_disconnected','disconnected','unknown','matched',0],
 ]);
 for(const row of rows)assert.match(row.sample.Instance,/^[a-f0-9]{64}$/);
});

test('preflight separates login, Explorer and display evidence without querying a blocked desktop',
 {skip:process.platform!=='win32'},()=>{
 const rows=preflight(`
 $connection=0
 $flag=1
 $results=@(
   $displayReason=''
   Get-CoffeeSession
   $displayReason='desktop_display_unavailable'
   Get-CoffeeSession
   $displayReason=$null
   $time=133900000000000002L
   Get-CoffeeSession
   $flag=0
   Get-CoffeeSession
   $flag=1
   $selection='desktop_shell_pending'
   $shell=$null
   Get-CoffeeSession
   $selection='desktop_session_unknown'
   Get-CoffeeSession
 )`);
 assert.deepEqual(rows.map(s=>[s.Reason,s.Ownership,s.Connection,s.Lock,s.Display]),[
   ['','matched','active','unlocked','available'],
   ['desktop_display_unavailable','matched','active','unlocked','unavailable'],
   ['','matched','active','unlocked','unknown'],
   ['desktop_session_locked','matched','active','locked','unknown'],
   ['desktop_shell_pending','matched','active','unlocked','unknown'],
   ['desktop_session_unknown','unknown','unknown','unknown','unknown'],
 ]);
 assert.match(rows[0].Login,/^[a-f0-9]{64}$/);
 assert.equal(rows[0].Login,rows[1].Login);
 assert.notEqual(rows[0].Login,rows[2].Login);
 assert.equal(rows[0].Instance,rows[2].Instance);
 assert.equal(rows[2].Login,rows[4].Login);
 assert.equal(rows[4].Instance,null);
 assert.equal(rows[5].Login,null);
});

test('SSH probe keeps legacy reasons and exports only opted-in session facts before worker startup',
 {skip:process.platform!=='win32'}, async t=>{
 const {mkdtemp,copyFile,writeFile,rm}=await import('node:fs/promises');
 const {tmpdir}=await import('node:os');
 const {join}=await import('node:path');
 const dir=await mkdtemp(join(tmpdir(),'coffee-preflight-'));
 t.after(()=>rm(dir,{recursive:true,force:true}));
 await copyFile(new URL('../ssh-start.ps1',import.meta.url),join(dir,'ssh-start.ps1'));
 await writeFile(join(dir,'session.ps1'),`
 function Resolve-CoffeeSession {
   [pscustomobject]@{Reason=$env:SAMPLE;Login='a'*64;Instance='b'*64;Connection='disconnected'
     Lock='locked';Display='unknown';Ownership='matched';Id=2;Secret='private-account'}
 }`);
 const ps=`
 $ErrorActionPreference='Stop'
 $argsForProbe=@{Device=[Guid]::NewGuid();Slot='c'*64;Probe=$true}
 $env:SAMPLE='desktop_session_disconnected'
 & .\\ssh-start.ps1 @argsForProbe
 & .\\ssh-start.ps1 @argsForProbe -ProbeDetails`;
 const output=execFileSync(powerShellExecutable(),['-NoProfile','-NonInteractive','-ExecutionPolicy','RemoteSigned',
   '-EncodedCommand',Buffer.from(ps,'utf16le').toString('base64')],{cwd:dir,windowsHide:true,encoding:'utf8',timeout:15000});
 const [legacy,details]=output.trim().split(/\r?\n/);
 assert.equal(legacy,'desktop_session_disconnected');
 assert.deepEqual(JSON.parse(details),{Reason:legacy,Login:'a'.repeat(64),Instance:'b'.repeat(64),
   Connection:'disconnected',Lock:'locked',Display:'unknown',Ownership:'matched'});
});
