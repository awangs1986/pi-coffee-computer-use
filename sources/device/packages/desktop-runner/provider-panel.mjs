import {writeFileSync} from 'node:fs';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,dirname} from 'node:path';
import {createInterface} from 'node:readline';
import {powershell} from './windows.mjs';
import {InputArbiter} from './arbiter.mjs';
import {OnDemand} from './on-demand.mjs';
import {loadProfile} from './profile.mjs';
import {openPipe} from './ssh-client.mjs';
import {serve} from './connection.mjs';

function windows(panel){
  return new Promise((resolve,reject)=>{
    const proc=powershell('windows-list.ps1',['-Panel',String(panel)]);
    const timer=setTimeout(()=>proc.kill(),6000);
    const chunks=[];
    proc.stdout.on('data',data=>chunks.push(data));
    proc.on('error',reject);
    proc.on('close',code=>{
      clearTimeout(timer);
      try{if(code!==0)throw Error();const result=JSON.parse(Buffer.concat(chunks).toString());
        if(!Array.isArray(result))return reject(Error(result?.error||'Desktop unavailable'));
        resolve(result);}
      catch{reject(Error('Desktop unavailable'));}
    });
  });
}

export async function runPanel(root,id,slot,{open,launch}){
  if(process.platform!=='win32')throw Error('Windows required');
  const channel=process.argv[5];
  const {config,dir:profile}=channel===undefined?await loadProfile(root,id,slot):await openPipe(root,slot,channel);
  const stage=value=>{try{writeFileSync(join(profile,'launch-status'),value);}catch{/* status is advisory */}};
  stage('loading');
  const dir=await mkdtemp(join(tmpdir(),'coffee-display-'));
  const state=join(dir,'status');
  await writeFile(state,'Waiting for a task');
  const panel=powershell('picker.ps1',['-StatePath',state,'-Automatic'],{stdio:['pipe','pipe','pipe']});
  stage('waiting_for_panel');
  const arbiter=new InputArbiter();
  let connection,closed=false;
  panel.stderr.on('data',()=>{if(!connection)stage('panel_error');});
  const close=()=>{if(!closed){closed=true;arbiter.stop();connection?.close();config.wire?.terminate();panel.kill();}};
  let timer=setTimeout(close,60000);
  const report=value=>{
    if(closed)return;
    stage(value==='disconnected'?'disconnected':'connected');
    if(value==='disconnected'||value==='retired'){close();return;}
    if(value==="idle"||value==="ready"){clearTimeout(timer);timer=setTimeout(close,60000);}
    else if(value==='control'||value==='view')clearTimeout(timer);
    void writeFile(state,value).catch(close);
  };
  config.wire?.once('close',close);
  panel.once('error',close);
  // Drain stdout before exit so WTS loss cannot be misreported as network loss.
  if(!config.wire)panel.once('exit',close);
  try{
    for await(const line of createInterface({input:panel.stdout})){
      if(line.trim()==='hotkey_unavailable'){
        stage('hotkey_unavailable');
        await config.wire?.retire('desktop_busy');
        break;
      }
      if(line.startsWith('retire ')){
        arbiter.stop();
        await config.wire?.retire(line.trim().slice(7));
        break;
      }
      if(line.trim()!=='ready'){stage('unexpected_panel_output');continue;}
      if(connection||closed)break;
      stage('connecting');
      const desktop=new OnDemand({arbiter,launch,dir:profile,list:()=>windows(panel.pid),open,report});
      connection=serve(config,desktop,'PI Coffee · automatic',report,dirname(root));
    }
  }finally{clearTimeout(timer);close();await rm(dir,{recursive:true,force:true});}
}
