import test from 'node:test';
import assert from 'node:assert/strict';
import {join} from 'node:path';
import {mkdtemp,writeFile,mkdir,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {loadProfile} from '../profile.mjs';

test('automatic startup uses the exact profile and receipt root, including legacy, with no fallback',async t=>{
 const root=await mkdtemp(join(tmpdir(),'coffee-profile-'));
 t.after(()=>rm(root,{recursive:true,force:true}));
 const slot='b'.repeat(64),dir=join(root,'profiles',slot);
 await mkdir(dir,{recursive:true});
 await writeFile(join(root,'device.json'),JSON.stringify({id:'legacy'}));
 await writeFile(join(dir,'device.json'),JSON.stringify({id:'selected'}));
 assert.equal((await loadProfile(root,'legacy')).dir,root);
 const selected=await loadProfile(root,'selected',slot);
 assert.equal(selected.config.id,'selected');
 assert.equal(selected.dir,dir);
 await assert.rejects(loadProfile(root,'legacy',slot));
 await assert.rejects(loadProfile(root,'legacy','../'));
 await assert.rejects(loadProfile(root,'legacy','c'.repeat(64)));
});
