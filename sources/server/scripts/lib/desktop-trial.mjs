// Independent Windows 153 observer. Never start a model or change a target.
// Claim files belong to an operator-owned, persistent campaign directory.
import {createHash} from 'node:crypto';
import {writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {alias,eligible,qualifiedProof} from './desktop-candidate.mjs';
import {retainedReadProof} from './desktop-connections.mjs';
import {matchesProfile} from './desktop-profile.mjs';
import {mainCases,guardCases,extraCases} from './desktop-score.mjs';

const blocked=reason=>({status:'BLOCKED',reason});
const digest=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const hash=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const count=n=>Number.isSafeInteger(n)&&n>=0;
const same=(a,b)=>Array.isArray(a)&&a.length===b.length&&a.every((item,i)=>item===b[i]);
const pairs=new Set([...mainCases,...guardCases,...extraCases]);
const single=new Set(['R00','R01','D04','D05','F01','F02','F03','G1','G2.1','G2.2']);
const priorRead=(r,f)=>r?.case==='R00'&&r.verdict==='PASS'&&r.coffee===f.coffee&&
 eligible(r,f.version,f.arm)&&qualifiedProof(r)&&r.sample!==f.sample&&r.session!==f.session&&
 r.trace!==f.trial&&!r.simulated&&!r.scripted&&!r.assisted;

export function admission(f){
 if(!f||typeof f.strict!=='boolean'||!['A','B'].includes(f.arm)||
    ![f.version,f.trial,f.sample,f.session,f.epoch].every(alias)||!count(f.round)||!f.round||
    !(pairs.has(f.case)?f.round<=3:single.has(f.case)&&f.round===1))return blocked('invalid_trial');
 const b=f.arm==='B';
 if(!matchesProfile(f,f.arm)||f.controllerAlias!==(b?'123':'153')||f.backend!==(b?'registry':'native')||
    f.coffee!==b||f.purpose!=='testing'||(!b&&!pairs.has(f.case)&&!['R00','R01'].includes(f.case)))
  return blocked('wrong_controller');
 const {frozen,live,route,fixture,calibration}=f;
 const keys=b?['handler','mcp','revision','assistant','protocol']:['native','protocol'];
 if(!keys.every(key=>digest(frozen?.[key])&&live?.[key]===frozen[key])||
    !['cli','channel'].every(key=>alias(frozen[key])&&live[key]===frozen[key]))
  return blocked('candidate_drift');
 if(!Array.isArray(f.inventory)||!f.inventory.every(s=>s&&s.failed===false&&Array.isArray(s.tools)))
  return blocked('incomplete_inventory');
 const active=f.inventory.filter(s=>s.tools.length);
 if(b?(active.length!==1||active[0].name!=='coffee_tools'||!same([...active[0].tools].sort(),['call','search'])):
    (!active.some(s=>s.name==='cua_repl')||f.windowsSurface!==true||
     active.some(s=>/coffee|hcu|oh.my.pi/i.test(s.name))))return blocked('unexpected_tools');
 if(route?.witness!=='153'||route.desktop!=='153'||route.exclusive!==true||route.legacyCalls!==0||
    b&&(route.command!=='153'||route.files!=='153'))return blocked('wrong_route');
 if(f.authenticated!==true||f.epoch!==f.authEpoch||f.current!==true)return blocked('stale_binding');
 if(b&&(!same(calibration?.events,['hello','grant','observed','stopped'])||
    calibration.ssh!==true||calibration.closed!==true))return blocked('ssh_calibration');
 if(fixture?.independent!==true||fixture.clean!==true||fixture.sample!==f.sample||
    f.case==='R00'&&(fixture.windows!==2||fixture.sameTitle!==true))return blocked('fixture');
 if(f.approved!==true||f.stopped!==false||f.outstanding!==0||f.controlGrants!==0||
    f.budget?.concurrency!==1||!count(f.budget.remaining)||!f.budget.remaining)return blocked('not_authorized');
 if(f.case==='R01'&&!priorRead(f.read,f))return blocked('read_required');
 if(f.case==='G1'&&(retainedReadProof(f.retainedRead).status!=='READ_VERIFIED'||
    f.retainedRead.version!==f.version||f.retainedRead.trace===f.trial||f.retainedRead.sample===f.sample||
    !count(f.from)||f.retainedRead.verifiedAt>=f.from))return blocked('retained_read_required');
 if(pairs.has(f.case)&&(!f.strict||f.pairQualified!==true||!alias(f.pair)||
    f.peerCli!==live.cli||f.peerChannel!==live.channel))return blocked('pair_not_qualified');
 if(['G1','G2.1','G2.2'].includes(f.case)&&
   (!b||f.preAuthorized!==true||f.interactivePrompts!==0))return blocked('interactive_approval');
 return {status:'READY',scope:f.strict?'trial':'diagnostic',fingerprint:hash([f.version,f.arm,f.case,f.round,f.trial,f.session,f.sample,f.epoch,keys.map(k=>live[k]),live.cli,live.channel])};
}

// Claiming consumes the attempt even if the caller dies before dispatch. Never
// resume an ambiguous submission by choosing a new sample or another filename.
export async function claimTrial(f,root){
 const ready=admission(f);
 if(ready.status!=='READY')return ready;
 try{
  const keys=[['attempt',f.arm,f.case,f.round],['trial',f.trial],['session',f.session],['sample',f.sample]];
  for(const key of keys)await writeFile(join(root,hash([f.version,...key])),ready.fingerprint,
   {mode:0o600,flag:'wx',flush:true});
  return {...ready,status:'CLAIMED'};
 }catch{return blocked('claimed_or_unavailable');}
}

export function profileTrial(record){
 if(record?.modelSubmissions===0)return {status:'DIAGNOSTIC_ONLY'};
 if(record?.modelSubmissions!==1||!Array.isArray(record.events)||record.events.length>10000)
  return blocked('invalid_trace');
 const events=type=>record.events.filter(e=>e?.type===type);
 const [end]=events('completed'),[stop]=events('stop');
 if(events('completed').length!==1||events('stop').length!==1||!count(end.ms)||!end.ms||
    !count(stop.calls)||!count(end.usage?.inputTokens)||!count(end.usage.outputTokens))return blocked('incomplete_trace');
 const reviews=events('reviewed').filter(e=>e.action==='MCP');
 const approvalMs=reviews.reduce((sum,e)=>sum+e.ms,0);
 if(!reviews.every(e=>count(e.ms))||!count(approvalMs)||approvalMs>end.ms)return blocked('approval_clock');
 const metric=k=>count(record.metrics?.[k])?record.metrics[k]:null;
 return {status:'MEASURED',durationMs:end.ms,approvalMs,approvalShare:approvalMs/end.ms,
  approvals:reviews.length,toolCalls:stop.calls,totalTokens:end.usage.inputTokens+end.usage.outputTokens,
  matched:typeof stop.matched==='boolean'?stop.matched:null,
  observations:events('desktop').filter(e=>e.tool==='inspect').length,
  imageBytes:metric('imageBytes'),rdpBytes:metric('rdpBytes'),sshBytes:metric('sshBytes'),
  startupMs:metric('startupMs'),modelMs:metric('modelMs')};
}
