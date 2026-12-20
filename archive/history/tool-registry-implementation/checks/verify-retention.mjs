// Isolated operator probe. Synthetic names only, no connected device.
import {DesktopBridge} from './server/dist/packages/desktop-runner/bridge.js';
import {DesktopOperations} from './server/dist/packages/desktop-runner/operations.js';
import {desktopRequest} from './server/dist/src/host/desktop/client.js';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {strict as assert} from 'node:assert';
const root=await mkdtemp(join(tmpdir(),'diagnostic-boundary-'));
const ops=new DesktopOperations(root);
const desk=new DesktopBridge({root,bind:'127.0.0.1',port:0,operations:ops});
const clock=Date.now;
const scope='profileA',task='taskA',generation='v1',key={scope,task,generation};
const get=async (owner=scope,conversationId=task,clear=false)=>
 (await desk.handle(owner,{action:clear?'clear_diagnostics':'diagnostics',conversationId})).entries;
try{
 await desk.start();
 const agent=desk.openAgent({...key,engine:'codex',registry:true,current:async()=>true});
 agent.reportToolsReady(true);
 const select=()=>desk.select(scope,task,{purpose:'testing',revision:'private-identity',
  alias:'ab129ad1',windows:true,match:async()=>async()=>true,
  pair:async()=>{throw Error('desktop_profile_certificate');}});
 let first,last;
 for(let i=0;i<513;i++){
  select();
  last=await desktopRequest(agent,'inspect',{window:'synthetic-window'});
  if(!i)first=last.correlation;
 }
 const rows=await get();
 assert.equal(rows.length,512);
 assert(!rows.some(r=>r.correlation===first));
 const view=await desktopRequest(agent,'status',{});
 const route=(await desk.handle(scope,{action:'list',conversationId:task})).route;
 for(const s of [view,route,rows.at(-1)]){
  assert.deepEqual(s.target,last.target);
  assert.equal(s.target.alias,'ab129ad1');
  assert.equal(s.phase,'pairing');
  assert.equal(s.correlation,last.correlation);
  assert.equal(s.reason,'desktop_profile_certificate');
 }
 assert(!JSON.stringify(rows).match(/synthetic-window|private-identity/));
 assert.equal((await get('profileB')).length,0);
 assert.equal((await get(scope,'taskB')).length,0);
 await get('profileB',task,true);
 assert.equal((await get()).length,512);
 const {operation}=await ops.reserve(key,randomUUID(),randomUUID(),'view',{base:'view',steps:[{op:'invoke',ref:'button'}]});
 await get(scope,task,true);
 assert.equal((await get()).length,0);
 assert.equal((await ops.last(key)).id,operation.id);
 assert.equal(await desk.retireForSwitch(key),false);
 select();
 await desktopRequest(agent,'inspect',{});
 assert.equal((await get()).length,1);
 const now=clock();
 Date.now=()=>now+86400001;
 assert.equal((await get()).length,0);
 Date.now=clock;
 agent.dispose();
 console.log(JSON.stringify({case:'W09',submitted:513,retained:512,expired:0,foreign:0,sibling:0,
  afterClear:0,sameTrace:true,unknownReceiptPreserved:true,primaryRetirementBlocked:true,simulation:true}));
}finally{Date.now=clock;await desk.close();await rm(root,{recursive:true,force:true});}
