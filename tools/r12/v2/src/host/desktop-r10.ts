import {registeredDisplays} from './desktop-display.js';
import {createHash,randomUUID} from 'node:crypto';
import {mkdir,readFile,rename,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import type {DesktopBinding} from './desktop-provider.js';
import {retireTurn,resolveAuthorizedWindowsTurn,type ManagedProvider,type WithdrawalListener,type DesktopWithdrawal,type DesktopAuthority} from './desktop-authority.js';
import type {TransferServer} from './transfer.js';
import type {DesktopOptions,TurnDecision} from '@pi-coffee/desktop-provider';

export type InitializeTurn=(binding:DesktopBinding,grant:DesktopAuthority)=>
 Promise<Pick<TurnDecision,'prepareDisplay'|'saveTarget'>>;
interface Options {
 root:string;transfer?:TransferServer;tasks?:readonly string[];
 initializeTurn?:InitializeTurn;
 processSnapshot?:DesktopOptions['processSnapshot'];
 onReminder?:DesktopOptions['onReminder'];
}

// Selection is stable for this process. Changing the allowlist is an operator
// decision at a drained boundary, never an implicit retry on a second provider.
export async function createV2DesktopProvider({root,tasks,initializeTurn,processSnapshot,onReminder}:Options):Promise<ManagedProvider>{
 const {createDesktopProvider,createReports}=await import('@pi-coffee/desktop-provider');
 const listeners=new Set<WithdrawalListener>();
 const directory=join(root,'stop-receipts');
 const location=(b:DesktopBinding)=>join(directory,createHash('sha256')
  .update(JSON.stringify([b.scope,b.task,b.generation])).digest('hex')+'.json');
 const allowed=tasks&&new Set(tasks);
 const accepts=(scope:string,task:string)=>!allowed||(!scope.includes('/')&&!task.includes('/')&&allowed.has(scope+'/'+task));
 const provider=await createDesktopProvider({
  root,processSnapshot,onReminder,
  async resolve(b){
   if(!accepts(b.scope,b.task))return;
   const grant=await resolveAuthorizedWindowsTurn(b);
   if(!grant)return;
   const {prepareDisplay,saveTarget}=await initializeTurn?.(b,grant)??{};
   if(await resolveAuthorizedWindowsTurn(b)!==grant)return;
   return {...grant,prepareDisplay,saveTarget:saveTarget??grant.saveTarget,stopped:()=>retireTurn(b)};
  },
  async onStop(binding,{confirmed,lastOperation,displayReturned,eventId,reportUnavailable}){
   retireTurn(binding);
   await mkdir(directory,{recursive:true,mode:0o700});
   const path=location(binding),temp=path+'.'+randomUUID();
   const last=lastOperation&&{id:lastOperation.id,status:lastOperation.status,progress:lastOperation.progress};
   await writeFile(temp,JSON.stringify({turn:binding.turn,confirmed,displayReturned,eventId,reportUnavailable,at:Date.now(),lastOperation:last}),
    {mode:0o600,flag:'wx',flush:true});
   await rename(temp,path);
   const value=last?.status;
   const outcome:DesktopWithdrawal['outcome']=!last?'none':
    value==='delivered'||value==='verified'||value==='refused'?value:'effect_unknown';
   for(const notify of listeners)notify(binding,{confirmed,outcome});
  }
 });
 if(provider.version!=='0.10.0')throw Error('desktop_provider_version_mismatch');
 return {...provider,accepts,reports:createReports(root),deliversReminders:!!onReminder,
  subscribe(listener){listeners.add(listener);return ()=>listeners.delete(listener);},
  async lastStop(b){
  const data=await readFile(location(b),'utf8').catch(error=>{
   if(error.code!=='ENOENT')throw error;
  });
  if(!data)return;
  const {confirmed,at,lastOperation,displayReturned,eventId,reportUnavailable}=JSON.parse(data);
  return {confirmed,at,lastOperation,displayReturned,eventId,reportUnavailable};
 }};
}

export async function configuredDesktopProvider(root:string,transfer?:TransferServer,initializeTurn?:InitializeTurn,onReminder?:DesktopOptions['onReminder']){
 if(!process.env.COFFEE_DESKTOP_ASSETS||process.env.PI_COFFEE_DESKTOP_SSH==='off')return;
 const tasks=process.env.PI_COFFEE_DESKTOP_TASKS?.split(',').map(s=>s.trim()).filter(Boolean);
 try{
  const file=process.env.PI_COFFEE_DESKTOP_DISPLAY_FILE;
  if(!initializeTurn&&file)initializeTurn=registeredDisplays(file,process.env.PI_COFFEE_DESKTOP_RDP_RUNTIME,
   await import('@pi-coffee/desktop-provider'));
  return await createV2DesktopProvider({root,transfer,tasks,initializeTurn,onReminder});
 }
 catch{console.warn('[pi-coffee] desktop_provider_unavailable: remote command and file tools remain available');}
}
