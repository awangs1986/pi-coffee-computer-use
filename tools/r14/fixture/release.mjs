// One packaging check in a clean offline consumer on the Windows build target.
// No real application, SSH credentials, device connection or model session.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
const out=resolve(process.argv[2]),consumer=join(out,'consumer');
const archive='pi-coffee-desktop-provider-0.13.1.tgz';
mkdirSync(consumer,{recursive:true});
const pkg=join(consumer,'package.json');
writeFileSync(pkg,JSON.stringify({private:true,name:'r14-consumer',version:'1.0.0'}));
const npm=join(process.env.ProgramFiles,'nodejs/node_modules/npm/bin/npm-cli.js');
if(process.argv[3]!=='--installed')
 execFileSync(process.execPath,[npm,'install','--offline','--ignore-scripts','--no-update-notifier','--no-audit','--no-fund','--cache',join(out,'cache'),join(out,archive)],{cwd:consumer});
const entry=join(consumer,'load.mjs');
writeFileSync(entry,"export {createDesktopProvider} from '@pi-coffee/desktop-provider';\n");
const {createDesktopProvider}=await import(pathToFileURL(entry));
const signal=new AbortController().signal;
const binding={scope:'sample',task:'sample',generation:1,engine:'codex',runtimeId:'consumer',turn:'test',
 target:{purpose:'testing',alias:'win',revision:'win-test'},signal,current:async()=>true};
let dialed=false,confirmed=false;
const provider=await createDesktopProvider({root:join(consumer,'private'),onStop:async(_,s)=>{confirmed=s.confirmed},
 resolve:async()=>({mode:'control',grantId:'test',current:async()=>true,platform:'windows',
 withConnection:async()=>{dialed=true;throw Error('unexpected_connection')}})});
assert.equal(provider.version,'0.13.1');
const session=await provider.open(binding);
assert.equal(typeof session.reopen,'function');
const status=await session.invoke({name:'desktop.status',arguments:{},signal});
assert.equal(status.result.state,'unverified');
const denied=await session.invoke({name:'desktop.run',arguments:{base:'unseen',steps:[]},operationId:'bad',signal});
assert.equal(denied.result.dispatch,'not_sent');
const work=provider.work(binding);
const record=await work.record({name:'desktop.run',operationId:'sample-failure'},{
 status:'refused',phase:'dispatch',reason:'background_unavailable',
 result:{dispatch:'not_sent',executor:'cua',source:'cua',fallbackReason:'background_unavailable'}});
await work.invoke('report',{eventId:record.eventId,cause:'cannot edit',confidence:'suspected'});
const [event]=await provider.events(binding,{eventId:record.eventId});
assert.equal(event.system.executor,'cua');
assert.equal(event.system.dispatch,'not_sent');
assert.equal(event.system.fallbackReason,'background_unavailable');
assert.equal(event.notes[0].cause,'cannot edit');
assert.deepEqual(await provider.resources.pids(binding),[]);
await work.register({source:'runner',launchId:'untracked',retention:'unknown'});
assert.equal((await work.check({stage:'finish'})).counts.unknown,1);
await session.close();
await provider.shutdown();
assert(!dialed&&confirmed);
const digest=(name,algorithm='sha256',encoding='hex')=>createHash(algorithm).update(readFileSync(join(out,name))).digest(encoding);
const pins=JSON.parse(readFileSync(join(out,'pins.json')));
assert.equal(digest('coffee-093.zip'),pins.hash);
assert.equal(digest('device/files.json'),pins.manifest);
const files=JSON.parse(readFileSync(join(out,'device/files.json')));
for(const [file,hash] of Object.entries(files))assert.equal(digest('device/'+file),hash,file);
assert(!Object.keys(files).some(n=>/omp-worker|bun\.exe|hcu-driver|native-driver|\.test\.mjs/.test(n)));
const patch=readFileSync(join(out,'R14.1-V2.patch'),'utf8');
assert(patch.includes('sha512-'+digest(archive,'sha512','base64')));
assert(patch.includes("Pick<ProviderSession,'reopen'>"));
for(const feature of ['commandLaunched','desktopReport','documentPath(text:string)','r.reconciliation.settled'])assert(patch.includes(feature),feature);
console.log(JSON.stringify({provider:provider.version,assistant:pins.version,offlineInstall:true,
 handshakeAssets:Object.keys(files).length,legacyDeviceExecutors:0,ordinaryStatusConnections:0,lockfileMatches:true}));
