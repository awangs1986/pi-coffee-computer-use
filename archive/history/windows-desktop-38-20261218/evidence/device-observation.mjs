import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {OnDemand} from './device/on-demand.mjs';
const dir=await mkdtemp(join(tmpdir(),'bounded-observation-'));
const targets=[1,2].map(n=>({identity:'app-'+n,title:'Same',app:'Sample'}));
const code=randomUUID(),scope={x:111,y:19,width:450,height:190};
let blocked=false,locked=false,enabled=false,step=0;
const calls={opens:0,neighbour:0,capture:0,ocr:0,input:0,click:0};
const d=new OnDemand({dir,report(){},list:async()=>targets,
 open(row){
  calls.opens++;if(row!==targets[0])calls.neighbour++;
  const identity=row.identity;return {close(){},
  scan:async()=>{
   if(locked)throw Error('desktop_session_locked');
   return {identity,controls:Array.from({length:61},(_,i)=>({id:'b'+i,role:'checkbox',name:'Choice '+i,value:i===60&&enabled,actions:['set']}))};
  },
  readText:async()=>{calls.ocr++;return {identity,text:code+'界'.repeat(2000)};},
  act:async(s)=>{assert.equal(s.ref,'b60');calls.input++;enabled=s.value;},
  capture:async(_,region)=>{calls.capture++;assert.deepEqual(region,scope);
   return {identity,windowWidth:900,windowHeight:600,width:225,height:95,seq:calls.capture,region,dpi:144,
    data:Buffer.from('sample-'+step),source:'print',clickable:!blocked};
  },
  click:async()=>{calls.click++;throw Error('no receipt');}
 };}});
let grant='read';
const invoke=(tool,input,id=randomUUID())=>d.call(grant,id,tool,input);
const view=input=>invoke('inspect',input);
const run=(base,steps,options={})=>invoke('run',{base,steps,...options});
try{
 assert(d.grant(grant,'view'));
 const ambiguous=await view({window:'Same'});assert.equal(ambiguous.reason,'ambiguous_window');assert.equal(calls.opens,0);
 const window=ambiguous.windows[0].id;
 const a=await view({window});
 assert.equal(a.nextOffset,60);
 const b=await view({offset:60,since:a.view});
 assert.equal(b.controls[0].id,'b60');assert.equal(b.delta,false);
 assert.equal(calls.capture,0);assert.equal(calls.ocr,0);
 const semantic={op:'set',ref:'b60',value:true};
 assert.equal((await run(b.view,[semantic])).status,'refused');assert.equal(calls.input,0);
 const text=await view({ocr:true});
 assert.equal(text.ocrStatus,'read');assert(text.ocr.startsWith(code));
 assert.equal(text.ocrTruncated,true);assert(Buffer.byteLength(text.ocr)<=3072);
 assert(!text.frame&&!text.image);assert.equal(calls.capture,0);
 const crop={region:scope,image:true};
 const c=await view(crop);assert(c.image&&!c.frame);
 d.stop();grant='write';assert(d.grant(grant,'control'));
 assert.equal((await run(c.view,[semantic])).status,'refused');
 const off=await view({window,offset:60});
 const toggle=await run(off.view,[semantic]);
 assert.equal(toggle.status,'verified');assert(enabled);assert.equal(calls.input,1);assert.equal(calls.capture,1);
 const fresh=await view({...crop,since:c.view});
 assert(fresh.image&&fresh.frame);
 const same=await view({...crop,since:fresh.view});
 assert(same.visual.unchanged&&!same.image&&!same.frame);
 blocked=true;step++;const covered=await view({...crop,since:same.view});assert(covered.image&&!covered.frame);
 blocked=false;step++;const next=await view({...crop,since:covered.view});assert(next.image&&next.frame);
 const click=[{op:'click',x:20,y:10,frame:next.frame}];
 assert.equal((await run(next.view,click)).status,'effect_unknown');
 assert.equal((await run(next.view,click)).status,'effect_unknown');
 assert.equal(calls.click,1);
 locked=true;assert.equal((await view({window})).reason,'desktop_session_locked');
 locked=false;assert.equal((await view({window})).reason,'grant');
 assert.equal(calls.neighbour,0);
 console.log(JSON.stringify({simulated:true,ambiguous:ambiguous.windows.length,offset:a.nextOffset,ocrBytes:Buffer.byteLength(text.ocr),
   imageForOcr:false,staleViewsAccepted:0,repeatedImages:0,lostReceiptReplays:0,readsAfterLock:0,calls}));
}finally{d.stop();await rm(dir,{recursive:true,force:true});}
