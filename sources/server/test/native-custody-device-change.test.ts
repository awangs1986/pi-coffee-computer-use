import {expect,it} from 'vitest';
import {mkdtemp,readFile,writeFile,readdir,rm,rename,mkdir,stat} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {PersonalBackup} from '../src/host/personal-backup.js';
import {acquireFileLease} from '../src/host/linux-file-lease.js';

// This suite requires the real Linux lock implementation on an isolated runner.
// Keep the production boot identity and kernel lock intact. Only the fixture's
// old on-disk binding changes, simulating a different pre-boot device number.
it.runIf(process.platform==='linux').each(['both-devices','file-device','parent-device','file-inode','parent-inode'] as const)(
 'rejects a stale %s binding before publishing a command and preserves the untrusted receipts',async change=>{
 const root=await mkdtemp(join(tmpdir(),'coffee-rebind-'));
 try{
  const {custody}=await PersonalBackup.open(root);
  const path=join(custody.root,'group-lock.json');
  const lock=join(root,'personal','writers.lock');
  const launch=await custody.prepare({executable:process.execPath,args:['--version']});
  const command=join(launch.env.PI_COFFEE_CUSTODY_DIR,'command.json');
  const state=join(launch.env.PI_COFFEE_CUSTODY_DIR,'state.json');
  const named=await stat(lock);
  const original=JSON.parse(await readFile(path,'utf8'));
  const previous={...original};
  if(change==='file-device'||change==='both-devices')previous.dev+=16;
  if(change==='parent-device'||change==='both-devices')previous.parentDev+=16;
  if(change==='file-inode')previous.ino++;
  if(change==='parent-inode')previous.parentIno++;
  // Make all three historical records consistent with the previous boot.
  // Otherwise a mismatched receipt alone would cause the same rejection.
  const boot='11111111-1111-4111-8111-111111111111';
  const originalCommand=JSON.stringify({...JSON.parse(await readFile(command,'utf8')),boot,groupLock:previous});
  const receipt=JSON.stringify({...JSON.parse(await readFile(state,'utf8')),boot,groupLock:previous,
   commandDigest:createHash('sha256').update(originalCommand).digest('hex')});
  await writeFile(command,originalCommand);
  await writeFile(state,receipt);
  await writeFile(path,JSON.stringify(previous));
  const entries=await readdir(custody.root);
  const reopened=await PersonalBackup.open(root);
  expect((await reopened.custody.state()).state).toBe('unknown');
  await expect(reopened.custody.prepare({executable:process.execPath,args:['--version']})).rejects.toThrow(/lock identity changed/);
  expect(await readdir(custody.root)).toEqual(entries);
  expect(await readFile(path,'utf8')).toBe(JSON.stringify(previous));
  expect(await readFile(command,'utf8')).toBe(originalCommand);
  expect(await readFile(state,'utf8')).toBe(receipt);
  if(change!=='both-devices')return;
  // Explicit operator recovery rehearsal in this private fixture only.
  const lease=acquireFileLease(lock,'exclusive');
  expect(lease).toBeDefined();
  const archive=join(root,'archived');
  try{
   await rename(custody.root,archive);
   await mkdir(custody.root,{mode:0o700});
  }finally{lease!.release();}
  await reopened.custody.prepare({executable:process.execPath,args:['--version']});
  expect(JSON.parse(await readFile(path,'utf8'))).toEqual(original);
  expect(await readFile(join(archive,'group-lock.json'),'utf8')).toBe(JSON.stringify(previous));
  expect(await stat(lock)).toMatchObject({dev:named.dev,ino:named.ino});
 }finally{await rm(root,{recursive:true,force:true});}
});
