// Private per-window Bun worker. Load only the verified desktop subpath.
import {pathToFileURL} from 'node:url';
import {join} from 'node:path';
import {createInterface} from 'node:readline';
import {scopedSession} from './omp-session.mjs';
if(process.platform!=='win32'||process.arch!=='x64'||process.versions.bun!=='1.4.4')throw Error('unsupported_runtime');
const module=await import(pathToFileURL(join(process.cwd(),'node_modules/@oh-my-pi/pi-natives/native/desktop.js')).href);
const session=module.createDesktopSession({agentCursor:false});
const execute=process.argv[2]==='calculator'?async cmd=>{
 if(cmd.method!=='launch'||Object.keys(cmd).length!==1)throw Error('unsupported');
 session.setRunDeadline(5000);
 const id='Microsoft.WindowsCalculator_8wekyb3d8bbwe!App';
 const allowed=(await session.listApplications()).filter(app=>app.id===id);
 if(allowed.length!==1||allowed[0].running||!(await session.acquireControl()).active)throw Error('unsupported');
 await session.openApplication(id,{activate:false});
 return {sent:true};
}:scopedSession(session,process.argv[2]);
const input=createInterface({input:process.stdin});
input.once('close',()=>{session.cancel();session.releaseControl();});
try{
 for await(const line of input){
  try{
   const result=await execute(JSON.parse(line));
   process.stdout.write(JSON.stringify({...result,abi:process.versions.napi,rss:process.memoryUsage().rss})+'\n');
  }catch(error){
   const reason=['target_changed','stale_ref','control_lost','unsupported'].includes(error.message)?error.message:'native_error';
   process.stdout.write(JSON.stringify({error:reason})+'\n');
  }
 }
}finally{await session.close();}
