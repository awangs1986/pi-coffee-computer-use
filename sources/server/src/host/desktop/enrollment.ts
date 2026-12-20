// SSH carries the public point and signed certificate. No device private key
// leaves Windows, including when an interrupted installation is reconciled.
import {randomUUID} from 'node:crypto';

export type Enrollment={
  slot:string;
  server:string;
  url:string;
  exclusive:<T>(operation:()=>Promise<T>)=>Promise<T>;
  existing:(id:string,fingerprint:string)=>Promise<'ok'|'foreign'|'missing'|'revoked'|'certificate'>;
  issue:(publicKey:string,name:string,install:(config:object)=>Promise<void>,resumable?:boolean)=>Promise<string>;
};
type Exec=(script:string)=>Promise<string>;
const fp='(?:[0-9A-F]{2}:){31}[0-9A-F]{2}';
const receipt=new RegExp('^(scoped|legacy) ([a-f0-9-]{36}) ('+fp+') ('+fp+') (same|other)$');

export function pairWindows(exec:Exec,issuer:Enrollment,selected?:(slot?:string)=>void){
  return issuer.exclusive(async()=>{
    const {slot}=issuer;
    if(!/^[a-f0-9]{64}$/.test(slot))throw Error('desktop_profile_invalid');
    const path=String.raw`
$root=Join-Path $env:LOCALAPPDATA '.coffee-desktop'
$dir=Join-Path (Join-Path $root 'profiles') '${slot}'
$file=Join-Path $dir 'device.json'
$pending=Join-Path $dir 'enrolling.key'
`;
    const command=async(script:string)=>{
      let output;
      try{output=await exec(path+script);}
      catch(error){
        if(error instanceof Error&&error.message==='target_changed')throw error;
        throw Error(error instanceof Error&&error.message==='Remote operation timed out'?'desktop_ssh_timeout':'desktop_ssh_failed');
      }
      const line=output.trim();
      if(line==='invalid'||line==='unreadable'||line==='certificate')throw Error('desktop_profile_'+line);
      return line;
    };
    // Neither another Host's legacy profile nor a known different account is
    // an identity for this slot. A damaged or unrecognised local record stops.
    const check=async()=>{
      const line=await command(String.raw`
try{
 $kind='scoped'
 if(!(Test-Path -LiteralPath $file)){
  $kind='legacy'
  $file=Join-Path $root 'device.json'
  if(!(Test-Path -LiteralPath $file)){Write-Output 'empty';return}
 }
 $raw=[IO.File]::ReadAllText($file)
}catch{Write-Output 'unreadable';return}
try{
 $d=$raw|ConvertFrom-Json
 if(!$d.key -or !$d.cert -or !$d.url -or !$d.id -or !$d.fingerprint){throw 'invalid'}
 $der=[Convert]::FromBase64String(($d.cert -replace '-----[^-]+-----',''))
 $cert=[Security.Cryptography.X509Certificates.X509Certificate2]::new($der)
 $rawKey=[Convert]::FromBase64String(($d.key -replace '-----[^-]+-----',''))
 $key=[Security.Cryptography.CngKey]::Import($rawKey,[Security.Cryptography.CngKeyBlobFormat]::Pkcs8PrivateBlob)
 try{
  $pub=$key.Export([Security.Cryptography.CngKeyBlobFormat]::EccPublicBlob)
  $point=$cert.GetPublicKey()
  if($point.Length -ne 65 -or $cert.NotAfter -lt [DateTime]::Now -or [Convert]::ToBase64String($pub,8,64) -cne [Convert]::ToBase64String($point,1,64)){
   Write-Output 'certificate';return
  }
 }finally{$key.Dispose()}
 $fp=[BitConverter]::ToString([Security.Cryptography.SHA256]::Create().ComputeHash($cert.RawData)).Replace('-',':')
 $address=if($d.url -eq '${issuer.url}'){'same'}else{'other'}
 Write-Output ($kind+' '+$d.id+' '+$fp+' '+$d.fingerprint+' '+$address)
}catch{Write-Output 'invalid'}`);
      if(line==='empty')return;
      const parsed=receipt.exec(line);
      if(!parsed)throw Error('desktop_probe_response');
      const [,kind,id,certificate,server,address]=parsed;
      const legacy=kind==='legacy';
      if(server!==issuer.server){
        if(legacy)return;
        throw Error('desktop_profile_identity');
      }
      if(address!=='same')throw Error('desktop_profile_endpoint');
      const state=await issuer.existing(id,certificate);
      if(legacy&&state==='foreign')return;
      if(state!=='ok')throw Error('desktop_profile_'+(state==='foreign'?'identity':state));
      selected?.(legacy?undefined:slot);
      return id;
    };
    const known=await check();
    if(known)return known;
    // One stable, device-local pending key makes an interrupted issue
    // idempotent. CreateNew-by-move also protects against racing writers.
    const point=await command(String.raw`
try{
 [void][IO.Directory]::CreateDirectory($dir)
 if(!(Test-Path -LiteralPath $pending)){
  $p=[Security.Cryptography.CngKeyCreationParameters]::new()
  $p.ExportPolicy='AllowPlaintextExport'
  $k=[Security.Cryptography.CngKey]::Create([Security.Cryptography.CngAlgorithm]::ECDsaP256,[System.Management.Automation.Language.NullString]::Value,$p)
  $tmp=Join-Path $dir '${randomUUID()}.tmp'
  try{
   if(-not $k.IsEphemeral){throw 'invalid'}
   [IO.File]::WriteAllBytes($tmp,$k.Export([Security.Cryptography.CngKeyBlobFormat]::Pkcs8PrivateBlob))
   try{[IO.File]::Move($tmp,$pending)}catch{if(!(Test-Path -LiteralPath $pending)){throw}}
  }finally{$k.Dispose();[IO.File]::Delete($tmp)}
 }
 $k=[Security.Cryptography.CngKey]::Import([IO.File]::ReadAllBytes($pending),[Security.Cryptography.CngKeyBlobFormat]::Pkcs8PrivateBlob)
 try{
  $pub=$k.Export([Security.Cryptography.CngKeyBlobFormat]::EccPublicBlob)
  Write-Output ('new '+[Convert]::ToBase64String($pub,8,64))
 }finally{$k.Dispose()}
}catch{Write-Output 'unreadable'}`);
    const value=/^new ([A-Za-z0-9+/]{86}==)$/.exec(point)?.[1];
    if(!value)throw Error('desktop_probe_response');
    const der=Buffer.concat([Buffer.from('3059301306072a8648ce3d020106082a8648ce3d03010703420004','hex'),Buffer.from(value,'base64')]);
    const pem='-----BEGIN PUBLIC KEY-----\n'+der.toString('base64')+'\n-----END PUBLIC KEY-----\n';
    return issuer.issue(pem,'Windows',async config=>{
      const encoded=Buffer.from(JSON.stringify(config)).toString('base64');
      const ack=await command(`
$cfg=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${encoded}'))|ConvertFrom-Json
$bytes=[IO.File]::ReadAllBytes($pending)
$key="-----BEGIN PRIVATE KEY-----\`n"+[Convert]::ToBase64String($bytes,'InsertLineBreaks')+"\`n-----END PRIVATE KEY-----\`n"
$cfg|Add-Member -NotePropertyName key -NotePropertyValue $key
$tmp=Join-Path $dir '${randomUUID()}.tmp'
try{
 [IO.File]::WriteAllText($tmp,($cfg|ConvertTo-Json -Compress),[Text.UTF8Encoding]::new($false))
 [IO.File]::Move($tmp,$file)
 [IO.File]::Delete($pending)
 Write-Output 'paired'
}finally{[IO.File]::Delete($tmp)}`);
      if(ack!=='paired')throw Error('desktop_install_unconfirmed');
      if(await check()!==(config as {id:string}).id)throw Error('desktop_install_unconfirmed');
    },true);
  });
}
