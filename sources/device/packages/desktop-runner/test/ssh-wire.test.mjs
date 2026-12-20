import assert from 'node:assert/strict';
import {test} from 'node:test';
import {PassThrough} from 'node:stream';
import {once} from 'node:events';
import {randomUUID} from 'node:crypto';
import {SshWire,packet} from '../ssh-wire.mjs';

function pair(t){
 const a=new PassThrough(), b=new PassThrough();
 const host=new SshWire(a,b,'host');
 const device=new SshWire(b,a,'device');
 t.after(()=>{host.terminate();device.terminate();});
 return {a,b,host,device};
}
test('SSH framing accepts fragmented UTF-8, multiple messages and a cumulative MiB',async t=>{
 const {a,host}=pair(t);
 const row=packet({v:1,k:'rpc',body:{type:'result',status:'你好'}});
 const got=[];
 host.on('message',b=>got.push(JSON.parse(b.toString()).status));
 for(const byte of row)a.write(Buffer.of(byte));
 a.write(Buffer.concat([row,row]));
 assert.deepEqual(got,['你好','你好','你好']);
 for(let i=0;i<200;i++)a.write(packet({v:1,k:'rpc',body:{type:'result',status:'z'.repeat(7000)}}));
 assert.equal(got.length,203);
});
test('SSH rejects unknown versions, shell methods, invalid lengths and opposite direction',t=>{
 for(const input of [Buffer.from([0,3,0,1]),packet({v:9,k:'rpc',body:{type:'result'}}),
    packet({v:1,k:'rpc',body:{type:'exec'}}),packet({v:1,k:'rpc',body:{type:'call'}})]){
   const {a,host}=pair(t);a.write(input);assert.equal(host.readyState,3);
 }
});
test('ordered image is checked before the result, ping works across chunks',async t=>{
 const {host,device}=pair(t);
 const id=randomUUID(),data=Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),Buffer.alloc(240000,8)]);
 const seen=once(host,'image'),pong=once(host,'pong');
 const upload=device.upload(id,{data,mimeType:'image/png'},new AbortController().signal);
 host.ping();await pong;await upload;
 const [pic]=await seen;
 assert.equal(pic.id,id);assert.deepEqual(pic.data,data);
});
test('a partial image or a disconnected stream cannot supply a valid image',async t=>{
 const {a,host}=pair(t);
 let count=0;host.on('image',()=>count++);
 const closed=once(host,'close');
 a.write(packet({v:1,k:'chunk',id:randomUUID(),offset:0,total:12,mimeType:'image/png',digest:'0'.repeat(64),data:'iVBORw0KGgo='}));
 a.end();await closed;assert.equal(count,0);
});

test('stop travels during image upload and cancels the remaining chunks',async t=>{
 const {host,device,a}=pair(t);
 const mark=new AbortController();
 let images=0,gotStop=false;
 host.on('image',()=>images++);
 device.on('message',value=>{
   if(JSON.parse(value).type==='stop'){gotStop=true;mark.abort();}
 });
 a.once('data',()=>host.send(JSON.stringify({type:'stop',grant:'g'})));
 const data=Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),Buffer.alloc(200000)]);
 await assert.rejects(device.upload(randomUUID(),{data,mimeType:'image/png'},mark.signal));
 assert.equal(gotStop,true);assert.equal(images,0);
});

test('a delayed heartbeat survives another sweep and cannot be replayed to extend health',t=>{
 const {host,a,b}=pair(t);
 b.pause();
 let pongs=0;host.on('pong',()=>pongs++);
 host.ping();host.ping();
 a.write(packet({v:1,k:'pong',serial:1}));
 assert.equal(host.readyState,1);
 assert.equal(pongs,1);
 a.write(packet({v:1,k:'pong',serial:1}));
 assert.equal(pongs,1);
});
test('a corrupt or out-of-order chunk cannot give the model a usable frame',t=>{
 for(const offset of [0,1]){
  const {host,a}=pair(t);
  let seen=false;host.on('image',()=>{seen=true;});
  a.write(packet({v:1,k:'chunk',id:randomUUID(),offset,total:8,mimeType:'image/png',digest:'0'.repeat(64),data:'iVBORw0KGgo='}));
  assert.equal(host.readyState,3);
  assert.equal(seen,false);
 }
});
test('the Windows terminal event can only report a fixed state and always retires the channel',async t=>{
 for(const reason of ['desktop_busy','desktop_display_unavailable','desktop_session_locked','desktop_session_disconnected','desktop_stopped','raw-window-title']){
  const {host,device}=pair(t);
  const closed=once(host,'close');
  await device.retire(reason);
  await closed;
  assert.equal(host.reason,reason==='raw-window-title'?'desktop_session_unknown':reason);
  assert.equal(host.readyState,3);
 }
});

test('only one bounded early hello can be held while checking a console reservation',t=>{
 const {host,a}=pair(t);
 const hello=packet({v:1,k:'rpc',body:{v:2,window:'hidden',marker:randomUUID()}});
 a.write(hello);
 a.write(hello);
 assert.equal(host.readyState,3);
 assert.equal(host.takeHello(),undefined);
});
