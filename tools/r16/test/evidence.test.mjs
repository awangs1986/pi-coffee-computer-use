import test from 'node:test';
import assert from 'node:assert/strict';
import {reviewEvidence} from '../review-evidence.mjs';

test('a clean evidence index never grants production approval or accepts mismatched, missing or simulated samples',()=>{
 const pins={hash:'1'.repeat(64),provider:{hash:'2'.repeat(64)},source:{commit:'a'.repeat(40)}};
 const index=['handshake','single','ambiguous'].map(name=>({name,source:'device',path:'sanitized/'+name,
  commit:pins.source.commit,deviceHash:pins.hash,providerHash:pins.provider.hash,receiver:'candidate'}));
 const record={samples:index,unresolved:[],releaseConfirmed:true};
 assert.equal(reviewEvidence(pins,record).complete,true);
 for(const patch of [{samples:index.slice(1)},{unresolved:undefined},{unresolved:['pending']},
   {releaseConfirmed:false},{samples:index.map(x=>({...x,source:'synthetic'}))},
   {samples:index.map(x=>({...x,providerHash:'3'.repeat(64)}))}]){
  assert.equal(reviewEvidence(pins,{...record,...patch}).complete,false);
 }
 assert.equal(reviewEvidence(pins,record).productionApproved,false);
});

test('P2: a managed build needs the actual host, a verified cold delivery and zero-transfer reuse',()=>{
 const pins={hash:'4'.repeat(64),provider:{hash:'5'.repeat(64)},source:{commit:'b'.repeat(40)},
  buildId:'a'.repeat(64),deviceBytes:62926890};
 const samples=['handshake','single','ambiguous'].map(name=>({name,source:'device',path:'sanitized/'+name,
  commit:pins.source.commit,deviceHash:pins.hash,providerHash:pins.provider.hash,receiver:'candidate'}));
 const connected={state:'connected',transport:'rpc',displayStarted:false,buildId:pins.buildId};
 const cold={...connected,deployment:{cached:false,bytes:pins.deviceBytes,deviceHash:pins.hash}};
 const warm={...connected,deployment:{cached:true,bytes:0,deviceHash:pins.hash}};
 const attempts=['localSend','scp'].map((method,i)=>({method,state:i?'verified':'failed',size:pins.deviceBytes,sha256:pins.hash}));
 const delivery={hostCommit:'c'.repeat(40),cold,warm,attempts,reuseAttempts:[]};
 const check=delivery=>reviewEvidence(pins,{samples,unresolved:[],releaseConfirmed:true,delivery});
 assert.equal(check(delivery).complete,true);
 for(const bad of [undefined,{hostCommit:''},{cold:warm},{warm:cold},{attempts:attempts.slice(1)},
     {cold:{...cold,displayStarted:undefined}},{warm:{...warm,buildId:'stale'}},{reuseAttempts:attempts},
     {attempts:[{...attempts[0],state:'verified'},attempts[1]]}]){
  assert.deepEqual(check(bad&&{...delivery,...bad}).gaps,['delivery']);
 }
});
