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
