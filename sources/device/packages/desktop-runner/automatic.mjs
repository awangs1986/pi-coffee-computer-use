import {spawn} from 'node:child_process';
import {join} from 'node:path';
import {once} from 'node:events';
import {nativeDriver,launchCalculator} from './native-driver.mjs';
import {runPanel} from './provider-panel.mjs';

export function automatic(root,id,slot){
 return runPanel(root,id,slot,{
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
  },
  open:(row,clipboard,foreground)=>nativeDriver(root,row,clipboard,foreground)
 });
}
