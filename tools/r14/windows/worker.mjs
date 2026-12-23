// Interactive Windows worker. SSH relays a private stream. Only Cua issues UI
// actions. The Host, never the model, supplies document policy and identity.
import {createConnection,createServer} from 'node:net';
import {createInterface} from 'node:readline';
import {once} from 'node:events';
import {createHash} from 'node:crypto';
import {spawn} from 'node:child_process';
import {dirname,join,isAbsolute} from 'node:path';
import {openDriver} from './driver.mjs';
import {openGuard} from './guard.mjs';
import {cropPng} from './png.mjs';
import {createDesktop} from './desktop.mjs';
import {createWork} from './work.mjs';
import {resourceTracker} from './resources.mjs';

const pipe=process.argv[2];
if(process.platform!=='win32'||!/^\\\\\.\\pipe\\coffee-r14-[a-f0-9]{32}$/.test(pipe))throw Error('invalid_channel');
const socket=createConnection(pipe);
const life=new AbortController(),signal=life.signal;
const root=join(process.env.LOCALAPPDATA,'PI-Coffee','receipts');
let guard,client,work,tracker,writer,busy,closed,opened,spec,expiry;
const current=async()=>!signal.aborted&&client.current()&&await guard.current()&&!signal.aborted;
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
  const done=await Promise.allSettled([client?.close(),guard?.close()]);
  const confirmed=done.every(r=>r.status==='fulfilled'&&r.value!==false);
  if(confirmed&&writer?.listening)writer.close();
  if(id)respond({id,result:{confirmed}});
  socket.end();
  socket.unref();
  if(writer)writer.unref();
 });
}

async function begin({mode,binding,documentExecutable}){
 if(opened||!['control','view','background'].includes(mode)||binding?.target?.purpose!=='testing')
  throw Error('invalid_binding');
 opened=true;
 if(mode!=='view'){
  // Exclusive for this Windows user, across tasks and worker versions.
  writer=createServer(conn=>conn.destroy());
  const identity=createHash('sha256').update(process.env.LOCALAPPDATA.toLowerCase()).digest('hex').slice(0,24);
  writer.listen('\\\\.\\pipe\\coffee-windows-writer-'+identity);
  await once(writer,'listening').catch(()=>{throw Error('desktop_busy')});
 }
 guard=await openGuard({signal});
 tracker=resourceTracker({processIdentity:guard.birth});
 client=await openDriver({command:join(import.meta.dirname,'cua','cua-driver.exe'),args:['mcp','--legacy-mcp'],
  env:{...process.env,DO_NOT_TRACK:'1',CUA_DRIVER_RS_TELEMETRY_ENABLED:'false'},signal});
 if(!await current())throw Error('desktop_session_changed');
 const desktop=createDesktop({mode,current,call:client.call,supports:client.supports,guard:guard.guard,crop:cropPng});
 async function openDocument(path){
  if(!isAbsolute(path)||!await current())throw Error('binding_changed');
  const proc=spawn(documentExecutable,[path],{cwd:dirname(documentExecutable),stdio:'ignore',shell:false});
  await once(proc,'spawn');
  proc.unref();
  return tracker.register(proc.pid);
 }
 const approved=mode==='control'&&typeof documentExecutable==='string'&&/^[a-z]:\\[^"\r\n]+\.exe$/i.test(documentExecutable);
 work=await createWork({root,binding,mode,desktop,current,saveTarget:async()=>spec,openDocument:approved?openDocument:undefined});
 return {platform:'windows',assistantVersion:'0.9.2',driverVersion:client.version,executor:'cua',reopen:approved};
}

async function handle(name,args){
 if(name==='open')return begin(args);
 if(!work||!await current())throw Error('desktop_session_changed');
 spec=args.spec;
 try{
  switch(name){
   case 'inspect':return await work.inspect(args);
   case 'run':return await work.run(args);
   case 'receipt':return await work.receipt(args.id);
   case 'reopen':return await work.reopen(args.id);
   case 'verifyReopenedText':return await work.verifyReopenedText(args.id,{ref:args.ref});
   case 'resources':return (await tracker.snapshot()).summary;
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
