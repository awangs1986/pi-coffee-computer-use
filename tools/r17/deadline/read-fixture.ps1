# Windows-only passive calibration sample based on scripts/desktop-test-window.ps1.
# No input, other-window access, application launch or control grant.
param([Parameter(Mandatory)][guid]$TestId)
$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Windows.Forms
$proof=Join-Path $PSScriptRoot ("sample-"+$TestId.ToString()+".sha256")
$marker='Coffee-'+[guid]::NewGuid().ToString('N').Substring(0,12)
$hash=[Security.Cryptography.SHA256]::Create()
try {
  $digest=[BitConverter]::ToString($hash.ComputeHash([Text.Encoding]::UTF8.GetBytes($marker))).Replace('-','').ToLowerInvariant()
} finally { $hash.Dispose() }
$window=New-Object Windows.Forms.Form
$window.Text="PI Coffee fixture $TestId"
$window.Width=460
$window.Height=180
$button=New-Object Windows.Forms.Button
$button.Text=$marker
$button.Width=310
$button.Height=48
$window.Controls.Add($button)
$timer=New-Object Windows.Forms.Timer
$timer.Interval=30000
$timer.Add_Tick({$window.Close()})
$window.Add_Shown({
  $timer.Start()
  $stream=[IO.File]::Open($proof,'CreateNew','Write','None')
  try {
    $data=[Text.Encoding]::ASCII.GetBytes($digest)
    $stream.Write($data,0,$data.Length)
    $stream.Flush($true)
  } finally { $stream.Dispose() }
})
try { [Windows.Forms.Application]::Run($window) }
finally { $timer.Dispose(); $window.Dispose() }
