# SSH starts this receiver, only the signed-in user's interactive task runs the GUI.
param([Parameter(Mandatory)][Guid]$Device,
      [Parameter(Mandatory)][ValidatePattern('^[a-f0-9]{64}$')][string]$Slot,
      [ValidatePattern('^[a-f0-9]{64}$')][string]$ExpectedInstance,
      [switch]$Probe,[switch]$ProbeDetails)
$ErrorActionPreference='Stop'
$ProgressPreference='SilentlyContinue'
function Reject-CoffeeDesktop([string]$Reason) {
 if($Probe){Write-Output $Reason;exit 0}
 [Console]::Error.WriteLine('coffee:'+ $Reason)
 exit 4
}
$root=Split-Path -Parent $PSScriptRoot
$profileDir=Join-Path (Join-Path $root 'ssh') $Slot
$identity=[Security.Principal.WindowsIdentity]::GetCurrent()
. "$PSScriptRoot\session.ps1"
$check=Resolve-CoffeeSession
$session=$check.Id
if($ProbeDetails){
 if($ExpectedInstance -and $check.Instance -cne $ExpectedInstance){$check=New-CoffeeSessionResult}
 if(!$check.Reason){$check.Reason='desktop_session_active'}
 $check | Select-Object Reason,Login,Instance,Connection,Lock,Display,Ownership | ConvertTo-Json -Compress
 exit 0
}
if($check.Reason){Reject-CoffeeDesktop $check.Reason}
if($ExpectedInstance -and $check.Instance -cne $ExpectedInstance){Reject-CoffeeDesktop 'desktop_session_unknown'}
if($Probe){Write-Output 'desktop_session_active';exit 0}
$pin='0d0f5e39f9f3d9587bc19f73eab3c2c9c4903fd02d6dbf9c853dd81b3d95fad4'
$node=Join-Path $root "assets\$pin.exe"
if(!(Test-Path -LiteralPath $node -PathType Leaf) -or (Get-FileHash -LiteralPath $node).Hash -ne $pin){
 Reject-CoffeeDesktop 'desktop_runtime_unavailable'
}
[void][IO.Directory]::CreateDirectory($profileDir)
$channel=[guid]::NewGuid().ToString('N')
$pipeName='coffee-desktop-'+$channel
$entry=Join-Path $PSScriptRoot 'device.mjs'
Add-Type -Path "$PSScriptRoot\ssh-pipe.cs"
$pipe=[CoffeePipe]::Listen($pipeName)
$name='PI Coffee Desktop '+$channel
$registered=$false
try{
 $action=New-ScheduledTaskAction -Execute $node -Argument ('"'+$entry+'" assist '+$Device.ToString()+' '+$Slot+' '+$channel) -WorkingDirectory $PSScriptRoot
 $principal=New-ScheduledTaskPrincipal -UserId $identity.Name -LogonType Interactive -RunLevel Limited
 $settings=New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit (New-TimeSpan -Hours 2)
 Register-ScheduledTask -TaskName $name -Action $action -Principal $principal -Settings $settings -Description 'One-time visible PI Coffee Desktop assistance'|Out-Null
 $registered=$true
 Start-ScheduledTask -TaskName $name
 [CoffeePipe]::Validate($pipe,$session,22000)
 $verified=Get-CoffeeSession
 if($verified.Reason){Reject-CoffeeDesktop $verified.Reason}
 if(!$verified.Instance -or $verified.Instance -ne $check.Instance -or $verified.Login -cne $check.Login){Reject-CoffeeDesktop 'desktop_session_unknown'}
 [CoffeePipe]::Relay($pipe)
}finally{
 $pipe.Dispose()
 if($registered){Unregister-ScheduledTask -TaskName $name -Confirm:$false}
}
