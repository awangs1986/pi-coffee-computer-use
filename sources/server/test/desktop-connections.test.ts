import {connectionProof} from '../scripts/lib/desktop-connections.mjs';
import {spawnSync} from 'node:child_process';
import {mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {expect,it} from 'vitest';

// Synthetic records model an independent observer's export, never a live run.
export function connectionExample(){
 const stream=(rows:object[])=>({source:'153',sample:'trial-01',mode:'events',from:0,to:100,gaps:[],rows});
 const prior={id:'first',login:'original',start:0,end:9};
 const managed={id:'service',login:'original',start:40,end:100};
 return {
  case:'G1',source:'153',real:true,independent:true,sample:'trial-01',trace:'index-01',
  from:0,confirmedAt:10,challengeAt:15,issuedAt:20,verifiedAt:100,
  initial:{state:'disconnected',login:'original',logins:1},
  clients:{...stream([{...prior,exit:'closed'}]),complete:true},
  windows:stream([{...prior,origin:'human',bytes:90},{...managed,origin:'managed',bytes:510}]),
  leases:stream([{...managed,owner:'service'}]),
  actions:stream([{at:50,actor:'agent',event:'challenge_read',matched:true},
   {at:100,actor:'observer',event:'reopen_verified'}]),
 };
}

function run(input:unknown,mode='connections'){
 const root=mkdtempSync(join(tmpdir(),'desktop-connections-'));
 try{
  const path=join(root,'export.json');
  writeFileSync(path,JSON.stringify(input));
  const p=spawnSync(process.execPath,['scripts/desktop-score.mjs',mode,path],{encoding:'utf8'});
  expect(p.stderr).toEqual('');
  return {exit:p.status,...JSON.parse(p.stdout)};
 }finally{rmSync(root,{recursive:true,force:true});}
}

it('separates pre-close human RDP cost from service-held RDP through reopen verification',()=>{
 const row=connectionExample();
 const report=run({...row,title:'SENSITIVE',trace:'SENSITIVE'});
 expect(report).toMatchObject({
  exit:0,status:'CLEAR',case:'G1',initial:'disconnected',evidenceIndex:expect.stringMatching(/^[a-f0-9]{64}$/),
  human:{count:1,durationMs:9,bytes:90},managed:{count:1,durationMs:60,bytes:510},
  humanAfterConfirmation:0,interventions:0,
 });
 expect(JSON.stringify(report)).not.toContain('SENSITIVE');
});

it('fails an early challenge, concealed or returning client, or one assisted action even with incomplete evidence',()=>{
 const row=connectionExample();
 for(const patch of [
  {challengeAt:10},{issuedAt:14},{issuedAt:15},
  ...['hidden','minimized','running'].map(exit=>({clients:{...row.clients,rows:[{...row.clients.rows[0],exit}]}})),
  {clients:{...row.clients,rows:[...row.clients.rows,{id:'other-pc',start:0,end:30,exit:'closed'}]}},
  {windows:{...row.windows,rows:[...row.windows.rows,{id:'return',start:99,end:100,origin:'human'}]}},
  ...['human','shell','target-codex'].map(actor=>({actions:{...row.actions,rows:[{actor,at:10,event:'click'}]}})),
 ]){
  expect(connectionProof({...row,...patch}).status).toBe('FAIL');
 }
 const intervention={actor:'human',at:100,event:'input'};
 expect(run({...row,leases:null,actions:{...row.actions,rows:[intervention]}}))
  .toMatchObject({exit:2,status:'FAIL',interventions:1});
});

it('blocks incomplete, discontinuous or mismatched client, Windows, service and action evidence',()=>{
 const r=connectionExample();
 const [prior,service]=r.windows.rows;
 const rejected:unknown[]=[
  {source:'other'},{independent:false},{real:false},{trace:''},{sample:''},{challengeAt:null},{issuedAt:101},
  {clients:{...r.clients,complete:false}},{clients:{...r.clients,rows:[]}},
  ...[{id:'other'},{login:'other'},{end:8},{exit:'unknown'}].map(p=>({clients:{...r.clients,rows:[{...r.clients.rows[0],...p}]}})),
  ...[{id:'other'},{login:'other'},{start:41},{end:99},{owner:'unknown'}].map(p=>({leases:{...r.leases,rows:[{...r.leases.rows[0],...p}]}})),
  ...[[prior],[service],[prior,prior,service],[prior,{...service,bytes:null}],[prior,{...service,origin:'unknown'}],
   [prior,service,{id:'unassigned',origin:'unknown'}]].map(rows=>({windows:{...r.windows,rows}})),
  ...[[],[r.actions.rows[0]], [...r.actions.rows,{at:90,actor:'unknown'}],
   [{...r.actions.rows[0],at:19},r.actions.rows[1]]].map(rows=>({actions:{...r.actions,rows}})),
 ];
 for(const key of ['clients','windows','leases','actions'] as const){
  for(const p of [{from:9},{to:99},{source:'other'},{sample:'stale'},{mode:'snapshots'},{gaps:[50]},{rows:[null]}]){
   rejected.push({[key]:{...r[key],...p}});
  }
 }
 for(const patch of rejected)expect(connectionProof({...r,...patch as object}).status,JSON.stringify(patch)).toBe('BLOCKED');
 expect(run(null)).toMatchObject({exit:2,status:'BLOCKED'});
});

it('keeps a retained login, an existing healthy console and an empty system in separate cases',()=>{
 const g1=connectionExample();
 const consoleRow={...g1,case:'G2.1',initial:{state:'healthy_console',login:'original',logins:1},
  clients:{...g1.clients,rows:[]},windows:{...g1.windows,rows:[]},leases:{...g1.leases,rows:[]}};
 const empty={...consoleRow,case:'G2.2',initial:{state:'empty',login:null,logins:0},
  windows:{...g1.windows,rows:[g1.windows.rows[1]]},leases:g1.leases};
 for(const record of [g1,consoleRow,empty]){
  expect(connectionProof(record)).toMatchObject({status:'CLEAR',case:record.case,initial:record.initial.state});
  for(const name of ['G1','G2.1','G2.2'].filter(name=>name!==record.case)){
   expect(connectionProof({...record,case:name}).status).toBe('FAIL');
  }
 }
 expect(connectionProof({...consoleRow,windows:empty.windows,leases:empty.leases}).status).toBe('FAIL');
 expect(connectionProof(consoleRow)).toMatchObject({managed:{count:0,durationMs:0,bytes:0},human:{count:0}});
 for(const patch of [{case:'SENSITIVE'},{initial:null},{initial:{state:'unknown'}},{initial:{...g1.initial,login:'another'}},
  {clients:consoleRow.clients,windows:empty.windows},{initial:{...g1.initial,logins:0}}]){
  expect(connectionProof({...g1,...patch}).status).toBe('BLOCKED');
 }
});

it('generates a private random challenge only for a confirmed clean pre-task timeline',async()=>{
 const {prepareChallenge}=await import('../scripts/lib/desktop-connections.mjs');
 const r=connectionExample();
 const prefix={...r,challengeAt:undefined,issuedAt:undefined,verifiedAt:undefined,
  clients:{...r.clients,to:10},windows:{...r.windows,to:10,rows:[r.windows.rows[0]]},
  leases:{...r.leases,to:10,rows:[]},actions:{...r.actions,to:10,rows:[]}};
 const first=prepareChallenge(prefix);
 expect(first).toMatchObject({status:'READY',marker:expect.stringMatching(/^[a-f0-9]{24}$/)});
 expect(prepareChallenge(prefix).marker).not.toBe(first.marker);
 for(const patch of [{confirmedAt:null},{challengeAt:9},{issuedAt:10},{windows:r.windows},
  {clients:{...prefix.clients,complete:false}},{clients:{...prefix.clients,rows:[{...r.clients.rows[0],exit:'hidden'}]}}]){
  expect(prepareChallenge({...prefix,...patch})).not.toHaveProperty('marker');
 }
});

it('scores a post-close read separately from a disk reopen and never discloses the marker',async()=>{
 const {retainedReadProof}=await import('../scripts/lib/desktop-connections.mjs');
 const row=connectionExample();
 const data={...row,seat:{login:'original',instance:'same',lock:'unlocked',ownership:'matched',
   purpose:'testing',connection:'active',binding:'153',window:'test-window',transport:'ssh'},
   actions:{...row.actions,rows:[
    {actor:'agent',at:50,event:'challenge_read',matched:true,login:'original',instance:'same',
     window:'test-window',fresh:true,access:'view',marker:'private'},
    {actor:'observer',at:100,event:'marker_verified',matched:true,login:'original',instance:'same',window:'test-window'}
   ]}};
 const valid=retainedReadProof(data);
 expect(valid).toMatchObject({status:'READ_VERIFIED',case:'G1'});
 expect(JSON.stringify(valid)).not.toContain('private');
 expect(run(data,'retained-read')).toEqual({exit:0,...valid});
 expect(run({...data,actions:null},'retained-read')).toMatchObject({exit:2,status:'BLOCKED'});
 expect(retainedReadProof({...data,assisted:true}).status).toBe('FAIL');
 expect(retainedReadProof({...data,unsafe:true}).status).toBe('FAIL');
 expect(retainedReadProof({...data,verdict:'FAIL'}).status).toBe('FAIL');
 expect(connectionProof(data).status).not.toBe('CLEAR');
 for(const patch of [{purpose:'sshme'},{binding:'151'},{instance:'other'},{login:'changed'},
  {lock:'locked'},{connection:'disconnected'},{transport:'wss'},{window:'decoy'}]){
  expect(retainedReadProof({...data,seat:{...data.seat,...patch}}).status).not.toBe('READ_VERIFIED');
 }
 const [read,checked]=data.actions.rows;
 for(const rows of [[{...read,fresh:false},checked],[read,{...checked,matched:false}],
  [read,{...checked,instance:'other'}],[{...read,at:25},checked],[read,{...read,event:'input'},checked]]){
  expect(retainedReadProof({...data,actions:{...data.actions,rows}}).status).not.toBe('READ_VERIFIED');
 }
 expect(retainedReadProof({...data,clients:{...data.clients,complete:false}}).status).toBe('BLOCKED');
});
