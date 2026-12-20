// Public WSS compatibility probe. Does not access any installed PI Coffee profiles.
// The synthetic Host and Windows companion use a new private temporary directory.
import assert from 'node:assert/strict';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {randomUUID,createHash} from 'node:crypto';
import {tmpdir} from 'node:os';
import {mkdtemp,rm,mkdir,readFile,writeFile,copyFile,rename} from 'node:fs/promises';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
if(process.platform!=='win32')throw Error('Windows fixture required');
const load=file=>import(pathToFileURL(join(process.cwd(),'dist',file+'.js')).href);
const {DesktopBridge}=await load('packages/desktop-runner/bridge');
const {pairWindows}=await load('src/host/desktop/enrollment');
const {trace,pairingFailure}=await load('packages/desktop-runner/diagnostics');
const root=await mkdtemp(join(tmpdir(),'coffee-pair-'));
const local=join(root,'client'),dir=join(local,'.coffee-desktop');
let bridge,port=0,installs=0,lose=false;
async function start(){
 bridge=new DesktopBridge({root:join(root,'host'),bind:'127.0.0.1',port});
 await bridge.start();port=bridge.port;
}
const run=async script=>{
 const command="$ErrorActionPreference='Stop'\n"+script;
 let out;
 try{
  out=(await promisify(execFile)('powershell.exe',['-NoProfile','-NonInteractive','-EncodedCommand',Buffer.from(command,'utf16le').toString('base64')],
   {windowsHide:true,timeout:18000,env:{...process.env,LOCALAPPDATA:local}})).stdout.trim();
 }catch{throw Error('synthetic enrollment PowerShell failed');}
 if(out==='paired'){installs++;if(lose){lose=false;throw Error('simulated lost acknowledgement');}}
 return out;
};
const pair=user=>pairWindows(run,bridge.enrollment(user));
const file=user=>join(dir,'profiles',bridge.enrollment(user).slot,'device.json');
const digest=async f=>createHash('sha256').update(await readFile(f)).digest('hex');
const reasons=[];
async function preserve(f,expected,action){
 const before=await digest(f);
 let failure;
 try{await action();}catch(error){failure=error;}
 const reason=pairingFailure(failure);
 assert.equal(reason,expected);
 const record=trace({purpose:'sshme',revision:'profile',alias:'01234567'},'isolated',performance.now(),{status:'refused',reason},false);
 assert.equal(record.phase,'pairing');assert.equal(record.reason,expected);assert.equal(record.target.alias,'01234567');
 assert.equal(await digest(f),before);
 reasons.push(reason);
}
try{
 await mkdir(local);await start();
 const [a,second]=await Promise.all([pair('fixtureA'),pair('fixtureA')]);
 assert.equal(a,second);assert.equal(installs,1);
 const first=file('fixtureA'),legacy=join(dir,'device.json');
 await rename(first,legacy);
 const original=await digest(legacy);
 assert.equal(await pair('fixtureA'),a);
 lose=true;await assert.rejects(pair('fixtureB'),/desktop_ssh_failed/);
 assert.equal(installs,2);
 await bridge.close();await start();
 const b=await pair('fixtureB');
 assert.notEqual(a,b);assert.equal(await pair('fixtureA'),a);assert.equal(await pair('fixtureB'),b);
 assert.equal(installs,2);assert.equal(original,await digest(legacy));
 // Only the two generated test fixtures are involved.
 const invalid=file('fixtureA');
 await writeFile(invalid,'{invalid',{flag:'wx'});
 await preserve(invalid,'desktop_profile_invalid',()=>pair('fixtureA'));
 await rename(invalid,invalid+'.bad');
 await copyFile(file('fixtureB'),invalid);
 await preserve(invalid,'desktop_profile_identity',()=>pair('fixtureA'));
 await rename(invalid,invalid+'.foreign');
 const counter=JSON.parse(await readFile(legacy,'utf8'));
 counter.cert=JSON.parse(await readFile(file('fixtureB'),'utf8')).cert;
 await writeFile(invalid,JSON.stringify(counter),{flag:'wx'});
 await preserve(invalid,'desktop_profile_certificate',()=>pair('fixtureA'));
 assert.equal(original,await digest(legacy));assert.equal(installs,2);
 console.log(JSON.stringify({code:'W02',status:'PASS',trace:'W02-'+randomUUID(),evidence:{
  concurrent:2,accounts:2,legacyUnchanged:true,lostAckRecovery:true,hostRestart:true,installs,reasons}}));
}finally{
 await bridge?.close();await rm(root,{recursive:true,force:true});
}
