$ErrorActionPreference='Stop'
Add-Type @'
using System;
using System.Runtime.InteropServices;
public class IndependentReader {
  [StructLayout(LayoutKind.Sequential)]
  public struct State {
    public uint packet;
    public ushort buttons;
    public byte lt, rt;
    public short lx, ly, rx, ry;
  }
  [DllImport("xinput1_4.dll")] public static extern uint XInputGetState(uint index, out State state);
}
'@
function Read-Pads {
  foreach($i in 0..3){
    $state=New-Object IndependentReader+State
    if([IndependentReader]::XInputGetState($i,[ref]$state) -eq 0){$i}
  }
}
$before=@(Read-Pads)
if($before.Count -gt 2){throw 'Need two free XInput slots'}
$worker=New-Object Diagnostics.Process
$worker.StartInfo.FileName="$PSHOME\powershell.exe"
$worker.StartInfo.Arguments='-NoProfile -NonInteractive -ExecutionPolicy RemoteSigned -File .\gamepad.ps1'
$worker.StartInfo.UseShellExecute=$false
$worker.StartInfo.RedirectStandardInput=$true
$worker.StartInfo.RedirectStandardOutput=$true
try {
  [void]$worker.Start()
  $worker.StandardInput.WriteLine('{"action":"open","count":2}')
  $response=$worker.StandardOutput.ReadLine()
  $opened=$response | ConvertFrom-Json
  $new=@(Read-Pads | Where-Object {$_ -notin $before})
  if($new.Count -ne 2 -or $opened.indices.Count -ne 2 -or (Compare-Object $new $opened.indices)){throw "Dual XInput open failed $response"}
  Write-Output "two XInput slots $new"
  if($env:COFFEE_TEST_SILENCE -eq 'yes'){
    if(!$worker.WaitForExit(3500)){throw 'Orphaned worker after parent silence'}
    Write-Output 'Unresponsive owner released devices'
  } else {
  $other=New-Object Diagnostics.Process
  $other.StartInfo=$worker.StartInfo
  try {
    [void]$other.Start()
    $other.StandardInput.WriteLine('{"action":"open","count":1}')
    if(($other.StandardOutput.ReadLine()|ConvertFrom-Json).error -ne 'gamepad_busy'){throw 'Second task not blocked'}
    Write-Output 'Second task blocked'
  } finally {
    if(!$other.HasExited){$other.Kill()}
    $other.WaitForExit()
  }
  }
} finally {
  if(!$worker.HasExited){$worker.Kill()}
  $worker.WaitForExit()
}
Start-Sleep -Milliseconds 500
if(@(Read-Pads | Where-Object {$_ -notin $before}).Count){throw 'orphaned XInput device'}
Write-Output 'Crash disconnected both devices'
