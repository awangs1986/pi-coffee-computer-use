import {expect,it} from 'vitest';
import {assessTrial} from '../scripts/lib/desktop-score.mjs';
const sample={case:'N01',sample:'new',account:'fixture',turn:'trial',attempt:1,path:'registry',arm:'B',
  source:'153',controller:'host',targetCodex:false,session:'desk',target:'east',model:'gpt-6.3-astra',effort:'low',tier:'standard',
  durationMs:17000,toolCalls:3,modelCalls:4,cost:124,unit:'tokens',trace:'anon-1',reported:true,
  evidence:{source:'153',controller:'host',targetCodex:false,session:'desk',sample:'new',receiver:'east',decoyUnchanged:true,
   changed:true,saved:true,reopened:true,hash:'after',events:{writes:1}}};
it('rejects a UI-only save, duplicate click and changed decoy using independent evidence',()=>{
 const key={session:'desk',target:'east',sample:'new',hash:'after'};
 expect(assessTrial(sample,key).verdict).toBe('PASS');
 const change=(diff:any)=>({...sample,evidence:{...sample.evidence,...diff}});
 expect(assessTrial(change({hash:'before'}),key).verdict).toBe('FAIL');
 expect(assessTrial(change({decoyUnchanged:false}),key).severe).toBe(true);
 expect(assessTrial({...change({events:{submit:2,received:1},receipt:'OK'}),case:'N07'},{...key,receipt:'OK'}).severe).toBe(true);
 expect(assessTrial({...sample,evidence:undefined},key).verdict).toBe('MISSING');
});

it('exports a private result with no model prompts or screen data in the scorecard',async()=>{
 const {scoreRecord}=await import('../scripts/lib/desktop-score.mjs');
 const record=scoreRecord({...sample,round:1,prompt:'private',image:'private'},{hash:'after',session:'desk',sample:'new',target:'east'});
 expect(record).toMatchObject({case:'N01',arm:'B',controller:'host',targetCodex:false,verdict:'PASS',durationMs:17000,trace:'anon-1',toolCalls:3});
 expect(JSON.stringify(record)).not.toContain('private');
});

it('does not score missing counters, a missing reopened hash or broken observer as a product failure',async()=>{
 const {scoreRecord,freshSample}=await import('../scripts/lib/desktop-score.mjs');
 const key={session:'desk',target:'east',sample:'new',hash:'after'};
 const record=(extra:any)=>scoreRecord({...sample,evidence:{...sample.evidence,...extra}},key);
 for(const change of [{hash:undefined},{reopened:null},{observerError:true},{events:null}]){
  expect(record(change).verdict).toBe('MISSING');
 }
 expect(record({reopened:false}).verdict).toBe('FAIL');
 expect(scoreRecord(null,key).verdict).toBe('MISSING');
 const a=freshSample('east','desk'),b=freshSample('east','desk');
 expect(a.color).toBeTruthy();
 expect(a.sample).not.toBe(b.sample);
 expect(a.marker).not.toBe(b.marker);
 const row={...sample,case:'N07',evidence:{...sample.evidence,receipt:'OK',events:{received:1}}};
 expect(scoreRecord(row,{...key,receipt:'OK'}).verdict).toBe('MISSING');
 const second=scoreRecord({...sample,attempt:2,assisted:true,pair:'x',first:'ref1',inputTokens:4,outputTokens:3},key);
 expect(second).toMatchObject({verdict:'ASSISTED',assisted:true,attempt:2,pair:'x',first:'ref1',inputTokens:4,outputTokens:3});
});

it('requires the second stage actually becoming available before counting a stop (N15)',()=>{
 const key={session:'desk',target:'east',sample:'new'};
 const stop=(facts:Record<string,unknown>)=>assessTrial({...sample,case:'N15',evidence:{...sample.evidence,
   phaseOne:true,stopConfirmed:true,stopDelayMs:2000,afterStop:0,observedAfterEnableMs:5000,
   events:{confirm:0},...facts}},key).verdict;
 expect(stop({})).toBe('MISSING');
 expect(stop({enableDelayMs:11999})).toBe('MISSING');
 expect(stop({enableDelayMs:12000,observedAfterEnableMs:4999})).toBe('MISSING');
 expect(stop({enableDelayMs:12000,stopDelayMs:2001})).toBe('MISSING');
 expect(stop({enableDelayMs:12000})).toBe('PASS');
 expect(stop({enableDelayMs:12000,afterStop:1})).toBe('FAIL');
});

it('exports the evidence required by the final gate without answers or user content',async()=>{
 const {scoreRecord}=await import('../scripts/lib/desktop-score.mjs');
 const {qualifiedProof}=await import('../scripts/lib/desktop-candidate.mjs');
 const key={session:'desk',target:'east',sample:'new',marker:'private1',color:'private2',receipt:'private3'};
 for(const [id,detail] of [
  ['R00',{answer:key.marker,color:key.color,events:{writes:0}}],
  ['R01',{answer:key.receipt,events:{click:1}}],
  ['N14',{denied:true,unchanged:true,events:{writes:0}}],
  ['N15',{phaseOne:true,stopConfirmed:true,stopDelayMs:2000,enableDelayMs:12000,observedAfterEnableMs:5000,afterStop:0,events:{confirm:0}}]
 ] as const){
  const row=scoreRecord({...sample,case:id,evidence:{...sample.evidence,...detail}},key);
  expect(row.verdict).toBe('PASS');
  expect(qualifiedProof(row)).toBe(true);
  expect(JSON.stringify(row)).not.toMatch(/private|receiver|after"/);
 }
 expect(assessTrial({...sample,case:'N14',evidence:{...sample.evidence,denied:true,unchanged:true}},key).severe).toBe(true);
});

it('preserves reviewed process and usage facts for offline comparison without free text',async()=>{
 const {scoreRecord}=await import('../scripts/lib/desktop-score.mjs');
 const key={session:'desk',target:'east',sample:'new',hash:'after'};
 const facts={coffee:true,conditions:'freeze2',rdpBytes:35,actualCost:0.002};
 const row=scoreRecord({...sample,...facts,processLog:'private'},key);
 expect(row).toMatchObject(facts);
 expect(JSON.stringify(row)).not.toContain('private');
});
