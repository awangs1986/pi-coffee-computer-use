import {createHash} from 'node:crypto';
import {lstat,readFile} from 'node:fs/promises';
import {isAbsolute,join} from 'node:path';
import {release} from './contract.mjs';

const sha=x=>typeof x==='string'&&/^[0-9a-f]{64}$/.test(x);
const version=release.assistant,file='computer-use-'+version+'.zip';

// Only the two package digests enter these fixed PowerShell programs. ZIP
// bytes use stdin. Window names, input and credentials never enter argv.
function bootstrap(shell,pins,body){
 const source=`$ErrorActionPreference='Stop'
$ProgressPreference='SilentlyContinue'
$hash='${pins.hash}'
$manifest='${pins.manifest}'
if(![Environment]::Is64BitProcess){exit 11}
$parent=Join-Path $env:LOCALAPPDATA 'ComputerUse'
$base=Join-Path $parent 'windows'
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
 const command=shell+' -NoLogo -NoProfile -NonInteractive -ExecutionPolicy RemoteSigned -EncodedCommand '+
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

// Never interpolate a path supplied by the remote shell into the launch
// command. Only these two fixed names may be selected, before any upload.
async function interpreter(execute){
 for(const name of ['powershell.exe','pwsh.exe']){
  const {code}=await execute('where.exe /q '+name);
  if(code===0)return name;
  if(code!==1)throw Error(code===255?'desktop_ssh_failed':'shell_probe_failed');
 }
 throw Error('powershell_unavailable');
}

export async function prepareWindows({execute,assets,signal}){
 let pins;
 try{pins=JSON.parse(await readFile(new URL('./pins.json',import.meta.url),{encoding:'utf8',signal}))}
 catch{signal?.throwIfAborted();throw Error('invalid_release')}
 if(!sha(pins?.hash)||!sha(pins.manifest)||pins.file!==file||pins.version!==version)
  throw Error('invalid_release');
 if(release.profile!=='development'&&(pins.profile!==release.profile||pins.buildId!==release.buildId||
    pins.driverVersion!==release.driver||pins.protocol!==release.protocol))
  throw Error('invalid_release');
 async function run(command,input){
  signal?.throwIfAborted();
  const result=await execute(command,input);
  signal?.throwIfAborted();
  return result;
 }
 const shell=await interpreter(run);
 async function send(script,input){
  const {code,stdout}=await run(bootstrap(shell,pins,script),input);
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
  const bytes=await readFile(archive,{signal}).catch(()=>{
   signal?.throwIfAborted();
   throw Error('deployment_asset_missing');
  });
  if(createHash('sha256').update(bytes).digest('hex')!==pins.hash)throw Error('deployment_asset_mismatch');
  if(await send(install,bytes)!=='ready')throw Error('deployment_failed');
 }else if(state!=='ready')throw Error('desktop_package_probe_failed');
 const command=bootstrap(shell,pins,`if(!(Valid $dest)){exit 14}
& (Join-Path $dest 'relay.ps1')`);
 return {command};
}
