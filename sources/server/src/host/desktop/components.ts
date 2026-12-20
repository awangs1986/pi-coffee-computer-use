import {createHash,randomUUID} from 'node:crypto';
import {createReadStream} from 'node:fs';
import {lstat} from 'node:fs/promises';
import {join} from 'node:path';
import type {RunnerOperation,RunnerResult} from '../runner-ssh.js';

// Keep component bytes off the small bootstrap and out of the agent's tools.
const archives=[
 ['bun',55606022,'2fa598bc6c8d20440929f9c18b6363c15323274dc0fc5031e33ea209e687121c'],
 ['omp',162250,'d7dd19a1419fb620e21acceadf654611fac7a12b8e676c6f7b389e8b54465a34'],
 ['ompwin',72636770,'dec2f3d7dc1aaacf8465b3ac8a37d60f5b0ca223915eca28a522c3e4761e285a']
] as const;
const hcu=[['computer-use-windows-provider',162968114,'48cde1ed94c476c05238ddbf084fca4337a8cc9d6c12414483450e0d26f7b8d0']] as const;
export async function stageComponents(root:string,run:(op:RunnerOperation)=>Promise<RunnerResult>,current:()=>boolean,provider:'hcu'|'primary'='primary',offline=false){
 const runtime=['node-22.23.2',86997320,'0d0f5e39f9f3d9587bc19f73eab3c2c9c4903fd02d6dbf9c853dd81b3d95fad4'] as const;
 const required=provider==='hcu'?hcu:archives;
 const execute=async(op:RunnerOperation)=>{
  if(!current())throw Error('target_changed');
  const result=await run(op);
  if(result.code!==0||!current())throw Error('component_transfer_failed');
  return result.stdout.trim();
 };
 for(const [name,size,hash] of offline?[runtime,...required]:required){
  const extension=provider==='hcu'||name===runtime[0]?'.exe':'.tgz';
  const nonce=randomUUID()+'.part';
  const exec=(command:string,desktopInput?:Buffer)=>execute({kind:'exec',environment:'windows',desktopInput,desktopSetup:true,command:`
$dir=Join-Path $env:LOCALAPPDATA '.coffee-desktop/assets'
[void][IO.Directory]::CreateDirectory($dir)
$file=Join-Path $dir '${hash}${extension}'
$temp=Join-Path $dir '${nonce}'
${command}`});
  const remote=await exec(`if(Test-Path -LiteralPath $file){
 if((Get-FileHash -LiteralPath $file).Hash -eq '${hash}'){Write-Output 'cached'}
 else{throw 'Damaged runtime'}
}else{Write-Output ($temp.Replace([char]92,[char]47))}`);
  if(remote==='cached')continue;
  if(!/^[A-Za-z]:\//.test(remote)||!remote.endsWith('/.coffee-desktop/assets/'+nonce)||remote.includes('..'))throw Error('invalid_stage');
  const local=join(root,name+extension);
  const info=await lstat(local);
  if(!info.isFile()||info.size!==size)throw Error('invalid_component');
  const digest=createHash('sha256');
  for await(const block of createReadStream(local))digest.update(block);
  if(digest.digest('hex')!==hash)throw Error('invalid_component');
  try{
   let suffix='';
   try{
    await execute({kind:'upload',remote,local,desktopSetup:true,singleFile:true});
   }catch(error){
    if(!offline||!current())throw error;
    // SFTP can be unavailable even when SSH works. Only retransmit
    // immutable package bytes, never a desktop operation or application file.
    const prior=await exec(`if((Test-Path -LiteralPath $temp -PathType Leaf) -and
     (Get-FileHash -LiteralPath $temp).Hash -eq '${hash}'){Write-Output 'complete'}`);
    if(prior!=='complete'){
     suffix='.stream';
     let offset=0;
     for await(const chunk of createReadStream(local,{highWaterMark:4*1024*1024})){
      if(!Buffer.isBuffer(chunk)||offset+chunk.length>size)throw Error('invalid_component');
      const after=offset+chunk.length;
      const written=await exec(`
$out=[IO.File]::Open(($temp+'.stream'),[IO.FileMode]::${offset===0?'CreateNew':'Open'},[IO.FileAccess]::Write,[IO.FileShare]::None)
try{
 if($out.Length -ne ${offset}){throw 'Invalid offset'}
 $out.Position=${offset}
 [Console]::OpenStandardInput().CopyTo($out)
 if($out.Position -ne ${after}){throw 'Incomplete block'}
 Write-Output 'written'
}finally{$out.Dispose()}`,chunk);
      if(written!=='written')throw Error('component_transfer_failed');
      offset=after;
     }
     if(offset!==size)throw Error('invalid_component');
    }
   }
   await exec(`$verified=$temp+'${suffix}'
if((Get-FileHash -LiteralPath $verified).Hash -ne '${hash}'){throw 'Invalid runtime'}
try{[IO.File]::Move($verified,$file)}
catch{
 if(!(Test-Path -LiteralPath $file -PathType Leaf) -or (Get-FileHash -LiteralPath $file).Hash -ne '${hash}'){throw}
}`);
  }finally{await exec("[IO.File]::Delete($temp);[IO.File]::Delete(($temp+'.stream'))").catch(()=>{});}
 }
}
