import {openScheduler} from './scheduler.mjs';
// Interactive Windows worker. SSH relays a private stream. Only Cua issues UI
// actions. The Host, never the model, supplies document policy and identity.
import {createConnection,createServer} from 'node:net';
import {createInterface} from 'node:readline';
import {once} from 'node:events';
import {createHash,randomUUID} from 'node:crypto';
import {readFile,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {openDriver} from './driver.mjs';
import {openGuard} from './guard.mjs';
import {cropPng} from './png.mjs';
import {createDesktop} from './desktop.mjs';
import {createWork} from './work.mjs';
import {createLauncher} from './launcher.mjs';
import {createTracker} from './processes.mjs';

const pipe=process.argv[2];
if(process.platform!=='win32'||!/^\\\\\.\\pipe\\coffee-r14-[a-f0-9]{32}$/.test(pipe))throw Error('invalid_channel');
const instance=process.argv[3],workerId=randomUUID();
if(!/^[a-f0-9]{64}$/i.test(instance))throw Error('invalid_login');
const socket=createConnection(pipe);
const life=new AbortController(),signal=life.signal;
const root=join(process.env.LOCALAPPDATA,'PI-Coffee','receipts');
let scheduler,guard,client,work,tracker,writer,busy,closed,opened,spec,expiry,desktop,stopFile;
const current=async()=>!signal.aborted&&scheduler?.current()&&client.current()&&await guard.current()&&!signal.aborted;
const safe=error=>/^[a-z][a-z0-9_]{1,63}$/.test(error?.message)?error.message:'device_error';
function respond(msg){
 if(!socket.destroyed)socket.write(JSON.stringify(msg)+'\n');
}
function heartbeat(){
 clearTimeout(expiry);
 expiry=setTimeout(()=>stop(),30000);
}
function stop(id){
 return closed??=Promise.resolve().then(async()=>{
  clearTimeout(expiry);
  life.abort();
  await busy?.catch(()=>{});
  const done=await Promise.allSettled([desktop?desktop.stop():client?.close(),guard?.close(),scheduler?.close()]);
  let confirmed=done.every(r=>r.status==='fulfilled'&&r.value!==false);
  if(confirmed&&stopFile){
   try{await writeFile(stopFile,workerId,{mode:0o600,flush:true})}catch{confirmed=false}
  }
  if(confirmed&&writer?.listening)writer.close();
  if(id)respond({id,result:{confirmed}});
  socket.end();
  socket.unref();
  if(writer)writer.unref();
 });
}

async function begin({mode,binding,documentExecutable,previousWorker,expectedInstance}){
 if(mode!=='view')throw Error('read_only_candidate');
 if(opened||!['control','view','background'].includes(mode)||!binding?.target?.purpose)
  throw Error('invalid_binding');
 opened=true;
 if(expectedInstance&&expectedInstance!==instance)throw Error('login_changed');
 if(mode!=='view'){
  // Exclusive for this Windows user, across tasks and worker versions.
  writer=createServer(conn=>conn.destroy());
  const identity=createHash('sha256').update(process.env.LOCALAPPDATA.toLowerCase()).digest('hex').slice(0,24);
  writer.listen('\\\\.\\pipe\\coffee-windows-writer-'+identity);
  await once(writer,'listening').catch(()=>{throw Error('desktop_busy')});
  const key=createHash('sha256').update(JSON.stringify([binding.scope,binding.task,binding.generation,
   binding.target.revision,instance])).digest('hex');
  const path=join(root,'stop-'+key);
  if(previousWorker&&(await readFile(path,'utf8').catch(()=>null))!==previousWorker)throw Error('stop_unknown');
  stopFile=path;
 }
 scheduler=await openScheduler({signal});
 guard=await openGuard({signal});
 tracker=createTracker({guard});
 client=await openDriver({command:join(import.meta.dirname,'cua','cua-driver.exe'),args:['mcp','--legacy-mcp'],
  env:{...process.env,DO_NOT_TRACK:'1',CUA_DRIVER_RS_TELEMETRY_ENABLED:'false'},signal});
 if(!await current())throw Error('desktop_session_changed');
 const saveTarget=async()=>spec;
 const launcher=createLauncher({mode,current,tracker,guard,call:client.call,documentExecutable,signal,saveTarget});
 desktop=launcher.wrap(createDesktop({scheduler,mode,current,call:client.call,supports:client.supports,
  guard:guard.guard,crop:cropPng,stop:client.close}));
 work=await createWork({root,binding,mode,desktop,current,saveTarget,openDocument:launcher.openDocument});
 return {platform:'windows',assistantVersion:scheduler.identity.version,scheduler:scheduler.identity,driverVersion:client.version,executor:'cua',
  capabilities:desktop.capabilities(),instance,workerId,reopen:mode==='control'};
}

async function handle(name,args){
 if(name==='open')return begin(args);
 const unavailable=!work||!client.current()?'driver_disconnected':
  !await current()?'desktop_session_changed':undefined;
 if(unavailable){
  // Only this pre-dispatch branch can attest that a stale channel sent no input.
  if(name==='run'||name==='reopen')return {status:'refused',reason:unavailable,dispatch:'not_sent',canReplay:false};
  throw Error(unavailable);
 }
 spec=args.spec;
 try{
  switch(name){
   case 'inspect':return await work.inspect(args);
   case 'run':
   case 'reopen':{
    const result=await (name==='run'?work.run(args):work.reopen(args.id));
    return {...result,_launches:tracker.drain()};
   }
   case 'receipt':return await work.receipt(args.id);
   case 'reconcile':return await work.reconcile(args.id,args);
   case 'verifyReopenedText':return await work.verifyReopenedText(args.id,{ref:args.ref});
   case 'resources':return tracker.snapshot(args.pids);
   default:throw Error('unsupported_tool');
  }
 }finally{spec=undefined}
}

socket.on('error',()=>stop());
socket.on('close',()=>stop());
const lines=createInterface({input:socket});
lines.on('close',()=>stop());
heartbeat();
lines.on('line',line=>{
 if(closed)return;
 if(line.length>2*1024*1024)return void stop();
 let msg;
 try{msg=JSON.parse(line)}catch{return void stop()}
 if(!msg||typeof msg!=='object')return void stop();
 heartbeat();
 if(msg.name==='ping')return;
 const {id,name,args={}}=msg;
 if(!Number.isSafeInteger(id)||id<1)return void stop();
 if(name==='close')return void stop(id);
 if(busy)return respond({id,error:'desktop_busy'});
 busy=handle(name,args).then(result=>respond({id,result}),e=>respond({id,error:safe(e)})).finally(()=>{busy=undefined});
});
