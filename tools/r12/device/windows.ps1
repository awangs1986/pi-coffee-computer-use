param([Int64]$Window,[ValidateSet('auto','print','wgc','dxgi')][string]$CaptureMode='auto',[switch]$Game,[switch]$Gestures)
$ErrorActionPreference='Stop'
$ProgressPreference='SilentlyContinue'
[Console]::InputEncoding=New-Object Text.UTF8Encoding($false)
[Console]::OutputEncoding=New-Object Text.UTF8Encoding($false)
. "$PSScriptRoot\native.ps1"
$compiler=Get-CoffeeReferences @('System.Drawing','System.Windows.Forms')
Add-Type @compiler -TypeDefinition ([IO.File]::ReadAllText("$PSScriptRoot\VisualGuard.cs"))
if($Gestures){
  Add-Type -TypeDefinition ([IO.File]::ReadAllText("$PSScriptRoot\PointerGesture.cs"))
  . "$PSScriptRoot\keyboard.ps1"
}
Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes,WindowsBase
# Some .NET Framework WinForms controls expose only a generic UIA Pane.
# Read the native child control's accessibility role, never guess by caption.
Add-Type -AssemblyName Accessibility
$compiler=Get-CoffeeReferences @('Accessibility','System.Windows.Forms')
Add-Type @compiler -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Windows.Forms;
using Accessibility;
public sealed class CoffeeAccessible {
  [DllImport("user32.dll")] public static extern bool IsWindow(IntPtr hwnd);
  [DllImport("oleacc.dll")] private static extern int AccessibleObjectFromWindow(IntPtr hwnd,uint objectId,ref Guid iid,[MarshalAs(UnmanagedType.Interface)] out object acc);
  [DllImport("user32.dll")] private static extern IntPtr GetAncestor(IntPtr hwnd,uint flag);
  [DllImport("user32.dll")] private static extern uint GetWindowThreadProcessId(IntPtr hwnd,out int pid);
  [DllImport("user32.dll")] private static extern bool IsWindowVisible(IntPtr hwnd);
  [DllImport("user32.dll")] private static extern bool IsWindowEnabled(IntPtr hwnd);
  [DllImport("user32.dll",EntryPoint="GetWindowLongW")] private static extern int Style(IntPtr hwnd,int index);
  [DllImport("user32.dll",CharSet=CharSet.Unicode)] private static extern int GetClassName(IntPtr hwnd,System.Text.StringBuilder text,int size);
  [DllImport("user32.dll")] private static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] private static extern bool GetGUIThreadInfo(uint thread,ref GuiInfo info);
  [StructLayout(LayoutKind.Sequential)] private struct GuiInfo {
    public uint size,flags;
    public IntPtr active,focus,capture,menu,move,caret;
    public int left,top,right,bottom;
  }
  public static string FocusStamp(IntPtr foreground){
    int pid;
    uint thread=GetWindowThreadProcessId(foreground,out pid);
    var info=new GuiInfo{size=(uint)Marshal.SizeOf(typeof(GuiInfo))};
    if(thread==0||pid<=0||!GetGUIThreadInfo(thread,ref info)||info.active!=foreground||
       info.focus==IntPtr.Zero||GetAncestor(info.focus,2)!=foreground||GetForegroundWindow()!=foreground)return null;
    return pid+"/"+thread+"/"+info.focus;
  }
  public AccessibleRole Role;
  public bool Checked;
  public bool Writable;
  public string Title, Text;
  static bool Owned(IntPtr root,IntPtr hwnd){
    int a,b;
    return hwnd!=IntPtr.Zero && hwnd!=root && GetAncestor(hwnd,2)==root && IsWindowVisible(hwnd) &&
      GetWindowThreadProcessId(root,out a)!=0 && GetWindowThreadProcessId(hwnd,out b)!=0 && a==b;
  }
  // Inspect the real child HWND. AX/UIA names and app-supplied class
  // properties alone cannot opt an arbitrary provider into this path.
  public static string ParameterClass(IntPtr root,IntPtr hwnd){
    if(!Owned(root,hwnd)||!IsWindowEnabled(hwnd))return null;
    var name=new System.Text.StringBuilder(256);
    int length=GetClassName(hwnd,name,name.Capacity);
    if(length<=0||length>=255)return null;
    string type=name.ToString().ToUpperInvariant();
    if(System.Text.RegularExpressions.Regex.IsMatch(type,@"^WINDOWSFORMS[0-9]+\."))
      type=type.Split('.')[1];
    int style=Style(hwnd,-16);
    if(style==0)return null;
    if(type=="EDIT"&&(style&(0x4|0x20|0x800))==0)return "edit"; // no multiline/password/read-only
    return type=="MSCTLS_TRACKBAR32"?"range":null;
  }
  public static CoffeeAccessible Query(IntPtr root,IntPtr hwnd,string caption,string action,object desired){
    return Query(root,hwnd,caption,action,desired,null,IntPtr.Zero,null);
  }
  public static CoffeeAccessible Query(IntPtr root,IntPtr hwnd,string caption,string action,object desired,
      string expected,IntPtr foreground,string focus){
    object value=null;
    try{
      if(!Owned(root,hwnd))return null;
      var iid=typeof(IAccessible).GUID;
      if(AccessibleObjectFromWindow(hwnd,0xfffffffc,ref iid,out value)!=0 || value==null)return null;
      var a=(IAccessible)value;
      var state=(AccessibleStates)Convert.ToInt32(a.get_accState(0));
      var role=(AccessibleRole)Convert.ToInt32(a.get_accRole(0));
      if((state&(AccessibleStates.Protected|AccessibleStates.Offscreen|AccessibleStates.Invisible|AccessibleStates.Unavailable|AccessibleStates.Mixed))!=0)return null;
      var info=new CoffeeAccessible{Role=role,Checked=(state&AccessibleStates.Checked)!=0};
      if(action=="text"||action=="edit"){
        // UIA can expose edit contents as a Pane name on older WinForms.
        // Require independent style and protected-state checks before reading.
        int style=Style(hwnd,-16);
        if(role!=AccessibleRole.Text||style==0||(style&0x20)!=0)return null;
        info.Title=a.get_accName(0)??"";
        info.Writable=(state&AccessibleStates.ReadOnly)==0&&(style&0x800)==0;
        if(action=="text"){
          info.Text=a.get_accValue(0)??"";
        }else{
          if(!info.Writable||info.Title!=caption||!(desired is string)||!Owned(root,hwnd)||!IsWindowEnabled(hwnd))return null;
          if(expected!=null&&(ParameterClass(root,hwnd)!="edit"||a.get_accValue(0)!=expected||
             foreground==root||String.IsNullOrEmpty(focus)||FocusStamp(foreground)!=focus))return null;
          a.set_accValue(0,(string)desired);
        }
        return info;
      }
      if(a.get_accName(0)!=caption)return null;
      if(action=="read")return info;
      if(!Owned(root,hwnd)||!IsWindowEnabled(hwnd))return null;
      if(action=="set" && role==AccessibleRole.CheckButton && desired is bool) {
        if(info.Checked!=(bool)desired)a.accDoDefaultAction(0);
      }else if(action=="invoke" && role==AccessibleRole.PushButton)a.accDoDefaultAction(0);
      else return null;
      return info;
    }finally{if(value!=null && Marshal.IsComObject(value))Marshal.ReleaseComObject(value);}
  }
}
'@
$target=[IntPtr]$Window
$identity=Get-WindowIdentity $target
$first=[Windows.Automation.AutomationElement]::FromHandle($target)
function Confirm-Target([switch]$ReadControls) {
  if ((Get-WindowIdentity $target -ReadControls:$ReadControls) -cne $identity -or [CoffeeWindow]::IsIconic($target) -or ![CoffeeWindow]::IsWindowEnabled($target)) {throw 'Target no longer available'}
  if (![Windows.Automation.Automation]::Compare($first,[Windows.Automation.AutomationElement]::FromHandle($target))) {throw 'Target replaced'}
}
function Get-Pattern($Element,$Kind) {
  $p=$null
  if($Element.TryGetCurrentPattern($Kind,[ref]$p)) {return $p}
}
function Get-Activity {
  $idle=[CoffeeWindow]::Idle()
  if(!$idle){return}
  $front=[CoffeeWindow]::GetForegroundWindow()
  @{lastInput=$idle[0];idleMs=$idle[1];foreground=[string]$front;focus=[CoffeeAccessible]::FocusStamp($front)}
}
function Get-Parameter($Element,$Field) {
  $live=$Element.Current
  if(!$live.IsEnabled -or $live.IsPassword -or $live.IsOffscreen -or !$live.NativeWindowHandle){return}
  $handle=[IntPtr]$live.NativeWindowHandle
  $kind=[CoffeeAccessible]::ParameterClass($target,$handle)
  if($kind -eq 'edit'){
    if(!$Field){$Field=[CoffeeAccessible]::Query($target,$handle,'','text',$null)}
    if(!$Field.Writable -or !$Field.Title -or $Field.Text -cnotmatch '^(0|-?[1-9][0-9]{0,8})\z'){return}
    $pattern=Get-Pattern $Element ([Windows.Automation.ValuePattern]::Pattern)
    if($pattern -and ($pattern.Current.IsReadOnly -or $pattern.Current.Value -cne $Field.Text)){return}
    $mode=if($pattern){'value'}else{'accessible'}
    return @{kind=$mode;role='edit';name=$Field.Title;value=$Field.Text;pattern=$pattern;handle=$handle}
  }
  if($kind -eq 'range' -and $live.Name){
    $pattern=Get-Pattern $Element ([Windows.Automation.RangeValuePattern]::Pattern)
    if(!$pattern -or $pattern.Current.IsReadOnly){return}
    $value=$pattern.Current.Value.ToString([Globalization.CultureInfo]::InvariantCulture)
    if($value -cnotmatch '^(0|-?[1-9][0-9]{0,8})\z'){return}
    return @{kind='range';role='slider';name=$live.Name;value=$value;pattern=$pattern;handle=$handle}
  }
}
function Get-State($Parameters) {
  $script:elements=@{}
  $script:legacy=@{}
  $nodes=New-Object Collections.ArrayList
  # Expose the root's real UIA WindowPattern independently of localized
  # title-bar controls. No caption lookup, process termination or key input.
  if($Gestures -and (Get-Pattern $first ([Windows.Automation.WindowPattern]::Pattern))){
    [void]$nodes.Add(@{id='systemClose';role='button';name='Close window';enabled=$true;actions=@('invoke');systemClose=$true})
  }
  $stack=New-Object Collections.Stack
  $tree=[Windows.Automation.TreeWalker]::ControlViewWalker
  $stack.Push($first)
  $count=0
  while($stack.Count -and $count -lt 256 -and $nodes.Count -lt 96){
    $element=$stack.Pop()
    $count++
    $live=$element.Current
    if($live.IsPassword){continue}
    $field=$null
    if($live.ClassName -match '^(WindowsForms[0-9]+\.)?EDIT(\.|$)'){
      $field=try{[CoffeeAccessible]::Query($target,[IntPtr]$live.NativeWindowHandle,'','text',$null)}catch{$null}
      if(!$field){continue}
    }
    $sibling=$tree.GetFirstChild($element)
    while($null -ne $sibling -and $stack.Count -lt 256){
      $stack.Push($sibling)
      $sibling=$tree.GetNextSibling($sibling)
    }
    if($live.IsOffscreen){continue}
    $name=if($field){$field.Title}else{$live.Name}
    $role=if($field){'edit'}else{$live.ControlType.ProgrammaticName.Replace('ControlType.','').ToLowerInvariant()}
    $id=($element.GetRuntimeId() -join '.')
    if(!$id -or $id.Length -gt 128 -or $name.Length -gt 128 -or (!$name -and $role -notin @('edit','list','document','pane','tree','datagrid'))){continue}
    if($Parameters -and $live.NativeWindowHandle){
      $param=try{Get-Parameter $element $field}catch{$null}
      if($param -and $param.name.Length -le 128){
        $script:elements[$id]=$element
        [void]$nodes.Add(@{id=$id;role=$param.role;name=$param.name;enabled=$true;value=$param.value;actions=@('set');parameter=$param.kind})
        continue
      }
    }
    if($field){
      $node=@{id=$id;role='edit';name=$name;value=$field.Text;enabled=$live.IsEnabled;actions=@()}
      if($field.Text.Length -gt 512){$node.value=$field.Text.Substring(0,512);$node.valueTruncated=$true}
      if($field.Writable){$node.actions=@('set')}
      $script:legacy[$id]=[IntPtr]$live.NativeWindowHandle
      $script:elements[$id]=$element
      [void]$nodes.Add($node)
      continue
    }
    $actions=@()
    $value=$name
    $toggle=Get-Pattern $element ([Windows.Automation.TogglePattern]::Pattern)
    $writer=Get-Pattern $element ([Windows.Automation.ValuePattern]::Pattern)
    if ($toggle -and $toggle.Current.ToggleState -ne 'Indeterminate'){
      $value=$toggle.Current.ToggleState -eq 'On'
      $actions+='set'
    } elseif($writer) {
      $value=$writer.Current.Value
      if(!$writer.Current.IsReadOnly -and $role -eq 'edit'){$actions+='set'}
    }
    if(Get-Pattern $element ([Windows.Automation.InvokePattern]::Pattern)){$actions+='invoke'}
    $selection=Get-Pattern $element ([Windows.Automation.SelectionItemPattern]::Pattern)
    if($selection){$actions+='select'}
    $expand=Get-Pattern $element ([Windows.Automation.ExpandCollapsePattern]::Pattern)
    $scroll=Get-Pattern $element ([Windows.Automation.ScrollPattern]::Pattern)
    $clipped=$value -is [string] -and $value.Length -gt 512
    if($clipped){$value=$value.Substring(0,512)}
    $script:elements[$id]=$element
    $node=@{id=$id;role=$role;name=$name;value=$value;enabled=$live.IsEnabled;actions=$actions}
    if($clipped){$node.valueTruncated=$true}
    if($selection){$node.selected=$selection.Current.IsSelected}
    if($expand -and $expand.Current.ExpandCollapseState -in @('Collapsed','Expanded')){
      $node.actions+='expand'
      $node.expanded=$expand.Current.ExpandCollapseState -eq 'Expanded'
    }
    if($scroll -and ($scroll.Current.VerticallyScrollable -or $scroll.Current.HorizontallyScrollable)){
      $node.actions+='scroll'
      $node.horizontal=$scroll.Current.HorizontalScrollPercent
      $node.vertical=$scroll.Current.VerticalScrollPercent
    }
    if($role -eq 'pane' -and !$node.actions.Count -and $live.FrameworkId -eq 'WinForm' -and $live.NativeWindowHandle){
      $handle=[IntPtr]$live.NativeWindowHandle
      $info=try{[CoffeeAccessible]::Query($target,$handle,$name,'read',$false)}catch{$null}
      if($info){
        switch($info.Role.ToString()){
          'StaticText' {$node.role='text'}
          'CheckButton' {$node.role='checkbox';$node.actions=@('set');$node.value=$info.Checked;$script:legacy[$id]=$handle}
          'PushButton' {$node.role='button';$node.actions=@('invoke');$script:legacy[$id]=$handle}
        }
      }
    }
    [void]$nodes.Add($node)
  }
  Confirm-Target
  @{controls=$nodes.ToArray();truncated=($stack.Count -gt 0)}
}

function Resolve-Control($Req) {
  $el=$script:elements[[string]$Req.ref]
  if(!$el -or $el.Current.IsPassword -or !$el.Current.IsEnabled -or $el.Current.IsOffscreen) {throw 'Stale control'}
  $ancestor=$el
  $walk=[Windows.Automation.TreeWalker]::ControlViewWalker
  for($i=0;$i -lt 64 -and $null -ne $ancestor;$i++){
    if([Windows.Automation.Automation]::Compare($ancestor,$first)){break}
    $ancestor=$walk.GetParent($ancestor)
  }
  if(!$ancestor -or $i -ge 64){throw 'Not in this window'}
  Confirm-Target
  return $el
}
function Invoke-Control($Req) {
  if($Req.ref -ceq 'systemClose'){
    if(!$Gestures -or $Req.op -cne 'invoke' -or $Req.name -cne 'Close window'){throw 'Unsupported operation'}
    $pattern=Get-Pattern $first ([Windows.Automation.WindowPattern]::Pattern)
    if(!$pattern){throw 'Stale control'}
    Confirm-Target
    try{$pattern.Close()}catch{if([CoffeeAccessible]::IsWindow($target)){throw}}
    for($i=0;$i -lt 30 -and [CoffeeAccessible]::IsWindow($target);$i++){Start-Sleep -Milliseconds 40}
    # A disabled parent behind a confirmation dialog is still an open window.
    $reason=[CoffeeSession]::Reason([Diagnostics.Process]::GetCurrentProcess().SessionId)
    if($reason){throw $reason}
    if(![CoffeeWindow]::ActiveDesktop()){throw 'desktop_input_unavailable'}
    return @{windowClosed=(![CoffeeAccessible]::IsWindow($target))}
  }
  $el=Resolve-Control $Req
  $handle=$script:legacy[[string]$Req.ref]
  if($handle){
    $action=if($Req.op -eq 'set' -and $Req.value -is [string]){'edit'}else{$Req.op}
    if([IntPtr]$el.Current.NativeWindowHandle -ne $handle -or ![CoffeeAccessible]::Query($target,$handle,$Req.name,$action,$Req.value)){throw 'Changed legacy control'}
    return @{}
  }
  if($el.Current.Name -cne $Req.name) {throw 'Stale control'}
  switch($Req.op){
    'invoke' { $el.GetCurrentPattern([Windows.Automation.InvokePattern]::Pattern).Invoke() }
    'select' { $el.GetCurrentPattern([Windows.Automation.SelectionItemPattern]::Pattern).Select() }
    'expand' {
      $pattern=$el.GetCurrentPattern([Windows.Automation.ExpandCollapsePattern]::Pattern)
      if($Req.value -isnot [bool]){throw 'Invalid expand value'}
      if($Req.value){$pattern.Expand()}else{$pattern.Collapse()}
    }
    'scroll' {
      $pattern=$el.GetCurrentPattern([Windows.Automation.ScrollPattern]::Pattern)
      switch($Req.value){
        'up'    {$pattern.Scroll('NoAmount','LargeDecrement')}
        'down'  {$pattern.Scroll('NoAmount','LargeIncrement')}
        'left'  {$pattern.Scroll('LargeDecrement','NoAmount')}
        'right' {$pattern.Scroll('LargeIncrement','NoAmount')}
        default {throw 'Invalid direction'}
      }
    }
    'set' {
      if($Req.value -is [bool]){
        $toggle=$el.GetCurrentPattern([Windows.Automation.TogglePattern]::Pattern)
        if($toggle.Current.ToggleState -eq 'Indeterminate'){throw 'Unknown toggle state'}
        if(($toggle.Current.ToggleState -eq 'On') -ne $Req.value){$toggle.Toggle()}
      } else {
        if($el.Current.ControlType -ne [Windows.Automation.ControlType]::Edit){throw 'Not an editable field'}
        $el.GetCurrentPattern([Windows.Automation.ValuePattern]::Pattern).SetValue([string]$Req.value)
      }
    }
    default {throw 'Unsupported operation'}
  }
  @{}
}
function Invoke-Parameter($Req) {
  try {
    $el=Resolve-Control $Req
    if(($el.GetRuntimeId() -join '.') -cne $Req.ref -or $Req.value -isnot [string] -or
       $Req.value -cnotmatch '^(0|-?[1-9][0-9]{0,8})\z'){throw 'Invalid parameter'}
    $p=Get-Parameter $el $null
    if(!$p -or $p.kind -cne $Req.pattern -or $p.name -cne $Req.name -or
       $p.value -cne $Req.previous -or $p.value -ceq $Req.value){throw 'Stale parameter'}
    if($p.kind -eq 'range' -and !([double]$Req.value -ge $p.pattern.Current.Minimum -and
       [double]$Req.value -le $p.pattern.Current.Maximum)){return @{error='not_actionable';notSent=$true}}
    Confirm-Target
    $activity=Get-Activity
    if(!$activity.focus -or $activity.focus -cne $Req.focus -or $activity.foreground -cne $Req.foreground -or
       $activity.foreground -ceq [string]$target -or [VisualGuard]::Layout($target) -cne $Req.layout){
      return @{error='control_lost';notSent=$true}
    }
  } catch {
    if($_.Exception.Message -like 'desktop_*'){throw}
    return @{error='stale_ref';notSent=$true}
  }
  # From here on, a failure can mean the application already changed.
  # Never fall back to an AX action, a key or a pointer click.
  switch($p.kind){
    'range' {$p.pattern.SetValue([double]$Req.value)}
    'value' {$p.pattern.SetValue([string]$Req.value)}
    'accessible' {
      if(![CoffeeAccessible]::Query($target,$p.handle,$p.name,'edit',$Req.value,$p.value,[IntPtr]([long]$Req.foreground),$Req.focus)){
        throw 'Parameter unavailable'
      }
    }
    default {throw 'Unknown parameter'}
  }
  Confirm-Target
  $after=Get-Activity
  if($after.foreground -cne $Req.foreground -or $after.focus -cne $Req.focus){throw 'Focus changed'}
  @{}
}
if($Game){Add-Type -TypeDefinition ([IO.File]::ReadAllText("$PSScriptRoot\GamePort.cs"))}
function Read-Game {
  if(!$Game){throw 'Game unavailable'}
  $v=[CoffeeGamePort]::Read($target)
  if(!$v){return @{game=$null}}
  return @{game=@{epoch=$v[0];seq=$v[1];scene=$v[2];x=$v[3];y=$v[4];yaw=$v[5];released=$v[6]}}
}
function Invoke-Game($Req) {
  if(!$Game){throw 'Game unavailable'}
  if(![CoffeeGamePort]::Send($target,$Req.epoch,$Req.seq,$Req.scene,[string]$Req.key,$Req.durationMs)){throw 'Game refused'}
  return @{}
}
$script:sample=0
$script:displayCooldown=$null
$script:graphics=$false
function Read-ClientImage($Source,$Bounds,[int]$PrintFlags=2){
  $r=$Bounds
  if($Source -eq 'print'){
    $bmp=New-Object Drawing.Bitmap($r.Width,$r.Height)
    try{
      $g=[Drawing.Graphics]::FromImage($bmp)
      $dc=$g.GetHdc()
      try{if(![CoffeeWindow]::PrintWindow($target,$dc,$PrintFlags)){throw 'Capture unavailable'}}
      finally{$g.ReleaseHdc($dc);$g.Dispose()}
      return $bmp
    } catch {$bmp.Dispose();throw}
  }
  if(!$script:graphics){
    Add-Type -AssemblyName System.Runtime.WindowsRuntime
    [void][Reflection.Assembly]::LoadFrom((Join-Path $PSScriptRoot 'CoffeeGraphics.dll'))
    $script:graphics=$true
  }
  if($Source -eq 'dxgi'){
    if($CaptureMode -ne 'dxgi' -or ![VisualGuard]::ScreenOwner($target,$r)){throw 'Display not approved'}
    $bmp=[OutputCapture]::Capture($r)
    if(![VisualGuard]::ScreenOwner($target,$r)){$bmp.Dispose();throw 'Display changed'}
    return $bmp
  }
  return [WindowCapture]::Capture($target)
}
. "$PSScriptRoot\local-ocr.ps1"
function Get-Image($Point,[switch]$Text,$Region,$ImageSource){
  if($ImageSource -and ($ImageSource -cne 'wgc' -or $CaptureMode -notin @('auto','wgc'))){throw 'window_capture_unavailable'}
  $bounds=New-Object CoffeeWindow+Bounds
  if(![CoffeeWindow]::GetWindowRect($target,[ref]$bounds)){throw 'Window moved'}
  $w=$bounds.right-$bounds.left
  $h=$bounds.bottom-$bounds.top
  if($w -lt 1 -or $h -lt 1 -or [long]$w*$h -gt 12000000){throw 'Invalid frame'}
  $rect=[Drawing.Rectangle]::FromLTRB($bounds.left,$bounds.top,$bounds.right,$bounds.bottom)
  $old=if($Point){[VisualGuard]::Take()}
  if($Point -and !$old){throw 'Expired'}
  $sources=if($CaptureMode -eq 'auto'){@('print','wgc')}else{@($CaptureMode)}
  if($ImageSource){$sources=@('wgc')}
  if($Point){$sources=@($script:lastSource)}
  $fallback=$null
  if(!$Point -and $CaptureMode -eq 'dxgi' -and $script:displayCooldown -and $script:displayCooldown.ElapsedMilliseconds -lt 30000){
    if(![VisualGuard]::ScreenOwner($target,$rect)){throw 'Display changed'}
    $sources=@('wgc')
    $fallback='display_cooldown'
  }
  foreach($source in $sources){
    $bmp=$null
    $crop=$null
    try{
      Confirm-Target
      $sw=[Diagnostics.Stopwatch]::StartNew()
      $printFlags=if($Point){$script:printFlags}else{2}
      try{$bmp=Read-ClientImage $source $rect $printFlags}
      catch{
        # A failed ownership/protection check is terminal. Only a timeout
        # may switch to a new capture of the already authorised window.
        if($source -ne 'dxgi' -or $Point -or $_.Exception.GetBaseException() -isnot [TimeoutException]){throw}
        if(![VisualGuard]::ScreenOwner($target,$rect)){throw 'Display changed'}
        Confirm-Target
        $source='wgc'
        $fallback='display_timeout'
        $script:displayCooldown=[Diagnostics.Stopwatch]::StartNew()
        $bmp=Read-ClientImage $source $rect
      }
      $area=$rect
      if($source -eq 'wgc' -and ($bmp.Width -ne $w -or $bmp.Height -ne $h)){
        $area=[VisualGuard]::Frame($target)
        if(!$rect.Contains($area)){throw 'Outside window'}
      }
      if($bmp.Width -ne $area.Width -or $bmp.Height -ne $area.Height){throw 'geometry_mismatch'}
      $vision=New-Object VisualGuard($target,$bmp,$area.X,$area.Y,$source)
      # Some window renderers ignore PW_RENDERFULLCONTENT. Try regular
      # PrintWindow for a new observation only; never grab the surrounding
      # screen, and revalidate using precisely the original capture flags.
      if(!$Point -and $CaptureMode -eq 'auto' -and $source -eq 'print' -and (!$vision.visible -or !$vision.detail)){
        Confirm-Target
        $plain=$null
        try{
          $plain=Read-ClientImage 'print' $rect 0
          $probe=New-Object VisualGuard($target,$plain,$area.X,$area.Y,'print')
          if($probe.visible -and $probe.detail){
            $bmp.Dispose()
            $bmp=$plain
            $plain=$null
            $vision=$probe
            $printFlags=0
            $fallback='print_compat'
          }
        }catch{
          if($_.Exception.Message -like 'desktop_*'){throw}
        }finally{if($plain){$plain.Dispose()}}
      }
      if(!$vision.visible){throw 'blank_frame'}
      # A compositor can return only flat client pixels and a title bar.
      # Try WGC for that exact HWND; never widen to an entire monitor.
      if(!$Point -and $source -eq 'print' -and $CaptureMode -eq 'auto' -and !$vision.detail){throw 'blank_frame'}
      $again=New-Object CoffeeWindow+Bounds
      if(![CoffeeWindow]::GetWindowRect($target,[ref]$again) -or $again.left -ne $rect.X -or $again.top -ne $rect.Y -or $again.right -ne $rect.Right -or $again.bottom -ne $rect.Bottom){throw 'Window changed'}
      Confirm-Target
      if($Point){
        if(!$script:windowBounds.Equals($rect)){throw 'layout_changed'}
        $blocked=$vision.CheckPoint($old,$Point.px,$Point.py)
        if($blocked){throw $blocked}
        if($Point.ContainsKey('qx')){
          $blocked=$vision.CheckPoint($old,$Point.qx,$Point.qy)
          if($blocked){throw $blocked}
          if(!$vision.ClearPath($old,$Point.px,$Point.py,$Point.qx,$Point.qy)){throw 'path_covered'}
        }
        if($CaptureMode -eq 'dxgi' -and ![VisualGuard]::ScreenOwner($target,$rect)){throw 'Display changed'}
        $Point.validateMove=$vision.ValidateMove
        return $true
      }
      if($Text){
        $result=Read-LocalText $bmp
        Confirm-Target
        if($CaptureMode -eq 'dxgi' -and ![VisualGuard]::ScreenOwner($target,$rect)){throw 'Display changed'}
        return $result
      }
      $sample=$bmp
      $output=$area
      if($Region){
        $output=[Drawing.Rectangle]::new(($rect.X+$Region.x),($rect.Y+$Region.y),$Region.width,$Region.height)
        if(!$area.Contains($output)){throw 'crop_outside_frame'}
        $local=[Drawing.Rectangle]::new(($output.X-$area.X),($output.Y-$area.Y),$output.Width,$output.Height)
        $crop=$bmp.Clone($local,[Drawing.Imaging.PixelFormat]::Format32bppRgb)
        $sample=$crop
      }
      [double]$scale=[Math]::Min(1.0,[Math]::Min(1280.0/$output.Width,896.0/$output.Height))
      for($i=0;$i -lt 4;$i++){
        $small=[Drawing.Bitmap]::new($sample,[Math]::Max(1,[int]($output.Width*$scale)),[Math]::Max(1,[int]($output.Height*$scale)))
        $stream=New-Object IO.MemoryStream
        try{
          $small.Save($stream,[Drawing.Imaging.ImageFormat]::Jpeg)
          if($stream.Length -le 262144){
            Confirm-Target
            if($CaptureMode -eq 'dxgi' -and ![VisualGuard]::ScreenOwner($target,$rect)){throw 'Display changed'}
            $script:sample++
            $script:displayWidth=$small.Width
            $script:displayHeight=$small.Height
            $script:displayBounds=$output
            $script:windowBounds=$rect
            $script:frameAge=$sw
            $script:frameDpi=$vision.DeviceDpi
            $script:printFlags=$printFlags
            $script:lastSource=$source
            $vision.BindOutput($output,[bool]$Gestures)
            $changed=$vision.Remember()
            $result=@{image=[Convert]::ToBase64String($stream.ToArray());width=$small.Width;height=$small.Height;
              windowWidth=$w;windowHeight=$h;dpi=$vision.DeviceDpi;region=$Region;
              seq=$script:sample;source=$source;fallback=$fallback;ageMs=$sw.ElapsedMilliseconds;changed=@($changed);
              captureBounds=@{x=($output.X-$rect.X);y=($output.Y-$rect.Y);width=$output.Width;height=$output.Height}
              focused=([CoffeeWindow]::GetForegroundWindow() -eq $target)
              clickable=$vision.Clickable;hitTest='window'}
            if($vision.PointScoped){$result.hitTest='point'}
            if($vision.ClickReason){$result.clickReason=$vision.ClickReason}
            if($Region){
              $result.regionDigest=$vision.RegionDigest($output)
              if($Gestures -and $output.Width -ge 64 -and $output.Height -ge 64 -and [long]$output.Width*$output.Height -le 320000){
                $result.regionTiles=$vision.RegionTiles($output)
              }
            }
            return $result
          }
        }finally{$stream.Dispose();$small.Dispose()}
        $scale*=0.7
      }
      throw 'Image budget exceeded'
    }catch{
      if($_.Exception.Message -like 'desktop_*' -or $Point -or $_.Exception.Message -in @('crop_outside_frame','geometry_mismatch')){throw}
      if($source -eq 'wgc' -and $_.Exception.Message -ne 'blank_frame'){
        $stage=if($script:graphics){[WindowCapture]::Stage}else{'library'}
        if($stage -cmatch '^(library|init|support|device|window|pool|session|frame|size|copy|buffer|cleanup)$'){
          throw "wgc_$stage"
        }
        throw 'window_capture_unavailable'
      }
      if($CaptureMode -ne 'auto' -or $source -ne 'print'){throw}
      $fallback=if($_.Exception.Message -eq 'blank_frame'){'print_blank'}else{'print_unavailable'}
    }finally{if($crop){$crop.Dispose()};if($bmp){$bmp.Dispose()}}
  }
  throw 'No frame'
}
function Get-PhysicalPoint($X,$Y){
  $r=$script:displayBounds
  if($null -eq $X -or $null -eq $Y -or $X -lt 0 -or $Y -lt 0 -or $X -ge $script:displayWidth -or $Y -ge $script:displayHeight){
    throw 'Outside image'
  }
  # Coordinates always refer to the returned, possibly cropped and resized JPEG.
  @{px=$r.X+[Math]::Floor(($X+0.5)*$r.Width/$script:displayWidth)
    py=$r.Y+[Math]::Floor(($Y+0.5)*$r.Height/$script:displayHeight)}
}
function Invoke-Point($Req){
  try{
    if($Gestures -or $Req.seq -ne $script:sample -or ![VisualGuard]::Uncovered($target,$script:displayBounds)){throw 'Stale'}
    $point=Get-PhysicalPoint $Req.x $Req.y
    $ok=Get-Image $point
    if(!$ok){throw 'No evidence'}
    Confirm-Target
  } catch {return @{error='stale_target';notSent=$true}}
  if(![CoffeeWindow]::Click($target,$point.px,$point.py)){throw 'Point refused'}
  @{}
}
function Prepare-Gesture($Req){
  try{
    if(!$Gestures -or $Req.op -cnotin @('click','drag','doubleClick') -or $Req.seq -ne $script:sample){throw 'Stale'}
    if($Req.dpi -ne $script:frameDpi -or $Req.layout -cne [VisualGuard]::Layout($target)){throw 'layout_changed'}
    $point=Get-PhysicalPoint $Req.x $Req.y
    if($Req.op -ceq 'drag'){
      if($Req.durationMs -lt 100 -or $Req.durationMs -gt 2000){throw 'Duration'}
      $end=Get-PhysicalPoint $Req.toX $Req.toY
      $point.qx=$end.px
      $point.qy=$end.py
    }
    if(!(Get-Image $point)){throw 'No evidence'}
    Confirm-Target
    $script:prepared=@{point=$point;request=$Req;clock=[Diagnostics.Stopwatch]::StartNew()}
    @{ready=$true}
  }catch{
    if($_.Exception.Message -like 'desktop_*'){throw}
    if($_.Exception.Message -cin @('point_covered','point_outside','point_changed','path_covered','layout_changed','control_lost')){
      return @{error=$_.Exception.Message;notSent=$true}
    }
    @{error='stale_target';notSent=$true}
  }
}
function Invoke-Gesture($Req){
  $plan=$script:prepared
  $script:prepared=$null
  $pointer=$null
  try{
    if(!$Gestures -or !$plan -or $plan.request.seq -ne $Req.seq -or $Req.seq -ne $script:sample -or
       $plan.clock.ElapsedMilliseconds -gt 500 -or $script:frameAge.ElapsedMilliseconds -gt 15000){
      return @{error='stale_target';notSent=$true}
    }
    $before=Get-Activity
    if(!$before.focus -or $before.foreground -cne [string]$target -or
       $before.focus -cne $plan.request.focus -or $before.lastInput -ne $plan.request.lastInput){
      return @{error='control_lost';notSent=$true}
    }
    $sessionNumber=[Diagnostics.Process]::GetCurrentProcess().SessionId
    $valid=[Func[bool]]{
      return ([CoffeeWindow]::ActiveDesktop() -and [CoffeeWindow]::IsWindowVisible($target) -and
        [CoffeeWindow]::IsWindowEnabled($target) -and ![CoffeeWindow]::IsIconic($target) -and
        [VisualGuard]::Layout($target) -ceq $plan.request.layout -and
        ![CoffeeSession]::Reason($sessionNumber) -and ![CoffeeSession]::Display())
    }
    $point=$plan.point
    $pointer=[CoffeePointer]::new($target,[int]($identity.Split('/')[1]),[uint32]$before.lastInput,$valid,$point.validateMove)
    if($plan.request.op -ceq 'drag'){
      $pointer.Drag($point.px,$point.py,$point.qx,$point.qy,$plan.request.durationMs)
    }elseif($plan.request.op -ceq 'click'){
      $pointer.Click($point.px,$point.py)
    }else{
      $pointer.DoubleClick($point.px,$point.py,[CoffeePointer]::GetDoubleClickTime())
    }
    Confirm-Target
    @{sent=$pointer.Sent;released=$pointer.Released}
  }catch{
    $reason=$_.Exception.Message
    if($reason -notlike 'desktop_*'){$reason='control_lost'}
    # A cancelled gesture can have an unknown app effect but a positively
    # released button. If release failed, do not issue a stop receipt.
    @{error=$reason;notSent=(!$pointer -or !$pointer.Sent);released=(!$pointer -or $pointer.Released)}
  }
}
while($null -ne ($line=[Console]::ReadLine())){
  $req=$null
  $dispatchStarted=$false
  try {
    if($line -ceq 'cancel'){break}
    $req=ConvertFrom-Json -InputObject $line
    if($req.method -cne 'performGesture'){$script:prepared=$null}
    # Keep the input desktop and WTS checks on all paths, including semantic reads.
    $readOnlyScan=$req.method -eq 'scan' -or ($req.method -eq 'guard' -and $req.readControls -eq $true)
    Confirm-Target -ReadControls:$readOnlyScan
    $dispatchStarted=$true
    $row=switch($req.method){
      'activate' {
        # Window activation is separate from AX text focus. Do not guess
        # another handle, dispatch keys, or retry a denied foreground switch.
        $stamp=Get-Activity
        if(!$Gestures -or $req.identity -cne $identity -or !$stamp -or
           $req.foreground -cne $stamp.foreground -or $req.lastInput -ne $stamp.lastInput -or
           [VisualGuard]::Layout($target) -cne $req.layout){
          @{error='control_lost';notSent=$true}
        }else{
          $initial=[CoffeeWindow]::GetForegroundWindow()
          $sent=($initial -eq $target) -or [CoffeeWindow]::SetForegroundWindow($target)
          for($i=0;$sent -and $i -lt 15 -and [CoffeeWindow]::GetForegroundWindow() -ne $target;$i++){
            Start-Sleep -Milliseconds 20
          }
          Confirm-Target
          $front=[CoffeeWindow]::GetForegroundWindow()
          if($front -eq $target){@{active=$true}}
          elseif(!$sent -and $front -eq $initial){@{error='foreground_denied';notSent=$true}}
          else{@{error='control_lost'}}
        }
      }
      'guard' {
        $guard=@{sequence=[CoffeeWindow]::GetClipboardSequenceNumber()}
        $guard.activity=Get-Activity
        $guard
      }
      'scan' {
        $parameters=$req.parameters -eq $true
        $snapshot=Get-State ($parameters -and [CoffeeWindow]::GetForegroundWindow() -ne $target)
        if($parameters){
          $snapshot.activity=Get-Activity
          $snapshot.focused=$snapshot.activity.foreground -ceq [string]$target
        }
        $snapshot
      }
      'gameState' { Read-Game }
      'pulse' { Invoke-Game $req }
      'ocr' { Get-Image $null -Text }
      'capture' { Get-Image $null -Region $req.region -ImageSource $req.imageSource }
      'reset' { [VisualGuard]::Reset(); $script:displayCooldown=$null; @{} }
      'act' { Invoke-Control $req }
      'parameter' { Invoke-Parameter $req }
      'keys' { if(!$Gestures){throw 'not_actionable'}; Invoke-WindowKeys $req }
      'click' { Invoke-Point $req }
      'prepareGesture' { Prepare-Gesture $req }
      'performGesture' { Invoke-Gesture $req }
      default { throw 'Invalid method' }
    }
    if($req.method -eq 'scan'){Confirm-Target -ReadControls}
    if($req.method -in @('scan','guard')){
      $row.layout=[VisualGuard]::Layout($target)
      $row.display=if([CoffeeSession]::Display()){'unavailable'}else{'available'}
    }
    $row.identity=$identity
    [Console]::WriteLine((ConvertTo-Json -InputObject $row -Compress -Depth 5))
  } catch {
    $message=$_.Exception.Message
    if($message -cnotmatch '^wgc_(library|init|support|device|window|pool|session|frame|size|copy|buffer|cleanup)$' -and $message -notin @('blank_frame','window_capture_unavailable','crop_outside_frame','geometry_mismatch','desktop_session_disconnected','desktop_session_locked','desktop_session_unknown','desktop_display_unavailable','desktop_input_unavailable')){$message='Window operation unavailable'}
    $failure=@{error=$message}
    if(!$dispatchStarted -and $req.method -cin @('keys','performGesture')){
      $script:prepared=$null
      $failure.identity=$identity
      $failure.notSent=$true
      $failure.released=$true
    }
    [Console]::WriteLine((ConvertTo-Json -InputObject $failure -Compress))
  }
}
