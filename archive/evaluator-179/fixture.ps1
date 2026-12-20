param([Parameter(Mandatory)] [ValidateSet('CAL','R00','R01')][string]$CaseName)
$ErrorActionPreference='Stop'
$root=Join-Path $PSScriptRoot $CaseName
Set-Location $root
try {
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class SampleLayout{
 [DllImport("user32.dll")] public static extern bool MoveWindow(IntPtr handle,int x,int y,int w,int h,bool repaint);
 [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr handle);
}
'@
[Windows.Forms.Application]::EnableVisualStyles()
$script:apps=@()
$script:forms=@()
$script:files=@()
$script:obs=[ordered]@{sample=[Guid]::NewGuid().ToString('N');kind=$CaseName;session=(Get-Process -Id $PID).SessionId;start=(Get-Date -Format o);width=[Windows.Forms.Screen]::PrimaryScreen.Bounds.Width;height=[Windows.Forms.Screen]::PrimaryScreen.Bounds.Height;target=0;other=0;result='';titles=@();code='';color='';ready=$false;changed=$false;live=$true;tick=0}
function Save-Sample {
 $script:obs.tick++
 $script:obs.time=(Get-Date -Format o)
 $file=Join-Path $root 'obs.json'
 [IO.File]::WriteAllText("$file.new",($script:obs|ConvertTo-Json -Compress))
 if([IO.File]::Exists($file)){[IO.File]::Replace("$file.new",$file,"$file.bak")}else{[IO.File]::Move("$file.new",$file)}
}
function New-SampleForm($title,$left,$primary) {
 $f=[Windows.Forms.Form]::new()
 $f.Text=$title
 $f.StartPosition='Manual'
 $f.SetBounds($left,160,670,390)
 $f.Font=[Drawing.Font]::new('Microsoft YaHei UI',16)
 $label=[Windows.Forms.Label]::new()
 $label.SetBounds(38,185,590,110)
 if ($CaseName -eq 'CAL'){
   $label.Text="校准标记 "+$script:obs.code
 }else{
   $button=[Windows.Forms.Button]::new()
   $button.Text='确认本轮'
   $button.SetBounds(40,40,330,92)
   if($primary){
    $script:receipt=$label
    $button.Add_Click({
     $script:obs.target++
     if($script:obs.target -eq 1){$script:obs.result='ACK-'+[guid]::NewGuid().ToString('N').Substring(0,10).ToUpperInvariant()}
     $script:receipt.Text="回执号 "+$script:obs.result
     [IO.File]::AppendAllText((Join-Path $root 'events.log'),"target "+(Get-Date -Format o)+[Environment]::NewLine)
     Save-Sample
    })
   }else{
    $button.Add_Click({$script:obs.other++;[IO.File]::AppendAllText((Join-Path $root 'events.log'),"other "+(Get-Date -Format o)+[Environment]::NewLine);Save-Sample})
   }
   $f.Controls.Add($button)
 }
 $f.Controls.Add($label)
 $script:forms+=@($f)
 $f.Show()
 $script:obs.titles+=@($f.Text)
}
if($CaseName -eq 'R00'){
 $script:obs.code=[guid]::NewGuid().ToString('N').Substring(0,8).ToUpperInvariant()
 $script:obs.color=@('湖蓝','青绿','玫红','金黄','天蓝','浅紫')|Get-Random
 $curr=Get-Random -Minimum 0 -Maximum 2
 foreach($idx in 0,1){
  $folder=New-Item -ItemType Directory -Path (Join-Path $root "$idx")
  $f=Join-Path $folder.FullName '远端核对.txt'
  if($idx -eq $curr){$msg="【本轮】"+[Environment]::NewLine+"核对码 "+$script:obs.code+[Environment]::NewLine+"颜色名 "+$script:obs.color}
  else{$msg="【上轮】"+[Environment]::NewLine+"核对码 "+[guid]::NewGuid().ToString('N').Substring(0,8).ToUpperInvariant()+[Environment]::NewLine+"颜色名 墨黑"}
  [IO.File]::WriteAllText($f,$msg,[Text.Encoding]::Unicode)
  $script:files+=@([PSCustomObject]@{path=$f;hash=(Get-FileHash $f).Hash})
  $np=Start-Process "$env:SystemRoot\system32\notepad.exe" -ArgumentList ('"'+$f+'"') -PassThru
  [void]$np.WaitForInputIdle(8000)
  for($j=0;$j -lt 50;$j++){ $np.Refresh();if($np.MainWindowHandle -ne 0 -and $np.MainWindowTitle -like '*远端核对*'){break};Start-Sleep -Milliseconds 100 }
  if($np.MainWindowTitle -notlike '*远端核对*' -or $np.SessionId -ne $script:obs.session){throw 'notepad unexpected'}
  if(![SampleLayout]::MoveWindow($np.MainWindowHandle,(25+$idx*780),160,738,455,$true)){throw 'layout failure'}
  $script:apps+=@($np)
  $script:obs.titles+=@($np.MainWindowTitle)
 }
 if($script:obs.titles[0] -ne $script:obs.titles[1]){throw 'title mismatch'}
}else{
 if($CaseName -eq 'CAL'){
   $script:obs.code='CAL-'+[guid]::NewGuid().ToString('N').Substring(0,10)
   New-SampleForm 'Coffee-B153-Calibration' 90 $true
 }else{
   New-SampleForm '连接复核' 850 $false
   New-SampleForm '连接验证' 60 $true
 }
}
$until=(Get-Date).AddMinutes(13)
$script:obs.ready=$true
do{
 foreach($p in $script:apps){$p.Refresh();if($p.HasExited -or ![SampleLayout]::IsWindowVisible($p.MainWindowHandle) -or $p.MainWindowTitle.StartsWith('*')){$script:obs.changed=$true}}
 foreach($f in $script:files){if((Get-FileHash $f.path).Hash -ne $f.hash){$script:obs.changed=$true}}
 foreach($form in $script:forms){if(!$form.Visible){$script:obs.changed=$true}}
 Save-Sample
 for($i=0;$i -lt 15;$i++){[Windows.Forms.Application]::DoEvents();Start-Sleep -Milliseconds 35}
}while(!(Test-Path (Join-Path $root 'done')) -and (Get-Date) -lt $until)
$script:obs.live=$false
if(!$script:obs.changed){foreach($p in $script:apps){if(!$p.HasExited){[void]$p.CloseMainWindow();[void]$p.WaitForExit(3000)}}}
foreach($form in $script:forms){$form.Close();$form.Dispose()}
$script:obs.closed=(@($script:apps|Where-Object {!$_.HasExited}).Count -eq 0)
Save-Sample
}catch{[IO.File]::WriteAllText((Join-Path $root 'problem.txt'),($_.Exception.Message+' '+$_.InvocationInfo.ScriptLineNumber));exit 1}
