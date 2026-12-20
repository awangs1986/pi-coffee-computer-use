// Canonical device + Host framing. No HTTP listener or shell request method.
// Each length is the size of a single bounded UTF-8 JSON packet, big endian.
import {EventEmitter} from 'node:events';
import {createHash} from 'node:crypto';
const limit=65536, slice=12288, maxImage=262144;
const uuid=/^[a-f0-9-]{36}$/;
const fromHost=new Set(['ready','grant','call','receipt','stop','renew']);
const terminal=new Set(['desktop_session_disconnected','desktop_session_locked','desktop_login_required',
  'desktop_display_unavailable','desktop_input_unavailable','desktop_session_unknown','desktop_stopped','desktop_busy']);
const fromDevice=new Set(['result','receipt','granted','stopped']);
export function packet(value){
  const body=Buffer.from(JSON.stringify(value));
  if(body.length>limit)throw Error('desktop_frame_limit');
  const header=Buffer.alloc(4);
  header.writeUInt32BE(body.length);
  return Buffer.concat([header,body]);
}

export class SshWire extends EventEmitter {
  #hello; #read; #write; #role; #pending; #chunks=[]; #size=0;
  #header=Buffer.alloc(4); #used=0; #length=0; #sending=false; #active;
  #last; #serial=0; #unanswered=false;
  readyState=1;
  constructor(input,output,role){
    super();
    if(role!=='host'&&role!=='device')throw Error('desktop_wire_role');
    this.#role=role;this.#read=input;this.#write=output;
    for(const stream of new Set([input,output])){
      stream.once('error',()=>this.terminate());
      stream.once('close',()=>this.terminate());
    }
    input.once('end',()=>this.terminate());
    input.on('data',bytes=>{
      try{this.#parse(bytes);}catch{this.reason='desktop_ssh_protocol';this.terminate();}
    });
  }
  #parse(bytes){
    if(!Buffer.isBuffer(bytes))throw Error();
    let i=0;
    while(i<bytes.length&&this.readyState===1){
      if(this.#used<4){
        const take=Math.min(4-this.#used,bytes.length-i);
        bytes.copy(this.#header,this.#used,i,i+take);i+=take;this.#used+=take;
        if(this.#used!==4)return;
        this.#length=this.#header.readUInt32BE();
        if(!this.#length||this.#length>limit)throw Error();
      }
      const take=Math.min(this.#length-this.#size,bytes.length-i);
      if(take){this.#chunks.push(bytes.subarray(i,i+take));i+=take;this.#size+=take;}
      if(this.#size!==this.#length)continue;
      const data=Buffer.concat(this.#chunks,this.#size);
      this.#used=0;this.#size=0;this.#chunks=[];
      const frame=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(data));
      this.#receive(frame);
    }
  }
  #receive(frame){
    if(frame?.v!==1)throw Error();
    const host=this.#role==='host';
    if(frame.k==='ping'&&!host){this.emit('ping');this.#push({k:'pong',serial:frame.serial});return;}
    if(frame.k==='pong'&&host){
      if(this.#unanswered&&frame.serial===this.#serial){
        this.#unanswered=false;
        this.emit('pong');
      }
      return; // Older replies cannot extend the current liveness deadline.
    }
    if(frame.k==='terminal'&&host){
      this.reason=terminal.has(frame.reason)?frame.reason:'desktop_session_unknown';
      this.terminate();return;
    }
    if(frame.k==='chunk'&&host)return this.#acceptImage(frame);
    if(frame.k!=='rpc'||!frame.body||typeof frame.body!=='object')throw Error();
    const m=frame.body;
    const hello=host&&m.v===2&&m.type===undefined&&typeof m.window==='string';
    if(!hello&&!(host?fromDevice:fromHost).has(m.type))throw Error();
    if(m.type==='call'&&(!['inspect','run'].includes(m.tool)||!uuid.test(m.id)))throw Error();
    if(this.#pending&&m.type==='result')throw Error();
    if(m.type==='stop'||m.type==='stopped')this.#pending=undefined;
    const body=Buffer.from(JSON.stringify(m));
    // The supervisor may still be confirming the lease when the client
    // greets us. Buffer only one bounded hello, never a result or command.
    if(this.#hello)throw Error();
    if(hello&&!this.listenerCount('message')){
      if(body.length>4096)throw Error();
      this.#hello=body;
      return;
    }
    this.emit('message',body,false);
  }
  takeHello(){
    const hello=this.#hello;
    this.#hello=undefined;
    return hello;
  }
  #acceptImage(f){
    if(!uuid.test(f.id)||!Number.isInteger(f.total)||f.total<8||f.total>maxImage||
       !['image/png','image/jpeg'].includes(f.mimeType)||!(/^[0-9a-f]{64}$/).test(f.digest)||
       typeof f.data!=='string'||!f.data.length||f.data.length>slice*4/3)throw Error();
    const chunk=Buffer.from(f.data,'base64');
    if(chunk.toString('base64')!==f.data||chunk.length!==Math.min(slice,f.total-f.offset))throw Error();
    const p=this.#pending??={id:f.id,mimeType:f.mimeType,digest:f.digest,total:f.total,offset:0,data:Buffer.alloc(f.total)};
    if(p.offset!==f.offset||p.id!==f.id||p.digest!==f.digest||p.mimeType!==f.mimeType||p.total!==f.total)throw Error();
    chunk.copy(p.data,p.offset);p.offset+=chunk.length;
    if(p.offset===p.total){
      if(createHash('sha256').update(p.data).digest('hex')!==p.digest||
        (p.mimeType==='image/png'?p.data.readUInt32BE()!==0x89504e47:p.data.readUInt16BE()!==0xffd8))throw Error();
      this.#pending=undefined;this.emit('image',p);
    }
  }
  #push(value,done){
    if(this.readyState!==1){done?.(Error('desktop_offline'));return;}
    try{
      if(this.#write.writableLength>limit*2)throw Error();
      this.#write.write(packet({v:1,...value}),done);
    }catch{done?.(Error('desktop_stream_closed'));this.terminate();}
  }
  send(text){
    const body=JSON.parse(text);
    this.#push({k:'rpc',body});
  }
  ping(){
    if(this.#unanswered)return;
    this.#unanswered=true;
    this.#push({k:'ping',serial:++this.#serial});
  }
  async upload(id,{data,mimeType},signal){
    if(this.#role!=='device'||this.#sending||!uuid.test(id)||!Buffer.isBuffer(data)||
      data.length<8||data.length>maxImage||!['image/png','image/jpeg'].includes(mimeType))throw Error('desktop_image_invalid');
    const digest=createHash('sha256').update(data).digest('hex');
    this.#sending=true;
    try{
      for(let offset=0;offset<data.length;offset+=slice){
        signal.throwIfAborted();
        const part=data.subarray(offset,offset+slice).toString('base64');
        await new Promise((ok,fail)=>{
          this.#active=fail;
          const timeout=setTimeout(()=>this.terminate(),5000);
          this.#last=timeout;
          this.#push({k:'chunk',id,offset,total:data.length,mimeType,digest,data:part},err=>{
            clearTimeout(timeout);this.#active=undefined;
            if(err)fail(err);else setImmediate(ok);
          });
        });
      }
    }finally{this.#sending=false;clearTimeout(this.#last);this.#active=undefined;}
  }
  async retire(reason){
    if(this.#role!=='device'||this.readyState!==1)return;
    // This notice carries a reason, never confirmation of a completed action.
    await new Promise(done=>{
      const timer=setTimeout(done,300);
      this.#push({k:'terminal',reason:terminal.has(reason)?reason:'desktop_session_unknown'},()=>{
        clearTimeout(timer);done();
      });
    });
    this.terminate();
  }
  terminate(){
    if(this.readyState===3)return;
    this.readyState=3;this.#hello=undefined;
    this.#active?.(Error('desktop_offline'));
    this.#read.destroy();this.#write.destroy();
    this.#pending=undefined;this.#chunks=[];
    this.emit('close');
  }
}
