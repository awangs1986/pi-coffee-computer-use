import test from 'node:test';
import assert from 'node:assert/strict';
import {findReport} from './report-web.mjs';

test('event lookup is read-only, scoped to a current Work and projects only public system and agent fields',async()=>{
 const eventId='29395d0a-22bf-4b63-9792-c42d28134d16';
 const channels=new Map();
 const binding={scope:'',task:'task',current:async()=>true};
 const forbidden={reports:{list:async()=>assert.fail('wrong account, task or purpose')}};
 channels.set('foreign',{binding:{...binding,scope:'@local'},provider:forbidden});
 channels.set('assistance',{binding:{...binding,assistanceOnly:true},provider:forbidden});
 channels.set('disabled',{binding,provider:{...forbidden,accepts:()=>false}});
 let calls=0;
 const provider={reports:{list:async(owner,filter)=>{
  calls++;
  assert.deepEqual(owner,{scope:'@local',task:'task'});
  assert.deepEqual(filter,{eventId});
  return [{eventId,system:{executor:'cua',dispatch:'not_sent',source:'uia',effect:'refused',
    fallbackReason:'background_unavailable',path:'private',code:'bad string'},
   notes:[{cause:'missing control',raw:'private'}]}];
 }}};
 channels.set('work',{binding,provider});
 assert.equal(await findReport(channels,'','@local','not an id'),undefined);
 assert.equal(calls,0);
 assert.deepEqual(await findReport(channels,'','@local',eventId),{eventId,
  system:{executor:'cua',dispatch:'not_sent',source:'uia',effect:'refused',fallbackReason:'background_unavailable'},
  notes:[{cause:'missing control'}]});
 let checks=0;
 binding.current=async()=>++checks===1;
 assert.equal(await findReport(channels,'','@local',eventId),undefined);
 assert.equal(calls,2);
});
