# Run only in the SSH user's already logged-in desktop, with a visible local stop panel.
param([Parameter(Mandatory)][Guid]$Device,[ValidatePattern('^[a-f0-9]{64}$')][string]$Slot)
$ErrorActionPreference='Stop'
$ProgressPreference='SilentlyContinue'
$root=Split-Path -Parent $PSScriptRoot
$profileDir=$root
if($Slot){$profileDir=Join-Path (Join-Path $root 'profiles') $Slot}
$config=Get-Content -Raw -Encoding UTF8 -LiteralPath (Join-Path $profileDir 'device.json')|ConvertFrom-Json
if($config.id -ne $Device.ToString()){throw 'Device changed'}
$identity=[Security.Principal.WindowsIdentity]::GetCurrent()
. "$PSScriptRoot\session.ps1"
$check=Resolve-CoffeeSession
$session=$check.Id
if($check.Reason){Write-Output $check.Reason;return}
$node=(Get-Command node.exe -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1).Source
if(!$node -or (& $node -p 'parseInt(process.versions.node)') -lt 22){
 $node=Join-Path $root 'node-22.23.2.exe'
 $digest='0d0f5e39f9f3d9587bc19f73eab3c2c9c4903fd02d6dbf9c853dd81b3d95fad4'
 if(!(Test-Path -LiteralPath $node)){
  $download="$node.$([guid]::NewGuid()).tmp"
  try{
   Invoke-WebRequest -UseBasicParsing -TimeoutSec 30 -Uri 'https://nodejs.org/dist/v22.23.2/win-x64/node.exe' -OutFile $download
   if((Get-FileHash -LiteralPath $download).Hash -ne $digest){throw 'Invalid runtime'}
   [IO.File]::Move($download,$node)
  }catch{Write-Output 'desktop_runtime_unavailable';return}
  finally{[IO.File]::Delete($download)}
 }
 if((Get-FileHash -LiteralPath $node).Hash -ne $digest){throw 'Invalid runtime'}
}
[IO.File]::WriteAllText((Join-Path $profileDir 'launch-status'),'starting')
$entry=Join-Path $PSScriptRoot 'device.mjs'
$action=New-ScheduledTaskAction -Execute $node -Argument ('"'+$entry+'" assist '+$Device.ToString()+' '+$Slot) -WorkingDirectory $PSScriptRoot
$principal=New-ScheduledTaskPrincipal -UserId $identity.Name -LogonType Interactive -RunLevel Limited
$settings=New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit (New-TimeSpan -Hours 2)
$name='PI Coffee Desktop '+[guid]::NewGuid()
Register-ScheduledTask -TaskName $name -Action $action -Principal $principal -Settings $settings -Description 'One-time visible PI Coffee Desktop assistance'|Out-Null
try{
 Start-ScheduledTask -TaskName $name
 # Host confirms the actual authenticated socket, never rely on scheduler state.
 for($n=0;$n -lt 120;$n++){
  try{
   $stage=[IO.File]::ReadAllText((Join-Path $profileDir 'launch-status'))
   if($stage -eq 'hotkey_unavailable'){Write-Output 'desktop_busy';return}
   if($stage -in @('connected','disconnected','panel_error')){break}
  }catch{}
  Start-Sleep -Milliseconds 100
 }
 Write-Output 'started'
}finally{Unregister-ScheduledTask -TaskName $name -Confirm:$false}
