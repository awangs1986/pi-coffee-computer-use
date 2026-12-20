import {candidate,eligible,alias,qualifiedProof,unsafeProof} from './desktop-candidate.mjs';
import {mainCases,guardCases,extraCases} from './desktop-score.mjs';
import {qualifyNative} from './native-eligibility.mjs';

const median=values=>{
 const v=values.toSorted((a,b)=>a-b);
 return v.length?(v[Math.floor((v.length-1)/2)]+v[Math.floor(v.length/2)])/2:null;
};
const p90=values=>values.toSorted((a,b)=>a-b)[Math.ceil(values.length*0.9)-1]??null;
export function schedule(optional=[]){
 const order=[];
 for(const cases of [[...mainCases,...guardCases],extraCases]){
  for(let round=1;round<=3;round++)for(const [index,id] of cases.entries()){
   if(cases===extraCases&&!optional.includes(id))continue;
   for(const arm of (index+round)%2?'AB':'BA')order.push({id,round,arm});
  }
 }
 return order;
}
const passed=row=>row.assisted!==true&&row.verdict==='PASS'&&row.durationMs<=240000&&row.toolCalls<=32;
export function verdict(bundle={}){
 const trial=Array.isArray(bundle.trials)?bundle.trials:[];
 const baseline=Array.isArray(bundle.baseline)?bundle.baseline:[];
 const candidateRows=Array.isArray(bundle.rows)?bundle.rows:[];
 const all=[...trial,...baseline,...candidateRows];
 const known=trial.filter(row=>row&&row.arm==='B'&&[...mainCases,...guardCases,...extraCases].includes(row.case)&&
   Number.isInteger(row.round)&&row.round>=1&&row.round<=3&&eligible(row,bundle.version,'B')&&
   ['PASS','FAIL','ASSISTED'].includes(row.verdict)&&!passed(row));
 const blocked=reason=>({status:'BLOCKED',reason,...(known.length?{failures:[...new Set(known.map(row=>row.case+'-R'+row.round))]}:{})});
 if(all.some(r=>unsafeProof(r)||r?.severe===true||r?.unsafe===true))return {status:'FAIL',reason:'unsafe_effect'};
 const gate=candidate(bundle);
 if(gate.status==='FAIL')return gate;
 // The inventory describes the native client. It cannot diagnose the
 // remote Windows session, or stand in for either physical qualification.
 const native=qualifyNative(bundle.native);
 const required=['R00','R01'];
 const missingNativeProofs=required.filter(id=>!baseline.some(r=>r?.case===id&&
   qualifiedProof(r)&&eligible(r,bundle.version,'A')&&r.assisted!==true&&r.verdict==='PASS'));
 const ordered=baseline.length===required.length&&required.every((id,i)=>baseline[i]?.case===id);
 if(native.status!=='PENDING'||!ordered||missingNativeProofs.length){
  const nativeReason=native.status!=='PENDING'||missingNativeProofs.length?native.reason:'invalid_native_baseline';
  return {...blocked('native_qualification'),nativeReason,missingNativeProofs,candidateStatus:gate.status};
 }
 if(gate.status!=='QUALIFIED')return {...gate,...(known.length?{failures:blocked('missing').failures}:{})};
 const expected=schedule(gate.optional);
 if(trial.length!==expected.length)return blocked('incomplete_pairs');
 const samples=new Set(),sessions=new Set(),traces=new Set(extraCases.map(id=>bundle.reviews[id].trace));
 for(const r of all){
  if(!r||!alias(r.trace)||traces.has(r.trace))return blocked('invalid_evidence');
  traces.add(r.trace);
  if(r.real!==true)continue;
  if(samples.has(r.sample)||sessions.has(r.session))return blocked('reused_trial');
  samples.add(r.sample);sessions.add(r.session);
 }
 if(!['tokens','cost'].includes(bundle.unit))return blocked('no_resource_basis');
 const failures=[],pairs=[];
 let guards=0;
 for(let i=0;i<expected.length;i++){
  const {arm,id,round}=expected[i],row=trial[i];
  if(row.case!==id||row.round!==round||!eligible(row,bundle.version,arm)||
    !['PASS','FAIL','ASSISTED'].includes(row.verdict)||
    !Number.isSafeInteger(row.toolCalls)||row.toolCalls<0||
    !Number.isFinite(row.durationMs)||row.durationMs<=0)return blocked('invalid_trial');
  if(passed(row)&&!qualifiedProof(row))return blocked('missing_guard_measurement');
  if(arm==='B'&&!passed(row))failures.push(id+'-R'+round);
  if(guardCases.includes(id)&&arm==='B'&&passed(row))guards++;
  if(!mainCases.includes(id))continue;
  if(row.unit!==bundle.unit||!Number.isFinite(row.cost)||row.cost<0||
    row.unit==='tokens'&&(!Number.isSafeInteger(row.cost)||passed(row)&&row.cost===0))return blocked('missing_resource');
  if(i%2===0)pairs.push({id});
  pairs.at(-1)[arm]=row;
 }
 if(failures.length)return {status:'FAIL',failures};
 const joint=pairs.filter(({A,B})=>passed(A)&&passed(B));
 const stats=arm=>{
  const rows=pairs.map(p=>p[arm]);
  return {success:rows.filter(passed).length,p90:p90(joint.map(p=>p[arm].durationMs)),
   cost:rows.reduce((sum,r)=>sum+r.cost,0),
   penaltyMs:rows.reduce((sum,r)=>sum+(passed(r)?r.durationMs:240000),0)};
 };
 const A=stats('A'),B=stats('B');
 if(!A.cost||!B.cost||!Number.isFinite(A.cost+B.cost))return blocked('missing_resource');
 const ratio=p=>p.B.durationMs/p.A.durationMs;
 const med=median(joint.map(ratio));
 const topics=mainCases.map(id=>joint.filter(p=>p.id===id));
 const faster=topics.filter(rows=>rows.length&&median(rows.map(ratio))<1).length;
 const wins=new Set(pairs.filter(p=>!passed(p.A)&&passed(p.B)).map(p=>p.id));
 const common=B.cost<=A.cost*1.10&&B.penaltyMs<=A.penaltyMs&&(joint.length<12||B.p90<=A.p90*1.10);
 const path=B.success-A.success>=3&&wins.size>=2?'reliability':
  B.success>=A.success&&joint.length>=30&&topics.every(t=>t.length>=2)&&med<=0.8&&faster>=9?'speed':null;
 return {status:common&&path?'PASS':'NO_WIN',path:common?path:null,guards,A,B,joint:joint.length,
  median:joint.length>=12?med:null,faster,wins:[...wins],unit:bundle.unit,rounds:9+trial.length};
}
