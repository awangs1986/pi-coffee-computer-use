# Only the scheduled interactive process starts the worker. The SSH receiver
# authenticates that login and carries bytes; it never interprets GUI actions.
param([ValidatePattern('^[0-9a-f]{32}$')][string]$Launch)
$ErrorActionPreference='Stop'
$ProgressPreference='SilentlyContinue'
$shell=[Diagnostics.Process]::GetCurrentProcess().MainModule.FileName
if ([IO.Path]::GetFileName($shell) -notin @('pwsh.exe','powershell.exe')) { exit 5 }
if ($Launch) {
  . "$PSScriptRoot\session.ps1"
  $login=Get-CoffeeSession
  if ($login.Reason -or !$login.Login -or !$login.Instance) { exit 4 }
  $instance=Get-CoffeeDigest ($login.Login+'/'+$login.Instance)
  $start=New-Object Diagnostics.ProcessStartInfo
  $start.FileName=Join-Path $PSScriptRoot 'node.exe'
  $start.WorkingDirectory=$PSScriptRoot
  $start.UseShellExecute=$false
  $start.CreateNoWindow=$true
  $start.Arguments='"worker.mjs" "\\.\pipe\coffee-r14-'+$Launch+'" "'+$instance+'"'
  foreach ($key in @('NODE_OPTIONS','NODE_PATH','NODE_COMPILE_CACHE')) {
    $start.EnvironmentVariables.Remove($key)
  }
  # The interactive user may have a different PATH from the SSH login.
  $start.EnvironmentVariables['CU_WINDOWS_SHELL']=$shell
  $worker=[Diagnostics.Process]::Start($start)
  try { $worker.WaitForExit(); exit $worker.ExitCode } finally { $worker.Dispose() }
}

. "$PSScriptRoot\session.ps1"
$user=[Security.Principal.WindowsIdentity]::GetCurrent().Name
$first=Resolve-CoffeeSession
if ($first.Reason -or !$first.Login -or !$first.Instance) {
  $reason=if ($first.Reason -match '^desktop_[a-z_]+$') { $first.Reason } else { 'desktop_session_unknown' }
  # No pipe or scheduled task exists yet. A later failure after Start-ScheduledTask
  # cannot make this assertion, even when the session error is identical.
  [Console]::WriteLine('{"id":1,"error":"'+$reason+'","workerStarted":false}')
  exit 4
}
Add-Type -Path "$PSScriptRoot\ssh-pipe.cs"
$nonce=[guid]::NewGuid().ToString('N')
$name='Computer Use '+$nonce
$pipe=[CoffeePipe]::Listen('coffee-r14-'+$nonce)
$registered=$false
try {
  $arguments='-NoLogo -NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy RemoteSigned -File "'+$PSCommandPath+'" -Launch '+$nonce
  $action=New-ScheduledTaskAction -Execute $shell -Argument $arguments -WorkingDirectory $PSScriptRoot
  $principal=New-ScheduledTaskPrincipal -UserId $user -LogonType Interactive -RunLevel Limited
  # Demand start only. Expire the registration even if the receiver is killed.
  $trigger=New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(1)
  $trigger.Enabled=$false
  $trigger.EndBoundary=(Get-Date).AddHours(2).ToString('s')
  $settings=New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit (New-TimeSpan -Hours 2) -DeleteExpiredTaskAfter (New-TimeSpan -Minutes 1)
  Register-ScheduledTask -TaskName $name -Action $action -Trigger $trigger -Principal $principal -Settings $settings | Out-Null
  $registered=$true
  Start-ScheduledTask -TaskName $name
  [CoffeePipe]::Validate($pipe,$first.Id,22000)
  $again=Get-CoffeeSession
  if ($again.Reason -or $again.Instance -cne $first.Instance -or $again.Login -cne $first.Login) {
    [Console]::WriteLine('{"id":1,"error":"desktop_session_changed"}')
    exit 4
  }
  # Removing an on-demand task does not stop a running instance. Dispose of
  # the registration before handing the worker any part of the Host request.
  Unregister-ScheduledTask -TaskName $name -Confirm:$false
  $registered=$false
  [CoffeePipe]::Relay($pipe)
} finally {
  $pipe.Dispose()
  if ($registered) { Unregister-ScheduledTask -TaskName $name -Confirm:$false }
}
