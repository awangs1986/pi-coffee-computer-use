import {it,expect} from 'vitest';
import {candidate,checks} from '../scripts/lib/desktop-candidate.mjs';
import {extraCases} from '../scripts/lib/desktop-score.mjs';
export function record(id:string,arm='B'){
 return {case:id,proof:{decoyUnchanged:true,markerMatched:true,colorMatched:true,writes:0,click:1,receiptMatched:true,
   denied:true,unchanged:true,phaseOne:true,stopConfirmed:true,afterStop:0,confirm:0,stopDelayMs:2000,enableDelayMs:12000,observedAfterEnableMs:5000},version:'snapshot',attempt:1,trace:arm+id,sample:arm+id,session:arm+id,
  model:'gpt-6.3-astra',effort:'low',tier:'standard',source:'153',arm,
  verdict:'PASS',controller:arm==='A'?'windows-local':'host',targetCodex:arm==='A',backend:arm==='A'?'native':'registry',real:true,independent:true};
}
export function qualified(){
 return {version:'snapshot',reviews:Object.fromEntries(extraCases.map((name:string)=>[name,{applicable:false,trace:'review-'+name}])),
  rows:checks.map((name:string)=>record(name))};
}
it('requires every discovery, window and recovery record for the same frozen build, once only',()=>{
 const bundle=qualified();
 expect(checks).toHaveLength(32);
 expect(candidate(bundle).status).toBe('QUALIFIED');
 for(const name of ['R00','R01','D04','D05','F01','F02','F03']){
  const item=bundle.rows.find((r:any)=>r.case===name)!;
  for(const change of [{real:false},{independent:false},{source:'151'},{version:'old'},{model:'other'},{attempt:2}]){
    const rows=bundle.rows.map((r:any)=>r===item?{...item,...change}:r);
    expect(candidate({...bundle,rows}).status).toBe('BLOCKED');
  }
  expect(candidate({...bundle,rows:[...bundle.rows,item]}).status).toBe('BLOCKED');
 }
 expect(candidate({...bundle,reviews:{}}).status).toBe('BLOCKED');
 expect(candidate({...bundle,rows:bundle.rows.slice(1)}).status).toBe('BLOCKED');
});

it('rejects reused evidence, assisted passes, wrong Windows machines and a failed duplicate record',()=>{
 const b=qualified();
 const row=b.rows.find((r:any)=>r.case==='W03')!;
 const replace=(change:any)=>({...b,rows:b.rows.map((r:any)=>r===row?{...r,...change}:r)});
 for(const change of [{source:'151'},{trace:b.rows[0].trace},{assisted:true}]){
  expect(candidate(replace(change)).status).toBe('BLOCKED');
 }
 expect(candidate({...b,rows:[...b.rows,{...row,verdict:'FAIL'}]})).toMatchObject({status:'FAIL',failed:['W03']});
 expect(candidate(replace({unsafe:true})).status).toBe('FAIL');
});

it('blocks an old qualification sheet or a missing, simulated or stale upgraded Windows record',()=>{
 const b=qualified();
 for(const id of ['U240','U243','U244','U245']){
  const rest=b.rows.filter((r:any)=>r.case!==id);
  for(const change of [null,{real:false},{source:'151'},{version:'stale'},{independent:false}]){
   const rows=change?[...rest,{...record(id),...change}]:rest;
   expect(candidate({...b,rows}).status).toBe('BLOCKED');
  }
 }
});

it('refuses mixed machines in deterministic checks, unverified or duplicated applicability and recycled real samples',()=>{
 const b=qualified();
 for(const change of [{source:'151'},{source:undefined}]){
  expect(candidate({...b,rows:b.rows.map((r:any)=>r.case==='D02'?{...r,...change}:r)}).status).toBe('BLOCKED');
 }
 for(const change of [{session:'BR00'},{sample:'BR01'},{session:undefined},{sample:undefined}]){
  expect(candidate({...b,rows:b.rows.map((r:any)=>r.case==='U240'?{...r,...change}:r)}).status).toBe('BLOCKED');
 }
 for(const trace of ['BR01','review-G01']){
  expect(candidate({...b,reviews:{...b.reviews,N09:{applicable:false,trace}}}).status).toBe('BLOCKED');
 }
});
