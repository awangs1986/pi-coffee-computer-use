import {createHash} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';

// Compare on the trusted Host. Neither the expected text nor the file contents
// belong on the SSH command line or in any receipt.
function textDigests(text){
  const variants=new Map();
  function add(bytes,encoding){
    variants.set(createHash('sha256').update(bytes).digest('hex'),encoding);
  }
  const lf=text.replaceAll('\r\n','\n');
  for(const lines of new Set([lf,lf.replaceAll('\n','\r\n')])){
    add(Buffer.from(lines),'utf8');
    add(Buffer.from('\ufeff'+lines),'utf8-bom');
    const utf16=Buffer.from('\ufeff'+lines,'utf16le');
    add(utf16,'utf16le-bom');
    add(utf16.swap16(),'utf16be-bom');
  }
  return variants;
}

// Targets come only from the Host. Always open a new handle for each observation.
function reader({path,sha256,expectedText},run){
  if(typeof path!=='string'||!/^[A-Za-z]:[\\/]/.test(path)||path.length>512||
     path.slice(3).split(/[\\/]/).some(part=>!part||/[. ]$|[:*?"<>|\x00-\x1f]/.test(part))||
     (sha256!==undefined&&(typeof sha256!=='string'||!/^[a-f0-9]{64}$/.test(sha256)))||
     (expectedText!==undefined&&typeof expectedText!=='string'))throw Error('invalid_file_target');
  const variants=expectedText===undefined?undefined:textDigests(expectedText);
  const sample=async()=>{
    const name=Buffer.from(path,'utf8').toString('base64');
    const command=`$ErrorActionPreference='Stop'
$p=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${name}'))
if(!(Test-Path -LiteralPath $p)){Write-Output 'null';return}
try{$f=[IO.File]::Open($p,'Open','Read','Read')}catch{
 if(($_.Exception.GetBaseException().HResult -band 65535) -in 32,33){Write-Output 'busy';return}
 throw
}
try{
 $sha=[Security.Cryptography.SHA256]::Create()
 try{$digest=[BitConverter]::ToString($sha.ComputeHash($f)).Replace('-','').ToLowerInvariant()}finally{$sha.Dispose()}
 [pscustomobject]@{sha256=$digest;bytes=$f.Length}|ConvertTo-Json -Compress
}finally{$f.Dispose()}`;
    // Retry only the read for a sharing violation. The caller rechecks its
    // binding before each probe; there is no path back to desktop.run here.
    for(let attempt=0;attempt<2;attempt++){
      if(attempt)await delay(150);
      try{
        const result=await run({kind:'exec',environment:'windows',checkDesktop:true,command});
        if(result.code!==0)break;
        const response=result.stdout.trim();
        if(response==='busy')continue;
        if(response==='null')return null;
        const info=JSON.parse(response);
        if(typeof info?.sha256!=='string'||!/^[a-f0-9]{64}$/.test(info.sha256)||
           !Number.isSafeInteger(info.bytes)||info.bytes<0)break;
        return {sha256:info.sha256,bytes:info.bytes};
      }catch{break;} // Transport errors may contain the command or private text.
    }
    throw Error('file_unavailable');
  };
  return {sample,async verify(before){
    let after=await sample();
    // Some applications replace a temporary file after the shortcut returns.
    // Allow one further read only when there is no new byte image yet.
    if(before!==undefined&&(!after||after.sha256===before?.sha256)){
      await delay(250);
      after=await sample();
    }
    if(!after)return {state:'missing'};
    if(sha256!==undefined&&after.sha256!==sha256||variants&&!variants.has(after.sha256))
      return {state:'mismatch'};
    if(before?.sha256===after.sha256)return {state:'unchanged'};
    if(!sha256&&!variants)return {state:before===undefined?'observed':'changed',sha256:after.sha256,bytes:after.bytes};
    return {state:'disk_verified',sha256:after.sha256,bytes:after.bytes,
      ...(variants?{encoding:variants.get(after.sha256)}:{})};
  }};
}

export async function watchFile(spec,run){
  const {sample,verify}=reader(spec,run);
  const before=await sample();
  return {verify:()=>verify(before)};
}

// This proves what is on disk at read time. The caller must separately verify
// the original application's closure and the identity of the reopened document.
export async function readBackFile(spec,run){
  return reader(spec,run).verify();
}

export async function settleFile(result,prior,witness,confirm){
  // R9's verified dialog controls still require an independent persistence
  // receipt. Only the matching, definitely sent operation may be settled.
  const pending=result.status==='effect_unknown'&&result.reason==='pending_receipt';
  if(!witness||!result.id||prior?.id!==result.id||prior.status!=='effect_unknown'||
     !['save_requested','dialog_action'].includes(prior.progress)||result.dispatch!=='sent'||
     (result.status!=='delivered'&&!pending))return;
  const evidence=await witness.verify().catch(()=>({state:'file_unavailable'}));
  if(evidence.state!=='disk_verified')return evidence;
  const recorded=await confirm({id:result.id,status:'SAVED',sha256:evidence.sha256});
  return recorded?evidence:{state:'receipt_unavailable'};
}
