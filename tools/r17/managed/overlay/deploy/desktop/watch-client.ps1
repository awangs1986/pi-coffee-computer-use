# Run only on the operator's enrolled Windows workstation. Stdout is a
# dedicated transport to the independent observer. No screen or input access.
param(
 [Parameter(Mandatory=$true)][ValidatePattern('^[0-9a-f]{32}$')][string]$Job,
 [Parameter(Mandatory=$true)][int]$ClientProcessId,
 [Parameter(Mandatory=$true)][ipaddress]$Server
)
$ErrorActionPreference='Stop'
$ProgressPreference='SilentlyContinue'
$client=Get-Process -Id $ClientProcessId -ErrorAction Stop
if($client.Path -ine (Join-Path $env:SystemRoot 'System32\mstsc.exe') -or
   $client.SessionId -ne [Diagnostics.Process]::GetCurrentProcess().SessionId){throw 'Unregistered client'}
# Retain an OS process handle while the client is running. PID reuse and
# a missing exit code must never be interpreted as a clean close.
$handle=$client.Handle
if($handle -eq [IntPtr]::Zero){throw 'Client handle unavailable'}
$started=$client.StartTime.ToUniversalTime()
$seq=0
$closed=$false
while($true){
 try {
  $all=@(Get-NetTCPConnection -RemoteAddress $Server.IPAddressToString -RemotePort 3389 -State Established -ErrorAction Stop)
 } catch {
  if($_.FullyQualifiedErrorId -notlike 'CmdletizationQuery_NotFound*'){throw}
  $all=@()
 }
 $client.Refresh()
 if(!$client.HasExited){
  if($closed -or $client.StartTime.ToUniversalTime() -ne $started -or $all.Count -gt 1){throw 'Inventory changed'}
  if($all.Count -ne 1){
   if(!$seq){throw 'Missing initial connection'}
   Start-Sleep -Milliseconds 200
   continue
  }
  if($all[0].OwningProcess -ne $ClientProcessId){throw 'Unexpected client'}
  $state='connected'
 }else{
  if(!$seq -or $all.Count -ne 0 -or $client.ExitCode -ne 0){throw 'Exit unconfirmed'}
  $closed=$true
  $state='closed'
 }
 $seq++
 [Console]::WriteLine((@{seq=$seq;state=$state;at=[DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds();job=$Job;client=$env:COMPUTERNAME}|ConvertTo-Json -Compress))
 [Console]::Out.Flush()
 Start-Sleep -Milliseconds 900
}
