// Absolute path and expected digest come only from the Host. Never from the
// model's tool arguments. Reopen a fresh read-only handle after the write.
export async function watchFile({path,sha256},run){
  if(typeof path!=='string'||!/^[A-Za-z]:[\\/]/.test(path)||path.length>512||
     path.slice(3).split(/[\\/]/).some(part=>!part||/[. ]$|[:*?"<>|\x00-\x1f]/.test(part))||
     typeof sha256!=='string'||!/^[a-f0-9]{64}$/.test(sha256))throw Error('invalid_file_target');
  const sample=async()=>{
    const name=Buffer.from(path,'utf8').toString('base64');
    const command=`$ErrorActionPreference='Stop'
$p=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${name}'))
if(!(Test-Path -LiteralPath $p)){Write-Output 'null';return}
$f=[IO.File]::Open($p,'Open','Read','Read')
try{
 $sha=[Security.Cryptography.SHA256]::Create()
 try{$digest=[BitConverter]::ToString($sha.ComputeHash($f)).Replace('-','').ToLowerInvariant()}finally{$sha.Dispose()}
 [pscustomobject]@{sha256=$digest;bytes=$f.Length}|ConvertTo-Json -Compress
}finally{$f.Dispose()}`;
    const result=await run({kind:'exec',environment:'windows',checkDesktop:true,command});
    if(result.code!==0)throw Error('file_unavailable');
    return JSON.parse(result.stdout.trim());
  };
  const before=await sample();
  return {async verify(){
    const after=await sample();
    if(after?.sha256!==sha256)return {state:'mismatch'};
    if(before?.sha256===sha256)return {state:'unchanged'};
    return {state:'disk_verified',sha256,bytes:after.bytes};
  }};
}

export async function settleFile(result,prior,witness,confirm){
  if(!witness||!result.id||prior?.id!==result.id||prior.status!=='effect_unknown'||
     prior.progress!=='save_requested'||result.dispatch!=='sent'||result.status!=='delivered')return;
  const evidence=await witness.verify().catch(()=>({state:'file_unavailable'}));
  if(evidence.state!=='disk_verified')return evidence;
  const recorded=await confirm({id:result.id,status:'SAVED',sha256:evidence.sha256});
  return recorded?evidence:{state:'receipt_unavailable'};
}
