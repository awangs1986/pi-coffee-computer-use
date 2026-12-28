import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {cp,mkdtemp,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {binding,fixture} from '../examples/standalone.mjs';
import {release} from '../provider/index.mjs';

const digest=bytes=>createHash('sha256').update(bytes).digest('hex');

// Simulate the two release artifacts at their real public boundary. No hash
// override is available to the calling application or its model.
async function packaged(t){
 const assets=await mkdtemp(join(tmpdir(),'computer-use-deployment-'));
 t.after(()=>rm(assets,{recursive:true,force:true}));
 await cp(new URL('../provider',import.meta.url),join(assets,'provider'),{recursive:true});
 const archive=Buffer.from([80,75,0,13,10,255,26]);
 const pins={version:release.assistant,file:'computer-use-'+release.assistant+'.zip',
  hash:digest(archive),manifest:digest('manifest')};
 await writeFile(join(assets,'provider','pins.json'),JSON.stringify(pins));
 await writeFile(join(assets,pins.file),archive);
 const {createComputerUse}=await import(pathToFileURL(join(assets,'provider','index.mjs')).href);
 return {createComputerUse,assets,pins,archive};
}

test('C1: only pwsh, lazy first installation followed by reuse on a fresh connection',async t=>{
 const {createComputerUse,assets,archive}=await packaged(t);
 const {options,sent}=fixture();
 const commands=[],uploads=[];
 let installed=false;
 const execute=async(command,bytes,{context})=>{
  commands.push(command);
  assert.equal(context.target.revision,'local-v1');
  if(command.startsWith('where.exe '))return {code:command.endsWith('pwsh.exe')?0:1,stdout:''};
  assert.match(command,/^pwsh\.exe /);
  if(bytes){
   uploads.push(bytes);
   installed=true;
  }
  return {code:0,stdout:installed?'ready\r\n':'need\r\n'};
 };
 const launch=async(command,request)=>{
  commands.push(command);
  assert.match(command,/^pwsh\.exe /);
  return options.channel(request);
 };
 const p=createComputerUse({execute,launch,assets,current:options.current,signal:options.signal});
 t.after(()=>p.shutdown());
 const s=await p.open(binding());
 assert.equal((await s.status()).result.state,'unverified');
 assert.equal((await s.inspect({})).status,'refused');
 assert.deepEqual(commands,[]);
 for(const session of [s,await p.open(binding())]){
  assert.equal((await session.inspect({window:'a title not for SSH'})).result.windowId,'w1');
  assert.equal((await session.close()).confirmed,true);
 }
 assert.deepEqual(uploads,[archive]);
 assert.equal(sent.filter(m=>m.name==='open').length,2);
 for(const command of commands){
  assert(command.length<8001);
  assert(!command.includes('a title not for SSH'));
 }
});
