param([int]$ChildId,[int]$LauncherId,[string]$ImagePath)
$ErrorActionPreference='Stop'
if($ChildId -le 0 -or $LauncherId -le 0){exit 1}
$child=[Diagnostics.Process]::GetProcessById($ChildId)
try {
  # Pin the process object while checking the parent and exact creation time.
  $null=$child.Handle
  $session=[Diagnostics.Process]::GetCurrentProcess().SessionId
  $row=Get-CimInstance Win32_Process -Filter "ProcessId=$ChildId" -Property ParentProcessId
  if($row.ParentProcessId -ne $LauncherId -or $child.SessionId -ne $session -or $child.HasExited -or
      $child.MainModule.FileName -ine $ImagePath){exit 1}
  $stamp=$child.StartTime.ToUniversalTime().Ticks.ToString([Globalization.CultureInfo]::InvariantCulture)
  [PSCustomObject]@{pid=$ChildId;sessionId=$session;createdAt=$stamp}|ConvertTo-Json -Compress
} finally {
  $child.Dispose()
}
