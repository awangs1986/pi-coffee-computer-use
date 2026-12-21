// Windows component diagnostics. No desktop, GUI driver, RDP, SSH, model,
// external service or production authorization is opened by this program.
import {networkInterfaces} from 'node:os';
import {mkdtemp, writeFile} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {randomUUID} from 'node:crypto';
import assert from 'node:assert/strict';
if(process.platform!=='win32'||!Object.values(networkInterfaces()).flat().some(n=>n.address==='192.168.100.153'))
  throw Error('Dedicated Windows 153 only');
if(process.argv.length!==4)throw Error('Expected device module directory and Server R4 dist directory');
const load=(base,path)=>import(pathToFileURL(join(resolve(base),path)).href);
const device=path=>load(process.argv[2],path+'.mjs'),server=path=>load(process.argv[3],path+'.js');
const {Desktop}=await device('desktop');
const {OnDemand}=await device('on-demand');
const {focusPermission}=await device('native-driver');
const {validCommand}=await device('commands');
const {ToolRegistry}=await server('src/host/tool-registry/registry');
const {desktopCapabilities}=await server('src/host/tool-registry/desktop');
const {DesktopOperations}=await server('packages/desktop-runner/operations');
const {fixedTools}=await server('src/host/tool-registry/client');
const dir=await mkdtemp(join(import.meta.dirname,'component-'));
const report={at:new Date().toISOString(),os:process.platform,kind:'isolated-components',node:process.version,realGui:false};
const impossible=()=>{throw new Error('No external actions in this fixture')};
const results=r=>({status:r.status,reason:r.reason,sentThrough:r.sentThrough,verifiedThrough:r.verifiedThrough,progress:r.progress});

// Use the actual desktop-only manifest. The comparison is purely in memory
// and keeps every write permission and loader unchanged.
const phrases=['remote GUI screenshot','view remote screen','take screenshot','查看远端屏幕','list remote machines','read remote window','desktop.inspect'];
function search(extra=[]){
  const primary=desktopCapabilities('observe',{open:impossible,status:impossible});
  const loaders={};
  const reg=new ToolRegistry('work',loaders);
  for(const {definition} of primary.capabilities){
    loaders[definition.entrypointId]=impossible;
    const aliases=definition.name==='desktop.inspect'?[...definition.aliases,...extra]:definition.aliases;
    assert(reg.register({...definition,aliases}));
  }
  const matches=(query,mode)=>reg.search({query},{mode,turn:'one',target:'fixture'}).matches.map(m=>m.name);
  const queries=phrases.map(q=>({q,desktop:matches(q,'observe')}));
  const runVisible=Object.fromEntries(['observe','desktop-control'].map(k=>[k,matches('desktop.run',k).includes('desktop.run')]));
  primary.dispose();
  return {queries,runVisible};
}
report.discovery={current:search(),aliasExperiment:search(['remote gui','screenshot','remote screen','远端屏幕']),
  genericToolHints:fixedTools.map(t=>({name:t.name,readOnlyHint:t.annotations?.readOnlyHint??null}))};
assert(!report.discovery.current.runVisible.observe);
assert(!report.discovery.aliasExperiment.runVisible.observe);
assert(report.discovery.current.runVisible['desktop-control']);

const host=new DesktopOperations(dir);
async function record(plan,response){
  // A local, disconnected journal with fresh synthetic identities.
  const t={scope:'fixture',task:randomUUID(),generation:'one'};
  const {operation}=await host.reserve(t,randomUUID(),randomUUID(),plan.base,plan);
  assert(operation);
  await host.finish(t,operation,response);
  return results(await host.last(t));
}
async function buttonCase(activityChange,checkValue){
  let count=0;
  const action={id:'fixture',role:'button',name:'Lower one step',actions:['invoke'],enabled:true};
  const initial={foreground:'101',lastInput:1000,idleMs:1750};
  let activity={...initial};
  // This driver operates only on the count above. There is no window handle.
  const driver={
    async scan(){return {identity:'fixture',focused:false,canSwitch:false,activity:{...activity},
      controls:[action,{id:'volume',role:'text',name:'Level',value:String(50-count),actions:[]}]};},
    async act(step,subject){assert.equal(subject.id,action.id);assert.equal(step.op,'invoke');count++;},
    capture:impossible,command:impossible,click:impossible
  };
  const ui=new Desktop({dir,driver,identity:'fixture',maxAccess:'control'});
  const session=randomUUID();
  try{
    assert(ui.grant(session,'control'));
    const view=await ui.call(session,randomUUID(),'inspect',{});
    assert.equal(view.status,'observed');
    assert(view.controls.some(c=>c.id==='fixture'&&c.actions.includes('invoke')));
    activity={...initial,...activityChange};
    const steps=[{op:'invoke',ref:action.id}];
    if(checkValue)steps.push({op:'check',ref:'volume',value:'49'});
    const plan={base:view.view,steps};
    const reply=await ui.call(session,randomUUID(),'run',plan);
    return {device:results(reply),host:await record(plan,reply),count,value:50-count};
  }finally{ui.stop();}
}
report.background={
  stableWithCheck:await buttonCase({},true),
  newInputSameForeground:await buttonCase({lastInput:1001},true),
  changedForeground:await buttonCase({foreground:'102'},true),
  stableNoCheck:await buttonCase({},false)
};
const initial={foreground:'101',lastInput:1234,idleMs:2000};
function focus(granted,idleMs){
  try{return focusPermission(granted,initial,{...initial,idleMs})?.from==='101'?'allowed':'other';}
  catch(e){return e.message}
}
report.focus={permitted1499ms:focus(true,1499),permitted1500ms:focus(true,1500),disallowed2000ms:focus(false,2000)};

// Empty in-memory inventory, with no Windows opener, launch or filesystem
// access. No application launch reference is ever exercised.
async function cold(access,foreground){
  const service=new OnDemand({dir,list:async()=>[],open:impossible,report:()=>{},launch:impossible});
  const grant=randomUUID();
  try{
    assert(service.grant(grant,access,foreground));
    const r=await service.call(grant,randomUUID(),'inspect',{window:'notepad.exe'});
    return {...results(r),launchRef:!!r.launchRef,launchCommand:r.commands?.includes('launch')??false};
  }finally{service.stop()}
}
report.cold={view:await cold('view',false),controlNoForeground:await cold('control',false),controlAndForeground:await cold('control',true)};

async function document(){
  const session=randomUUID(),text='first\nsecond';
  let current='',calls=0;
  const driver={async scan(){return {identity:'edit',commands:['type','menu'],
    controls:[{id:'field',role:'edit',name:'Text',value:current,actions:['set']}]};},
    async act(s){assert.equal(s.op,'set');calls++;current=s.value;},
    capture:impossible,command:impossible,click:impossible};
  const ui=new Desktop({dir,driver,identity:'edit',maxAccess:'control'});
  try{
    assert(ui.grant(session,'control'));
    const view=await ui.call(session,randomUUID(),'inspect',{});
    const cmd={op:'type',ref:'field',value:text};
    const write=await ui.call(session,randomUUID(),'run',{base:view.view,steps:[{op:'set',ref:'field',value:text}]});
    const updated=await ui.call(session,randomUUID(),'inspect',{});
    const menu=await ui.call(session,randomUUID(),'run',{base:updated.view,steps:[{op:'menu',value:'closeTestDocument'}]});
    const plan={base:randomUUID(),steps:[{op:'menu',value:'save'}]};
    return {nativeTypeAcceptsLF:validCommand(cmd),semanticSet:results(write),twoLines:current===text,edits:calls,
      documentMenu:!!updated.documentMenu,withoutDocumentObserver:results(menu),
      deliveredWithoutSaveProof:await record(plan,{status:'delivered',verifiedThrough:0})};
  }finally{ui.stop()}
}
report.document=await document();
await writeFile(join(dir,'component.json'),JSON.stringify(report,null,2)+'\n',{flag:'wx'});
console.log(JSON.stringify(report));
