import {join} from 'node:path';
import {spawn} from 'node:child_process';
import {createInterface} from 'node:readline';
export function privatePipe(program,args,cwd){
 const {SystemRoot,TEMP,TMP,USERPROFILE,LOCALAPPDATA,APPDATA}=process.env;
 const child=spawn(program,args,{cwd,windowsHide:true,stdio:['pipe','pipe','ignore'],
  env:{SystemRoot,TEMP,TMP,USERPROFILE,LOCALAPPDATA,APPDATA,PATH:join(SystemRoot,'System32')}});
 const lines=createInterface({input:child.stdout,crlfDelay:Infinity})[Symbol.asyncIterator]();
 let closed=false,busy=false;
 const close=()=>{if(!closed){closed=true;child.stdin.end();child.kill();}};
 child.on('error',close);child.stdin.on('error',close);
 return {close,async send(command,signal){
  signal.throwIfAborted();
  if(closed||busy)throw Error('provider_unavailable');
  busy=true;
  const timeout=setTimeout(close,6000);
  signal.addEventListener('abort',close,{once:true});
  try{
   child.stdin.write(JSON.stringify(command)+'\n');
   const {value}=await lines.next();
   if(!value||value.length>1048576)throw Error('provider_unavailable');
   const reply=JSON.parse(value);
   if(reply.error)throw Error('provider_error');
   signal.throwIfAborted();
   return reply;
  }finally{clearTimeout(timeout);signal.removeEventListener('abort',close);busy=false;}
 }};
}
