// Operator process, never started by an agent tool. The default only borrows an
// active console. Managed display requires an independent registration and IPC.
import {fstatSync} from 'node:fs';
import {isDeepStrictEqual} from 'node:util';
import {listenJobDisplay} from './host/desktop/job-display.js';
import {freeRdpProvider,displayArguments} from './host/desktop/freerdp-display.js';
import type {ConsoleServiceOptions} from '../packages/desktop-runner/console-service.js';
import {lstat,readFile,realpath} from 'node:fs/promises';
import {dirname,join,resolve} from 'node:path';
import {RunnerManager} from './host/runners.js';
import {kernelPeerCredentials} from './host/linux-file-lease.js';
import {listenVmConsole} from './host/desktop/vm-console.js';
import {validConsolePermit} from '../packages/desktop-runner/console-broker.js';
import {validExisting} from '../packages/desktop-runner/dedicated.js';

const socket='/run/pi-coffee/console.sock';

async function privatePath(path:string,file=false){
 const attr=await lstat(path);
 if(await realpath(path)!==path||attr.uid!==process.getuid?.()||(attr.mode&0o077)!==0||
    (file?!attr.isFile()||attr.size>8192||attr.nlink!==1:!attr.isDirectory()))throw Error();
}

async function main(){
 if(process.platform!=='linux'||process.argv.length!==3)throw Error();
 const path=resolve(process.argv[2]);
 await privatePath(dirname(socket));
 await privatePath(dirname(path));
 await privatePath(path,true);
 const settings=JSON.parse(await readFile(path,'utf8'));
 const {hostPid,runnerRoot,journalRoot,permit,retained,display}=settings;
 const managed=display!==undefined;
 if(Object.keys(settings).sort().join(',')!==(managed?'display,':'')+'hostPid,journalRoot,permit,retained,runnerRoot'||
    !Number.isSafeInteger(hostPid)||hostPid<=1||!permit||!validConsolePermit(permit)||!validExisting(retained)||
    typeof runnerRoot!=='string'||typeof journalRoot!=='string'||runnerRoot.split('/').includes('sshme'))throw Error();
 await privatePath(runnerRoot);
 await privatePath(journalRoot);
 const manager=new RunnerManager(runnerRoot,'testing');
 const target=await manager.desktopTarget();
 if(!target||target.revision!==permit.revision||!await target.valid())throw Error();
 let lastSampleAt:number|undefined,latest:string|undefined,observations=0;
 const lifecycle=new AbortController();
 let starts=0;
 const authorize:ConsoleServiceOptions['authorize']=peer=>{
  const fd=(peer as typeof peer&{_handle?:{fd?:number}})._handle?.fd;
  if(fd===undefined)return false;
  const identity=kernelPeerCredentials(fd);
  return identity.uid===process.getuid?.()&&identity.pid===hostPid;
 };
 const report:ConsoleServiceOptions['report']=summary=>console.log(JSON.stringify({
  provider:managed?'job-display':'vm-console',...summary,lastSampleAt,latest,observations,
  managedRdpStarts:starts,managedRdpBytes:starts?null:0}));
 const common={permit,target,retained,journal:join(journalRoot,'reservation.sqlite'),authorize,report,revoked:lifecycle.signal,
  onProbe:(reason:string)=>{latest=reason;lastSampleAt=Date.now();observations++;}};
 const begin=async()=>{
  if(!managed)return listenVmConsole(socket,common);
  const {runners}=await manager.list();
  if(!display||Object.keys(display).sort().join(',')!=='display,domain,fingerprint,host,user'||
     runners.length!==1||display.host!==runners[0].host||display.user!==runners[0].username||
     !await target.valid()||!fstatSync(3).isFIFO())throw Error();
  displayArguments(display,'PC000000000000');
  const launch=freeRdpProvider(display);
  const exitRecord=join(journalRoot,'approved-exit.json');
  return listenJobDisplay(socket,{...common,
   approvedExit:async signal=>{
    // Written by the independent registration service, never by an Agent.
    await privatePath(exitRecord,true);
    const proof=JSON.parse(await readFile(exitRecord,'utf8'));
    const now=Date.now();
    return !signal.aborted&&isDeepStrictEqual(proof.permit,permit)&&
     isDeepStrictEqual(proof.retained,retained)&&proof.source==='operator'&&
     proof.allowReconnect===true&&proof.humanClients===0&&proof.complete===true&&
     proof.userLocked===false&&proof.takenOver===false&&proof.revoked===false&&
     Number.isSafeInteger(proof.confirmedAt)&&proof.confirmedAt>0&&proof.confirmedAt<=now&&
     now-proof.confirmedAt<=30000&&now<permit.expiresAt;
   },
   start:async(client,signal)=>{const child=await launch(client,signal);starts++;return child;}
  });
 };
 const service=await begin();
 const stop=()=>{lifecycle.abort();service.close();};
 const end=setTimeout(stop,Math.max(0,permit.expiresAt-Date.now()));
 service.once('close',()=>clearTimeout(end));
 process.once('SIGTERM',stop);
 process.once('SIGINT',stop);
}
main().catch(()=>{console.error('VM console service unavailable. Check the operator registration and private directories.');process.exitCode=1;});
