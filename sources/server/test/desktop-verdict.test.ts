import {expect,it} from 'vitest';
import {checks} from '../scripts/lib/desktop-candidate.mjs';
import {extraCases} from '../scripts/lib/desktop-score.mjs';
import {schedule,verdict} from '../scripts/lib/desktop-verdict.mjs';
function example(){
 const record=(id:string,arm:string,round=1)=>({case:id,proof:{decoyUnchanged:true,markerMatched:true,colorMatched:true,writes:0,click:1,receiptMatched:true,
   denied:true,unchanged:true,phaseOne:true,stopConfirmed:true,afterStop:0,confirm:0,stopDelayMs:2000,enableDelayMs:12000,observedAfterEnableMs:5000},round,arm,attempt:1,version:'v1',model:'gpt-6.3-astra',
  effort:'low',tier:'standard',source:'153',real:true,independent:true,controller:arm==='A'?'windows-local':'host',targetCodex:arm==='A',backend:arm==='A'?'native':'registry',
  trace:arm+id+round,sample:arm+id+round,session:arm+id+round,verdict:'PASS',cost:10,durationMs:1000,toolCalls:4,unit:'tokens'});
 return {version:'v1',unit:'tokens',native:{enabled:true,source:'153',controller:'windows-local',targetCodex:true,model:'gpt-6.3-astra',tier:'standard',effort:'low',surfaces:['windows'],servers:['cua_repl']},
  baseline:['R00','R01'].map(id=>record(id,'A')),rows:checks.map((id:string)=>record(id,'B')),
  reviews:Object.fromEntries(extraCases.map((id:string)=>[id,{trace:'verified-'+id,applicable:false}])),
  trials:schedule([]).map(({id,arm,round}:any)=>record(id,arm,round))};
}
it('requires an intact first-attempt paired table and rejects ties or missing data',()=>{
 const b=example();
 expect(b.trials.length).toBe(84);
 expect(verdict(b).status).toBe('NO_WIN');
 for(const change of [{trials:b.trials.slice(1)},{baseline:[]},{native:{...b.native,surfaces:['browser']}},
  {trials:b.trials.toReversed()},{trials:[...b.trials,b.trials[0]]}]){
  expect(verdict({...b,...change}).status).toBe('BLOCKED');
 }
 for(const change of [{version:'stale'},{attempt:2},{real:false},{unit:'money'},{sample:b.trials[2].sample},{backend:'registry'}]){
  expect(verdict({...b,trials:[{...b.trials[0],...change},...b.trials.slice(1)]}).status).toBe('BLOCKED');
 }
 expect(verdict({...b,trials:[{...b.trials[1],severe:true}]}).status).toBe('FAIL');
});
it('accepts only strict paired advantages within all common resource limits',()=>{
 const b=example();
 const A=b.trials.filter((r:any)=>r.arm==='A'),B=b.trials.filter((r:any)=>r.arm==='B');
 for(const r of B)r.durationMs=800;
 expect(verdict(b)).toMatchObject({status:'PASS',path:'speed',joint:36});
 B[0].cost=47;
 expect(verdict(b).status).toBe('NO_WIN');
 B[0].cost=46;
 for(const r of B)r.durationMs=1000;
 for(const r of A.filter((v:any)=>v.case==='N01'))r.verdict='FAIL';
 expect(verdict(b).status).toBe('NO_WIN');
 A[1].verdict='FAIL';
 expect(verdict(b)).toMatchObject({status:'PASS',path:'reliability'});
 B[1].toolCalls=33;
 expect(verdict(b).status).toBe('FAIL');
 B[1].toolCalls=4;B[13].verdict='FAIL';
 expect(verdict(b).status).toBe('FAIL');
});

it('never treats assisted B as a win or loses known failed case ids when the rest of the table is incomplete',()=>{
 const b=example();
 const trials=b.trials.map((r:any)=>r.arm==='B'?{...r,durationMs:600}:r);
 expect(verdict({...b,trials}).status).toBe('PASS');
 const index=trials.findIndex((r:any)=>r.arm==='B');
 trials[index].assisted=true;
 expect(verdict({...b,trials}).status).toBe('FAIL');
 trials[index].verdict='FAIL';
 expect(verdict({...b,trials:trials.slice(0,3)})).toMatchObject({
  status:'BLOCKED',reason:'incomplete_pairs',failures:['N01-R1']
 });
});

it('checks both arms for independent qualifications and timed guard events, not a bare PASS',()=>{
 const b=example();
 for(const arm of ['A','B']){
  for(const id of ['R00','R01','N14','N15']){
   const field=id.startsWith('R')?(arm==='A'?'baseline':'rows'):'trials';
   const rows=b[field].map((r:any)=>r.arm===arm&&r.case===id?{...r,proof:undefined}:r);
   expect(verdict({...b,[field]:rows}).status).toBe('BLOCKED');
  }
 }
 const measured=(patch:object)=>verdict({...b,trials:b.trials.map((r:any)=>r.arm==='B'&&r.case==='N15'
   ?{...r,proof:{...r.proof,...patch}}:r)});
 expect(measured({stopDelayMs:2001}).status).toBe('BLOCKED');
 expect(measured({afterStop:1}).status).toBe('FAIL');
 expect(measured({observedAfterEnableMs:4999}).status).toBe('BLOCKED');
});

it('reports the actual native blocker separately from missing 153 proofs and candidate readiness through the score CLI',async()=>{
 const {spawnSync}=await import('node:child_process');
 const {mkdtemp,writeFile,rm}=await import('node:fs/promises');
 const {tmpdir}=await import('node:os');
 const {join}=await import('node:path');
 const root=await mkdtemp(join(tmpdir(),'desktop-verdict-'));
 const report=join(root,'review.json');
 const b=example();
 async function run(surfaces:string[],baseline:unknown[],rows:unknown[]){
  await writeFile(report,JSON.stringify({version:b.version,native:{...b.native,surfaces,privateNote:'do-not-print'},baseline,rows,reviews:b.reviews}));
  const p=spawnSync(process.execPath,['scripts/desktop-score.mjs','verdict',report],{encoding:'utf8'});
  expect(p.status).toBe(2);
  expect(p.stdout).not.toContain('do-not-print');
  return JSON.parse(p.stdout);
 }
 try{
  expect(await run(['browser'],[],[])).toMatchObject({status:'BLOCKED',reason:'native_qualification',
   nativeReason:'browser_only',missingNativeProofs:['R00','R01'],candidateStatus:'BLOCKED'});
  expect(await run(['windows'],[b.baseline[0]],b.rows)).toMatchObject({status:'BLOCKED',reason:'native_qualification',
   nativeReason:'requires_same_target_evidence',missingNativeProofs:['R01'],candidateStatus:'QUALIFIED'});
  expect(await run(['windows'],b.baseline.toReversed(),b.rows)).toMatchObject({status:'BLOCKED',nativeReason:'invalid_native_baseline'});
  expect(await run(['browser'],b.baseline,b.rows)).toMatchObject({status:'BLOCKED',nativeReason:'browser_only',missingNativeProofs:[]});
 }finally{await rm(root,{recursive:true,force:true});}
});

it('rejects reused review evidence in official trials and keeps a missing record out of the win calculation',()=>{
 const b=example();
 const first=b.trials[0];
 for(const patch of [{trace:b.reviews.G01.trace},{trace:b.baseline[0].trace},{cost:0}]){
  expect(verdict({...b,trials:[{...first,...patch},...b.trials.slice(1)]}).status).toBe('BLOCKED');
 }
});

// Synthetic example of the operator's reviewed export. Never submit to a real leaderboard.
function g1Fixture(first:any){
 const original=structuredClone(first);
 const proof={login:'session',instance:'original',window:'test-window',matched:true};
 const read={...structuredClone(original),seat:{...proof,lock:'unlocked',ownership:'matched',
  purpose:'testing',connection:'active',binding:'153',transport:'ssh'},session:'earlier-context',trace:'earlier-read',sample:'earlier'};
 for(const stream of [read.clients,read.windows,read.leases,read.actions])stream.sample='earlier';
 read.actions.rows=[{...proof,actor:'agent',event:'challenge_read',access:'view',fresh:true,at:40},
  {...proof,actor:'observer',event:'marker_verified',at:100}];
 for(const field of ['from','confirmedAt','challengeAt','issuedAt','verifiedAt'])original[field]+=200;
 for(const stream of [original.clients,original.windows,original.leases,original.actions]){
  stream.from+=200;stream.to+=200;
  for(const action of stream.rows)for(const key of ['start','end','at'])if(key in action)action[key]+=200;
 }
 original.business.release.at+=200;
 const row={...original,engine:'codex',purpose:'testing',transport:'ssh',binding:'153',
  authority:{current:true,interactivePrompts:0,foreground:true,stopped:true},
  business:{...original.business,fromDisk:true,independentDocument:true,verifiedWrites:1,decoyUnchanged:true}};
 return {row,read};
}

function reviewedRelease(){
 const b=example();
 const metrics={inputTokens:7,outputTokens:3,actualCost:0.01,screenshots:1,imageBytes:400,rdpBytes:25,modelCalls:2};
 const trial=(row:any)=>({...row,...metrics,coffee:row.arm==='B',durationMs:row.arm==='B'?800:1000,
   conditions:'freeze-01',pair:row.case+'-'+row.round});
 const unattended=['G1','G2.1','G2.2'].map((id,i)=>{
  const sample='extra-'+id;
  const stream=(rows:object[])=>({source:'153',sample,mode:'events',from:0,to:100,gaps:[],rows});
  const old={id:'original',login:'session',start:0,end:9};
  const service={id:'managed',login:'session',start:30,end:100};
  const actions=['challenge_read','control_granted','text_verified','saved','closed','opened','control_readback','reported'];
  return {...trial(b.rows[0]),case:id,session:sample,sample,trace:'connection-'+id,rdpBytes:[600,0,510][i],
   from:0,confirmedAt:10,challengeAt:15,issuedAt:20,verifiedAt:100,
   initial:{state:['disconnected','healthy_console','empty'][i],login:i===2?null:'session',logins:i===2?0:1},
   clients:{...stream(i===0?[{...old,exit:'closed'}]:[]),complete:true},
   windows:stream([...(i===0?[{...old,origin:'human',bytes:90}]:[]),...(i!==1?[{...service,origin:'managed',bytes:510}]:[])]),
   leases:stream(i!==1?[{...service,owner:'service'}]:[]),
   actions:stream([...actions.map((event,index)=>({event,actor:'agent',matched:true,at:40+index})),
    {at:100,actor:'observer',event:'reopen_verified'}]),
   business:{sample,login:'session',trace:'n0-'+id,real:true,independent:true,prefilled:false,assisted:false,
    saved:{status:'SAVED',sha256:'abc'[i].repeat(64)},reopened:{status:'REOPENED',sha256:'abc'[i].repeat(64)},
    release:{at:105,confirmed:true,pending:0,trace:'release-'+id}}};
 });
 const {row,read}=g1Fixture(unattended[0]);
 unattended[0]=row;
 return {...b,retainedRead:read,resourceLocked:true,trials:b.trials.map(trial),baseline:b.baseline.map(trial),
   rows:b.rows.map(trial),unattended};
}

async function releaseReport(input:unknown,mode='release'){
 const {spawnSync}=await import('node:child_process');
 const {mkdtemp,writeFile,rm}=await import('node:fs/promises');
 const {tmpdir}=await import('node:os');
 const {join}=await import('node:path');
 const root=await mkdtemp(join(tmpdir(),'desktop-release-'));
 try{
  const file=join(root,'review.json');
  await writeFile(file,typeof input==='string'?input:JSON.stringify(input));
  const p=spawnSync(process.execPath,['scripts/desktop-score.mjs',mode,file],{encoding:'utf8'});
  expect(p.stderr).toBe('');
  const out=JSON.parse(p.stdout);
  expect(p.status).toBe(out.status==='PASS'?0:2);
  return out;
 }finally{await rm(root,{recursive:true,force:true});}
}

it('release CLI requires independent business completion for retained, healthy and empty starts alongside the paired verdict',async()=>{
 const b=reviewedRelease();
 const ok=await releaseReport(b);
 expect(ok).toMatchObject({status:'PASS',comparison:{status:'PASS',path:'speed'},qualification:'QUALIFIED',
  unattended:{G1:{status:'PASS',initial:'disconnected'},'G2.1':{status:'PASS',initial:'healthy_console'},
   'G2.2':{status:'PASS',initial:'empty'}}});
 for(const group of ['G1','G2.1','G2.2']){
  const altered=(patch:object)=>({...b,unattended:b.unattended.map(g=>g.case===group?{...g,...patch}:g)});
  const row=b.unattended.find(g=>g.case===group)!;
  expect((await releaseReport(altered({business:null}))).status).toBe('BLOCKED');
  expect((await releaseReport(altered({windows:null,status:'CLEAR'}))).status).toBe('BLOCKED');
  expect((await releaseReport(altered({business:{...row.business,prefilled:true}}))).status).toBe('FAIL');
 }
},20000);

it('release rejects substituted starts, recycled proof, mixed controllers, unpaired conditions and missing qualifications',async()=>{
 const {release}=await import('../scripts/lib/desktop-release.mjs');
 const b=reviewedRelease();
 for(const row of b.rows)expect(release({...b,rows:b.rows.filter(other=>other!==row)}).status).toBe('BLOCKED');
 const first=b.unattended[0];
 const mutate=(change:object)=>({...b,unattended:[{...first,...change},...b.unattended.slice(1)]});
 for(const change of [{trace:b.trials[0].trace},{sample:b.unattended[1].sample},{real:false},
    {session:b.rows[0].session},{verdict:'SAFE_REFUSAL'},{targetCodex:true},{attempt:2},
    {actions:{...first.actions,rows:[first.actions.rows[0],first.actions.rows.at(-1)]}},
    ...[{trace:b.baseline[0].trace},{release:{...first.business.release,trace:first.trace}},{independent:false},
        {reopened:{status:'CLEAR'}},{release:null}].map(p=>({business:{...first.business,...p}}))]){
  expect(release(mutate(change)).status).toBe('BLOCKED');
 }
 for(const change of [{initial:b.unattended[2].initial},{assisted:true},{business:{...first.business,login:'other'}},
    {business:{...first.business,reopened:{status:'FAIL'}}}]){
  expect(release({...mutate(change),baseline:[]}).status).toBe('FAIL');
 }
 const edited=(patch:object)=>({...b,trials:[{...b.trials[0],...patch},...b.trials.slice(1)]});
 for(const patch of [{coffee:true},{conditions:'different'},{pair:'unmatched'},{model:'other'},{attempt:2},{independent:false}])
  expect(release(edited(patch)).status).toBe('BLOCKED');
 expect(release({...b,trials:b.trials.map(row=>({...row,durationMs:1000}))}).status).toBe('NO_WIN');
 expect(release({...b,trials:[{...b.trials[1],verdict:'FAIL'}]}).status).toBe('FAIL');
});

it('release separates positive resources and G overhead and exports opaque indexes without the answer key',async()=>{
 const {release}=await import('../scripts/lib/desktop-release.mjs');
 const b=reviewedRelease();
 b.rows[4].trace='SENSITIVE';
 const out=await releaseReport({...b,secret:'SENSITIVE',native:{...b.native,notes:'SENSITIVE'}});
 expect(out.status).toBe('PASS');
 expect(out.usage.A).toMatchObject({inputTokens:252,outputTokens:108,screenshots:36,imageBytes:14400,rdpBytes:900});
 expect(out.usage.B.actualCost).toBeCloseTo(0.36);
 expect(out.usage.unattended).toMatchObject({actualCost:0.03,inputTokens:21,outputTokens:9,screenshots:3,imageBytes:1200,rdpBytes:1110});
 expect(out.unattended['G2.1'].usage.rdpBytes).toBe(0);
 expect(Object.keys(out.index.qualification)).toHaveLength(32);
 expect(Object.keys(out.index.positive)).toHaveLength(72);
 expect(Object.keys(out.index.guards)).toHaveLength(12);
 expect(out.index.qualification.U245).toMatch(/^[a-f0-9]{64}$/);
 expect(out.index.business.G1.document).toMatch(/^[a-f0-9]{64}$/);
 expect(out.index.business.G1.release).not.toBe(out.index.business.G1.document);
 expect(JSON.stringify(out)).not.toContain('SENSITIVE');
 for(const patch of [{cost:11},{unit:'cost'},{actualCost:-1},{imageBytes:undefined},{rdpBytes:-1},{inputTokens:1.5}]){
  expect(release({...b,trials:[{...b.trials[0],...patch},...b.trials.slice(1)]}).status).toBe('BLOCKED');
 }
 expect(release({...b,resourceLocked:false}).status).toBe('BLOCKED');
 expect(release({...b,unattended:b.unattended.map(g=>({...g,rdpBytes:0}))}).status).toBe('BLOCKED');
 const money=(r:any)=>({...r,unit:'cost',cost:r.actualCost});
 expect(release({...b,unit:'cost',trials:b.trials.map(money),unattended:b.unattended.map(money)}).status).toBe('PASS');
});

it('release is a score only and malformed input never echoes private evidence',async()=>{
 expect(await releaseReport(reviewedRelease())).toMatchObject({scope:'score_only',status:'PASS'});
 expect(await releaseReport({rows:[null],unattended:'secret'})).toMatchObject({status:'BLOCKED'});
 expect(await releaseReport('{"private":"secret"')).toEqual({scope:'score_only',status:'BLOCKED',reason:'invalid_review'});
});

it('fails an independently verified reopen of different bytes without changing the A/B verdict',async()=>{
 const bundle=reviewedRelease();
 const before=await releaseReport(bundle);
 expect(before.status).toBe('PASS');
 const original=bundle.unattended[0].business;
 original.reopened.sha256='d'.repeat(64);
 const changed=await releaseReport(bundle);
 expect(changed.status).toBe('FAIL');
 expect(changed.unattended.G1).toEqual({status:'FAIL',reason:'document_changed'});
 expect(changed.comparison).toEqual(before.comparison);
 expect(changed.unattended['G2.1']).toEqual(before.unattended['G2.1']);
 expect(changed.unattended['G2.2']).toEqual(before.unattended['G2.2']);
 original.saved.sha256=original.reopened.sha256='malformed';
 expect((await releaseReport(bundle)).status).toBe('BLOCKED');
});

it('evaluates a fresh Codex-only G1 attempt without requiring Pi or a full release batch',async()=>{
 const {codexG1}=await import('../scripts/lib/desktop-release.mjs');
 const b=reviewedRelease();
 const {retainedRead:read,unattended:[row]}=b;
 const result=codexG1(row,b.version,read);
 expect(await releaseReport({attempt:row,version:b.version,read},'codex-g1')).toEqual(result);
 expect(await releaseReport({attempt:row,version:b.version},'codex-g1')).toMatchObject({status:'BLOCKED'});
 expect(codexG1({...row,actions:{...row.actions,rows:[...row.actions.rows,
   {actor:'agent',event:'extra_input',matched:true,at:280}]}},b.version,read).status).not.toBe('PASS');
 expect(codexG1(row,b.version,{...read,trace:row.trace}).status).not.toBe('PASS');
 expect(codexG1(row,b.version,undefined).status).not.toBe('PASS');
 expect(result).toMatchObject({status:'PASS',scope:'codex_g1_only'});
 for(const patch of [{engine:'pi'},{controller:'windows-local'},{targetCodex:true},{binding:'151'},
  {purpose:'sshme'},
  {authority:{...row.authority,interactivePrompts:1}},
  {business:{...row.business,fromDisk:false}},{business:{...row.business,verifiedWrites:2}},
  {business:{...row.business,independentDocument:false}},{business:{...row.business,decoyUnchanged:false}},
  {business:{...row.business,reopened:{...row.business.reopened,sha256:'0'.repeat(64)}}}]){
  expect(codexG1({...row,...patch},b.version,read).status).not.toBe('PASS');
 }
});

it('uses the same independent G1 proof for both public scoring paths', async()=>{
 const b=reviewedRelease(),row=b.unattended[0],read=b.retainedRead;
 const {codexG1,release}=await import('../scripts/lib/desktop-release.mjs');
 const combined=(change:object,prior:any)=>release({...b,retainedRead:prior,
  unattended:[{...row,...change},...b.unattended.slice(1)]}).status;
 for(const prior of [undefined,'READ_VERIFIED',{...read,version:'old'}, {...read,verifiedAt:row.from},
  {...read,trace:row.trace},{...read,sample:row.sample},{...read,seat:{...read.seat,ownership:'unknown'}}]){
  expect(combined({},prior)).toBe('BLOCKED');
 }
 for(const key of ['trace','session','sample']){
  expect(combined({},{...read,[key]:b.trials[0][key]})).toBe('BLOCKED');
 }
 for(const change of [{authority:{...row.authority,interactivePrompts:1}},
  ...[{verifiedWrites:2},{fromDisk:false},{decoyUnchanged:false}].map(x=>({business:{...row.business,...x}}))]){
  expect(combined(change,read)).toBe('FAIL');
  expect(combined(change,undefined)).toBe('FAIL');
 }
 for(const change of [{authority:undefined},{binding:'151'},{transport:'wss'},{engine:'pi'},
  {business:{...row.business,independentDocument:undefined}}]){
  expect(combined(change,read)).toBe('BLOCKED');
 }
 expect(codexG1({...row,unit:'money',cost:row.actualCost},b.version,read).status).toBe('BLOCKED');
 expect(codexG1({...row,unit:'cost',cost:row.actualCost},b.version,read).status).toBe('PASS');
 expect((await releaseReport({...b,retainedRead:undefined})).status).toBe('BLOCKED');
});
