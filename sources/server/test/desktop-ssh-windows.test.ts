// Windows integration boundary. This never starts a GUI or changes the real device profile.
import {it,expect} from 'vitest';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {mkdtemp,rm,copyFile,appendFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {randomUUID} from 'node:crypto';
import {join,resolve,relative} from 'node:path';
import type {RemoteChannel} from '../packages/desktop-runner/ssh-session.js';
import type {RunnerOperation} from '../src/host/runner-ssh.js';
import {launchWindows} from '../src/host/desktop/launch.js';
import {sshPackages} from '../src/host/desktop/ssh-packages.js';
const exec=promisify(execFile);
const shells=process.env.COFFEE_ACCEPTANCE_PWSH?['powershell.exe',process.env.COFFEE_ACCEPTANCE_PWSH]:['powershell.exe'];
it.runIf(process.platform==='win32').each(shells)('stages the package, checks the session and detects modified cache with %s',async shell=>{
 const root=await mkdtemp(join(tmpdir(),'coffee test scope '));
 const terminal=new Set(['desktop_session_disconnected','desktop_session_locked','desktop_session_unknown','desktop_login_required','desktop_shell_pending','desktop_component_unavailable']);
 const prior=process.env.COFFEE_DESKTOP_ASSETS;
 delete process.env.COFFEE_DESKTOP_ASSETS;
 let uploads=0;
 const run=async(op:RunnerOperation)=>{
  if(op.kind==='upload'){
   if(relative(root,resolve(op.remote)).startsWith('..'))throw Error('outside test');
   await copyFile(op.local,op.remote);uploads++;
   return {code:0,stdout:'',stderr:''};
  }
  if(op.kind!=='exec'||!op.desktopSetup||op.command.includes('device.json')||
    op.command.includes('-Device ')&&!op.command.includes('-Probe'))throw Error('unexpected execution');
  const script="$ErrorActionPreference='Stop'\n"+op.command;
  const result=await exec(shell,['-NoProfile','-NonInteractive','-EncodedCommand',Buffer.from(script,'utf16le').toString('base64')],
    {windowsHide:true,timeout:27000,env:{...process.env,LOCALAPPDATA:root}});
  return {code:0,...result};
 };
 try{
  for(const provider of ['primary','hcu'] as const){
   const id=randomUUID();
   const channel:RemoteChannel={id,slot:'a'.repeat(64),provider,current:()=>true};
   const stage=()=>launchWindows(id,run,channel.current,undefined,channel.slot,provider,true,channel);
   const before=uploads;
   const first=await stage();
   const facts=channel.probe?.facts;
   console.info('Windows preflight',provider,first,facts?.connection,facts?.lock);
   if(Number(sshPackages[provider][0].match(/-(\d+)\.zip$/)?.[1])>=54){
    expect(facts).toBeDefined();
    if(facts?.lock==='locked')expect(first).toBe('desktop_session_locked');
    if(facts?.connection==='disconnected')expect(first).not.toBe('desktop_login_required');
   }
   expect(terminal.has(first??'')).toBe(true);
   expect(await stage()).toEqual(first);
   expect(uploads-before).toBe(1);
   const app='assistant-'+sshPackages[provider][1].slice(0,16);
   await appendFile(join(root,'.coffee-desktop',app,'connection.mjs'),'// test mutation');
   expect(await stage()).toBe('desktop_hash_mismatch');
   expect(uploads-before).toBe(1);
  }
 }finally{
  if(prior!==undefined)process.env.COFFEE_DESKTOP_ASSETS=prior;
  await rm(root,{recursive:true,force:true});
 }
},150000);
