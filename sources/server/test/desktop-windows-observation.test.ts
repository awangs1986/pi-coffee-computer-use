import {it,expect} from 'vitest';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {randomUUID} from 'node:crypto';
import {sshPackages} from '../src/host/desktop/ssh-packages.js';

const exec=promisify(execFile);
it.runIf(process.platform==='win32').each(Object.keys(sshPackages) as Array<keyof typeof sshPackages>)(
 'ships a read-only Windows preflight that separates lock from connection in %s',async provider=>{
  const root=await mkdtemp(join(tmpdir(),'coffee-probe-'));
  try{
   const zip=resolve('packages/desktop-runner',sshPackages[provider][0]);
   await exec(join(process.env.SystemRoot!,'System32','tar.exe'),['-xf',zip,'-C',root]);
   const {stdout}=await exec(process.env.COFFEE_ACCEPTANCE_PWSH??'powershell.exe',
    ['-NoProfile','-NonInteractive','-ExecutionPolicy','RemoteSigned','-File',join(root,'ssh-start.ps1'),
     '-Device',randomUUID(),'-Slot','1'.repeat(64),'-Probe','-ProbeDetails'],{windowsHide:true,timeout:20000});
   const result=JSON.parse(stdout);
   expect(Object.keys(result).sort()).toEqual(['Connection','Display','Instance','Lock','Login','Ownership','Reason']);
   expect(['unlocked','locked','unknown']).toContain(result.Lock);
   expect(['active','disconnected','unknown']).toContain(result.Connection);
   if(result.Connection==='disconnected')expect(result.Reason).toBe('desktop_session_disconnected');
   if(result.Reason==='desktop_session_active')expect(result).toMatchObject({Connection:'active',Lock:'unlocked',Ownership:'matched'});
  }finally{await rm(root,{recursive:true,force:true});}
 },30000);
