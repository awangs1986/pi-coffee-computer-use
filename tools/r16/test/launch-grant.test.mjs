import test from 'node:test';
import assert from 'node:assert/strict';
import {createComputerUse} from '../provider/index.mjs';
import {fixture,binding} from '../examples/standalone.mjs';

const path='C:\\Work\\notes.txt',documentExecutable='C:\\Apps\\Viewer.exe';
test('a control grant alone cannot launch, impose a program policy, or reopen',async t=>{
 const f=fixture();
 const provider=createComputerUse({...f.options,extensions:{documentExecutable}});
 const s=await provider.open(binding('control'));
 t.after(()=>provider.shutdown());
 await s.inspect({window:'Doc'});
 assert.equal(f.sent[0].args.documentExecutable,undefined);
 assert.notEqual(f.sent[0].args.allowLaunch,true);
 assert.equal((await s.inspect({window:'Doc',allowLaunch:true})).reason,'invalid_arguments');
 assert.equal((await s.reopen('old')).reason,'launch_not_authorized');
 assert.equal((await s.run({base:'v1',steps:[{op:'launch',ref:'forged'}]},'try')).status,'refused');
 assert.deepEqual(f.sent.map(m=>m.name),['open','inspect']);
});
