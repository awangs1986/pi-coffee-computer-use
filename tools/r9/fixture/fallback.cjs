// Windows component check, independent of the GUI. Extract the actual
// Get-Image function from a trusted, restored worker. Both acquisition methods,
// foreground info and the visibility classification below are in-memory doubles.
// No real window, screen, driver or input APIs are called.
const {readFileSync}=require('node:fs');
const {execFileSync}=require('node:child_process');
const {join}=require('node:path');
if(process.platform!=='win32')throw Error('Use Windows');
const source=readFileSync(join(process.argv[2],'windows.ps1'),'utf8');
const from=source.indexOf('function Get-Image('),to=source.indexOf('function Get-PhysicalPoint(',from);
if(from<0||to<from)throw Error('Capture function missing');
const setup=String.raw`
$ErrorActionPreference='Stop'
$ProgressPreference='SilentlyContinue'
Add-Type -AssemblyName System.Drawing
Add-Type -ReferencedAssemblies 'System.Drawing' -TypeDefinition @'
using System.Drawing;
public class CoffeeWindow{
 public struct Bounds{public int left,top,right,bottom;}
 public static bool GetWindowRect(int id,ref Bounds b){b.right=324;b.bottom=202;return true;}
 public static int GetForegroundWindow(){return 1;}
}
public class VisualGuard{
 public bool visible, detail, PointScoped=false, Clickable=false;
 public int DeviceDpi=96;
 public string ClickReason;
 public VisualGuard(int id,Bitmap bmp,int left,int top,string source){
  visible=bmp.GetPixel(1,1).R>0;detail=bmp.GetPixel(2,1).G>0;
 }
 public void BindOutput(Rectangle r,bool foreground){}
 public int[] Remember(){return new int[0];}
 public string RegionDigest(Rectangle r){return "dummy";}
 public static Rectangle Frame(int id){return new Rectangle(2,0,320,200);}
}
'@
$target=1
$CaptureMode='auto'
$Gestures=$false
function Confirm-Target{}
function Read-ClientImage($Source,$Bounds,$Flags){
 $script:trace+=$Source
 if($Source -eq 'dxgi'){throw 'unexpected monitor capture'}
 if($Source -eq 'print'){
  if($fault -eq 'session'){throw 'desktop_session_locked'}
  if($fault -eq 'lost'){throw 'generic'}
  $b=[Drawing.Bitmap]::new(324,202)
  if($fault -eq 'flat'){$b.SetPixel(1,1,[Drawing.Color]::Red)}
 }else{
  $b=[Drawing.Bitmap]::new(320,200)
  $b.SetPixel(1,1,[Drawing.Color]::Red);$b.SetPixel(2,1,[Drawing.Color]::Green)
 }
 return $b
}
`;
const cases=String.raw`
foreach($fault in 'black','flat','lost'){
 $script:trace=@()
 $r=Get-Image $null -Region @{x=30;y=36;width=101;height=68}
 $expected=if($fault -eq 'lost'){'print_unavailable'}else{'print_blank'}
 $calls=if($fault -eq 'lost'){'print,wgc'}else{'print,print,wgc'}
 if($r.source -ne 'wgc' -or $r.fallback -ne $expected -or ($trace -join ',') -ne $calls -or
    $r.width -ne 101 -or $r.height -ne 68 -or $r.captureBounds.x -ne 30 -or !$r.image){throw "$fault fallback"}
 Write-Output "$fault -> $($r.fallback) -> $($r.source)"
}
$fault='session'
$script:trace=@()
try{Get-Image $null;throw 'unexpected image'}catch{if($_.Exception.Message -ne 'desktop_session_locked' -or ($trace -join ',') -ne 'print'){throw}}
Write-Output 'lock -> terminal'
`;
const encoded=Buffer.from(setup+source.slice(from,to)+cases,'utf16le').toString('base64');
const ps=join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe');
execFileSync(ps,['-NoProfile','-NonInteractive','-EncodedCommand',encoded],{stdio:['ignore','inherit','inherit']});
