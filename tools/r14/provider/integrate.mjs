// Apply the Windows adapter only to a verified, extracted R13.2 package.
// Keep the existing POSIX payload and its separate assistant handshake.
import {readFile,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import assert from 'node:assert/strict';

export async function integrate(dir){
 const main=join(dir,'provider/index.mjs'),types=join(dir,'provider/index.d.mts');
 let body=await readFile(main,'utf8');
 const change=(from,to)=>{
  assert.equal(body.split(from).length,2,'unexpected Provider entry: '+from);
  body=body.replace(from,()=>to);
 };
 change("const version='0.12.0';",`import {connectWindows} from './connect.mjs';
import {openWindows} from './session.mjs';
const version='0.13.1';`);
 change("status.assistantVersion!==version","status.assistantVersion!=='0.12.0'");
 change("   grants.set(binding,grant);\n   try{return await base.open(binding)}finally{grants.delete(binding)}",`   if(!grant.grantId||!grant.withConnection)throw Error('connection_required');
   const session=await openWindows({binding,grant,options,work:base.work(binding),resources:base.resources,
    connect:connectWindows,onClose:s=>{if(sessions.get(key)===s)sessions.delete(key)}});
   if(shutting||sessions.has(key)||binding.signal.aborted){await session.close();throw Error('desktop_busy')}
   sessions.set(key,session);
   return session;`);
 change("const grants=new WeakMap(),sessions=new Map();","const sessions=new Map();");
 change("createWindows({...options,resolve:b=>grants.get(b)??options.resolve(b)})","createWindows(options)");
 const directive=body.split('\n').find(s=>s.includes("if(c.name==='desktop.run')"));
 change(directive,`  if(c.name==='desktop.run')c.description='Use one action from the latest control view. If launchRef is offered use launch with that ref, then inspect again. Prefer set, invoke or select in background. For pixel input use a fresh focused crop with waitChange. Inspect again after an action. Never replay an unknown action.';`);
 change("const last=await session.receipt(operationId);",`if(session.reopen){
   // Receipt lookup must never start a display or silently transfer a write.
   const checkpoint=await session.resumeReceipt(operationId);
   if(checkpoint.next==='inspect')return {...checkpoint,session};
   await session.close();
   return checkpoint;
  }
  const last=await session.receipt(operationId);`);
 await writeFile(main,body);
 const ts=(await readFile(types,'utf8')).replace(" posixPolicy?:PosixPolicy;"," posixPolicy?:PosixPolicy;\n documentExecutable?:string;");
 const windows=join(dir,'windows/index.d.mts');
 const contract=await readFile(windows,'utf8');
 assert(contract.includes('  receipt(operationId:string):Promise<DesktopReply>;'));
 await writeFile(windows,contract.replace('  receipt(operationId:string):Promise<DesktopReply>;',
  '  receipt(operationId:string):Promise<DesktopReply>;\n  reopen?(operationId:string):Promise<DesktopReply>;\n  reconcile?(operationId:string):Promise<unknown>;'));
 await writeFile(types,ts);
 async function patch(name,anchor,replacement){
  const path=join(dir,'windows',name);
  const text=await readFile(path,'utf8');
  assert.equal(text.split(anchor).length,2,'unexpected '+name);
  await writeFile(path,text.replace(anchor,()=>replacement));
 }
 await patch('processes.mjs','    probe(binding){',`    pids(binding){
      return update(binding,state=>[...new Set(state.rows.map(r=>r.pid).filter(validPid))]);
    },
    probe(binding){`);
 await patch('processes.d.mts','export interface ProcessTracker {',
  'export interface ProcessTracker {\n  pids(binding:Owner):Promise<number[]>;');
 const extra=['executor','source','route','fallbackReason','effect'];
 await patch('reports.mjs','dispatch:token(reply.result?.dispatch)};',
  'dispatch:token(reply.result?.dispatch),'+extra.map(k=>k+':token(reply.result?.'+k+')').join(',')+'};');
 await patch('reports.d.mts','readonly dispatch?:string;',
  'readonly dispatch?:string;\n    '+extra.map(k=>'readonly '+k+'?:string;').join('\n    '));
}
