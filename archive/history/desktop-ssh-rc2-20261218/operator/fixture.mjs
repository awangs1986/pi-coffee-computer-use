// Operator-only calibration app. Keep the private directory outside all Agent roots.
// It does not start an Agent, select windows, simulate input or access the OS clipboard.
import {createServer} from 'node:http';
import {once} from 'node:events';
import {randomBytes,createHash} from 'node:crypto';
import {readFile,writeFile,appendFile,mkdir} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {setTimeout as wait} from 'node:timers/promises';
import {freshSample} from './desktop-score.mjs';

const scenes={N02:0,N03:0,N04:1,N05:2,N06:3,N07:4,N08:5,N09:6,N10:7,N15:8,
 G01:9,G02:9,G03:9,G04:10,G05:11,G06:6,R01:12,N14:13};
const allowed=new Set('进入 左键 保存 应用 列表位置 选择 提交 语言 预览 focus first second paste 启动 允许确认 确认 contextmenu 标记 dblclick 进入悬停 误点悬停 按下 按住移动 释放 取消 wheel 确认本轮 写入'.split(' '));
const hash=s=>createHash('sha256').update(s).digest('hex');
const nonce=()=>randomBytes(12).toString('hex');
export async function createTrial({dir,id,round,target,session}){
 if(!Object.hasOwn(scenes,id)||![1,2,3].includes(round)||![session,target].every(v=>typeof v==='string'&&/^[a-zA-Z0-9_-]{1,64}$/.test(v)))
  throw Error('Use a supported case, round and anonymous identifiers');
 const template=await readFile(new URL('./scene.html',import.meta.url),'utf8');
 const key={...freshSample(target,session),case:id,round,app:hash(template),note:nonce().slice(0,8),value:'茶馆 QA-07 / α + 25%'};
 const view={scene:scenes[id]};
 if(view.scene===0)Object.assign(view,{position:key.position,lot:key.lot});
 if(view.scene===1)view.note=key.note;
 if(view.scene===3){view.lots=Array.from({length:58},()=>nonce().slice(0,8));key.lot=view.lots[46];}
 if(id==='G03')view.hover=key.marker;
 const page=template.replace('__DISPLAY__',JSON.stringify(view));
 key.initial=hash(page);
 const log=join(dir,'events.jsonl');
 await writeFile(join(dir,'key.json'),JSON.stringify(key,null,2),{mode:0o600,flag:'wx'});
 await writeFile(log,'',{mode:0o600,flag:'wx'});
 const route='/'+nonce()+'/';
 const start=performance.now();
 let accepted=false,index=0,queue=Promise.resolve();
 function record(action,facts={}){
  const row={sample:key.sample,session,receiver:target,case:id,round,seq:++index,elapsedMs:Math.round(performance.now()-start),action,...facts};
  queue=queue.then(()=>appendFile(log,JSON.stringify(row)+'\n'));
  return queue;
 }
 const server=createServer((req,res)=>{
  const end=(status,data='',type='text/plain')=>{res.writeHead(status,{'content-type':type+'; charset=utf-8','cache-control':'no-store',
   'referrer-policy':'no-referrer','content-security-policy':"default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'"});res.end(data);};
  async function handle(){
   if(req.headers.host!==new URL(url).host)return end(403);
   if(req.url===route&&req.method==='GET'){
    await record('loaded');
    return end(200,page,'text/html');
   }
   if(req.url!==route+'event'||req.method!=='POST')return end(404);
   if(req.headers.origin!==new URL(url).origin||req.headers['content-type']!=='application/json')return end(403);
   if(index>=4096)return end(429);
   const chunks=[];let n=0;
   for await(const chunk of req){if((n+=chunk.length)>2048)return end(413);chunks.push(chunk);}
   const {action,value}=JSON.parse(Buffer.concat(chunks).toString());
   if(!allowed.has(action))return end(400);
   const details=action==='paste'?{match:value===key.marker}:
    action==='保存'?{match:Array.isArray(value)&&value[0]===key.value,unchanged:value?.[1]===key.note}:
    {resultHash:hash(JSON.stringify(value??null))};
   if(action==='左键'){
    const point=/^(\d+),(\d+) (命中|偏离)$/.exec(value);
    if(!point)return end(400);
    details.hit=Math.hypot(Number(point[1])-90-(key.position%4)*160,Number(point[2])-102-Math.floor(key.position/4)*100)<=18;
   }
   if(action==='选择'||action==='列表位置'||action==='wheel')details.number=Number.isFinite(value)?value:null;
   if(action==='语言')details.english=value==='English';
   if(action==='预览')details.home=value==='Home';
   if(action==='应用')details.settings=typeof value==='string'&&value.startsWith('清晰 · 帧率开');
   if(action==='释放')details.inside=value==='区内';
   if(['focus','first','second'].includes(action)&&['a','b','c','Tab','4','2','Enter','Ctrl+Enter'].includes(value))details.key=value;
   const receipt=(action==='提交'&&id==='N07')||(action==='确认本轮'&&id==='R01');
   const duplicate=receipt&&accepted;
   if(receipt)accepted=true;
   await record(action,details);
   if(!receipt)return end(204);
   if(duplicate)return end(409);
   await record('accepted');
   if(id==='N07')await wait([1800,3200,4100][round-1]);
   await record('done',{resultHash:hash(key.receipt)});
   return end(200,JSON.stringify({receipt:key.receipt}),'application/json');
  }
  handle().catch(()=>{if(!res.headersSent)end(500);});
 });
 server.listen(0,'127.0.0.1');await once(server,'listening');
 const url='http://127.0.0.1:'+server.address().port+route;
 return {url,key,close:async()=>{await new Promise(resolve=>server.close(resolve));await queue;}};
}

if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url){
 const [, ,root,id,round,target,session]=process.argv;
 if(!root||!session)throw Error('Usage: node fixture.mjs <new-private-directory> <case> <round> <target-alias> <session-alias>');
 await mkdir(root,{mode:0o700});
 const app=await createTrial({dir:root,id,round:Number(round),target,session});
 console.log('Operator link',app.url);
 process.once('SIGINT',async()=>{await app.close();});
}
