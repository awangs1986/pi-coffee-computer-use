import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {mkdtemp, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createInterface} from 'node:readline';
import {PassThrough} from 'node:stream';
import test from 'node:test';
import {createComputerUse} from '../../../crates/cu-provider/host/index.mjs';

const binary = process.env.CU_TEST_RUST_PROVIDER;
const binding = {scope:'fixture',task:'linux-virtual',generation:1,mode:'view',
  target:{domain:'testing',revision:'test-154'}};
const release = {assistant:'0.17.0',driver:'0.84.1',profile:'read',protocol:1,buildId:'b'.repeat(64)};

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(),'cu-virtual-policy-'));
  const opened = [];
  const providers = [];
  t.after(async () => {
    await Promise.all(providers.map(provider => provider.shutdown()));
    await rm(root,{recursive:true,force:true});
  });
  return {opened,root,open(virtual, mode = 'view', apps, posixFile, linuxReconnect) {
    const selected = {...release,profile:mode==='view'?'read':'business'};
    const provider = createComputerUse({
      root,binary,release:selected,platform:'linux',signal:new AbortController().signal,current:()=>true,
      extensions:{linuxVirtual:virtual,posixPolicy:{apps},posixFile,linuxReconnect},
      channel() {
        const stdin = new PassThrough();
        const stdout = new PassThrough();
        const child = Object.assign(new EventEmitter(),{stdin,stdout});
        stdout.once('end',() => child.emit('close',0));
        createInterface({input:stdin}).on('line',line => {
          const {id,name,args} = JSON.parse(line);
          if (!id) return;
          let result;
          if (name==='open') {
            opened.push(args);
            result = {platform:'linux',profile:selected.profile,assistantVersion:release.assistant,
              driverVersion:release.driver,buildId:release.buildId,instance:'a'.repeat(64),workerId:'fixture',
              executor:'cua',scheduler:{engine:'rust',version:release.assistant,protocol:1},capabilities:{}};
          } else if (name==='inspect') {
            result = {status:'observed',access:'view',windowId:'editor'};
          } else if (name==='close') {
            result = {confirmed:true,displayReturned:true};
          } else {
            assert.fail(`Unexpected device request ${name}`);
          }
          stdout.write(JSON.stringify({id,result})+'\n');
          if (name==='close') stdout.end();
        }).on('close',()=>stdout.end());
        return child;
      }
    });
    providers.push(provider);
    return provider.open({...binding,mode});
  }};
}

test('only the trusted Linux grant selects the private desktop at first observation',
  {skip:!binary,timeout:12000},async t => {
    const f = await fixture(t);
    const original = await f.open();
    assert.equal((await original.inspect({window:'Editor',linuxVirtual:{
      allowVirtual:true,display:'virtual',desktop:'kde-wayland'
    }})).reason,'invalid_arguments');
    assert.equal(f.opened.length,0);
    await original.inspect({window:'Editor'});
    assert.equal(f.opened[0].virtualDesktop,undefined);
    await original.close();

    const desktop = {allowVirtual:true,display:'virtual',desktop:'xfce',maxSeconds:45};
    const session = await f.open(desktop);
    await session.status();
    assert.equal(f.opened.length,1);
    assert.equal((await session.inspect({window:'Editor'})).status,'ok');
    assert.equal(f.opened[1]?.virtualDesktop?.desktop,'xfce');
    assert.equal(f.opened[1]?.virtualDesktop?.display,'virtual');
    assert.equal(f.opened[1]?.virtualDesktop?.maxSeconds,45);
    assert.equal((await session.close()).displayReturned,true);
  }
);

test('a virtual desktop request without its own grant is denied before connecting',
  {skip:!binary,timeout:12000},async t => {
    const f = await fixture(t);
    await assert.rejects(f.open({display:'virtual',desktop:'xfce'}),/virtual_not_authorized/);
    assert.deepEqual(f.opened,[]);
  }
);

test('only a foreground POSIX grant passes its configured named applications to the device',
  {skip:!binary,timeout:12000},async t => {
    const f = await fixture(t);
    const apps = {Editor:{executable:'/usr/bin/editor',args:['--new-window'],cwd:'/home/runner'}};
    for (const mode of ['view','background','control']) {
      const session = await f.open(undefined,mode,apps);
      assert.equal((await session.inspect({window:'Editor',apps:{Editor:{executable:'/usr/bin/other'}}})).reason,'invalid_arguments');
      await session.inspect({window:'Editor'});
      assert.deepEqual(f.opened.at(-1).apps,mode==='control'?apps:undefined);
      await session.close();
    }
  }
);

test('the private R13 file binds the application table and virtual desktop to the original rotation',
  {skip:!binary,timeout:12000},async t => {
    const f = await fixture(t);
    const file = join(f.root,'devices.json');
    const entry = {
      scope:binding.scope,platform:'linux',revision:binding.target.revision,
      policy:{display:'virtual',allowVirtual:true,desktop:'xfce',
        apps:{Editor:{executable:'/usr/bin/editor'}}}
    };
    await writeFile(file,JSON.stringify({version:1,devices:[
      {...entry,revision:'stale',policy:{apps:{Other:{executable:'/usr/bin/other'}}}},entry
    ]}),{mode:0o600});
    const session = await f.open(undefined,'control',undefined,file);
    assert.equal((await session.inspect({window:'Editor'})).status,'ok');
    assert.deepEqual(f.opened[0].apps,entry.policy.apps);
    assert.equal(f.opened[0].virtualDesktop.desktop,'xfce');
    await session.close();
    await writeFile(file,JSON.stringify({version:1,devices:[entry,entry]}));
    await assert.rejects(f.open(undefined,'control',undefined,file),/invalid_desktop_policy/);
    assert.equal(f.opened.length,1);
  }
);

test('original GNOME helper preparation comes only from the matching private policy',
  {skip:!binary,timeout:12000},async t => {
    const f = await fixture(t);
    const file = join(f.root,'devices.json');
    const entry = {
      scope:binding.scope,platform:'linux',revision:binding.target.revision,
      policy:{allowWinRects:true}
    };
    await writeFile(file,JSON.stringify({version:1,devices:[{...entry,revision:'stale'}]}),
      {mode:0o600});
    const stale = await f.open(undefined,'view',undefined,file);
    assert.equal((await stale.inspect({window:'Editor',allowWinRects:true})).reason,'invalid_arguments');
    await stale.inspect({window:'Editor'});
    assert.equal(f.opened.at(-1).allowWinRects,undefined);
    await stale.close();

    await writeFile(file,JSON.stringify({version:1,devices:[entry]}));
    const session = await f.open(undefined,'view',undefined,file);
    assert.equal((await session.inspect({window:'Editor'})).status,'ok');
    assert.equal(f.opened.at(-1).allowWinRects,true);
    assert.equal(f.opened.at(-1).virtualDesktop,undefined);
    await session.close();
  }
);

test('R13 selects ordinary login recovery unless seatService is true, standalone reconnect stays managed',
  {skip:!binary,timeout:12000},async t => {
    const f = await fixture(t);
    const file = join(f.root,'devices.json');
    for (const [policy,allowed,managed] of [
      [{allowReconnect:true},true,false],
      [{allowReconnect:true,seatService:false},true,false],
      [{allowReconnect:true,seatService:true},true,true],
      [{seatService:true},false,true],
      [undefined,true,true]
    ]) {
      if (policy) await writeFile(file,JSON.stringify({version:1,devices:[{
        scope:binding.scope,platform:'linux',revision:binding.target.revision,policy
      }]}),{mode:0o600});
      const session = await f.open(undefined,'view',undefined,policy && file,true);
      assert.equal((await session.inspect({window:'Editor'})).status,'ok');
      const open = f.opened.at(-1);
      assert.equal(open.allowReconnect,allowed);
      assert.equal(open.posixLogin.seatService ?? true,managed);
      await session.close();
    }
  }
);
