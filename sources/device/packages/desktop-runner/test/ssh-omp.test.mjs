import assert from 'node:assert/strict';
import test from 'node:test';
import {mkdir,mkdtemp,rm,copyFile} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {prepareOmp} from '../engines.mjs';
import {ompPin} from '../omp-pin.mjs';
import {promisify} from 'node:util';
import {execFile} from 'node:child_process';
import {pathToFileURL} from 'node:url';
const assets=process.env.COFFEE_ACCEPTANCE_OFFLINE_ROOT;
test('the offline Windows runtime loads the pinned desktop module without creating a desktop session',
 {skip:process.platform!=='win32'||!assets,timeout:120000},async t=>{
 const dir=await mkdtemp(join(tmpdir(),'coffee-omp-dependencies-'));
 t.after(()=>rm(dir,{recursive:true,force:true}));
 await mkdir(join(dir,'assets'));
 for(const file of ompPin.archives)await copyFile(join(assets,file.name+'.tgz'),join(dir,'assets',file.sha256+'.tgz'));
 const staged=await prepareOmp(dir);
 assert.equal(staged.cached,false);
 assert.equal((await prepareOmp(dir)).cached,true);
 const source=pathToFileURL(join(staged.path,'node_modules/@oh-my-pi/pi-natives/native/desktop.js')).href;
 const result=await promisify(execFile)(join(staged.path,'bin/bin/bun.exe'),['--no-install','-e',
  'const d=await import('+JSON.stringify(source)+'); console.log(typeof d.createDesktopSession)'],{cwd:staged.path,timeout:15000});
 assert.equal(result.stdout.trim(),'function');
});
