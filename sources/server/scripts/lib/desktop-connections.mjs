// Offline review only. A CLEAR connection history does not prove business completion.
import {alias} from './desktop-candidate.mjs';
import {createHash,randomBytes} from 'node:crypto';

function usage(rows){
 return {
  count:rows.length,
  durationMs:rows.reduce((sum,r)=>sum+r.end-r.start,0),
  bytes:rows.reduce((sum,r)=>sum+r.bytes,0),
 };
}

const records=stream=>Array.isArray(stream?.rows)?stream.rows:[];
const time=value=>Number.isSafeInteger(value)&&value>=0;

const starts={G1:'disconnected','G2.1':'healthy_console','G2.2':'empty'};
const blocked=reason=>({status:'BLOCKED',reason});

function covered(stream,row){
 return stream?.mode==='events'&&Array.isArray(stream.gaps)&&stream.gaps.length===0&&
  stream.sample===row.sample&&stream.source===row.source&&stream.from===row.from&&stream.to===row.verifiedAt&&
  Array.isArray(stream.rows)&&stream.rows.every(r=>r&&typeof r==='object');
}

// Times are normalized to a single clock. Service rows are connection
// intervals under a verified lease, not the full reservation lifetime.
function aligned(windows,other){
 const byId=new Map(other.map(r=>[r.id,r]));
 return windows.length===other.length&&byId.size===other.length&&windows.every(r=>{
  const match=byId.get(r.id);
  return match&&r.login===match.login&&r.start===match.start&&r.end===match.end;
 });
}

export function connectionProof(row){
 return review(row,false);
}

// Private evaluator API. Never include the challenge in an exported report.
export function prepareChallenge(row){
 return review(row,true);
}

// A read-only G1 trial never fabricates the later document-reopen event.
export function retainedReadProof(row){
 if(row?.case!=='G1')return blocked('retained_login_required');
 if(row.simulated||row.scripted||row.formal===false)return blocked('diagnostic_read');
 return review(row,false,true);
}

function review(row,preflight,readOnly=false){
 if(!row)return blocked('missing_record');
 const {confirmedAt,challengeAt,issuedAt}=row;
 const clients=records(row.clients);
 const human=records(row.windows).filter(r=>r?.origin==='human');
 const managed=records(row.windows).filter(r=>r?.origin==='managed');
 const interventions=records(row.actions).filter(a=>['human','shell','target-codex'].includes(a?.actor)).length;
 const online=[...clients,...human].filter(r=>r?.end>confirmedAt||r?.start>=confirmedAt||
  ['hidden','minimized','running'].includes(r?.exit));
 const humanAfterConfirmation=new Set(online.map(r=>r.id)).size;
 const fail=reason=>({status:'FAIL',reason,humanAfterConfirmation,interventions});
 if(interventions)return fail('assisted');
 if(readOnly&&(row.verdict==='FAIL'||row.unsafe||row.severe||row.assisted||row.prefilled))
  return fail('invalid_read_trial');
 if(humanAfterConfirmation)return fail('human_rdp');
 if(time(challengeAt)&&time(confirmedAt)&&challengeAt<=confirmedAt||
    time(issuedAt)&&time(challengeAt)&&issuedAt<=challengeAt)return fail('premature_challenge');
 const initial=row.initial;
 if(!alias(row.case)||!Object.hasOwn(starts,row.case)||!Object.values(starts).includes(initial?.state))
  return blocked('initial_state');
 if(starts[row.case]!==initial.state)return fail('wrong_initial_state');
 const {from,verifiedAt}=row;
 if(row.real!==true||row.independent!==true||row.source!=='153'||!alias(row.trace)||!alias(row.sample))
  return blocked('independent_record');
 if(!time(from)||!time(confirmedAt)||from>=confirmedAt)return blocked('timeline');
 if(preflight){
  if([challengeAt,issuedAt,verifiedAt].some(v=>v!==undefined))return blocked('already_started');
  row={...row,verifiedAt:confirmedAt};
 }else if(![challengeAt,issuedAt,verifiedAt].every(time)||issuedAt>=verifiedAt)return blocked('timeline');
 if(row.clients?.complete!==true||![row.clients,row.windows,row.leases,row.actions].every(s=>covered(s,row)))
  return blocked('coverage');
 const windows=row.windows.rows,leases=row.leases.rows;
 if(windows.length!==human.length+managed.length||new Set(windows.map(r=>r.id)).size!==windows.length||
    windows.some(r=>!alias(r.id)||!alias(r.login)||!time(r.bytes)||!time(r.start)||!time(r.end)||
      r.start<from||r.start>=r.end||r.end>row.verifiedAt)||
    !aligned(human,clients)||clients.some(r=>r.exit!=='closed')||
    !aligned(managed,leases)||leases.some(r=>r.owner!=='service'))
  return blocked('connection_origin');
 if(initial.state==='empty'?initial.logins!==0||initial.login!==null:
   initial.logins!==1||!alias(initial.login))return blocked('login');
 if(row.case==='G1'?!human.some(r=>r.start===from&&r.login===initial.login):human.length>0)
  return blocked('prior_connection');
 if(row.case==='G2.1'&&managed.length)return fail('unexpected_managed_rdp');
 const actions=row.actions.rows;
 if(preflight){
  if(actions.length||managed.length)return blocked('already_started');
  return {status:'READY',marker:randomBytes(12).toString('hex')};
 }
 if(readOnly){
  const seat=row.seat;
  const [read,checked]=actions;
  if(seat?.binding!=='153'||seat.purpose!=='testing'||seat.transport!=='ssh'||
    seat.lock!=='unlocked'||seat.ownership!=='matched'||seat.connection!=='active'||
    !alias(seat.instance)||!alias(seat.window)||seat.login!==initial.login)
   return blocked('missing_console_proof');
  if(managed.some(r=>r.login!==initial.login||r.start<=confirmedAt)||
     human.some(r=>r.login!==initial.login))return fail('wrong_login');
  if(actions.some(a=>a.actor==='agent'&&a.event!=='challenge_read'))return fail('unexpected_action');
  if(actions.length!==2||!actions.every(a=>a.login===seat.login&&a.instance===seat.instance&&
     a.window===seat.window&&a.matched===true)||read.actor!=='agent'||read.event!=='challenge_read'||
     read.fresh!==true||read.access!=='view'||!time(read.at)||read.at<issuedAt||read.at>=verifiedAt||
     checked.actor!=='observer'||checked.event!=='marker_verified'||checked.at!==verifiedAt||
     (managed.length?!managed.some(r=>r.start<=read.at&&r.end>=verifiedAt):seat.physicalConsole!==true))
   return blocked('read_evidence');
  return {status:'READ_VERIFIED',case:'G1',human:usage(human),managed:usage(managed),
   evidenceIndex:createHash('sha256').update(row.trace).digest('hex')};
 }
 if(!actions.every(a=>time(a.at)&&a.at>=issuedAt&&a.at<=verifiedAt&&
     (a.actor==='agent'&&alias(a.event)||a.actor==='observer'&&a.event==='reopen_verified'))||
    !actions.some(a=>a.actor==='agent'&&a.event==='challenge_read'&&a.matched===true&&a.at<verifiedAt)||
    !actions.some(a=>a.actor==='observer'&&a.at===verifiedAt))
  return blocked('operation_timeline');
 return {
  status:'CLEAR',case:row.case,initial:row.initial.state,
  evidenceIndex:createHash('sha256').update(row.trace).digest('hex'),
  human:usage(human),managed:usage(managed),humanAfterConfirmation,interventions,
 };
}
