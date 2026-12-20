// Optional real offline payload. Use only the candidate bundle; no GUI launch.
import {expect,it} from 'vitest';
import {mkdtemp,rm,copyFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,relative} from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {stageComponents} from '../src/host/desktop/components.js';
import type {RunnerOperation} from '../src/host/runner-ssh.js';
const run=promisify(execFile);
const assets=process.env.COFFEE_ACCEPTANCE_OFFLINE_ROOT;
it.runIf(process.platform==='win32'&&!!assets)('stages both pinned providers on Windows without downloading runtime dependencies',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'coffee-offline-'));
 let copies=0,streamed=0;
 async function remote(op:RunnerOperation){
  if(op.kind==='upload'){
   if(relative(dir,op.remote).startsWith('..'))throw Error('outside test');
   if(op.local.endsWith('omp.tgz'))return {code:1,stdout:'',stderr:'SFTP unavailable'};
   await copyFile(op.local,op.remote);
   copies++;
   return {code:0,stdout:'',stderr:''};
  }
  if(op.kind!=='exec'||!op.desktopSetup||/https?:|Invoke-WebRequest/.test(op.command))throw Error('network request');
  const command="$ErrorActionPreference='Stop'\n"+op.command;
  const task=run('powershell.exe',['-NoProfile','-NonInteractive','-EncodedCommand',Buffer.from(command,'utf16le').toString('base64')],
   {timeout:30000,env:{...process.env,LOCALAPPDATA:dir}});
  if(op.desktopInput){
   streamed+=op.desktopInput.length;
   task.child.stdin!.end(op.desktopInput);
  }
  const {stdout,stderr}=await task;
  return {code:0,stdout,stderr};
 }
 try{
  for(const provider of ['primary','hcu','primary','hcu'] as const)await stageComponents(assets!,remote,()=>true,provider,true);
  expect(copies).toBe(4);expect(streamed).toBe(162250);
  const exe=join(dir,'.coffee-desktop','assets','0d0f5e39f9f3d9587bc19f73eab3c2c9c4903fd02d6dbf9c853dd81b3d95fad4.exe');
  expect((await run(exe,['--version'])).stdout.trim()).toBe('v22.23.2');
 }finally{await rm(dir,{recursive:true,force:true});}
},150000);
