import {createServer,type Server} from 'node:https';
import {createServer as localServer,type Server as HttpServer} from 'node:http';
import {createHash,createHmac,randomBytes,randomUUID} from 'node:crypto';
import {readFile,rename,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {isIPv4} from 'node:net';
import {WebSocketServer,WebSocket} from 'ws';
import {DesktopOperations,type Operation} from './operations.js';
import {AgentChannels,taskKey as key,type Identity,type Channel,type Purpose,type Target} from './agents.js';
import {probeFacts} from './session-probe.js';
import {Diagnostics,managedFailure,describe,pairingFailure,recovery,sessionAction,sessionFailure,trace} from './diagnostics.js';
import {SshWire} from './ssh-wire.mjs';
import {handshake,remoteChannel,sshReason,wireSession} from './ssh-session.js';
import {PreparationFailure,type DedicatedConsole} from './dedicated.js';
import {identity} from './identity.js';

type Device={id:string;scope:string;name:string;fingerprint:string;revoked?:boolean;
  pending?:{key:string;cert:string;until:number}};
const active=(d:Device)=>!d.revoked&&!d.pending;
type Match=(marker:string)=>Promise<(()=>Promise<boolean>)&{desktop?:string}>;
// The Host shares one operation journal across all users and providers.
// Physical ownership cannot depend on the per-task SSH slot or a socket nonce.
type Writers=Map<string,{grant:string;holder:string;stopping:boolean;unconfirmed?:string}>;
const writers=new WeakMap<DesktopOperations,Writers>();
type Socket={marker?:string;receiptLookup:boolean;
  querying?:{id:string;query:string;done:(value?:Result)=>void};ws:WebSocket|SshWire;device:Device;window:string;maxAccess:'control'|'view';epoch:string;last:number;
  stopping?:{grant:string;finish:(ack:boolean)=>void}};
const receiptSession=(link:Socket)=>link.ws instanceof SshWire?wireSession.get(link.ws)??link.epoch:link.epoch;
type DocumentDialog={parent:string;opening:boolean;window?:string;save?:string;cancel?:string;open?:string};
type Lease={windowId?:string;dialog?:DocumentDialog;tabs?:Set<string>;desktop:string;view?:string;dispatching?:boolean;purpose:Purpose;engine:string;accept?:(ok:boolean)=>void;link:Socket;scope:string;task:string;access:'control'|'view';id:string;token:string;expires:number;ready:boolean;readyBy:number;
  current:()=>Promise<boolean>;pending?:{id:string;image?:{mimeType:string;data:string};done:(v:Result)=>void}};
type Result={status:string;[k:string]:unknown};
export type Options={ssh?:'all'|'registry';manual?:boolean;root:string;bind:string;port:number;provider?:'hcu';operations?:DesktopOperations;managed?:DedicatedConsole};
type Request={action:string;foreground?:boolean;confirmed?:boolean;requestId?:string;purpose?:string;runnerId?:string;device?:string;conversationId?:string;access?:string;grant?:string;epoch?:string};
const secret=()=>randomBytes(32).toString('base64url');
const validText=(v:unknown,n:number):v is string=>typeof v==='string'&&v.length>0&&v.length<=n&&!/[\x00-\x1f]/.test(v);


// Only retain opaque refs from a complete, authenticated observation after
// the assistant confirmed a document dialog. Never trust a model's label.
function observeDialog(g:Lease,result:Result){
  g.windowId=validText(result.windowId,128)?result.windowId:undefined;
  const dialog=g.dialog;
  g.tabs=undefined;
  if(dialog)dialog.save=dialog.cancel=dialog.open=undefined;
  const controls=result.controls;
  if(result.delta||result.truncated||result.offset||!Array.isArray(controls))return;
  if(!dialog){
    g.tabs=new Set(controls.filter(c=>['tabitem','tab'].includes(c?.role)&&c.enabled===true&&validText(c.id,128)&&
      Array.isArray(c.actions)&&c.actions.includes('invoke')&&controls.filter(other=>other?.id===c.id).length===1).map(c=>c.id));
    return;
  }
  if(!g.windowId||g.windowId===dialog.parent||dialog.window&&dialog.window!==g.windowId)return;
  dialog.window=g.windowId;
  const unique=(name:RegExp)=>{
    const buttons=controls.filter(c=>c?.role==='button'&&c.enabled===true&&validText(c.id,128)&&
      typeof c.name==='string'&&name.test(c.name)&&Array.isArray(c.actions)&&c.actions.includes('invoke'));
    if(buttons.length===1&&controls.filter(c=>c?.id===buttons[0].id).length===1)return buttons[0].id as string;
  };
  if(dialog.opening){dialog.open=unique(/^(open|打开)$/i);return;}
  dialog.save=unique(/^(save|保存)$/i);
  dialog.cancel=unique(/^(cancel|取消)$/i);
}

/** Each device initiates one authenticated connection. A grant is not transferable to a new socket. */
export class WindowTransport {
  private tls?:Awaited<ReturnType<typeof identity>>;
  private api?:Server;
  private local?:HttpServer;
  private readonly sockets=new WebSocketServer({noServer:true,maxPayload:16384,perMessageDeflate:false});
  private readonly codes=new Map<string,{scope:string;until:number}>();
  private readonly devices=new Map<string,Device>();
  private readonly sshDevices=new Map<string,Device>();
  private readonly pairing=new Map<string,Promise<unknown>>();
  private readonly launching=new Map<string,Promise<string|undefined>>();
  private readonly links=new Map<string,Socket>();
  private readonly transferred=new WeakSet<Channel>();
  private readonly agents=new AgentChannels(channel=>{
    const {scope,task}=channel;
    if(!channel.registry||this.transferred.has(channel)){this.stop(scope,task);return;}
    // AgentChannels removes the lookup entry before this callback. Use the
    // retiring channel itself and never retain its token or callbacks.
    if(!channel.stopped||!this.withdrawals.has(key(scope,task)))
      void this.finishWithdrawal(scope,task,channel);
  },({scope,task,engine})=>{
    const grant=this.grants.get(key(scope,task));
    if(!grant||grant.accept)return;
    if(grant.engine!==engine||grant.expires<=Date.now()||!grant.ready&&grant.readyBy<=Date.now())void this.revoke(grant);
    else grant.ready=true;
  });
  // A socket closing is not an acknowledged stop. Fence both the device
  // and the task while its local 15s grant/watchdog could still be live.
  private readonly draining=new Map<string,{task:string;until:number}>();
  private stopping(scope:string,task:string){
    const holder=key(scope,task);
    for(const fence of this.draining.values())if(fence.task===holder)return true;
    // The short-lived socket watchdog is not proof that input stopped.
    for(const writer of this.writers.values())if(writer.holder===holder)return writer.unconfirmed===holder;
    return this.operations.outstanding('task',holder);
  }
  private readonly grants=new Map<string,Lease>();
  private ticker?:NodeJS.Timeout;
  private writes=Promise.resolve();
  private readonly preparing=new WeakSet<Channel>();
  private readonly diagnostics=new Diagnostics();
  private readonly operations:DesktopOperations;
  private readonly writers:Writers;
  constructor(private readonly config:Options){
    config.managed?.register(config.provider??'primary');
    this.operations=config.operations??new DesktopOperations(config.root);
    this.writers=writers.get(this.operations)??new Map();
    writers.set(this.operations,this.writers);
  }
  get enabled(){return !!this.ticker&&(!!this.api?.listening||!!this.config.ssh)&&!!this.local?.listening;}
  get port(){const a=this.api?.address();return a&&typeof a!=='string'?a.port:0;}

  async start(){
    const {bind,port,root}=this.config;
    if(this.config.manual===false&&!this.config.ssh)throw Error('Desktop transport required');
    if(this.config.manual!==false){
      try{
        const api=this.api=await this.manualServer(root,bind);
        await new Promise<void>((ok,fail)=>api.once('error',fail).listen(port,bind,()=>{api.off('error',fail);ok();}));
      }catch(error){
        // Never replace damaged profiles. SSH uses separate identities and
        // remains usable when a legacy certificate or listener is unavailable.
        this.api=undefined;
        this.tls=undefined;
        this.devices.clear();
        if(!this.config.ssh)throw error;
        console.warn('Manual desktop sharing unavailable. SSH remains isolated.');
      }
    }
    const local=this.local=localServer((req,res)=>{
      res.setHeader('content-type','application/json');
      const channel=this.agents.find(req.headers.authorization);
      const lease=[...this.grants.values()].find(g=>!g.accept&&req.headers.authorization==='Bearer '+g.token);
      if(req.method!=='POST'||req.url!=='/desktop'||(!channel&&!lease)){res.writeHead(403);res.end('{}');return;}
      req.on('error',()=>{});
      let body='';
      req.setEncoding('utf8');
      req.on('data',chunk=>{body+=chunk;if(body.length>32768)req.destroy();});
      req.on('end',()=>{
        void (async()=>{
          const {tool,args}=JSON.parse(body);
          if(channel){
            if(!await this.agents.valid(channel))throw Error();
            if(tool==='registered'&&channel.engine==='pi'&&JSON.stringify(args)==='["inspect","run","status"]'){
              this.agents.report(channel,true);
              res.end('{"status":"ready"}');return;
            }
            res.end(JSON.stringify(await this.agentCall(channel,tool,args,res)));
            return;
          }
          if(!lease)throw Error();
          if(res.destroyed||!await lease.current()||this.grants.get(key(lease.scope,lease.task))!==lease||lease.expires<=Date.now()){
            void this.revoke(lease);throw Error();
          }
          if(tool==='registered'&&lease.engine!=='codex'){
            const expected=lease.access==='control'?['inspect','run']:['inspect'];
            if(JSON.stringify(args)!==JSON.stringify(expected)||(!lease.ready&&Date.now()>=lease.readyBy))throw Error();
            lease.ready=true;
            res.end('{"status":"ready"}');return;
          }
          if(!['run','inspect'].includes(tool))throw Error();
          const result=await this.request(lease,tool,args,res);
          res.end(JSON.stringify(result));
        })().catch(()=>{res.writeHead(409);res.end('{"status":"refused"}');});
      });
    });
    try{
      await new Promise<void>((ok,fail)=>local.once('error',fail).listen(0,'127.0.0.1',()=>{local.off('error',fail);ok();}));
    }catch(e){await this.close();throw e;}
    this.ticker=setInterval(()=>this.sweep(),1000);
    this.ticker.unref();
  }

  private async manualServer(root:string,bind:string){
    // Dedicated private listener. Never fall back to a wildcard bind.
    if(!isIPv4(bind)||! /^(?:127\.|10\.|192\.168\.|172\.(?:1[6-9]|2[0-9]|3[01])\.)/.test(bind))throw Error('Private desktop address required');
    this.tls=await identity(root);
    const stored=await readFile(join(root,'devices.json'),'utf8').catch(e=>{if(e.code!=='ENOENT')throw e;return '[]';});
    for(const d of JSON.parse(stored) as Device[])this.devices.set(d.id,d);
    const {cert,key:privateKey}=this.tls;
    const api=createServer({key:privateKey,cert,ca:cert,minVersion:'TLSv1.3',requestCert:true,
      // The pairing endpoint has no client certificate yet. /device checks
      // both TLS validation and the exact enrolled certificate before upgrade.
      rejectUnauthorized:false,handshakeTimeout:5000,requestTimeout:8000},(req,res)=>{
      this.image(req,res);
    });
    api.maxConnections=48;
    api.on('upgrade',(req,socket,head)=>{
      const peer=req.socket as import('node:tls').TLSSocket;
      if(req.headers.origin||!['/pair','/device'].includes(req.url!))return socket.destroy();
      const paired=req.url==='/device';
      const cert=peer.getPeerCertificate();
      const device=paired&&peer.authorized&&cert?.fingerprint256?
        [...this.devices.values()].find(d=>active(d)&&d.fingerprint===cert.fingerprint256):undefined;
      if(paired&&!device)return socket.destroy();
      this.sockets.handleUpgrade(req,socket,head,ws=>{
        ws.on('error',()=>ws.terminate());
        const deadline=setTimeout(()=>ws.terminate(),10000);
        ws.once('close',()=>clearTimeout(deadline));
        ws.once('message',(raw,binary)=>{
          clearTimeout(deadline);
          if(binary||!Buffer.isBuffer(raw)||raw.length>4096)return ws.terminate();
          try{
            const hello=JSON.parse(raw.toString());
            if(hello.v!==2)throw Error();
            if(device)this.attach(device,ws,hello);
            else void this.enroll(ws,hello).catch(()=>ws.close(1008,'Pairing refused'));
          }catch{ws.close(1008,'Invalid hello');}
        });
      });
    });
    return api;
  }

  private image(req:import('node:http').IncomingMessage,res:import('node:http').ServerResponse){
    const peer=req.socket as import('node:tls').TLSSocket;
    const id=req.url?.match(/^\/evidence\/([a-f0-9-]{36})$/)?.[1];
    const g=id&&[...this.grants.values()].find(g=>g.pending?.id===id);
    const mimeType=req.headers['content-type'],limit=Number(req.headers['content-length']);
    if(req.method!=='POST'||req.headers.origin||!g||!g.pending||g.pending.image||!peer.authorized||
      peer.getPeerCertificate()?.fingerprint256!==g.link.device.fingerprint||!Number.isInteger(limit)||limit<8||limit>262144||
      (mimeType!=='image/jpeg'&&mimeType!=='image/png')){
      res.writeHead(403);res.end();return;
    }
    const pending=g.pending,chunks:Buffer[]=[];
    req.on('error',()=>{});
    req.on('data',(b:Buffer)=>chunks.push(b));
    req.on('end',()=>{
      const data=Buffer.concat(chunks);
      if(g.pending!==pending||pending.image||data.length!==limit||g.expires<=Date.now()||
        (mimeType==='image/jpeg'?data.readUInt16BE(0)!==0xffd8:data.readUInt32BE(0)!==0x89504e47)){
        res.writeHead(409);res.end();return;
      }
      pending.image={mimeType,data:data.toString('base64')};
      res.writeHead(204);res.end();
    });
  }

  private persist(change:(devices:Map<string,Device>)=>void){
    const work=this.writes.then(async()=>{
      const devices=new Map(this.devices);
      change(devices);
      const path=join(this.config.root,'devices.json'),temp=path+'.'+randomUUID();
      await writeFile(temp,JSON.stringify([...devices.values()]),{flag:'wx',mode:0o600});
      await rename(temp,path);
      this.devices.clear();
      for(const [id,device] of devices)this.devices.set(id,device);
    });
    this.writes=work.catch(()=>{});
    return work;
  }
  enrollment(scope:string):import('../../src/host/desktop/enrollment.js').Enrollment{
    const tls=this.tls!;
    const slot=createHmac('sha256',tls.key).update('coffee-desktop-profile-v1\0'+scope).digest('hex');
    const url='wss://'+this.config.bind+':'+this.port;
    const confirm=async(id:string,fingerprint:string)=>{
      const device=this.devices.get(id);
      if(!device)return 'missing' as const;
      if(device.fingerprint!==fingerprint)return 'certificate' as const;
      if(device.scope!==scope)return 'foreign' as const;
      if(device.revoked)return 'revoked' as const;
      if(device.pending){
        await this.persist(devices=>{
          if(devices.get(id)!==device||device.pending!.until<=Date.now())throw Error('desktop_profile_missing');
          const enrolled={...device};
          delete enrolled.pending;
          devices.set(id,enrolled);
        });
      }
      return 'ok' as const;
    };
    return {
      slot,server:tls.fingerprint,url,
      exclusive:async operation=>{
        // Both SSHME and Work enter this queue. Neither runner holds a lock
        // on the other, and each entrant re-probes its own selected endpoint.
        const work=(this.pairing.get(slot)??Promise.resolve()).then(operation,operation);
        this.pairing.set(slot,work);
        try{return await work;}finally{if(this.pairing.get(slot)===work)this.pairing.delete(slot);}
      },
      existing:confirm,
      issue:async(publicKey,name,install,resumable=false)=>{
        if(!this.enabled||!validText(name,64))throw Error('desktop_unavailable');
        const key=createHash('sha256').update(publicKey).digest('hex');
        const pending=resumable?[...this.devices.values()].find(d=>d.scope===scope&&d.pending?.key===key):undefined;
        if(pending&&pending.pending!.until<=Date.now())throw Error('desktop_profile_missing');
        const id=pending?.id??randomUUID();
        const cert=pending?{fingerprint:pending.fingerprint,pem:pending.pending!.cert}:await tls.issue(publicKey,id);
        if(!pending)await this.persist(devices=>{
          for(const [other,d] of devices)if(d.scope===scope&&d.pending&&d.pending.until<=Date.now())devices.delete(other);
          if([...devices.values()].filter(d=>d.scope===scope&&!d.revoked).length>=16)throw Error('desktop_limit');
          devices.set(id,{id,name,scope,fingerprint:cert.fingerprint,
            pending:{key,cert:cert.pem,until:Date.now()+86400000}});
        });
        try{
          await install({id,name,url,fingerprint:tls.fingerprint,cert:cert.pem});
          if(await confirm(id,cert.fingerprint)!=='ok')throw Error('desktop_profile_missing');
          return id;
        }catch(error){
          // A lost response does not prove a failed write. Pending records
          // cannot authenticate, appear in the picker or dispatch any work.
          if(!resumable)await this.persist(devices=>{if(devices.get(id)?.pending)devices.delete(id);});
          throw error;
        }
      }
    };
  }
  private async enroll(ws:WebSocket,hello:{code:string;name:string;publicKey:string}){
    const ticket=this.codes.get(hello.code);
    if(!ticket||ticket.until<Date.now()||!validText(hello.name,64)||typeof hello.publicKey!=='string'||hello.publicKey.length>1024)throw Error();
    this.codes.delete(hello.code);
    const id=randomUUID();
    const cert=await this.tls!.issue(hello.publicKey,id);
    if(ws.readyState!==WebSocket.OPEN)throw Error();
    await this.persist(devices=>{
      if([...devices.values()].filter(d=>d.scope===ticket.scope&&!d.revoked).length>=16)throw Error();
      devices.set(id,{id,name:hello.name,scope:ticket.scope,fingerprint:cert.fingerprint});
    });
    ws.send(JSON.stringify({type:'paired',id,certificate:cert.pem}));
    ws.close();
  }
  private attach(device:Device,ws:WebSocket|SshWire,hello:{window:string;maxAccess:string;marker?:string;receiptLookup?:boolean}){
    if(!active(device)||(ws instanceof SshWire?this.sshDevices:this.devices).get(device.id)!==device||!validText(hello.window,160))throw Error();
    const old=this.links.get(device.id);
    if(old)this.drop(old);
    const link:Socket={device,ws,receiptLookup:hello.receiptLookup===true,marker:typeof hello.marker==='string'&&/^[a-f0-9-]{36}$/.test(hello.marker)?hello.marker:undefined,window:hello.window,maxAccess:hello.maxAccess==='control'?'control':'view',
      epoch:randomUUID(),last:Date.now()};
    this.links.set(device.id,link);
    ws.on('pong',()=>{link.last=Date.now();});
    ws.once('close',()=>this.drop(link));
    if(ws instanceof SshWire)ws.on('image',(pic:{id:string;mimeType:string;data:Buffer})=>{
      const g=[...this.grants.values()].find(g=>g.link===link&&g.pending?.id===pic.id);
      if(!g?.pending||g.pending.image||g.expires<=Date.now())return this.drop(link);
      g.pending.image={mimeType:pic.mimeType,data:pic.data.toString('base64')};
    });
    ws.on('message',(raw:Buffer,binary:boolean)=>{
      try{
        if(binary)throw Error();
        const m=JSON.parse(raw.toString());
        if(m.epoch!==link.epoch)return;
        if(m.type==='receipt'){
          if(link.querying&&link.querying.query===m.query&&link.querying.id===m.id&&validText(m.result?.status,48))
            link.querying.done({status:m.result.status,verifiedThrough:m.result.verifiedThrough});
          return;
        }
        if(m.type==='stopped'&&link.stopping&&m.grant===link.stopping.grant){
          link.stopping.finish(true);return;
        }
        const lease=[...this.grants.values()].find(g=>g.link===link&&g.id===m.grant);
        if(!lease)return;
        if(m.type==='granted'){lease.accept?.(true);return;}
        if(m.type==='stopped'){void this.revoke(lease,'device');return;}
        if(m.type!=='result'||!lease.pending||m.id!==lease.pending.id)return;
        if(!validText(m.result?.status,48))throw Error();
        delete m.result.image;
        lease.pending.done({...m.result,image:lease.pending.image});
      }catch{this.drop(link);}
    });
    ws.send(JSON.stringify({type:'ready',epoch:link.epoch}));
  }
  private drop(link:Socket){
    if(this.links.get(link.device.id)!==link)return;
    this.links.delete(link.device.id);
    if(link.ws instanceof SshWire)this.sshDevices.delete(link.device.id);
    link.querying?.done();
    link.stopping?.finish(false);
    for(const g of this.grants.values())if(g.link===link){
      if(link.ws instanceof SshWire){
        const reason=link.ws.reason??'desktop_ssh_closed';
        const owner=this.agents.get(g.scope,g.task);
        if(owner?.target&&owner.turn){
          owner.last=trace(owner.target,owner.turn,performance.now(),{status:'refused',reason},false);
          if(reason==='desktop_stopped'||sessionFailure(reason))owner.stopped=true;
          this.diagnostics.record(key(g.scope,g.task),owner.last);
        }
        void this.revoke(g,'lost');
      }else void this.revoke(g);
    }
    link.ws.terminate();
  }
  private async revoke(g:Lease,reason:'stop'|'switch'|'device'|'upgrade'|'lost'='stop'):Promise<boolean>{
    if(this.grants.get(key(g.scope,g.task))!==g)return false;
    this.grants.delete(key(g.scope,g.task));
    // Only the explicit exchange of this very lease can keep its upgrade alive.
    const choice=this.agents.get(g.scope,g.task)?.pending;
    const owner=this.agents.get(g.scope,g.task);
    const turn=owner?.turn;
    const link=g.link;
    const confirmed=reason==='device'||reason==='lost'&&g.access==='view';
    const fence={task:key(g.scope,g.task),until:Date.now()+20000};
    // Establish the stop fence before any callback can publish a route.
    if(!confirmed)this.draining.set(link.device.id,fence);
    const notify=()=>{
      if(reason!=='upgrade'&&owner?.target&&this.agents.get(g.scope,g.task)===owner&&owner.turn===turn)
        owner.changed?.(null);
    };
    if(reason!=='upgrade'&&owner?.target&&(owner.target.launch||this.viaSsh(owner))){
      if(reason!=='lost'||g.access==='control')owner.stopped=true;
      notify();
    }
    if(choice?.public.upgrade===g.id&&reason!=='upgrade')choice.finish({reason:'cancelled'});
    g.accept?.(false);
    const loss=reason==='lost'&&link.ws instanceof SshWire?link.ws.reason??'desktop_ssh_closed':
      confirmed?'desktop_stopped':'stop_unknown';
    g.pending?.done({status:reason==='lost'&&g.access==='view'?'refused':'effect_unknown',reason:loss});
    const writer=this.writers.get(g.desktop);
    if(writer?.grant===g.id)writer.stopping=true;
    const release=()=>{
      if(writer?.grant===g.id){
        if(!this.operations.releaseWriter(writer.holder,g.desktop,g.id)){
          writer.unconfirmed=writer.holder;return false;
        }
        this.writers.delete(g.desktop);
      }
      if(owner&&(reason==='stop'||reason==='device'))this.config.managed?.end(owner,this.config.provider??'primary');
      return true;
    };
    if(reason==='device')return release();
    if(confirmed)return true;
    const unknown=()=>{if(writer?.grant===g.id)writer.unconfirmed=fence.task;};
    if(this.links.get(link.device.id)!==link||link.ws.readyState!==WebSocket.OPEN){unknown();return false;}
    // Invalidate the credential synchronously. Do not hand the window to a
    // second task while the companion is still cancelling the first one.
    return new Promise<boolean>(resolve=>{
      const timer=setTimeout(()=>this.drop(link),2000);
      link.stopping={grant:g.id,finish:ack=>{
        clearTimeout(timer);delete link.stopping;
        if(ack)ack=release();else unknown();
        if(ack&&this.draining.get(link.device.id)===fence)this.draining.delete(link.device.id);
        if(ack)notify();
        resolve(ack);
      }};
      link.ws.send(JSON.stringify({type:'stop',grant:g.id,epoch:link.epoch,retire:reason!=='upgrade'}));
    });
  }
  private sweep(){
    const now=Date.now();
    for(const [id,fence] of this.draining)if(fence.until<=now)this.draining.delete(id);
    for(const [code,t] of this.codes)if(t.until<=now)this.codes.delete(code);
    for(const g of this.grants.values())if(g.expires<=now||!g.ready&&g.readyBy<=now)this.revoke(g);
    for(const link of this.links.values()){
      if(now-link.last>15000)this.drop(link);
      else if(now-link.last>=5000&&link.ws.readyState===WebSocket.OPEN)link.ws.ping();
    }
  }
  private async request(g:Lease,tool:string,args:unknown,res:import('node:http').ServerResponse,id:string=randomUUID(),sent?:()=>void):Promise<Result>{
    if(this.writers.get(g.desktop)?.stopping)return {status:'refused',reason:'stop_unknown',dispatch:'not_sent'};
    if(tool==='run'&&g.link.ws instanceof SshWire&&this.config.managed&&
       !await this.config.managed.inputAllowed(g.link.ws)){
      void this.revoke(g);
      return {status:'refused',reason:'desktop_session_unknown',dispatch:'not_sent'};
    }
    if(res.destroyed||!g.ready||this.grants.get(key(g.scope,g.task))!==g||Date.now()>=g.expires||g.link.ws.readyState!==WebSocket.OPEN||
       g.pending||tool==='run'&&(g.access!=='control'||this.writers.get(g.desktop)?.grant!==g.id))return Promise.resolve({status:'refused'});
    return new Promise<Result>(resolve=>{
      const sentAt=performance.now();
      const timeout=setTimeout(()=>this.revoke(g),18000);
      const cancel=()=>this.revoke(g);
      res.once('close',cancel);
      g.pending={id,done:result=>{
        delete g.pending;
        clearTimeout(timeout);
        res.off('close',cancel);
        const elapsed=Math.round(performance.now()-sentAt);
        const timing=result.timing as Record<string,unknown>|undefined;
        const device=timing?.deviceMs;
        if(typeof device==='number'&&Number.isFinite(device)&&device>=0){
          result.timing={...timing,roundTripMs:elapsed,transportAndUploadMs:elapsed>=device?elapsed-device:null,
            inferenceMs:null,feedbackMs:null};
        }
        resolve({...result,id});
      }};
      g.link.ws.send(JSON.stringify({type:'call',epoch:g.link.epoch,grant:g.id,id,tool,args}));
      sent?.();
    });
  }
  private readonly lastDispatch=new WeakMap<Channel,{turn?:string;device:string;session:string}>();
  // The Web route can read the local summary without contacting a device.
  async lastOperation(scope:string,task:string,turn?:string){
    const channel=this.agents.get(scope,task);
    if(!channel||!channel.target||channel.target.blocked||turn!==undefined&&turn!==channel.turn)return;
    const selected=channel.turn;
    if(!await this.agents.valid(channel))return;
    const last=await this.receipt(channel,false).catch(()=>undefined);
    if(this.agents.get(scope,task)===channel&&channel.turn===selected)return last;
  }
  private receipt(channel:Channel,lookup=true){
    const link=this.grants.get(key(channel.scope,channel.task))?.link;
    const previous=this.lastDispatch.get(channel);
    const bound=link?{device:link.device.id,session:receiptSession(link)}:
      previous&&previous.turn===channel.turn?previous:channel.target?null:undefined;
    return this.operations.last(channel,lookup&&link?row=>this.recover(channel,row):undefined,bound);
  }
  private async recover(channel:Channel,operation:Operation){
    const {scope,task,target}=channel;
    // A status request can read an old summary but must not contact the
    // previous computer after a switch, including on an unknown outcome.
    if(target&&this.grants.get(key(scope,task))?.link.device.id!==operation.device)return;
    const link=this.links.get(operation.device);
    if(!link?.receiptLookup||link.device.scope!==scope||link.querying||link.ws.readyState!==WebSocket.OPEN)return;
    return new Promise<Result|undefined>(resolve=>{
      const query=randomUUID(),id=operation.id;
      const timer=setTimeout(()=>done(),1500);
      const done=(result?:Result)=>{
        clearTimeout(timer);
        if(link.querying?.query===query)delete link.querying;
        resolve(result);
      };
      link.querying={id,query,done};
      link.ws.send(JSON.stringify({type:'receipt',epoch:link.epoch,query,id,previousGrant:operation.grant,digest:operation.plan}));
    });
  }
  private async agentCall(channel:Channel,tool:string,args:Record<string,unknown>,res:import('node:http').ServerResponse){
    const {scope,task,target}=channel;
    if(!args||typeof args!=='object'||Array.isArray(args))throw Error();
    if(tool==='status'){
      if(Object.keys(args).length)throw Error();
      return {...await this.status(scope,task),ready:channel.ready,lastOperation:await this.receipt(channel)};
    }
    if(!target)return this.dispatch(channel,tool,args,res);
    if(tool==='run'){
      const turn=channel.turn??=randomUUID(),start=performance.now();
      const result=await this.dispatch(channel,tool,args,res);
      // Preserve the action receipt, including an unknown effect. A session
      // transition only changes readiness, never the outcome of the input.
      if(!sessionFailure(result.reason)||channel.turn!==turn||channel.target!==target||
         this.agents.get(scope,task)!==channel)return result;
      return this.reportObservation(channel,target,turn,start,result,'run');
    }
    if(tool!=='inspect')throw Error();
    // One automatic preparation per channel, including the pairing interval
    // before the device id and launch promise exist.
    if(this.preparing.has(channel))return {status:'refused',reason:'busy',dispatch:'not_sent'};
    this.preparing.add(channel);
    try{return await this.observe(channel,target,args,res);}
    finally{this.preparing.delete(channel);}
  }
  private async observe(channel:Channel,target:Target,args:Record<string,unknown>,res:import('node:http').ServerResponse){
    const {task,scope}=channel;
    const prior=channel.last;
    if(prior?.phase==='pairing'&&prior.reason?.startsWith('desktop_profile_')&&Date.now()-prior.at<86400000)
      return {status:'refused',reason:prior.reason,target:prior.target,purpose:target.purpose,phase:prior.phase,
        correlation:prior.correlation,next:'Already reported for this turn. Stop. Do not reinstall or switch targets.'};
    if(channel.stopped&&prior?.phase==='session')
      return {status:'refused',phase:'session',correlation:prior.correlation,
        ...(prior.interruptedRun?{reason:'desktop_stopped',sessionReason:prior.reason,canReplay:false}:{reason:prior.reason}),
        purpose:target.purpose,target:prior.target,observedAt:prior.at,sessionAction:sessionAction(prior.reason,target.purpose,prior.availability.connection,prior.availability.displayStage),
        availability:{...prior.availability,access:'none'},dispatch:'not_sent',next:recovery(prior)};
    const start=performance.now(),turn=channel.turn??=randomUUID();
    let dispatched=false;
    let result=await this.dispatch(channel,'inspect',args,res,()=>{dispatched=true;});
    // Only an interrupted view-only call with an explicit window can be
    // replaced. No write, control upgrade, implicit selection or page cursor.
    if(dispatched&&result.status==='refused'&&result.reason==='desktop_ssh_closed'&&
       this.viaSsh(channel)&&!this.config.provider&&!channel.stopped&&!res.destroyed&&
       typeof args.window==='string'&&args.window.trim()&&args.requestControl!==true&&
       args.offset===undefined&&channel.turn===turn&&channel.target===target&&
       !this.grants.has(key(scope,task))&&!this.stopping(scope,task)&&await this.agents.valid(channel)&&
       await target.valid?.().catch(()=>false)&&channel.turn===turn&&channel.target===target&&
       !channel.stopped&&!res.destroyed){
      const fresh={...args};delete fresh.since;
      dispatched=false;
      result=await this.dispatch(channel,'inspect',fresh,res,()=>{dispatched=true;});
      if(result.status==='observed')result={...result,recovered:true};
    }
    if(channel.target!==target||channel.turn!==turn||this.agents.get(scope,task)!==channel)
      return {status:'refused',reason:'target_changed'};
    return this.reportObservation(channel,target,turn,start,result,dispatched?'inspect':'preflight');
  }
  private reportObservation(channel:Channel,target:Target,turn:string,start:number,result:Result,source:'preflight'|'inspect'|'run'){
    const {scope,task}=channel;
    if(['desktop_session_locked','desktop_input_unavailable','declined'].includes(String(result.reason)))
      channel.stopped=true;
    const row=trace(target,turn,start,result,source!=='preflight');
    this.diagnostics.record(key(scope,task),row);
    if(channel.target===target&&this.agents.get(scope,task)===channel){
      // A failed write ends this turn. Preserve the cause for status without
      // presenting another inspect as a fresh session probe.
      channel.last=source==='run'?{...row,interruptedRun:true}:row;
      channel.changed?.(channel.pending?.public??null);
    }
    const next=recovery(row);
    return {...result,sessionAction:sessionAction(result.reason,target.purpose,row.availability.connection,row.availability.displayStage),transport:this.viaSsh(channel)?'ssh':'wss',target:row.target,purpose:target.purpose,phase:row.phase,correlation:row.correlation,
      availability:row.availability,observedAt:row.at,...(next?{next}:{})};
  }
  private viaSsh(channel:Channel){
    return !!this.config.ssh&&(this.config.ssh==='all'||channel.registry===true);
  }
  private async prepareSsh(channel:Channel,target:Target,current:()=>boolean){
    const selected=remoteChannel(channel.scope,target,this.config.provider??'primary',current);
    const id=selected.id;
    if(this.draining.has(id))return {reason:'stop_unknown'};
    const link=this.links.get(id);
    const managed=this.config.managed;
    if(managed?.blocked(channel,target,link?.ws))return {reason:'desktop_busy',
      displayStage:managed.managedDisplay?'reservation_blocked' as const:undefined};
    if(managed?.requiresRetained(channel,target))selected.requireReservation=true;
    if(link)return link.ws instanceof SshWire&&link.device.scope===channel.scope?{id}:{reason:'target_changed'};
    let launch=this.launching.get(id);
    if(!launch){
      const start=async()=>{
        if(!target.connectSsh)return 'desktop_channel_unavailable';
        const device={id,name:'SSH · '+(target.alias??target.purpose),scope:channel.scope,fingerprint:''};
        try{
          const connect=target.connectSsh;
          let wire:SshWire;
          // A separately enrolled job may prepare its display before the first
          // observation. Never convert a refusal or lock error into a logon.
          const display=selected.provider==='primary'?managed?.displayFor(channel,target):undefined;
          if(display&&managed){
            wire=await managed.recover(channel,target,current,(valid,instance)=>
              connect({...selected,expectedLogin:display.login,current:valid,instance}),display);
          }else try{
            wire=await managed?.reconnect(channel,target,selected.provider,current,(valid,instance,expectedLogin)=>
              connect({...selected,instance,expectedLogin,current:valid}))??await connect(selected);
          }
          catch(error){
            if(!managed||this.config.provider==='hcu'||target.purpose!=='testing'||!(error instanceof Error))throw error;
            const probe=selected.probe;
            const retained=selected.requireReservation&&error.message==='desktop_registration_required'&&probe?.reason==='desktop_session_active';
            const existing=(retained||error.message==='desktop_session_disconnected'&&probe?.reason===error.message)&&probe?.login&&probe.instance
              ?{login:probe.login,instance:probe.instance}:undefined;
            if(!existing&&error.message!=='desktop_login_required')throw error;
            wire=await managed.recover(channel,target,current,(valid,instance)=>
              connect({...selected,probe:undefined,expectedLogin:existing?.login,current:valid,instance}),existing);
          }
          if(!current()){wire.terminate();return 'target_changed';}
          return await handshake(wire,current,hello=>{
            if(this.links.has(id)||this.draining.has(id))throw Error();
            this.sshDevices.set(id,device);
            this.attach(device,wire,hello);
          });
        }catch(e){
          if(e instanceof PreparationFailure&&e.displayStage)throw e;
          return sshReason(e instanceof Error?e.message:'');
        }
        finally{if(!this.links.has(id))this.sshDevices.delete(id);}
      };
      // Only retry a transport failure before a grant or operation exists.
      // Never retry execution or an explicit session / user refusal.
      launch=start().then(async reason=>{
        if(!reason||!['desktop_ssh_closed','desktop_ssh_timeout'].includes(reason))return reason;
        await new Promise(done=>setTimeout(done,350));
        if(!current()||!await target.valid?.().catch(()=>false))return 'target_changed';
        if(managed?.blocked(channel,target))return reason;
        return start();
      }).finally(()=>this.launching.delete(id));
      this.launching.set(id,launch);
    }
    // All waiters on a shared preparation see the same Host-only diagnosis.
    let reason:string|undefined;
    try{reason=await launch;}
    catch(e){
      if(e instanceof PreparationFailure&&e.displayStage)return {reason:sshReason(e.message),displayStage:e.displayStage};
      throw e;
    }
    if(!reason&&managed?.blocked(channel,target,this.links.get(id)?.ws))return {reason:'desktop_busy'};
    return reason?{reason,facts:selected.probe?.facts}:{id};
  }
  private async dispatch(channel:Channel,tool:string,args:Record<string,unknown>,res:import('node:http').ServerResponse,onInspect?:()=>void):Promise<Result>{
    const {scope,task}=channel;
    if(!channel.ready)return {status:'refused',reason:'tools_not_ready'};
    if(tool!=='inspect'&&tool!=='run')throw Error();
    if(['device','target','purpose','runnerId','profile','host','scope','conversationId'].some(k=>k in args))
      return {status:'refused',reason:'invalid_target_argument'};
    const selected=channel.target;
    // A fresh turn may arrive before the previous stop ACK. Never observe
    // through a pending stop, and never carry a late caller into a new turn.
    if(this.stopping(scope,task)){
      const turn=channel.turn;
      for(let n=0;n<80&&this.stopping(scope,task)&&!res.destroyed;n++)
        await new Promise(done=>setTimeout(done,25));
      if(this.stopping(scope,task)||res.destroyed||channel.turn!==turn||!await this.agents.valid(channel))
        return {status:'refused',reason:'stop_unknown'};
    }
    if(!selected&&!this.api?.listening)return {status:'refused',reason:'target_required',dispatch:'not_sent'};
    if(this.config.provider==='hcu'&&(!selected?.windows||!this.viaSsh(channel)&&(!selected.pair||!selected.launch)))return {status:'refused',reason:'target_required'};
    if(selected?.blocked||selected?.valid&&!await selected.valid().catch(()=>false)||channel.target!==selected)
      return {status:'refused',reason:'target_changed'};
    let grant=this.grants.get(key(scope,task));
    const {requestControl,...observation}=args;
    const upgrade=requestControl===true&&grant?.access==='view';
    if(tool==='inspect'&&upgrade&&grant?.link.maxAccess!=='control')
      return {status:'refused',reason:'device_view_only',next:'Allow actions on the Windows assistant before requesting control.'};
    if(tool==='inspect'&&(!grant||upgrade)){
      if(channel.target&&!channel.target.windows)return {status:'refused',reason:'windows_required'};
      const target=channel.target;
      if(channel.stopped&&target&&(target.launch||this.viaSsh(channel)))return {status:'refused',reason:'desktop_stopped',next:'Wait for a new user request.'};
      let auto;
      if(target&&(this.viaSsh(channel)||target.device||target.pair)){
        const ssh=this.viaSsh(channel);
        let device=target.device;
        if(ssh){
          const turn=channel.turn;
          const ready=await this.prepareSsh(channel,target,()=>this.enabled&&!res.destroyed&&!channel.stopped&&
            this.agents.get(scope,task)===channel&&channel.target===target&&channel.turn===turn);
          if(!ready.id)return {status:'refused',reason:ready.reason,dispatch:'not_sent',[probeFacts]:ready.facts,[managedFailure]:ready.displayStage};
          device=ready.id;
        }
        if(!device){
          try{device=await target.pair!(this.enrollment(scope));}
          catch(error){return {status:'refused',reason:pairingFailure(error)};}
        }
        if(res.destroyed||channel.target!==target||!await this.agents.valid(channel))return {status:'refused',reason:'target_changed'};
        if(!ssh&&!this.links.has(device)&&target.launch&&this.devices.get(device)?.scope===scope){
          let launch=this.launching.get(device);
          if(!launch){
            const current=()=>!res.destroyed&&!channel.stopped&&channel.target===target;
            launch=target.launch(device,current,this.config.provider??(channel.registry?'primary':undefined)).then(async failure=>{
              if(failure)return failure;
              for(let n=0;n<100&&!this.links.has(device)&&this.enabled;n++)
                await new Promise(done=>setTimeout(done,100));
              return this.links.has(device)?undefined:'desktop_start_timeout';
            }).catch(()=>'desktop_launch_failed').finally(()=>this.launching.delete(device!));
            this.launching.set(device,launch);
          }
          const reason=await launch;
          if(reason)return {status:'refused',reason,dispatch:'not_sent'};
          if(res.destroyed||channel.target!==target||!await this.agents.valid(channel))return {status:'refused',reason:'target_changed'};
        }
        const link=this.links.get(device);
        if(link?.device.scope===scope&&(link.stopping||[...this.grants.values()].some(g=>g.link===link&&g!==grant)))return {status:'refused',reason:'desktop_busy'};
        if(!link||link.device.scope!==scope)return {status:'refused',reason:'desktop_offline',next:'Paired. No window shared by the Windows companion. Do not wait for a browser picker.'};
        if(requestControl===true&&link.maxAccess!=='control')return {status:'refused',reason:'device_view_only'};
        if(!link.marker||grant&&grant.link!==link)return {status:'refused',reason:'target_changed'};
        auto={device,epoch:link.epoch};
      }
      const decision=await this.agents.ask(channel,grant?.purpose??channel.target?.purpose??'standalone',requestControl===true,res,grant?.id,auto);
      if(!decision.grant)return {status:'refused',reason:decision.reason};
      grant=this.grants.get(key(scope,task));
      if(!grant||grant.id!==decision.grant)return {status:'refused',reason:'expired'};
    }
    if(!grant||grant.accept)return {status:'refused',reason:'inspect_first'};
    if(!await grant.current().catch(()=>false)||!await this.agents.valid(channel)){
      void this.revoke(grant);
      return {status:'refused',reason:'expired'};
    }
    if(tool==='run'&&grant.access!=='control')return {status:'refused',reason:'view_only'};
    if(grant.dispatching||grant.pending)return {status:'refused',reason:'busy'};
    grant.dispatching=true;
    try{
      if(tool==='inspect'){
        grant.view=undefined;
        const result=await this.request(grant,tool,observation,res,undefined,onInspect);
        if(sessionFailure(result.reason)){
          void this.revoke(grant);
          return {...result,status:'refused',access:'none',purpose:grant.purpose};
        }
        if(result.status==='observed'&&validText(result.view,128)){
          grant.view=result.view;
          observeDialog(grant,result);
        }
        return {...result,access:grant.access,purpose:grant.purpose};
      }
      const step=Array.isArray(args.steps)&&args.steps.length===1?args.steps[0]:undefined;
      const button=step?.op==='invoke'&&validText(step.ref,128)&&!step.find&&!step.when?step.ref:undefined;
      const cancel=!!button&&button===grant.dialog?.cancel;
      const plan=await this.operations.reserve(channel,grant.link.device.id,grant.id,grant.view,args,
        receiptSession(grant.link),!!button&&button===grant.dialog?.save,
        !!button&&(button===grant.dialog?.open||grant.tabs?.has(button)===true));
      if(plan.previous)return {...plan.previous,replay:true};
      if(!plan.operation)return plan.reason==='effect_unknown'?
        {status:'effect_unknown',reason:'pending_receipt',canReplay:false,dispatch:'unknown'}:
        {status:'refused',reason:plan.reason,dispatch:'not_sent'};
      grant.view=undefined;grant.tabs=undefined;
      if(!await grant.current().catch(()=>false)||!await this.agents.valid(channel)){
        void this.revoke(grant);
        await this.operations.finish(channel,plan.operation,{status:'refused'});
        return {status:'refused',reason:'expired',dispatch:'not_sent'};
      }
      this.lastDispatch.set(channel,{turn:channel.turn,device:grant.link.device.id,session:receiptSession(grant.link)});
      const result=await this.request(grant,tool,args,res,plan.operation.id);
      const unavailable=sessionFailure(result.reason);
      if(unavailable)void this.revoke(grant);
      else if(result.status==='verified'&&validText(result.nextView,128))grant.view=result.nextView;
      try{
        const save=await this.operations.finish(channel,plan.operation,result,cancel);
        if(result.effect==='dialog_requested'&&step?.op==='menu'&&['saveAs','openTestDocument'].includes(step.value)&&grant.windowId)
          grant.dialog={parent:grant.windowId,opening:step.value==='openTestDocument'};
        else if(grant.dialog?.opening){
          if(step?.op!=='set'||result.status!=='verified')grant.dialog=undefined;
        }else if(save||plan.operation.progress!=='save_dialog')grant.dialog=undefined;
        if(save&&result.status==='verified'&&save.status==='effect_unknown'){
          grant.view=undefined;
          return {...save,dispatch:'sent',canReplay:false,reason:'pending_receipt'};
        }
      }
      catch{grant.view=undefined;return {id:plan.operation.id,status:'effect_unknown',reason:'receipt_unavailable'};}
      const dispatch=result.status==='effect_unknown'?'unknown':result.status==='refused'?'not_sent':
        result.status==='needs_decision'||result.status==='stopped'?'partial':'sent';
      return {...result,dispatch,canReplay:false,access:unavailable||this.grants.get(key(scope,task))!==grant?'none':grant.access,purpose:grant.purpose};
    }finally{grant.dispatching=false;}
  }
  select(scope:string,task:string,target?:Target){
    const channel=this.agents.get(scope,task);
    if(!channel)return;
    // A saved selection is never a lease. Retire even same-machine input
    // grants and invalidate any unanswered approval at a new turn boundary.
    channel.pending?.finish({reason:'target_changed'});
    const prior=this.grants.get(key(scope,task));
    if(prior&&(target||prior.purpose!=='standalone'))void this.revoke(prior);
    channel.stopped=false;
    channel.turn=randomUUID();
    channel.last=undefined;
    channel.target=target;
    channel.changed?.(null);
  }
  route(scope:string,task:string){
    const channel=this.agents.get(scope,task),target=channel?.target;
    if(!target)return;
    const last=channel.last&&Date.now()-channel.last.at<86400000?channel.last:undefined;
    const g=this.grants.get(key(scope,task));
    const stopping=this.stopping(scope,task);
    const reason=stopping&&last?.phase!=='session'?'stop_unknown':target.blocked?'target_changed':
      last?.phase==='session'?last.reason:channel.stopped?'desktop_stopped':last?.reason;
    return {...(stopping?{state:'stop_unknown' as const}:{}),purpose:target.purpose,target:describe(target),transport:this.viaSsh(channel!)?'ssh':'wss',provider:this.config.provider??'desktop-runner',phase:last?.phase??'selection',
      reason,correlation:last?.correlation,
      ...(last&&!stopping&&!target.blocked&&(!channel.stopped||last.phase==='session')?
        {sessionAction:sessionAction(last.reason,target.purpose,last.availability.connection,last.availability.displayStage),next:recovery(last)}:{}),
      ...(last?{observedAt:last.at,availability:{...last.availability,access:g?.ready?last.availability.access:'none'}}:{}),
      access:g?.ready?g.access:'none',turn:channel.turn};
  }
  async retireForSwitch(identity:Pick<Identity,'scope'|'task'|'generation'>){
    const {scope,task}=identity;
    const owner=this.agents.get(scope,task);
    if(owner&&owner.generation!==identity.generation||owner?.pending||owner?.stopped||this.stopping(scope,task))return false;
    const lease=this.grants.get(key(scope,task));
    if(lease?.pending||lease?.dispatching||lease?.accept)return false;
    const op=await this.operations.last(identity);
    if(op&&!['verified','refused'].includes(op.status))return false;
    if(this.agents.get(scope,task)!==owner||owner?.pending||owner?.stopped||this.stopping(scope,task)||
       this.grants.get(key(scope,task))!==lease||lease?.pending||lease?.dispatching||lease?.accept)return false;
    if(lease&&!await this.revoke(lease,'switch'))return false;
    const moved=this.config.managed?.handoff(identity,this.config.provider??'primary')??true;
    if(moved&&owner)this.transferred.add(owner);
    return moved;
  }
  live(scope:string,task:string){return this.agents.get(scope,task)?.ready===true;}
  pending(scope:string,task:string){return this.agents.pending(scope,task);}
  // Registry disposal destroys the Agent channel while stop is in flight.
  // Retain only its scoped identity until both independent checks settle.
  private readonly withdrawals=new Map<string,Pick<Identity,'scope'|'task'|'generation'|'originalGeneration'>>();
  withdraw(scope:string,task:string){
    return this.finishWithdrawal(scope,task,this.agents.get(scope,task));
  }
  private async finishWithdrawal(scope:string,task:string,owner?:Channel){
    const id=key(scope,task);
    const holder=owner?{scope,task,generation:owner.generation,originalGeneration:owner.originalGeneration}:this.withdrawals.get(id);
    if(holder)this.withdrawals.set(id,holder);
    if(owner)owner.stopped=true;
    owner?.pending?.finish({reason:'cancelled'});
    const lease=this.grants.get(key(scope,task));
    const stopped=lease?await this.revoke(lease):!this.stopping(scope,task);
    const lastOperation=holder?await this.operations.last(holder).catch(()=>({status:'effect_unknown'})):
      await this.operations.unresolved(scope,task).catch(()=>true)?{status:'effect_unknown'}:undefined;
    const managed=this.config.managed;
    const confirmed=stopped&&(!managed||(holder?
      await managed.returned(holder,this.config.provider??'primary'):await managed.previousReturned(scope,task)));
    if(confirmed&&lastOperation?.status!=='effect_unknown'&&this.withdrawals.get(id)===holder)
      this.withdrawals.delete(id);
    return {confirmed,lastOperation};
  }
  stop(scope:string,task:string){
    this.agents.get(scope,task)?.pending?.finish({reason:'cancelled'});
    const lease=this.grants.get(key(scope,task));
    if(lease)this.revoke(lease);
  }
  async status(scope:string,task:string){
    const selected=this.route(scope,task);
    if(this.stopping(scope,task))return {...selected,state:'stop_unknown'} as const;
    if(this.agents.get(scope,task)?.inventoryFailed)return {...selected,state:'tools_unavailable'} as const;
    const g=this.grants.get(key(scope,task));
    if(g){
      if(g.expires<=Date.now()||!await g.current().catch(()=>false)||this.grants.get(key(scope,task))!==g){
        void this.revoke(g);
        const route=this.route(scope,task);
        return {...route,state:this.stopping(scope,task)?'stop_unknown':'expired'} as const;
      }
      return {...selected,state:g.accept||!g.ready?'preparing':g.access,purpose:g.purpose} as const;
    }
    if(selected){
      const owner=this.agents.get(scope,task),turn=owner?.turn;
      const reservation=owner?.target&&await this.config.managed?.priorReceipt(owner,owner.target);
      if(owner!==this.agents.get(scope,task)||turn!==owner?.turn)return {state:'expired'} as const;
      return {...selected,...(reservation?{reservation}:{}),state:selected.reason?'refused':'unverified'} as const;
    }
    const devices=[...this.devices.values()].filter(d=>d.scope===scope&&active(d));
    return {purpose:undefined,state:!this.enabled?'disabled':!devices.length?'unpaired':devices.some(d=>this.links.has(d.id))?'disconnected':'offline'} as const;
  }
  openAgent(identity:Identity){
    if(!this.api?.listening&&this.config.ssh==='registry'&&!identity.registry)return;
    const address=this.local?.address();
    if(!this.enabled||!address||typeof address==='string')return;
    return this.agents.open(identity,'http://127.0.0.1:'+address.port+'/desktop');
  }
  context(scope:string,task:string){
    const g=this.grants.get(key(scope,task)),a=this.local?.address();
    if(!g||g.accept||g.expires<=Date.now()||!a||typeof a==='string')return undefined;
    return {url:'http://127.0.0.1:'+a.port+'/desktop',token:g.token,access:g.access,
      reportToolsReady:(ok:boolean)=>{
        if(this.grants.get(key(scope,task))!==g)return;
        if(!ok||g.expires<=Date.now()||!g.ready&&g.readyBy<=Date.now()){void this.revoke(g);return;}
        g.ready=true;
      }};
  }
  async handle(scope:string,body:Request,current:()=>Promise<boolean>=async()=>false,match?:Match,engine='codex'){
    if(!this.enabled)throw Error('桌面连接未启用，请检查 Host 内网监听配置');
    const {action,conversationId:task,device:id}=body;
    const d=id&&(this.devices.get(id)??this.sshDevices.get(id));
    const link=id&&this.links.get(id);
    const g=task?this.grants.get(key(scope,task)):undefined;
    if((action==='diagnostics'||action==='clear_diagnostics')&&validText(task,128)){
      const channel=this.agents.get(scope,task);
      if(channel&&action==='clear_diagnostics'){channel.last=undefined;channel.changed?.(channel.pending?.public??null);}
      return {entries:this.diagnostics.read(key(scope,task),action==='clear_diagnostics')};
    }
    if(action==='list'){
      const devices=[...this.devices.values(),...[...this.sshDevices.values()].filter(d=>task&&(d.id===this.pending(scope,task)?.auto?.device||d.id===g?.link.device.id))].filter(x=>x.scope===scope&&active(x)).map(x=>{
        const target=this.links.get(x.id);
        return {id:x.id,name:x.name,online:!!target,epoch:target?.epoch,window:target?.window,maxAccess:target?.maxAccess,
          busy:this.draining.has(x.id)||!!target&&(!!target.stopping||[...this.grants.values()].some(l=>l.link===target))};
      });
      const channel=task?this.agents.get(scope,task):undefined;
      const lastOperation=channel&&await this.agents.valid(channel)?
        await this.receipt(channel).catch(()=>undefined):undefined;
      return {enabled:true,devices,lastOperation,route:task?this.route(scope,task):undefined,request:task?this.pending(scope,task):undefined,active:g?{id:g.id,device:g.link.device.id,access:g.access,expires:g.expires,ready:g.ready}:null};
    }
    if(action==='pair'){
      if(!this.api?.listening)throw Error('Manual desktop sharing disabled');
      for(const [code,t] of this.codes)if(t.scope===scope)this.codes.delete(code);
      const code=randomBytes(18).toString('base64url'),until=Date.now()+300000;
      this.codes.set(code,{scope,until});
      return {code,until,fingerprint:this.tls!.fingerprint,port:this.port,bind:this.config.bind};
    }
    if(action==='forget'&&d&&this.devices.has(d.id)&&active(d)&&d.scope===scope){
      await this.persist(devices=>{devices.set(d.id,{...d,name:'',revoked:true});});
      const target=this.links.get(d.id);
      if(target)this.drop(target);
      return {ok:true};
    }
    if(!validText(task,128))throw Error('请选择对话');
    if(action==='decline'){
      this.agents.decide(scope,task,body.requestId,{reason:'declined'});
      return {ok:true};
    }
    if(action==='stop'){
      const confirmed=!!g&&g.id===body.grant&&await this.revoke(g);
      return {ok:true,confirmed};
    }
    if(action==='renew'&&g&&g.id===body.grant&&g.expires>Date.now()){
      if(!await g.current()||this.grants.get(key(scope,task))!==g||g.expires<=Date.now()){
        void this.revoke(g);throw Error('桌面授权失效');
      }
      g.expires=Date.now()+15000;
      g.link.ws.send(JSON.stringify({type:'renew',grant:g.id,epoch:g.link.epoch}));
      return {ok:true,ready:g.ready};
    }
    if(action!=='connect'||!d||d.scope!==scope||!link||!['view','control'].includes(body.access!))throw Error('桌面设备不可用');
    if(body.epoch!==link.epoch)throw Error('共享窗口已改变，请刷新设备后重新确认');
    if(body.access==='control'&&link.maxAccess!=='control')throw Error('设备仅允许查看');
    const agent=this.agents.get(scope,task);
    const pending=agent?.pending?.public;
    if(body.requestId!==undefined||pending){
      if(!agent?.ready||!pending||pending.id!==body.requestId||pending.until<=Date.now())throw Error('本次桌面请求已结束');
      if(pending.auto&&pending.access==='control'&&body.confirmed!==true)throw Error('请明确确认本轮桌面操作');
      if(pending.auto&&(pending.auto.device!==id||pending.auto.epoch!==body.epoch||pending.access!==body.access))throw Error('自动连接目标已改变');
      if(body.purpose!==undefined&&body.purpose!==pending.purpose)throw Error('当前请求的电脑已改变');
    }
    const purpose=pending?.purpose??body.purpose??'standalone';
    if(purpose!=='standalone'&&purpose!=='testing'&&purpose!=='sshme')throw Error('未知桌面目标');
    const selected=agent?.target;
    if(selected){
      if(!selected.windows||purpose!==selected.purpose)throw Error('当前对话已指定远程电脑，请在对话内确认对应的窗口');
      match=selected.match;
    }
    if(link.ws instanceof SshWire&&(!pending?.auto||!selected||!agent||!this.viaSsh(agent)||
       remoteChannel(scope,selected,this.config.provider??'primary',()=>true).id!==id))throw Error('Desktop target changed');
    let desktop=selected?.revision??d.id;
    if(pending?.upgrade){
      if(!g||g.id!==pending.upgrade||g.link!==link||g.access!=='view'||g.pending||g.dispatching||
         body.access!=='control'||g.expires<=Date.now()||!await g.current())throw Error('请确认原窗口仍在共享且允许操作');
      if(!await this.revoke(g,'upgrade')){
        if(agent?.pending?.public===pending)agent.pending.finish({reason:'cancelled'});
        throw Error('等待原窗口停止超时');
      }
      const taskCurrent=current;
      desktop=g.desktop;
      current=async()=>await taskCurrent()&&await g.current();
    }else if(purpose!=='standalone'){
      if(!match||!link.marker)throw Error('无法确认同机，请在同一 Windows 用户下运行新版桌面助手');
      const unchanged=await match(link.marker).catch(error=>{
        if(pending&&agent?.pending?.public===pending)agent.pending.finish({reason:'desktop_match_failed'});
        throw error;
      }),taskCurrent=current;
      desktop=unchanged.desktop??desktop;
      current=async()=>await taskCurrent()&&await unchanged();
    }else if(body.runnerId!==undefined)throw Error('请确认桌面用途');
    if(agent){
      const taskCurrent=current;
      current=async()=>await taskCurrent()&&await this.agents.valid(agent)&&
        agent.target===selected&&(!selected||selected.purpose===purpose);
    }
    if(!await current()||pending!==this.pending(scope,task)||this.links.get(d.id)!==link||link.ws.readyState!==WebSocket.OPEN)throw Error('桌面或对话已改变');
    if(this.draining.has(d.id)||this.stopping(scope,task)||link.stopping||this.grants.has(key(scope,task))||[...this.grants.values()].some(l=>l.link===link))throw Error('已有对话连接，请先停止');
    const writer=this.writers.get(desktop);
    const unconfirmed=writer?.stopping??this.operations.outstanding('desktop',desktop);
    if(unconfirmed||writer&&body.access==='control'){
      if(pending&&agent?.pending?.public===pending)agent.pending.finish({reason:unconfirmed?'stop_unknown':'desktop_busy'});
      throw Error('桌面正在使用');
    }
    const lease:Lease={scope,task,link,purpose,engine,desktop,access:body.access==='control'?'control':'view',id:randomUUID(),expires:Date.now()+15000,
      ready:false,readyBy:Date.now()+30000,token:secret(),current};
    if(lease.access==='control'){
      const holder=key(scope,task);
      if(!this.operations.claimWriter(holder,desktop,lease.id)){
        if(pending&&agent?.pending?.public===pending)agent.pending.finish({reason:'stop_unknown'});
        throw Error('桌面停止待核实');
      }
      this.writers.set(desktop,{grant:lease.id,holder,stopping:false});
    }
    this.grants.set(key(scope,task),lease);
    const accepted=await new Promise<boolean>(resolve=>{
      const timer=setTimeout(()=>this.revoke(lease),4000);
      lease.accept=ok=>{clearTimeout(timer);delete lease.accept;resolve(ok);};
      const foreground=this.config.provider!=='hcu'&&lease.access==='control'&&pending?.foreground===true&&
       !!pending.auto&&body.confirmed===true&&body.foreground===true;
      link.ws.send(JSON.stringify({type:'grant',grant:lease.id,epoch:link.epoch,access:lease.access,...(foreground?{foreground:true}:{})}));
    });
    if(!accepted||this.grants.get(key(scope,task))!==lease)throw Error('设备未确认桌面授权，请刷新后重试');
    if(!await current().catch(()=>false)||this.grants.get(key(scope,task))!==lease){
      void this.revoke(lease);throw Error('共享窗口或远程连接已改变');
    }
    if(agent?.ready){
      lease.ready=true;
      if(pending){
        try{this.agents.decide(scope,task,pending.id,{grant:lease.id});}
        catch(error){await this.revoke(lease);throw error;}
      }
    }
    return {id:lease.id,device:d.id,access:lease.access,expires:lease.expires,ready:lease.ready,purpose};
  }

  async close(){
    clearInterval(this.ticker);this.ticker=undefined;
    for(const link of this.links.values())this.drop(link);
    for(const ws of this.sockets.clients)ws.terminate();
    this.codes.clear();this.agents.clear();
    await this.writes;
    await Promise.all([this.api,this.local].map(s=>s?.listening?new Promise<void>(ok=>{s.close(()=>ok());s.closeAllConnections();}):undefined));
  }
}
