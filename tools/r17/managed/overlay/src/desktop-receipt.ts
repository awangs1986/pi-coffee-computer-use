// Offline, read-only operator query. Expiry prevents connection but does
// not prevent reconciliation. Absence of the Host claim means unknown.
import {lstat,realpath} from 'node:fs/promises';
import {join,dirname} from 'node:path';
import {consolePermitKey} from '../packages/desktop-runner/dedicated.js';
import {inspectClaim} from './host/desktop/job-receipt.js';
import {privateDir,privateJson,privateText,routing,jobRef,type Job} from './host/desktop/operator-job.js';

async function lookup(){
 if(process.platform!=='linux'||process.argv.length!==3)throw Error();
 const dir=process.argv[2];
 await privateDir(dir);
 const job:Job=await privateJson(join(dir,'job.json'));
 const {runnerRoot,journalRoot,permit,retained}=job;
 if(!/^[a-f0-9]{32}$/.test(job.job))throw Error();
 const session=dirname(dirname(runnerRoot));
 routing(job,session,permit.scope+'/'+permit.task+'=observe');
 await privateDir(journalRoot);
 const request=join(session,'desktop-runner','console-requests',consolePermitKey(permit));
 const id=await privateText(request);
 const missing=(error:NodeJS.ErrnoException)=>{if(error.code!=='ENOENT')throw error;return undefined;};
 const unsent=await privateText(request+'.unsent').catch(missing);
 const path=join(journalRoot,'reservation.sqlite');
 const stat=await lstat(path).catch(missing);
 if(stat&&(!stat.isFile()||stat.uid!==process.getuid?.()||stat.nlink!==1||(stat.mode&0o077)!==0||
   await realpath(path)!==path))throw Error();
 return {jobRef:jobRef(job),...inspectClaim(stat?path:undefined,permit,retained,id,unsent)};
}
lookup().catch(()=>({state:'unknown'})).then(result=>{
 console.log(JSON.stringify(result));
 if(result.state==='unknown')process.exitCode=2;
});
