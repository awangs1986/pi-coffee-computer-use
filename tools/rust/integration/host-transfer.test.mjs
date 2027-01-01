import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdtemp,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {createComputerUse} from '../../../crates/cu-provider/host/index.mjs';

const binary = process.env.CU_TEST_RUST_PROVIDER;
const release = {assistant:'0.17.0',driver:'0.84.1',profile:'business',protocol:1,buildId:'b'.repeat(64)};
const binding = {scope:'fixture',task:'host-transfer',generation:1,mode:'view',target:{domain:'testing',revision:'fixture'}};

const bytes = Buffer.from('fixture');
const sha256 = createHash('sha256').update(bytes).digest('hex');

async function fixture(t,options) {
  const root = await mkdtemp(join(tmpdir(),'cu-host-transfer-'));
  const source = join(root,'fixture');
  await writeFile(source,bytes);
  const provider = createComputerUse({
    root,binary,release,platform:'linux',signal:new AbortController().signal,current:()=>true,
    package:{source,size:bytes.length,sha256,manifestSha256:'c'.repeat(64)},...options
  });
  t.after(async()=>{await provider.retire();await rm(root,{recursive:true,force:true});});
  return provider;
}

test('a stalled transfer status does not hold retirement or allow another upload',
  {skip:!binary,timeout:10000},async t => {
    const uploads = [], queried = Promise.withResolvers(), status = Promise.withResolvers();
    const provider = await fixture(t,{
      execute(command) {
        const archive = command.match(/([a-f0-9]{32}\.tar\.gz)/)?.[1];
        return {code:0,stdout:!archive ? 'need' : command.includes('printf') ?
          '/fixture/.pi-coffee-computer-use-posix/'+archive : 'unconfirmed'};
      },
      transfer:{
        localSend({operationId}) { uploads.push(operationId); },
        scp({operationId}) { uploads.push(operationId); },
        status({operationId}) { queried.resolve(operationId); return status.promise; }
      }
    });
    const session = await provider.open(binding);
    const read = session.inspect({window:'App'});
    const operationId = await queried.promise;
    const [reply,retirement] = await Promise.all([read,provider.retire()]);
    status.resolve({operationId,state:'not_sent'});
    assert.notEqual(reply.status,'ok');
    assert.equal(retirement.reason,'deployment_pending');
    assert.deepEqual(uploads,[operationId]);
  }
);

// Exercise the paired Host and Rust deployment path. The SSH fixture only
// reports the staged bytes associated with the command's actual archive ID.
async function streamFixture(t,platform,delivery) {
  const state = {methods:[],queries:[],installs:[],launches:0};
  const {methods,queries,installs} = state;
  const provider = await fixture(t,{
    platform,
    boundLocalSend:{send({operationId}) {
      methods.push('localSend');
      return {operationId,state:'unavailable'};
    }},
    transfer:{
      scp({operationId}) {
        methods.push('scp');
        return {operationId,state:'not_sent'};
      },
      status({operationId,method}) {
        queries.push({operationId,method});
        return {operationId,state:method==='stream' && delivery==='absent' ? 'not_sent' : 'unknown'};
      }
    },
    launch() { state.launches++; throw Error('fixture_ends_before_device_launch'); },
    execute(command,input) {
      const ok = stdout => ({code:0,stdout});
      if (command.startsWith('where.exe')) return ok('');
      const script = platform==='windows' ? Buffer.from(command.split(' ').at(-1),'base64').toString('utf16le') : command;
      const id = script.match(/([a-f0-9]{32})\.(?:zip|tar\.gz)/)?.[1];
      if (!id) return ok('need');
      if (script.includes('WriteLine($zip)')) return ok('C:\\ComputerUse\\windows\\'+id+'.zip');
      if (script.includes('printf')) return ok('/fixture/.pi-coffee-computer-use-posix/'+id+'.tar.gz');
      if (input) {
        if (script.includes('FromBase64String')) {
          methods.push('chunks');
          return {code:1,stdout:''};
        }
        methods.push('stream');
        state.stream = id;
        state.received = delivery==='complete' ? input : input.subarray(0,delivery==='partial' ? 1 : 0);
        throw Error('ssh_unavailable');
      }
      if (script.includes('ExtractToDirectory') || script.includes('/usr/bin/tar ')) installs.push(id);
      const verified = id===state.stream && state.received.equals(bytes) &&
        script.includes(sha256) && script.includes('-eq '+bytes.length);
      return ok(verified ? 'ready' : 'unconfirmed');
    }
  });
  const session = await provider.open(binding);
  assert.equal((await session.status()).result.state,'unverified');
  assert.deepEqual(methods,[]);
  const reply = await session.inspect({window:'App'});
  return {provider,session,reply,...state};
}

const options = {skip:!binary,timeout:10000};
for (const platform of ['windows','linux']) {
  test(platform+' keeps the original stream after a partial upload throws ssh_unavailable',options,async t => {
    const f = await streamFixture(t,platform,'partial');
    assert.deepEqual(f.methods,['localSend','scp','stream']);
    assert.equal(f.received.length,1);
    assert.equal(f.reply.reason,'deployment_pending');
    await f.session.close();
    const retry = await f.provider.open(binding);
    assert.equal((await retry.inspect({window:'App'})).reason,'deployment_pending');
    assert.deepEqual(f.queries,Array(2).fill({operationId:f.stream,method:'stream'}));
    assert.deepEqual(f.methods,['localSend','scp','stream']);
    assert.deepEqual(f.installs,[]);
    assert.equal((await f.provider.retire()).reason,'deployment_pending');
  });

  test(platform+' reuses a complete original stream despite the lost reply',options,async t => {
    const f = await streamFixture(t,platform,'complete');
    assert.deepEqual(f.methods,['localSend','scp','stream']);
    assert.deepEqual(f.installs,[f.stream]);
    assert.equal(f.launches,1);
  });

  test(platform+' permits fallback only on same-ID evidence that the stream was never sent',options,async t => {
    const f = await streamFixture(t,platform,'absent');
    const windows = platform==='windows';
    assert.deepEqual(f.methods,windows ? ['localSend','scp','stream','chunks'] : ['localSend','scp','stream']);
    assert.deepEqual(f.queries[0],{operationId:f.stream,method:'stream'});
    assert.equal(f.reply.reason,windows ? 'deployment_pending' : 'deployment_transfer_unavailable');
    assert.deepEqual(f.installs,[]);
    assert.equal(f.launches,0);
  });
}
