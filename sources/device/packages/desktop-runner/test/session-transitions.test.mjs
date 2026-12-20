import {test} from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {powerShellExecutable} from '../windows.mjs';

const lost='desktop_session_disconnected',locked='desktop_session_locked',waiting='desktop_shell_pending',
 vacant='desktop_login_required',unknown='desktop_session_unknown';
const cases=[
 ['healthy',['',1,'one'],null,'',1],
 ['lock',[locked,1,'one'],null,locked,1],
 ['vacant',[vacant,0,null],null,vacant,1],
 ['unknown',[unknown,0,null],null,unknown,1],
 ['same shell returns',[lost,1,'one'],['',1,'one'],'',2],
 ['still disconnected',[lost,1,'one'],[lost,1,'one'],lost,2],
 ['new session',[lost,1,'one'],['',2,'one'],unknown,2],
 ['new shell',[lost,1,'one'],['',1,'two'],unknown,2],
 ['same session ID and shell but different login',[lost,1,'one'],['',1,'one','other'],unknown,2],
 ['login replaced while waiting for Explorer',[waiting,1,null],['',1,'one','other'],unknown,2],
 ['no login proof on recheck',[lost,1,'one'],['',1,'one',''],unknown,2],
 ['disappeared',[lost,1,'one'],[vacant,0,null],unknown,2],
 ['disconnected without proof',[lost,1,null],['',1,'one'],unknown,2],
 ['locks while waiting',[lost,1,'one'],[locked,1,'one'],locked,2],
 ['shell becomes ready',[waiting,1,null],['',1,'one'],'',2],
 ['still starting',[waiting,1,null],[waiting,1,null],waiting,2],
];
for(const name of ['system','portable']){
 test('same-session recovery decisions with '+name+' PowerShell', {
  skip:process.platform!=='win32'||(name==='portable'&&!process.env.COFFEE_ACCEPTANCE_PWSH),timeout:20000
 },()=>{
  // Mock only the samples and wait. Execute the shipped PowerShell decision
  // function itself. No desktop, RDP, token or session change is involved.
  const script=`
   $ErrorActionPreference='Stop'
   . .\\session.ps1
   function Get-CoffeeSession {
    $snapshot=$script:pair[$script:reads]
    $script:reads++
    if($null -eq $snapshot){throw 'unexpected observation'}
    [pscustomobject]@{Reason=$snapshot[0];Id=$snapshot[1];Instance=$snapshot[2]
      Login=$(if($snapshot.Length -eq 4){$snapshot[3]}elseif($snapshot[1]){'original'})
      Lock=if($snapshot[0] -eq 'desktop_session_locked'){'locked'}else{'unlocked'}}
   }
   function Start-Sleep([int]$Milliseconds){
    if($Milliseconds -ne 750){throw 'wrong recheck delay'}
    $script:waits++
   }
   $pairs=ConvertFrom-Json -InputObject '${JSON.stringify(cases.map(c=>c.slice(1,3)))}'
   $results=foreach($item in $pairs){
    $script:pair=$item
    $script:reads=0
    $script:waits=0
    $answer=Resolve-CoffeeSession
    [pscustomobject]@{reason=$answer.Reason;reads=$script:reads;waits=$script:waits}
   }
   ConvertTo-Json -InputObject $results -Compress`;
  const executable=name==='system'?powerShellExecutable():process.env.COFFEE_ACCEPTANCE_PWSH;
  const result=execFileSync(executable,['-NoProfile','-NonInteractive','-ExecutionPolicy','RemoteSigned',
   '-EncodedCommand',Buffer.from(script,'utf16le').toString('base64')],
   {cwd:import.meta.dirname+'/..',windowsHide:true,encoding:'utf8',timeout:15000});
  const rows=JSON.parse(result);
  assert.equal(rows.length,cases.length);
  for(const [i,[label,,,reason,reads]] of cases.entries())
   assert.deepEqual(rows[i],{reason,reads,waits:reads-1},label);
 });
}
