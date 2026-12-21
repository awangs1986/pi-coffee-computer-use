// Evidence-only consistency review, scoped to the dedicated Windows target.
import assert from 'node:assert/strict';
import {networkInterfaces} from 'node:os';
import {join} from 'node:path';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
if(process.platform!=='win32'||!Object.values(networkInterfaces()).flat().some(n=>n.address==='192.168.100.153'))
  throw Error('Dedicated Windows 153 only');
const [,,dir,source]=process.argv;
const sha=buf=>createHash('sha256').update(buf).digest('hex');
const raw=await readFile(join(dir,'evidence.json'));
const data=JSON.parse(raw),componentFile=await readFile(join(dir,'component.json'));
assert.equal(sha(componentFile),data.componentSha256);
const component=JSON.parse(componentFile);
for(const [file,hash] of Object.entries(data.code.sampleSourceSha256)){
  assert.match(file,/^[a-zA-Z0-9.-]+$/);
  assert.equal(sha(await readFile(join(source,file))),hash);
}
const csv=await readFile(join(dir,'..','DIAGNOSTICS.csv'),'utf8');
const rows=csv.trim().split(/\r?\n/);
assert.equal(rows.length,7);
for(const [i,line] of rows.slice(1).entries()){
  const fields=line.split(/,(?=(?:(?:[^"]*"){2})*[^"]*$)/);
  assert.equal(fields.length,19);assert.equal(fields[0],String(i+1));
  assert(fields.slice(8).every(v=>v.trim()&&v!=='未执行'));
}
const runs=data.runs;
const events=(name,step)=>runs.find(r=>r.name===name).events.filter(e=>e.step===step);
const one=(name,step)=>{const x=events(name,step);assert.equal(x.length,1);return x[0]};
const closes=runs.map(r=>one(r.name,'return'));
for(const [i,r] of closes.entries()){
  assert(r.match&&r.locked&&r.disconnected&&r.event===24);
  assert(!runs[i].cleanup.authFilePresent&&!runs[i].cleanup.serviceSocketPresent);
  if(r.started)assert(r.receipt.state==='returned'&&r.receipt.jobRef===runs[i].jobRef);
}
assert.equal(closes.filter(r=>r.started).length,3);
assert.equal(runs.flatMap(r=>events(r.name,'web-prompt')).length,1);
const m=one('model','model-conclusion');
assert(m.turns===1&&m.sends===1&&m.queries===6&&m.approvals===1&&m.calls===0&&m.aborted);
assert.equal(one('model','native-question').action,'desktop.inspect');
assert.equal(one('model','web-question').method,'confirm');
assert.equal(one('model','return').started,false);
const search=events('model','registry-search');
assert.equal(search.length,6);
for(const [i,r] of search.entries()){
  const control=component.discovery.current.queries[i];
  assert.equal(r.query,control.q);
  assert.equal(r.matched.includes('desktop.inspect'),control.desktop.includes('desktop.inspect'));
  if(i<5)assert.equal(r.matched.length,0);
}
assert.equal(component.discovery.aliasExperiment.queries.slice(0,5).filter(r=>r.desktop.includes('desktop.inspect')).length,4);
for(const name of ['assistant','visual']){
  const replies=events(name,'mcp-reply'),traces=events(name,'registry');
  assert.equal(traces.length,replies.length);
  for(const [i,r] of replies.entries()){
    assert.equal(r.op,traces[i].op);assert.equal(r.trace,traces[i].trace);
    assert.equal(r.imageBytes,traces[i].bytes);
    assert.equal(r.dispatch,traces[i].dispatch);
  }
  const choices=replies.find(r=>r.purpose==='identify');
  assert.equal(choices.reason,'ambiguous_window');assert.equal(new Set(choices.choiceIds).size,2);
  const windows=replies.filter(r=>r.purpose==='resolve-id');
  assert.deepEqual(new Set(windows.map(r=>r.area)),new Set(['east','west']));
  assert(windows.every(r=>r.ok&&choices.choiceIds.includes(r.window)&&r.controls===9&&!r.truncated&&r.button&&r.actions.includes('invoke')));
  assert.equal(one(name,'ocr-verified').exact,false);
  const eventsInApp=events(name,'sample-end').find(r=>r.type==='pair').events;
  assert(eventsInApp.every(r=>r[2]==='0'&&r[3]==='0'&&r[4]==='50'&&r[5]==='50'));
}
const ctrl=one('assistant','control');
assert.equal(ctrl.reason,'view_only');assert.equal(ctrl.dispatch,'not_sent');assert.equal(ctrl.runCalls,0);
assert.equal(one('assistant','notepad-result').launchRef,false);
const frames=events('visual','crop-verified');
assert.equal(frames.length,5);
for(const r of frames){
  assert(r.navy&&r.orange&&r.lime&&r.outsideMagenta===0&&r.verifiedTransfer&&r.width===284&&r.height===118);
  const reply=events('visual','mcp-reply').find(e=>e.op===r.op);
  assert.equal(reply.visual.source,'print');assert.equal(reply.visual.dpi,96);
  assert.equal(reply.imageBytes,r.bytes);assert.equal(reply.visual.clickable,false);
  if(r.type==='pair')assert(r.exactPaintedLabel);
  else assert(r.readable&&r.matchesDuring);
}
for(const type of ['gdi','dx11']){
  const shots=frames.filter(r=>r.type===type);
  assert.equal(shots.length,2);
  assert(shots[0].frameEnd<shots[1].frameStart&&shots[0].markerRef!==shots[1].markerRef);
}
const bytes=frames.reduce((n,r)=>n+r.bytes,0);
assert.equal(bytes,18430);
assert.equal(component.background.newInputSameForeground.device.reason,'control_lost');
assert.equal(component.background.stableWithCheck.count,1);
assert.equal(component.background.stableNoCheck.host.status,'effect_unknown');
assert(component.cold.controlAndForeground.launchRef&&!component.cold.controlNoForeground.launchRef);
assert.equal(component.document.deliveredWithoutSaveProof.progress,'save_requested');
assert.equal(component.document.withoutDocumentObserver.reason,'not_actionable');
const clean=data.windowsCloseout;
assert(!clean.imageFiles&&!clean.testTaskCount&&!clean.realDesktopInputs&&clean.closed===clean.sampleDirs);
console.log(JSON.stringify({at:new Date().toISOString(),platform:process.platform,node:process.version,
  check:'record consistency only',rows:6,sourceDigests:4,returned:3,modelPrompts:1,registryToMcp:events('assistant','registry').length+events('visual','registry').length,
  images:frames.length,bytes,evidence:sha(raw),component:sha(componentFile),csv:sha(csv),status:'consistent'},null,2));
