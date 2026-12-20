// Offline only. Keep the operator's answer key and evidence out of the agent workspace.
import {admission,claimTrial,profileTrial} from './lib/desktop-trial.mjs';
import {candidate} from './lib/desktop-candidate.mjs';
import {connectionProof,retainedReadProof} from './lib/desktop-connections.mjs';
import {release,codexG1} from './lib/desktop-release.mjs';
import {verdict} from './lib/desktop-verdict.mjs';
import {readFile} from 'node:fs/promises';
import {freshSample,scoreRecord} from './lib/desktop-score.mjs';
const [, ,operation,arg,session]=process.argv;
if(['admit','claim','profile'].includes(operation)&&arg){
 let outcome;
 try{
  const data=JSON.parse(await readFile(arg,'utf8'));
  outcome=operation==='profile'?profileTrial(data):operation==='claim'?await claimTrial(data,session):admission(data);
 }catch{outcome={status:'BLOCKED',reason:'invalid_review'};}
 console.log(JSON.stringify(outcome));
 if(!['READY','CLAIMED','MEASURED'].includes(outcome.status))process.exitCode=2;
}else if(operation==='sample'&&arg&&session){
 console.log(JSON.stringify(freshSample(arg,session)));
}else if(operation==='score'&&arg){
 const input=JSON.parse(await readFile(arg,'utf8'));
 if(!Array.isArray(input)||input.length>512)throw Error('Expected up to 512 trial records');
 console.log(JSON.stringify(input.map(({row,key})=>scoreRecord(row,key)),null,2));
}else if((operation==='retained-read'||operation==='codex-g1')&&arg){
 let outcome;
 try{
  const data=JSON.parse(await readFile(arg,'utf8'));
  outcome=operation==='retained-read'?retainedReadProof(data):codexG1(data.attempt,data.version,data.read);
 }catch{outcome={status:'BLOCKED',reason:'invalid_review'};}
 console.log(JSON.stringify(outcome));
 if(!['READ_VERIFIED','PASS'].includes(outcome.status))process.exitCode=2;
}else if(operation==='release'&&arg){
 let outcome;
 try{outcome=release(JSON.parse(await readFile(arg,'utf8')));}
 catch{outcome={scope:'score_only',status:'BLOCKED',reason:'invalid_review'};}
 console.log(JSON.stringify(outcome,null,2));
 if(outcome.status!=='PASS')process.exitCode=2;
}else if(['candidate','verdict','connections'].includes(operation)&&arg){
 const report={candidate,verdict,connections:connectionProof}[operation];
 const outcome=report(JSON.parse(await readFile(arg,'utf8')));
 console.log(JSON.stringify(outcome,null,2));
 if(!['PASS','QUALIFIED','CLEAR'].includes(outcome.status))process.exitCode=2;
}else{
 throw Error('Usage: desktop-score.mjs admit|profile|candidate|verdict|connections|retained-read|codex-g1|release <reviewed JSON> | claim <trial JSON> <operator directory> | sample <alias> <session> | score <private evidence JSON>');
}
