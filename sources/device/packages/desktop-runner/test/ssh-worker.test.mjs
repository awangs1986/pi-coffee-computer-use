import {test} from 'node:test';
import assert from 'node:assert/strict';
import {PassThrough} from 'node:stream';
import {randomUUID} from 'node:crypto';
import {once} from 'node:events';
import {SshWire} from '../ssh-wire.mjs';
import {serve} from '../connection.mjs';

test('an SSH worker serves observations and stops without a WSS reconnect or stale grant',async t=>{
 const a=new PassThrough(),b=new PassThrough(),host=new SshWire(a,b,'host'),worker=new SshWire(b,a,'device');
 let stopped=0;
 const d={maxAccess:'control',grant:()=>true,stop:()=>{stopped++;},call:async()=>({status:'observed',view:'approved'})};
 const connection=serve({wire:worker},d,'testing',()=>{},null);
 t.after(()=>connection.close());
 const next=async()=>JSON.parse((await once(host,'message'))[0].toString());
 const send=(body)=>host.send(JSON.stringify({epoch:'e',grant:'g',...body}));
 const hello=await next();assert.equal(hello.v,2);
 send({type:'ready'});const granted=next();send({type:'grant',access:'control'});
 assert.equal((await granted).type,'granted');
 const result=next();send({type:'call',id:randomUUID(),tool:'inspect',args:{}});
 assert.equal((await result).result.view,'approved');
 const ack=next();send({type:'stop'});assert.equal((await ack).type,'stopped');
 assert.equal(stopped,1);host.terminate();
});

test('a completed input survives a lost response and only a read-only receipt crosses reconnect',async t=>{
 const {mkdtemp,rm}=await import('node:fs/promises');
 const {tmpdir}=await import('node:os');
 const {join}=await import('node:path');
 const {createHash}=await import('node:crypto');
 const {Journal}=await import('../receipts.mjs');
 const dir=await mkdtemp(join(tmpdir(),'coffee-ssh-receipt-'));
 t.after(()=>rm(dir,{recursive:true,force:true}));
 const id=randomUUID(),grant=randomUUID(),args={base:'unique',steps:[{op:'menu',value:'save'}]};
 let count=0;
 const open=async()=>{
   const a=new PassThrough(),b=new PassThrough();
   const host=new SshWire(a,b,'host'),worker=new SshWire(b,a,'device'),journal=new Journal(dir);
   const d={maxAccess:'control',grant:()=>true,stop(){},receipt:(...values)=>journal.read(...values),
    call:async(g,op,tool,plan)=>{
     const record=await journal.lookup(g,op,plan);
     if(record.result)return record.result;
     count++;
     await record.save('verified',1);
     worker.terminate();
     return {status:'verified'};
    }};
   const connection=serve({wire:worker},d,'fixture',()=>{},null);
   t.after(()=>{connection.close();host.terminate();});
   await once(host,'message');
   const epoch=randomUUID();
   host.send(JSON.stringify({type:'ready',epoch}));
   return {host,send:m=>host.send(JSON.stringify({...m,epoch}))};
 };
 const first=await open(), granted=once(first.host,'message');
 first.send({type:'grant',grant,access:'control'});await granted;
 const closed=once(first.host,'close');
 first.send({type:'call',id,grant,tool:'run',args});await closed;
 const second=await open(),reply=once(second.host,'message');
 second.send({type:'receipt',query:randomUUID(),previousGrant:grant,id,
  digest:createHash('sha256').update(JSON.stringify(args)).digest('hex')});
 assert.deepEqual(JSON.parse((await reply)[0]).result,{status:'verified',verifiedThrough:1});
 assert.equal(count,1);
});
