import {execFile} from 'node:child_process';
import {createHash,randomUUID} from 'node:crypto';
import {mkdtemp,readFile,readdir,rm,utimes} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {promisify} from 'node:util';
import {it,expect} from 'vitest';
import {sshPackages} from '../src/host/desktop/ssh-packages.js';

const exec=promisify(execFile);
const digest=(data:Buffer|string)=>createHash('sha256').update(data).digest('hex');
it.runIf(process.platform==='win32').each(['primary','hcu'] as const)(
 'the pinned %s bundle fences expired unconfirmed actions after cleanup and restart',async provider=>{
  const root=await mkdtemp(join(tmpdir(),'coffee-bundle-'));
  try{
   const [name,checksum,manifest]=sshPackages[provider];
   const archive=resolve('packages/desktop-runner',name);
   expect(digest(await readFile(archive))).toBe(checksum);
   await exec(join(process.env.SystemRoot!,'System32','tar.exe'),['-xf',archive,'-C',root]);
   expect(digest(await readFile(join(root,'files.json')))).toBe(manifest);
   const {Journal}=createRequire(import.meta.url)(join(root,'receipts.mjs'));
   for(const state of ['effect_unknown','delivered']){
    const dir=join(root,state),grant=randomUUID(),id=randomUUID();
    const plan={base:'original',steps:[{op:'menu',value:'save'}]};
    const journal=new Journal(dir);
    const reserved=await journal.lookup(grant,id,plan);
    expect(typeof reserved.save).toBe('function');
    if(state==='delivered')await reserved.save(state,0);
    const receipts=join(dir,'receipts');
    const [file]=await readdir(receipts);
    const past=new Date(Date.now()-86_401_000);
    await utimes(join(receipts,file),past,past);
    const unknown={status:'effect_unknown'};
    expect(await journal.read(grant,id,digest(JSON.stringify(plan)))).toEqual(unknown);
    expect.soft(await journal.lookup(grant,id,plan)).toEqual({result:unknown});
    expect(typeof (await new Journal(dir).lookup(grant,randomUUID(),plan)).save).toBe('function');
    const restarted=new Journal(dir);
    expect.soft(await restarted.lookup(grant,id,plan)).toEqual({result:unknown});
    expect.soft(await restarted.lookup(grant,id,{...plan,base:'fresh'})).toEqual({result:unknown});
   }
   expect(JSON.parse(await readFile(join(root,'package.json'),'utf8')).version).toBe('0.5.6');
  }finally{await rm(root,{recursive:true,force:true});}
 });
