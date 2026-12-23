import {createHash} from 'node:crypto';
import {lstat,readFile} from 'node:fs/promises';
import {isAbsolute,join} from 'node:path';
import {boundTransport,createChannel} from '../../r13/provider/transport.mjs';

const sha=x=>typeof x==='string'&&/^[0-9a-f]{64}$/.test(x);
const file='coffee-093.zip',version='0.9.3';

// Only the two package digests enter these fixed PowerShell programs. ZIP
// bytes use stdin. Window names, input and credentials never enter argv.
function bootstrap(pins,body){
 const source=`$ErrorActionPreference='Stop'
$ProgressPreference='SilentlyContinue'
$hash='${pins.hash}'
$manifest='${pins.manifest}'
if(![Environment]::Is64BitProcess){exit 11}
$parent=Join-Path $env:LOCALAPPDATA 'PI-Coffee'
$base=Join-Path $parent 'windows-r14'
$dest=Join-Path $base ('${version}-'+$hash.Substring(0,16))
foreach($p in @($parent,$base)){
 [void][IO.Directory]::CreateDirectory($p)
 if([IO.File]::GetAttributes($p) -band 1024){exit 12}
}
function Valid($dir){
 try{
  if(![IO.Directory]::Exists($dir) -or ([IO.File]::GetAttributes($dir) -band 1024)){return $false}
  $m=Join-Path $dir 'files.json'
  if((Get-FileHash -LiteralPath $m).Hash -ne $manifest){return $false}
  $map=[IO.File]::ReadAllText($m)|ConvertFrom-Json
  $count=0
  foreach($item in (Get-ChildItem -LiteralPath $dir -Force -Recurse)){
   if($item.Attributes -band 1024){return $false}
   if(!$item.PSIsContainer){$count++}
  }
  foreach($k in $map.PSObject.Properties){
   $f=Join-Path $dir $k.Name
   if((Get-FileHash -LiteralPath $f).Hash -ne $k.Value){return $false}
   $count--
  }
  return $count -eq 1
 }catch{return $false}
}
${body}`;
 const command='powershell.exe -NoLogo -NoProfile -NonInteractive -ExecutionPolicy RemoteSigned -EncodedCommand '+
   Buffer.from(source.replace(/^ +/gm,''),'utf16le').toString('base64');
 if(command.length>8000)throw Error('bootstrap_too_large');
 return command;
}

// Verify in a unique staging directory before publishing. Preserve a
// nonconforming prior directory for investigation without executing it.
const install=`
$stage=Join-Path $base ([guid]::NewGuid().ToString('N'))
$zip=$stage+'.zip'
$old=$stage+'.previous'
$out=[IO.File]::Open($zip,'CreateNew','Write','None')
try{
 try{[Console]::OpenStandardInput().CopyTo($out)}finally{$out.Dispose()}
 if((Get-FileHash -LiteralPath $zip).Hash -ne $hash){exit 13}
 Add-Type -AssemblyName System.IO.Compression.FileSystem
 [IO.Compression.ZipFile]::ExtractToDirectory($zip,$stage)
 if(!(Valid $stage)){exit 14}
 if(!(Valid $dest)){
  if([IO.Directory]::Exists($dest)){[IO.Directory]::Move($dest,$old)}
  try{[IO.Directory]::Move($stage,$dest)}
  catch{
   if([IO.Directory]::Exists($old) -and ![IO.Directory]::Exists($dest)){[IO.Directory]::Move($old,$dest)}
   throw
  }
 }
 if(!(Valid $dest)){exit 14}
 [Console]::WriteLine('ready')
}finally{
 [IO.File]::Delete($zip)
 if([IO.Directory]::Exists($stage)){[IO.Directory]::Delete($stage,$true)}
}`;

export async function prepareWindows({execute,assets,signal}){
 const pins=JSON.parse(await readFile(new URL('./pins.json',import.meta.url),{encoding:'utf8',signal}));
 if(!sha(pins.hash)||!sha(pins.manifest)||pins.file!==undefined&&pins.file!==file||
    pins.version!==undefined&&pins.version!==version)throw Error('invalid_release');
 async function send(script,input){
  signal?.throwIfAborted();
  const {code,stdout}=await execute(bootstrap(pins,script),input);
  signal?.throwIfAborted();
  if(code!==0)throw Error(({11:'unsupported_architecture',12:'deployment_directory_not_private',
   13:'desktop_hash_mismatch',14:'desktop_package_invalid',255:'desktop_ssh_failed'})[code]??'deployment_failed');
  return stdout.trim();
 }
 const state=await send("if(Valid $dest){[Console]::WriteLine('ready')}else{[Console]::WriteLine('need')}");
 if(state==='need'){
  if(typeof assets!=='string'||!isAbsolute(assets))throw Error('deployment_asset_missing');
  const archive=join(assets,file);
  const info=await lstat(archive).catch(()=>null);
  if(!info?.isFile())throw Error('deployment_asset_missing');
  if(info.size<=0||info.size>256*1024*1024)throw Error('deployment_asset_mismatch');
  const bytes=await readFile(archive,{signal});
  if(createHash('sha256').update(bytes).digest('hex')!==pins.hash)throw Error('deployment_asset_mismatch');
  if(await send(install,bytes)!=='ready')throw Error('deployment_failed');
 }else if(state!=='ready')throw Error('desktop_package_probe_failed');
 const command=bootstrap(pins,`if(!(Valid $dest)){exit 14}
& (Join-Path $dest 'relay.ps1')`);
 return {command};
}

export async function connectWindows({grant,signal,valid,assets,authorized}){
 const {execute,launch}=boundTransport({platform:'windows',grant,signal,valid});
 const {command}=await prepareWindows({execute,assets,signal});
 const child=await launch(command);
 const channel=createChannel(child,{valid,signal,authorized});
 if(signal?.aborted){channel.destroy();throw Error('binding_changed')}
 return channel;
}
