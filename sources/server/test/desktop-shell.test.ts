import {it,expect} from 'vitest';
import {spawnSync} from 'node:child_process';
import {dirname} from 'node:path';
import {windowsLauncher} from '../src/host/runner-ssh.js';

const portable=process.env.COFFEE_ACCEPTANCE_PWSH;
it.runIf(process.platform==='win32'&&!!portable)('uses pwsh alone, keeps binary stdin intact and never repeats a failed payload',()=>{
 const env={...process.env};
 for(const name of Object.keys(env))if(name.toLowerCase()==='path')delete env[name];
 env.PATH=dirname(portable!);
 const line=windowsLauncher(`[Console]::WriteLine($PSVersionTable.PSEdition); [Console]::WriteLine([Console]::OpenStandardInput().ReadByte()); exit 23`,true);
 const result=spawnSync(process.env.ComSpec!,['/d','/s','/c',line.slice(line.indexOf('"'))],
  {windowsVerbatimArguments:true,windowsHide:true,env,timeout:14000,encoding:'utf8',input:Buffer.from([217])});
 expect(result.stdout.trim().split(/\r?\n/),result.stderr).toEqual(['Core','217']);
 expect(result.status).toBe(23);
},20000);
it.runIf(process.platform==='win32')('finds Windows PowerShell by absolute path even when PATH is empty',()=>{
 const env={...process.env};
 for(const name of Object.keys(env))if(name.toLowerCase()==='path')delete env[name];
 env.PATH='C:\\Missing-Coffee-Directory';
 const line=windowsLauncher("[Console]::WriteLine('ready')");
 const result=spawnSync(process.env.ComSpec!,['/d','/s','/c',line.slice(line.indexOf('"'))],
  {windowsVerbatimArguments:true,windowsHide:true,env,timeout:14000,encoding:'utf8'});
 expect(result.stdout.trim(),result.stderr).toBe('ready');
 expect(result.status).toBe(0);
},20000);
