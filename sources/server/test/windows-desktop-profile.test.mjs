import {test} from 'node:test';
import assert from 'node:assert/strict';
import {qualifyNative} from '../scripts/lib/native-eligibility.mjs';
import {eligible} from '../scripts/lib/desktop-candidate.mjs';

const env={model:'gpt-6.3-astra',effort:'low',tier:'standard',source:'153',controller:'windows-local',
  enabled:true,servers:['cua_repl'],surfaces:['windows'],targetCodex:true};
const proof={...env,version:'frozen',arm:'A',backend:'native',real:true,independent:true,attempt:1,
  trace:'obs',session:'fresh',sample:'unique'};
test('153 native inventory is a prerequisite, never itself a passing result',()=>{
  assert.equal(qualifyNative(env).status,'PENDING');
  for(const change of [{source:'151'},{controller:'host'},{targetCodex:false},{model:'gpt-6.1-terra',effort:'medium'},
    {servers:['cua_repl','coffee_tools']},{surfaces:['browser']}]){
    assert.equal(qualifyNative({...env,...change}).status,'BLOCKED');
  }
});
test('paired evidence keeps native on Windows and candidate on the Host',()=>{
  const host={...proof,arm:'B',controller:'host',targetCodex:false,backend:'registry'};
  assert.equal(eligible(proof,'frozen','A'),true);
  assert.equal(eligible(host,'frozen','B'),true);
  for(const change of [{controller:'windows-local'},{targetCodex:true},{source:'151'},{model:'gpt-6.1-terra'},
    {effort:'medium'},{real:false},{attempt:2},{independent:false}])
    assert.equal(eligible({...host,...change},'frozen','B'),false);
});
