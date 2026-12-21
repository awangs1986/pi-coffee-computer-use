# Passive two-window sample. The verifier receives only two digests.
param([Parameter(Mandatory)][guid]$TestId)
$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Windows.Forms
$proof=Join-Path $PSScriptRoot ("pair-"+$TestId.ToString()+".sha256")
$hash=[Security.Cryptography.SHA256]::Create()
$digests=@()
$forms=@()
foreach($x in 80,600) {
  $marker='Coffee-'+[guid]::NewGuid().ToString('N').Substring(0,12)
  $digests+=[BitConverter]::ToString($hash.ComputeHash([Text.Encoding]::UTF8.GetBytes($marker))).Replace('-','').ToLowerInvariant()
  $window=New-Object Windows.Forms.Form
  $window.Text="PI Coffee fixture $TestId"
  $window.StartPosition='Manual'
  $window.Left=$x
  $window.Top=100
  $window.Width=450
  $window.Height=170
  $button=New-Object Windows.Forms.Button
  $button.Text=$marker
  $button.Width=310
  $button.Height=48
  $window.Controls.Add($button)
  $forms+=$window
}
$hash.Dispose()
$timer=New-Object Windows.Forms.Timer
$timer.Interval=65000
$timer.Add_Tick({$forms[1].Close(); $forms[0].Close()})
$forms[0].Add_Shown({
  $timer.Start()
  $forms[1].Show()
  $stream=[IO.File]::Open($proof,'CreateNew','Write','None')
  try {
    $data=[Text.Encoding]::ASCII.GetBytes(($digests -join ','))
    $stream.Write($data,0,$data.Length)
    $stream.Flush($true)
  } finally { $stream.Dispose() }
})
try { [Windows.Forms.Application]::Run($forms[0]) }
finally { $timer.Dispose(); foreach($form in $forms){$form.Dispose()} }
