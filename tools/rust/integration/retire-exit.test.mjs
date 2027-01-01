import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {setImmediate} from 'node:timers/promises';
import {createComputerUse} from '../../../crates/cu-provider/host/index.mjs';

const binary=process.env.CU_TEST_RUST_PROVIDER;
for (const concurrent of [false,true]) {
  test('retirement checks unfinished upload on Provider exit, concurrent='+concurrent,
    {skip:!binary||process.platform==='win32',timeout:15000},async t=>{
      const root=await mkdtemp(join(tmpdir(),'cu-transfer-exit-'));
      const wrapper=join(root,'provider'), source=join(root,'asset');
      // Record only the PID of the isolated Provider created by this test.
      await writeFile(wrapper,'#!/bin/sh\necho "$$" > "$2/pid"\nexec "$CU_TEST_RUST_PROVIDER" "$@"\n',{mode:0o700});
      await writeFile(source,'sample');
      const hash=createHash('sha256').update('sample').digest('hex');
      const binding={scope:'rc',task:'retire',generation:1,mode:'view',target:{domain:'testing',revision:'exit'}};
      const started=Promise.withResolvers(), sent=[];
      const provider=createComputerUse({binary:wrapper,root,platform:'linux',
        release:{assistant:'0.17.0',profile:'business',driver:'0.84.1',protocol:1,buildId:'a'.repeat(64)},
        signal:new AbortController().signal,current:()=>true,
        package:{source,size:6,sha256:hash,manifestSha256:hash},
        execute(command){
          const name=command.match(/[a-f0-9]{32}\.tar\.gz/)?.[0];
          return {code:0,stdout:!name?'need':command.includes('printf')?'/fixture/.pi-coffee-computer-use-posix/'+name:'unconfirmed'};
        },
        transfer:{
          localSend({operationId}){sent.push(operationId);started.resolve();return new Promise(()=>{});},
          scp(){sent.push('unexpected');}
        }
      });
      t.after(async()=>{await provider.retire();await rm(root,{recursive:true,force:true});});
      const session=await provider.open(binding);
      const read=session.inspect({window:'Test'});
      const failed=assert.rejects(read);
      await started.promise;
      const pid=Number(await readFile(join(root,'pid'),'utf8'));
      assert.ok(Number.isSafeInteger(pid)&&pid>1);
      process.kill(pid,'SIGKILL');
      if(!concurrent){await failed;await setImmediate();await setImmediate();}
      const result=await provider.retire();
      await failed;
      assert.equal(sent.length,1);
      assert.equal(result.ready,false);
      assert.equal(result.reason,'deployment_pending');
    });
}
