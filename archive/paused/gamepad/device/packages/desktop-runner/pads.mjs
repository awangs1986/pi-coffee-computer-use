import {existsSync} from 'node:fs';
import {createInterface} from 'node:readline';
import {join} from 'node:path';

export class WindowsPads {
  #worker;
  #indices=[];
  #idle;
  constructor(start){
    this.start=start;
    this.available=process.platform==='win32'&&process.arch==='x64'&&
      existsSync(join(process.env.SystemRoot,'System32','drivers','ViGEmBus.sys'))&&
      existsSync(new URL('./Nefarius.ViGEm.Client.dll',import.meta.url));
  }
  status(){
    return {available:this.available,indices:[...this.#indices],max:2};
  }
  #clear(worker){
    if(this.#worker!==worker)return;
    clearTimeout(this.#idle);
    this.#worker=undefined;
    this.#indices=[];
  }
  stop(){
    const worker=this.#worker;
    if(!worker)return;
    this.#clear(worker);
    worker.child.kill();
    return worker.done;
  }
  async execute(step,signal,handle){
    signal.throwIfAborted();
    if(step.action==='close'){
      const worker=this.#worker;
      this.stop();
      if(worker)await worker.done;
      return {indices:[],released:true};
    }
    if(!this.available)return {error:'gamepad_unavailable'};
    if(step.action==='open'){
      if(this.#worker)return {error:'gamepad_already_open'};
      const child=this.start();
      const lines=createInterface({input:child.stdout})[Symbol.asyncIterator]();
      const worker={child,lines};
      this.#worker=worker;
      const heartbeat=setInterval(()=>child.stdin.write('\n'),250);
      child.stdin.on('error',()=>child.kill());
      child.on('error',()=>child.kill());
      worker.done=new Promise(resolve=>child.once('close',()=>{
        clearInterval(heartbeat);
        this.#clear(worker);
        resolve();
      }));
    }
    const worker=this.#worker;
    if(!worker)return {error:'gamepad_not_open'};
    const abort=()=>worker.child.kill();
    signal.addEventListener('abort',abort,{once:true});
    clearTimeout(this.#idle);
    try{
      worker.child.stdin.write(JSON.stringify({...step,handle})+'\n');
      const {value}=await worker.lines.next();
      if(!value)throw Error('gamepad_disconnected');
      const result=JSON.parse(value);
      if(result.error){this.stop();return result;}
      if(this.#worker!==worker)throw Error('gamepad_stopped');
      this.#indices=result.indices;
      this.#idle=setTimeout(()=>this.stop(),120000);
      return result;
    }catch(error){
      if(this.#worker===worker)this.stop();
      throw error;
    }finally{
      signal.removeEventListener('abort',abort);
    }
  }
}

const buttons={Up:1,Down:2,Left:4,Right:8,Start:16,Back:32,LS:64,RS:128,
  LB:256,RB:512,A:4096,B:8192,X:16384,Y:32768};
const only=(obj,keys)=>obj&&typeof obj==='object'&&!Array.isArray(obj)&&
  Object.keys(obj).every(key=>keys.includes(key));

function encode(state={}){
  if(!only(state,['buttons','lx','ly','rx','ry','lt','rt']))throw Error();
  const {buttons:pressed=[],...axes}=state;
  if(!Array.isArray(pressed)||pressed.length>14||new Set(pressed).size!==pressed.length)throw Error();
  let mask=0;
  for(const button of pressed){
    if(typeof button!=='string'||!Object.hasOwn(buttons,button))throw Error();
    mask|=buttons[button];
  }
  if((mask&3)===3||(mask&12)===12)throw Error();
  for(const [name,value] of Object.entries(axes)){
    if(!Number.isInteger(value)||(name.endsWith('t')?value<0||value>255:value< -32768||value>32767))throw Error();
  }
  return {buttons:mask,...axes};
}

export function gamepadPlan(step,budget){
  if(step.action==='close'&&only(step,['op','action']))return {action:'close'};
  if(step.action==='open'&&only(step,['op','action','count','beforeLaunch'])&&
    (step.beforeLaunch===undefined||typeof step.beforeLaunch==='boolean')&&[1,2].includes(step.count))
    return {action:'open',count:step.count};
  if(step.action!=='play'||!only(step,['op','action','frames'])||
    !Array.isArray(step.frames)||!step.frames.length||step.frames.length>64)return;
  let total=0;
  const frames=[];
  try{
    for(const row of step.frames){
      if(!only(row,['ms','pad1','pad2'])||!Number.isInteger(row.ms)||row.ms<16||row.ms>750)return;
      total+=row.ms;
      if(total>budget)return;
      frames.push({ms:row.ms,pads:row.pad2===undefined?[encode(row.pad1)]:[encode(row.pad1),encode(row.pad2)]});
    }
    return {action:'play',frames};
  }catch{return;}
}
