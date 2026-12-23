// Single-target Windows integration fixture. Run inside a private staging
// directory on the test PC. Host and device exchange the actual R14 protocol.
// The SSH harness forwards tool requests only. It never generates UI input.
import {spawn} from 'node:child_process';
import {createInterface} from 'node:readline';
import {createHash,randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {once} from 'node:events';
const [dir,key,exe]=process.argv.slice(2);
if(process.platform!=='win32'||!/^Coffee[A-Za-z0-9]{4,16}$/.test(key))throw Error('fixture');
const assets=resolve(dir);
const load=path=>import(pathToFileURL(join(assets,'package','provider',path)));
const {openWindows}=await load('session.mjs');
const {createChannel}=await load('transport.mjs');
const {prepareWindows}=await load('connect.mjs');
const {createDesktopProvider}=await load('index.mjs');
const root=resolve('proof-'+key),path=resolve(key+'.txt'),expectedText='Coffee R14 中文';
const signal=new AbortController().signal;
const binding={scope:'isolated',task:key,generation:'1',turn:randomUUID(),engine:'codex',runtimeId:randomUUID(),
 target:{purpose:'testing',revision:process.env.COMPUTERNAME,alias:'isolated'},signal,current:async()=>true};
const provider=await createDesktopProvider({root,resolve:async()=>undefined});
const grant={mode:'control',grantId:randomUUID(),platform:'windows',current:async()=>true,
 documentExecutable:exe,saveTarget:async()=>({path,expectedText})};
const print=v=>process.stdout.write(JSON.stringify(v)+'\n');
function launch(command){
 const prefix='powershell.exe ';
 if(!command.startsWith(prefix))throw Error('invalid_command');
 const child=spawn('powershell.exe',command.slice(prefix.length).split(' '),{stdio:['pipe','pipe','inherit'],windowsHide:true});
 child.stdin.on('error',()=>{});
 return child;
}
async function execute(command,input){
 const child=launch(command);
 let stdout='';
 child.stdout.setEncoding('utf8').on('data',v=>stdout+=v);
 child.stdin.end(input);
 const [code]=await once(child,'close');
 return {code,stdout};
}
const session=await openWindows({binding,grant,work:provider.work(binding),options:{root,assets,onStop:async (_,r)=>print({stop:r.confirmed,action:r.lastOperation?.status})},
 connect:async options=>{
  const {command}=await prepareWindows({execute,signal,assets});
  return createChannel(launch(command),options);
 }});
let active,observed,closed,save,unknown;
const seen=new Set([key]);
async function inspect({window,requestControl=false}){
 if(!seen.has(window)||requestControl&&window===key)throw Error('inspect_first');
 const result=await session.invoke({name:'desktop.inspect',arguments:{window,requestControl},signal});
 const r=result.result;
 active=undefined;
 if(r.status!=='observed')return {status:r.status,reason:r.reason,count:r.windowCount};
 if(!r.title?.includes(key))throw Error('changed_title');
 seen.add(r.windowId);observed=r;
 if(r.access==='control'&&requestControl)active=r;
 return {executor:r.executor,window:r.windowId,access:r.access,focused:r.focused,
  controls:r.controls.filter(c=>/document|textbox|edit|text.?area/i.test(c.role)).map(c=>({
   ref:c.id,role:c.role,actions:c.actions,empty:!c.value,match:c.value===expectedText,size:c.value?.length,
   truncated:c.valueTruncated})),count:r.controls.length,documents:r.documents};
}
async function run({op,ref}){
 const a=active;active=undefined;
 if(!a||a.access!=='control'||unknown)throw Error('control_required');
 let step;
 if(op==='set'||op==='type'){
  const matches=a.controls.filter(c=>c.id===ref&&c.actions.includes(op)&&!c.value&&!c.valueTruncated);
  if(matches.length!==1)throw Error('check_empty_document');
  step={op,ref,value:expectedText};
 }else if(op==='activate'&&!a.focused)step={op};
 else if(op==='save'&&!save&&a.focused&&a.controls.some(c=>c.value===expectedText))step={op:'keys',keys:['Ctrl+S']};
 else if(op==='close'&&a.focused&&save&&a.controls.some(c=>c.value===expectedText)){
  if(!a.documents?.complete||a.documents.tabs&&!a.documents.canCloseSelected)throw Error('check_document');
  step={op:'keys',keys:[a.documents.tabs?'Ctrl+W':'Alt+F4']};
 }
 else throw Error('invalid_step');
 const operationId=randomUUID();
 const {result:r}=await session.invoke({name:'desktop.run',operationId,arguments:{base:a.view,steps:[step]},signal});
 unknown=r.status==='effect_unknown';
 if(op==='save'&&r.effect==='disk_verified')save=operationId;
 if(op==='close'&&['window_closed','document_closed'].includes(r.effect))closed=true;
 return {executor:r.executor,status:r.status,reason:r.reason,effect:r.effect,dispatch:r.dispatch,progress:r.progress,bytes:r.fileEvidence?.bytes};
}
print({ready:provider.version,key});
const lines=createInterface({input:process.stdin});
for await(const line of lines){
 try{
  const {name,args={}}=JSON.parse(line);
  if(name==='stop')break;
  if(name==='coffee_desktop.inspect')print(await inspect(args));
  else if(name==='coffee_desktop.run')print(await run(args));
  else if(name==='reopen'&&save&&closed&&!unknown){
   const {result}=await session.reopen(save);
   print({status:result.status,effect:result.effect,reason:result.reason});
  }else if(name==='verify'&&save&&observed){
   const ok=await session.verifyReopenedText(save,{openedPath:path,ref:args.ref});
   const data=await readFile(path);
   print({ok,progress:(await session.receipt(save)).result?.progress,bytes:data.length,
    sha256:createHash('sha256').update(data).digest('hex')});
  }else if(name==='resources')print((await session.checkResources()).counts);
  else throw Error('invalid_request');
 }catch(e){print({error:e.message})}
}
await session.close();
await provider.shutdown();
process.stdin.destroy();
