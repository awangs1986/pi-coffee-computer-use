import {strict as a} from 'node:assert';
import {randomUUID} from 'node:crypto';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {Desktop} from './device/desktop.mjs';
const dir=await mkdtemp(join(tmpdir(),'expiry-'));
let hits=0,source='print',bytes='first';
const identity='mock';
const driver={scan:async()=>({identity,controls:[{id:'a',role:'button',name:'Demo',actions:[]}]}),
 capture:async(signal,region)=>({identity,region,data:Buffer.from(bytes),width:10,height:10,windowWidth:20,windowHeight:20,source,seq:1,dpi:120,clickable:true}),
 click:async()=>{hits++;}};
const d=new Desktop({driver,identity,dir,maxAccess:'control'});
const see=extra=>d.call('g',randomUUID(),'inspect',{region:{x:1,y:1,width:10,height:10},image:true,...extra});
try{
 a(d.grant('g','control'));
 const first=await see({});
 let next=first;
 for(let i=0;i<4;i++)next=await see({});
 const evicted=await see({since:first.view});
 a.equal(evicted.delta,false);
 source='wgc';const changed=await see({since:evicted.view});a(changed.frame&&changed.image);
 const start=performance.now();
 await delay(15100);
 const result=await d.call('g',randomUUID(),'run',{base:changed.view,steps:[{op:'click',x:3,y:3,frame:changed.frame}]});
 a.equal(result.reason,'stale_frame');a.equal(hits,0);
 const current=await see({});
 const check=performance.now();
 await delay(60100);
 const after=await see({since:current.view});
 a.equal(after.delta,false);a(after.image&&after.frame);
 console.log(JSON.stringify({simulation:true,evicted:evicted.reset,sourceChanged:true,frame:result.reason,
  clickWaitMs:Math.round(check-start),hits,expiry:after.reset,viewWaitMs:Math.round(performance.now()-check)}));
}finally{d.stop();await rm(dir,{recursive:true,force:true});}
