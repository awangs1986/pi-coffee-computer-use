import {expect,it} from 'vitest';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {admission,claimTrial,profileTrial} from '../scripts/lib/desktop-trial.mjs';
const digest='c'.repeat(64);
const data={
 version:'frozen',trial:'trial-1',sample:'fresh',session:'new',round:1,case:'R00',arm:'B',strict:true,
 model:'gpt-6.3-astra',effort:'low',tier:'standard',controller:'host',source:'153',targetCodex:false,
 backend:'registry',coffee:true,controllerAlias:'123',purpose:'testing',
 frozen:{cli:'same',channel:'stable',handler:digest,mcp:digest,revision:digest,assistant:digest,protocol:digest},
 live:{cli:'same',channel:'stable',handler:digest,mcp:digest,revision:digest,assistant:digest,protocol:digest},
 inventory:[{name:'coffee_tools',tools:['call','search'],failed:false}],
 route:{command:'153',files:'153',desktop:'153',witness:'153',exclusive:true,legacyCalls:0},
 epoch:'current',authEpoch:'current',authenticated:true,approved:true,current:true,stopped:false,
 outstanding:0,controlGrants:0,fixture:{windows:2,sameTitle:true,clean:true,independent:true,sample:'fresh'},
 calibration:{closed:true,ssh:true,events:['hello','grant','observed','stopped']},budget:{remaining:1,concurrency:1},
};
it('admits only the frozen, isolated controller and independently observed matching sample',()=>{
 expect(admission(data)).toMatchObject({status:'READY'});
 for(const patch of [{live:{...data.live,mcp:'b'.repeat(64)}},{route:{...data.route,desktop:'151'}},
  {approved:undefined},{strict:undefined},{controllerAlias:'153'},{authEpoch:'old'},{stopped:true},{fixture:{...data.fixture,windows:4}},
  {fixture:{...data.fixture,sample:'old'}},{calibration:{...data.calibration,events:['hello']}},
  {inventory:[...data.inventory,{name:'coffee_desktop',tools:['inspect']}]},{inventory:[]},
  {outstanding:1},{controlGrants:1},{budget:{remaining:1,concurrency:2}},{case:'R01'},
  {purpose:'sshme'},{targetCodex:true},{model:'other'}]){
  expect(admission({...data,...patch}).status).toBe('BLOCKED');
 }
});
it('allows no second dispatch across restarts and no score-driven retry with a fresh sample',async()=>{
 const root=await mkdtemp(join(tmpdir(),'trial-'));
 try{
  const outcomes=await Promise.all([claimTrial(data,root),claimTrial({...data,trial:'new',sample:'different',
   fixture:{...data.fixture,sample:'different'}},root)]);
  expect(outcomes.map(x=>x.status).sort()).toEqual(['BLOCKED','CLAIMED']);
  expect((await claimTrial(data,root)).status).toBe('BLOCKED');
 }finally{await rm(root,{recursive:true,force:true});}
});
it('keeps unavailable image and transport costs unknown and counts decision and approval time once',()=>{
 const record={modelSubmissions:1,events:[{type:'reviewed',action:'MCP',ms:600},
  {type:'completed',ms:800,usage:{inputTokens:90,cachedInputTokens:72,outputTokens:10}},
  {type:'result',ms:850,usage:{inputTokens:90,outputTokens:10}},{type:'stop',calls:2,matched:false,inputs:0}]};
 const out=profileTrial(record);
 expect(out).toMatchObject({durationMs:800,approvalMs:600,totalTokens:100,approvalShare:0.75,
  matched:false,toolCalls:2,imageBytes:null,rdpBytes:null});
 expect(profileTrial({...record,modelSubmissions:0}).status).toBe('DIAGNOSTIC_ONLY');
 expect(profileTrial({...record,events:[...record.events,...record.events]}).status).toBe('BLOCKED');
});
