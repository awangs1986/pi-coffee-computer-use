import {spawn} from 'node:child_process';
import {dirname,join} from 'node:path';
import {once} from 'node:events';
import {nativeDriver,launchCalculator} from './native-driver.mjs';
import {runPanel} from './provider-panel.mjs';
import {powershell} from './windows.mjs';

// A fixed local probe returns an installation slot, never an executable path.
// The action closes over that slot and cannot take arguments from the caller.
async function cubase15(signal){
 signal.throwIfAborted();
 const proc=powershell('cubase-status.ps1',[],{stdio:['ignore','pipe','ignore'],signal,timeout:5000});
 let slot='';
 proc.stdout.on('data',chunk=>{slot=(slot+chunk.toString('ascii')).slice(0,64);});
 const [code]=await once(proc,'close');
 signal.throwIfAborted();
 if(code!==0)return {reason:'launch_unavailable'};
 slot=slot.trim();
 if(slot==='running')return {reason:'already_running'};
 if(slot==='missing')return {reason:'not_installed'};
 if(slot!=='C'&&slot!=='D')return {reason:'launch_unavailable'};
 const exe=slot+String.raw`:\Program Files\Steinberg\Cubase 15\Cubase15.exe`;
 return {slot,async start(){
  signal.throwIfAborted();
  const child=spawn(exe,[],{cwd:dirname(exe),shell:false,stdio:'ignore'});
  await once(child,'spawn');
  child.unref();
  return child;
 }};
}

export function automatic(root,id,slot){
 return runPanel(root,id,slot,{
  backgroundPolicy:1,cubase15,
  async launch(signal,app){
   signal.throwIfAborted();
   if(app==='calculator')return launchCalculator(root,signal);
   if(app!=='notepad')throw Error('unsupported');
   // This code only runs on the interactive worker, after a one-use foreground grant.
   // Never accept paths, documents or arguments from a tool request.
   const processHandle=spawn(join(process.env.SystemRoot,'System32','notepad.exe'),[],
    {shell:false,stdio:'ignore'});
   await once(processHandle,'spawn');
   processHandle.unref();
   return processHandle;
  },
  open:(row,clipboard,foreground)=>nativeDriver(root,row,clipboard,foreground)
 });
}
