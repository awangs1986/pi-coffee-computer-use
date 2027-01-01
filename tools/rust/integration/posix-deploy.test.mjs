import assert from 'node:assert/strict';
import {spawn, execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {lstat, mkdtemp, readFile, rm, rmdir, stat} from 'node:fs/promises';
import {homedir, tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {fileURLToPath} from 'node:url';
import {createComputerUse} from '../../../crates/cu-provider/host/index.mjs';

const binary = process.env.CU_TEST_RUST_PROVIDER;
const device = process.env.CU_TEST_RUST_LINUX_DEVICE;
const cua = process.env.CU_TEST_LINUX_CUA_ARCHIVE;
const binding = {scope:'fixture',task:'posix-cold',generation:1,mode:'view',
  target:{domain:'testing',revision:'test-154'}};

test('POSIX cold installation verifies the original streamed package and reuses it after restart',
  {skip:!binary || !device || !cua,timeout:25000},async t => {
    const root = await mkdtemp(join(tmpdir(),'cu-posix-deploy-'));
    const providers = [];
    t.after(async () => {
      await Promise.all(providers.map(provider=>provider.shutdown()));
      await rm(root,{recursive:true,force:true});
    });
    const output = join(root,'pair');
    execFileSync('/usr/bin/python3',[fileURLToPath(new URL('../build-posix.py',import.meta.url)),
      'linux',device,cua,output,'--source-commit','28d159352f3000da0af6e60bdc230ea06dd9383e','--dirty-source']);
    const {release,package:asset} = JSON.parse(await readFile(join(output,'release.json'),'utf8'));
    const archive = join(output,asset.file);
    const {size} = await stat(archive);
    const base = join(homedir(),'.pi-coffee-computer-use-posix');
    const installed = join(base,'rust-'+asset.sha256.slice(0,16));
    const exists = path => lstat(path).then(()=>true,error=>{
      if (error.code === 'ENOENT') return false;
      throw error;
    });
    const baseExisted = await exists(base);
    assert.equal(await exists(installed),false,'the controlled candidate must start absent');
    t.after(async () => {
      if (await exists(installed)) {
        const manifest = await readFile(join(installed,'files.sha256'));
        assert.equal(createHash('sha256').update(manifest).digest('hex'),asset.manifestSha256);
        await rm(installed,{recursive:true});
      }
      if (!baseExisted && await exists(base)) await rmdir(base);
    });
    let sent = 0;
    const failed = [];
    const launch = command => spawn('/bin/sh',['-c',command],{stdio:['pipe','pipe','ignore']});
    function open() {
      const provider = createComputerUse({
        binary,release,root:join(root,'host'),platform:'linux',signal:new AbortController().signal,
        current:()=>true,package:{...asset,source:archive},
        transfer:{
          localSend(args) { failed.push('localSend'); return {operationId:args.operationId,state:'unavailable'}; },
          scp(args) { failed.push('scp'); return {operationId:args.operationId,state:'not_sent'}; }
        },
        launch,
        async execute(command,input) {
          const process = launch(command);
          const result = await new Promise((resolve,reject) => {
            let stdout = '';
            process.stdout.setEncoding('utf8').on('data',chunk=>stdout+=chunk);
            process.on('error',reject);
            process.on('close',code=>resolve({code,stdout}));
            process.stdin.on('error',()=>{});
            process.stdin.end(input);
          });
          if (input?.length && result.code===0) {
            sent += input.length;
            throw Error('reply_lost');
          }
          return result;
        }
      });
      providers.push(provider);
      return provider.open(binding);
    }
    const first = await open();
    assert.equal((await first.status()).result.state,'unverified');
    assert.equal(sent,0);
    const denied = await first.inspect({window:'Fixture'});
    assert.equal(denied.reason,'desktop_session_locked');
    assert.equal(sent,size);
    assert.deepEqual(failed,['localSend','scp']);
    assert.equal((await first.close()).confirmed,true);
    const second = await open();
    assert.equal((await second.inspect({window:'Fixture'})).reason,'desktop_session_locked');
    assert.equal(sent,size);
    assert.deepEqual(failed,['localSend','scp']);
    assert.equal((await second.close()).confirmed,true);
  }
);
