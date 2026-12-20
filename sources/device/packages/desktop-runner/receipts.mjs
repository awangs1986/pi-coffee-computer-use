import {createHash} from 'node:crypto';
import {mkdir,open,readFile,stat,readdir,unlink} from 'node:fs/promises';
import {join} from 'node:path';

const ttl=24*60*60_000;
const hash=value=>createHash('sha256').update(value).digest('hex');

const valid=row=>typeof row?.digest==='string'&&/^[0-9a-f]{64}$/.test(row.digest)&&
  ['verified','delivered','refused','effect_unknown','stopped','needs_decision'].includes(row.status)&&
  Number.isInteger(row.verifiedThrough)&&row.verifiedThrough>=0&&row.verifiedThrough<=12;

async function writeReceipt(path,body,create=false){
  const fd=await open(path,create?'wx':'w',0o600);
  try{await fd.writeFile(body);await fd.sync();}
  finally{await fd.close();}
}

// Leave the original hashed slot occupied for uncertain effects. A partial
// write or a corrupt record must also deny reservation after a restart.
async function expire(path,info){
  if(!info.isFile()||info.size>512)return false;
  const data=await readFile(path,'utf8');
  if(data==='null')return false;
  let row;
  try{row=JSON.parse(data);}catch{/* Preserve a fence. */}
  if(valid(row)&&['verified','refused'].includes(row.status)){
    await unlink(path);
    return true;
  }
  await writeReceipt(path,'null');
  return false;
}

// Persist only digests and progress, never controls, input values or screenshots.
// Reserve an operation before its first action. A crash cannot turn into a replay.
export class Journal {
  #sweepAt=0;
  constructor(dir) {
    this.dir=join(dir,'receipts');
  }
  // This path cannot reserve an operation or re-enable a previous lease.
  async read(grant,id,digest) {
    const unknown={status:'effect_unknown'};
    if(![grant,id].every(v=>typeof v==='string'&&/^[a-zA-Z0-9_-]{1,128}$/.test(v))||
       typeof digest!=='string'||!/^[0-9a-f]{64}$/.test(digest))return unknown;
    const path=join(this.dir,hash(grant+'\0'+id));
    try{
      const info=await stat(path);
      if(!info.isFile()||info.size>512||Date.now()-info.mtimeMs>=ttl)return unknown;
      const row=JSON.parse(await readFile(path,'utf8'));
      if(!valid(row)||row.digest!==digest)return unknown;
      return {status:row.status,verifiedThrough:row.verifiedThrough};
    }catch{return unknown;}
  }
  async lookup(grant,id,plan) {
    await mkdir(this.dir,{recursive:true,mode:0o700});
    const path=join(this.dir,hash(grant+'\0'+id));
    const digest=hash(JSON.stringify(plan));
    const unknown={result:{status:'effect_unknown'}};
    try {
      const info=await stat(path);
      if(!info.isFile()||info.size>512||Date.now()-info.mtimeMs>=ttl)return unknown;
      const row=JSON.parse(await readFile(path,'utf8'));
      if(!valid(row))return unknown;
      return {result:row.digest===digest?{status:row.status,verifiedThrough:row.verifiedThrough,replay:true}:{status:'refused',reason:'operation_id_conflict'}};
    } catch(e) {
      if(e.code!=='ENOENT')return unknown;
    }
    const names=(await readdir(this.dir)).filter(name=>/^[0-9a-f]{64}$/.test(name));
    let count=names.length;
    const now=Date.now();
    if(now>=this.#sweepAt){
      for(const name of names){
        const file=join(this.dir,name);
        const info=await stat(file);
        if(now-info.mtimeMs>=ttl&&await expire(file,info))count--;
      }
      this.#sweepAt=now+60000;
    }
    // Each receipt is <256 bytes; cap at 4096 filesystem blocks.
    if(count>=4096)return {result:{status:'refused',reason:'receipt_limit'}};
    let previous;
    const save=async(status,verifiedThrough)=>{
      const row=JSON.stringify({digest,status,verifiedThrough});
      if(row===previous)return;
      // The network loop must remain responsive even on slow disks. Callers
      // recheck cancellation and deadline after every durable reservation.
      await writeReceipt(path,row,!previous);
      previous=row;
    };
    // One durable reservation covers the entire validated batch. If we lose
    // power mid-plan, no prefix can be assumed safe to repeat. Only the final
    // receipt advances the durable verified count.
    await save('effect_unknown',0);
    return {save};
  }
}
