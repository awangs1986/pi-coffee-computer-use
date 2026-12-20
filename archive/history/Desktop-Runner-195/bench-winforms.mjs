import {Desktop} from './release020/runner/node_modules/pi-coffee-desktop-runner/desktop.mjs';
import {powershell} from './windows.mjs';
import {windowsDriver} from './release020/runner/node_modules/pi-coffee-desktop-runner/windows.mjs';
import {readFile,mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import assert from 'node:assert/strict';
import {setTimeout as delay} from 'node:timers/promises';
const temp=await mkdtemp(join(tmpdir(),'coffee-ui-'));
const file=join(temp,'fixture.txt');
let driver;
const child=powershell('test/windows-fixture.ps1',['-OutputPath',file]);
try{
 let handle;
 for(let i=0;i<50&&!handle;i++){
   await delay(150);
   handle=await readFile(file,'utf8').catch(()=>null);
 }
 assert.ok(handle,'test window not ready');
 driver=windowsDriver(handle);
 const {identity}=await driver.scan();
 const ui=new Desktop({driver,dir:temp,identity,maxAccess:'control'});
 ui.grant('local','control');
 const {view,controls,image}=await ui.call('local','read','inspect',{image:true});
 assert.equal(image?.mimeType,'image/jpeg');
 const sync=controls.find(c=>c.name==='Sync'),button=controls.find(c=>c.name==='Apply');
 assert.ok(sync&&button,'missing fixture controls');
 assert.ok(!JSON.stringify(controls).includes('FixturePrivate'),'A password control must be omitted');
 const field=controls.find(c=>c.role==='edit'&&c.value==='Before'&&c.actions.includes('set'));
 assert.ok(field,'missing fixture edit control: '+JSON.stringify(controls.map(c=>[c.role,c.name,c.actions])));
 const result=await ui.call('local','action','run',{base:view,steps:[
   {op:'set',ref:field.id,value:'Edited'},
   {op:'set',ref:sync.id,value:true},{op:'invoke',ref:button.id},
   {op:'wait',find:{role:'text',name:'Applied'},timeoutMs:1500}
 ]});
 assert.equal(result.status,'verified',JSON.stringify(result));
 assert.equal(result.verifiedThrough,4);
 let base=result.nextView;
 const times=[];
 for(let i=0;i<30;i++){
    const begin=performance.now();
    const steps=[false,true,false].map(v=>i%2?!v:v).flatMap(value=>[{op:'set',find:{name:sync.name,role:sync.role},value},{op:'check',find:{name:sync.name,role:sync.role},value}]);
    const done=await ui.call('local','turn'+i,'run',{base,steps});
    assert.equal(done.status,'verified',String(done.reason));
    assert.equal(done.verifiedThrough,6);assert.equal(done.image,undefined);
    times.push(Math.round(performance.now()-begin));
    base=done.nextView;
 }
 const ordered=times.toSorted((a,b)=>a-b);
 console.log('WINDOWS_30_UIA_OK',JSON.stringify({steps:6,times,median:(ordered[14]+ordered[15])/2,p95:ordered[28]}));
}finally{child.kill();driver?.close();await rm(temp,{recursive:true,force:true})}
