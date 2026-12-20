import {expect,it} from 'vitest';
import {resolve} from 'node:path';
import {summarize} from '../scripts/desktop-check-report.mjs';

it('refuses missing files, partial suites, skipped assertions or an attempt to replace a first run',()=>{
 const row=(name:string,status='passed')=>({numTotalTests:1,numPassedTests:Number(status==='passed'),
  numFailedTests:Number(status==='failed'),success:status!=='failed',
  testResults:[{name:resolve('test',name),status,assertionResults:[{status,title:'not exported'}]}]});
 const check=(...runs:unknown[])=>summarize(['one','two'],runs);
 const diagnostic=row('one');
 Object.assign(diagnostic.testResults[0].assertionResults[0],{ancestorTitles:['windows-existing-tasks-diagnostic']});
 expect(check(diagnostic,row('two'))).toMatchObject({status:'BLOCKED',reason:'diagnostic_fixture'});
 const success=check(row('one'),row('two'));
 expect(success.status).toBe('PASS');
 expect(JSON.stringify(success)).not.toContain('not exported');
 expect(check(row('one')).status).toBe('BLOCKED');
 expect(check(row('one'),row('two','pending')).status).toBe('BLOCKED');
 expect(check(row('one'),row('two','failed')).status).toBe('FAIL');
 expect(check(row('one'),row('two'),row('two')).status).toBe('BLOCKED');
 expect(check(row('one'),row('three')).status).toBe('BLOCKED');
 expect(check(row('one'),{...row('two'),numTotalTests:3}).status).toBe('BLOCKED');
});
