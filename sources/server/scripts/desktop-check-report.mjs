// Combine *disjoint* Vitest JSON runs for one Windows checkout. This receipt
// covers regression tests only, never a real GUI or model qualification.
import {createHash} from 'node:crypto';
import {readdir,readFile} from 'node:fs/promises';
import {resolve,relative} from 'node:path';
import {fileURLToPath} from 'node:url';

export function summarize(expected,runs){
 const files=new Map(),reject=reason=>({status:'BLOCKED',scope:'windows_regression',reason});
 if(!expected.length||!runs.length)return reject('missing_report');
 for(const r of runs){
  if(!Array.isArray(r?.testResults)||!r.testResults.length)return reject('empty_run');
  let seen=0,passed=0,failed=0;
  for(const suite of r.testResults){
   if(typeof suite?.name!=='string')return reject('unknown_suite');
   const name=relative(resolve('test'),resolve(suite.name));
   if(!expected.includes(name))return reject('foreign_suite');
   if(files.has(name))return reject('repeated_suite');
   const cases=suite.assertionResults;
   if(!Array.isArray(cases))return reject('missing_cases');
   if(cases.some(c=>c?.ancestorTitles?.includes('windows-existing-tasks-diagnostic')))return reject('diagnostic_fixture');
   const good=cases.filter(c=>c?.status==='passed').length;
   const bad=cases.filter(c=>c?.status==='failed').length;
   seen+=cases.length;passed+=good;failed+=bad;
   files.set(name,{file:name,passed:good,failed:bad,skipped:cases.length-good-bad,
    suiteFailed:suite.status==='failed',empty:cases.length===0});
  }
  if(r.numTotalTests!==seen||r.numPassedTests!==passed||r.numFailedTests!==failed)return reject('inconsistent_counts');
 }
 const missing=expected.filter(name=>!files.has(name));
 const rows=[...files.values()];
 const sum=key=>rows.reduce((n,row)=>n+row[key],0);
 const failed=sum('failed'),skipped=sum('skipped');
 const status=failed||rows.some(row=>row.suiteFailed)?'FAIL':
  missing.length||skipped||rows.some(row=>row.empty)||runs.some(row=>row.success!==true)?'BLOCKED':'PASS';
 return {status,scope:'windows_regression',passed:sum('passed'),failed,skipped,missing,files:rows};
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 try{
  if(process.platform!=='win32')throw Error();
  const files=(await readdir('test')).filter(f=>/^desktop-.*\.test\.ts$/.test(f)||f==='codex-registry-approval.test.ts');
  const raw=await Promise.all(process.argv.slice(2).map(file=>readFile(file)));
  const report=summarize(files,raw.map(buffer=>JSON.parse(buffer.toString('utf8').replace(/^\ufeff/,''))));
  const hashes=raw.map(bytes=>createHash('sha256').update(bytes).digest('hex'));
  console.log(JSON.stringify({...report,hashes}));
  if(report.status!=='PASS')process.exitCode=2;
 }catch{
  console.log(JSON.stringify({status:'BLOCKED',scope:'windows_regression',reason:'invalid_windows_report'}));
  process.exitCode=2;
 }
}
