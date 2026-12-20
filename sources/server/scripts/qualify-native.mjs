// Read an operator-supplied inventory, never a real session history or credentials.
import {readFile} from 'node:fs/promises';
import {qualifyNative} from './lib/native-eligibility.mjs';
const path=process.argv[2];
if(!path)throw Error('Supply a sanitized Codex capability inventory');
const result=qualifyNative(JSON.parse(await readFile(path,'utf8')));
console.log(JSON.stringify(result));
if(result.status==='BLOCKED')process.exitCode=2;
