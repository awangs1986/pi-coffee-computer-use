param([string]$DeviceName, [string]$StatePath, [switch]$Automatic)
$ErrorActionPreference='Stop'
[Console]::OutputEncoding=New-Object Text.UTF8Encoding($false)
. "$PSScriptRoot\native.ps1"
$compiler=Get-CoffeeReferences 'System.Windows.Forms'
Add-Type @compiler -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Windows.Forms;
public class StopPanel : Form {
 [DllImport("wtsapi32.dll")] static extern bool WTSRegisterSessionNotification(IntPtr window, int flags);
 [DllImport("wtsapi32.dll")] static extern bool WTSUnRegisterSessionNotification(IntPtr window);
 bool registered;
 public bool Listen(){registered=WTSRegisterSessionNotification(Handle,0);return registered;}
 protected override void OnHandleDestroyed(EventArgs e){
   if(registered){WTSUnRegisterSessionNotification(Handle);registered=false;}
   base.OnHandleDestroyed(e);
 }
 protected override bool ShowWithoutActivation { get {return NoFocus;} }
 public bool NoFocus;
 public string Retirement = "desktop_stopped";
 protected override void WndProc(ref Message msg) {
   // A new session or display must obtain a new grant. Also fence resume
   // when the process slept through a lock or a lease deadline.
   int power=msg.Msg==0x0218?msg.WParam.ToInt32():0;
   if(msg.Msg==0x0312 || msg.Msg==0x02B1 || msg.Msg==0x007E ||
      (msg.Msg==0x0218 && (power==4 || power==7 || power==18))){
     if(msg.Msg==0x02B1){
       int code=msg.WParam.ToInt32();
       Retirement=(code==2 || code==4)?"desktop_session_disconnected":
          code==7?"desktop_session_locked":code==6?"desktop_login_required":"desktop_session_unknown";
     }else if(msg.Msg!=0x0312)Retirement="desktop_input_unavailable";
     Close(); return;
   }
   base.WndProc(ref msg);
 }
}
'@
$win=New-Object StopPanel
$win.NoFocus=[bool]$Automatic
$sessionId=[Diagnostics.Process]::GetCurrentProcess().SessionId
$win.Text="PI Coffee Desktop Runner"
$win.Width=525
$win.Height=294
$win.StartPosition="CenterScreen"
$win.FormBorderStyle='FixedDialog'
$win.MaximizeBox=$false
$label=New-Object Windows.Forms.Label
$label.SetBounds(18,12,480,28)
$label.Text='Share one window with PI Coffee (Codex and Pi):'
$targets=New-Object Windows.Forms.ComboBox
$targets.SetBounds(18,44,470,30)
$targets.DropDownStyle='DropDownList'
$targets.DisplayMember='Title'
$inputAllowed=New-Object Windows.Forms.CheckBox
$inputAllowed.SetBounds(18,79,475,26)
$inputAllowed.Text='Allow actions in this window (unchecked = view only)'
$game=New-Object Windows.Forms.CheckBox
$game.SetBounds(18,104,475,27)
$game.Text='Enable short movements in a compatible game TEST build'
$game.Enabled=$false
$inputAllowed.Add_CheckedChanged({$game.Enabled=$inputAllowed.Checked;if(!$inputAllowed.Checked){$game.Checked=$false}})
$capture=New-Object Windows.Forms.ComboBox
$capture.SetBounds(18,138,470,28)
$capture.DropDownStyle='DropDownList'
[void]$capture.Items.Add('Window only (automatic)')
[void]$capture.Items.Add('Window only (PrintWindow)')
if(Test-Path "$PSScriptRoot\CoffeeGraphics.dll"){
 [void]$capture.Items.Add('Window only (Windows Graphics Capture)')
 [void]$capture.Items.Add('Allow monitor capture for this fullscreen window (DXGI)')
}
$capture.SelectedIndex=0
$start=New-Object Windows.Forms.Button
$start.SetBounds(18,182,183,36)
$start.Text='Start sharing'
$stop=New-Object Windows.Forms.Button
$stop.SetBounds(210,182,274,36)
$stop.Text='Stop sharing (Ctrl+Alt+F9)'
$stop.Add_Click({$win.Close()})
$win.Controls.AddRange(@($label,$targets,$inputAllowed,$game,$capture,$start,$stop))
if($Automatic){
 $win.Text='PI Coffee Desktop - Remote assistance'
 $win.StartPosition='Manual'
 $win.SetDesktopLocation(12,12)
 $win.Height=137
 $targets.Visible=$inputAllowed.Visible=$game.Visible=$capture.Visible=$start.Visible=$false
 $stop.SetBounds(18,48,470,36)
 $label.Text='Connecting to PI Coffee...'
}
$script:selected=$null
$timer=New-Object Windows.Forms.Timer
$timer.Interval=350
$timer.Add_Tick({
 try {
  $why=[CoffeeSession]::Reason($sessionId)
  if(!$why){$why=[CoffeeSession]::Display()}
  if($why){$win.Retirement=$why;$win.Close();return}
  if(![CoffeeWindow]::ActiveDesktop()){$win.Retirement='desktop_input_unavailable';$win.Close();return}
  if($Automatic){
    $label.Text='PI Coffee: '+[IO.File]::ReadAllText($StatePath)
    return
  }
  if($script:selected){
    if((Get-WindowIdentity $script:selected.Handle) -cne $script:selected.Identity){$win.Close();return}
    $value=[IO.File]::ReadAllText($StatePath)
    $label.Text="PI Coffee: $value   |   Stop: Ctrl+Alt+F9"
  }
 }catch{$win.Close()}
})
$win.Add_Shown({
 $why=[CoffeeSession]::Reason($sessionId)
 if(!$why){$why=[CoffeeSession]::Display()}
 if($why){$win.Retirement=$why;$win.Close();return}
 if(![CoffeeWindow]::ActiveDesktop()){$win.Retirement='desktop_input_unavailable';$win.Close();return}
 if(!$win.Listen()){$win.Retirement='desktop_session_unknown';$win.Close();return}
 if(![CoffeeWindow]::RegisterHotKey($win.Handle,1,3,0x78)){
   if($Automatic){[Console]::WriteLine('hotkey_unavailable');$win.Close();return}
   [void][Windows.Forms.MessageBox]::Show('Ctrl+Alt+F9 is already in use. Sharing is disabled.')
   $win.Close();return
 }
 if($Automatic){
   $timer.Start()
   [Console]::WriteLine('ready')
   return
 }
 foreach($proc in Get-Process){
   try {
     if(!$proc.MainWindowTitle -or $proc.Id -eq $PID){continue}
     $handle=$proc.MainWindowHandle
     $identity=Get-WindowIdentity $handle
     [void]$targets.Items.Add([pscustomobject]@{Title=("$($proc.ProcessName): $($proc.MainWindowTitle)");Handle=$handle;Identity=$identity})
   }catch{}
 }
})
$start.Add_Click({
 if(!$targets.SelectedItem){return}
 $script:selected=$targets.SelectedItem
 $targets.Enabled=$false
 $start.Enabled=$false
 $inputAllowed.Enabled=$false
 $capture.Enabled=$false
 $game.Enabled=$false
 $mode=if($inputAllowed.Checked){'control'}else{'view'}
 $choice=@{capture=@('auto','print','wgc','dxgi')[$capture.SelectedIndex];game=($inputAllowed.Checked -and $game.Checked);handle=[string]$script:selected.Handle;identity=$script:selected.Identity;title=$script:selected.Title;access=$mode}
 [Console]::WriteLine((ConvertTo-Json -InputObject $choice -Compress))
 $timer.Start()
})
$win.Add_FormClosing({
 if($Automatic){[Console]::WriteLine('retire '+$win.Retirement)}
 [void][CoffeeWindow]::UnregisterHotKey($win.Handle,1)
 $timer.Stop()
})
[Windows.Forms.Application]::Run($win)
