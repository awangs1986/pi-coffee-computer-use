import {it,expect} from 'vitest';
import {HostServer} from '../src/host/server.js';
import {RunnerManager} from '../src/host/runners.js';
import {Workspaces} from '../src/host/workspaces.js';
import {mkdtemp,rm} from 'node:fs/promises';
import {execFileSync} from 'node:child_process';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

const factory={list:async()=>[],delete:async()=>false,create:async()=>{throw Error('unexpected model');}};
export async function fixture(engine:'codex'|'pi'='codex',mode:'control'|'observe'='observe'){
 const root=await mkdtemp(join(tmpdir(),'coffee-tools-'));
 const ws=new Workspaces(join(root,'projects'),{taskRoot:join(root,'tasks')});
 const source=join(root,'source');
 execFileSync('git',['init','-q','-b','main',source]);
 execFileSync('git',['-C',source,'-c','user.name=Test','-c','user.email=test@example.invalid','commit','--allow-empty','-m','demo']);
 const p=await ws.registerProject('Test',source);
 await ws.createConversation(p.id,'main','demo',engine);
 const runners=new RunnerManager(join(root,'runners'));
 const {runner}=await runners.handle({action:'save',runner:{host:'private.invalid',port:22,username:'secret-login',name:'test',workdir:'',platform:'windows'}}) as any;
 const host=new HostServer({port:0,token:'fixture',factory,workspaces:ws,runners,toolRegistry:(_scope,id)=>id==='demo'?mode:undefined});
 await host.start();
 const launch=await host.desktopAgent(undefined,'demo');
 const send=async(tool:string,args:object)=>{
  const res=await fetch(launch!.url,{method:'POST',headers:{'content-type':'application/json',authorization:'Bearer '+launch!.token},body:JSON.stringify({tool,args})});
  if(!res.ok)return {error:res.status};
  return res.json();
 };
 return {root,ws,host,runners,runner,launch,send,close:async()=>{await host.close();await rm(root,{recursive:true,force:true});}};
}
it('a Work agent discovers its current test environment without attaching a desktop',async()=>{
 const f=await fixture();
 try{
  expect(f.launch?.registry).toBe(true);
  const {matches}=await f.send('search',{query:'runner.inspect'});
  expect(matches.map((m:any)=>m.name)).toEqual(['runner.inspect']);
  const report=await f.send('call',{handle:matches[0].handle,arguments:{}});
  expect(report).toMatchObject({purpose:'testing',alias:f.runner.id.slice(0,8),state:'unverified'});
  expect(JSON.stringify([report,matches])).not.toMatch(/private.invalid|secret-login|runners\.json/);
  f.launch!.dispose?.();
  expect((await f.send('search',{query:'runner.inspect'})).error).toBe(403);
 }finally{await f.close();}
});

it('routes a test command to the confirmed environment and refuses stale bindings',async()=>{
 const f=await fixture('codex','control');
 try{
  const results:any[]=[];
  f.runners.run=async (id,op,revision)=>{
   results.push({id,op,revision});
   return {code:12,stdout:'remote receipt',stderr:''};
  };
  const {matches}=await f.send('search',{query:'运行单测'});
  expect(matches[0]?.name).toBe('runner.exec');
  const exec=()=>f.send('call',{handle:matches[0].handle,arguments:{environment:'wsl',command:'npm test'}});
  expect(await exec()).toMatchObject({state:'exited',code:12,stdout:'remote receipt'});
  expect(results[0]).toMatchObject({id:f.runner.id,op:{kind:'exec',environment:'wsl',command:'npm test'}});
  await f.runners.handle({action:'save',runner:{...f.runner,host:'changed.invalid'}});
  expect(await exec()).toMatchObject({status:'refused'});
  expect(results).toHaveLength(1);
 }finally{await f.close();}
});

it('only transfers files in scope, verifies digest on both sides and publishes without overwrite',async()=>{
 const {writeFile,readFile}=await import('node:fs/promises');
 const {createHash}=await import('node:crypto');
 const f=await fixture('codex','control');
 try{
  const cwd=await f.ws.file('demo','');
  // There is no desktop bridge in this Host. A single task still has both
  // command and transfer; all evidence must originate from its bound runner.
  const {matches:commands}=await f.send('search',{query:'runner.exec'});
  const status=(await f.send('search',{query:'desktop.status'})).matches[0];
  expect(await f.send('call',{handle:status.handle,arguments:{}})).toMatchObject({state:'disabled'});
  const events:string[]=[];
  await writeFile(join(cwd,'input.txt'),'roundtrip');
  const sha=createHash('sha256').update('roundtrip').digest('hex');
  const remote=new Map<string,Buffer>();
  f.runners.run=async(_id,op:any)=>{
   expect(_id).toBe(f.runner.id);
   expect(op.desktopSetup).not.toBe(true);
   events.push(op.kind);
   if(op.kind==='exec'&&op.command==='npm test')return {code:0,stdout:'unique-command-receipt',stderr:''};
   if(op.kind==='upload')remote.set(op.remote,await readFile(op.local));
   if(op.kind==='download')await writeFile(op.local,[...remote.values()][0]);
   return {code:0,stdout:JSON.stringify({bytes:9,sha256:sha,root:'C:/isolated/demo'}),stderr:''};
  };
  expect(await f.send('call',{handle:commands[0].handle,arguments:{environment:'wsl',command:'npm test'}}))
    .toMatchObject({state:'exited',stdout:'unique-command-receipt'});
  const {matches}=await f.send('search',{query:'发送构建包'});
  expect(matches[0]?.name).toBe('runner.transfer');
  const transfer=(direction:string,local:string,remote='build.txt')=>f.send('call',{handle:matches[0].handle,arguments:{direction,local,remote}});
  expect((await transfer('upload','../private')).status).toBe('refused');
  expect((await transfer('upload','input.txt','../escape')).status).toBe('refused');
  expect(await transfer('upload','input.txt')).toMatchObject({status:'verified',sha256:sha,bytes:9});
  expect(remote.size).toBe(1);
  expect(await transfer('download','out.txt')).toMatchObject({status:'verified',sha256:sha});
  expect(await readFile(join(cwd,'out.txt'),'utf8')).toBe('roundtrip');
  expect(events.filter(k=>k!=='exec')).toEqual(['upload','download']);
  await writeFile(join(cwd,'out.txt'),'keep');
  expect((await transfer('download','out.txt')).status).not.toBe('verified');
  expect(await readFile(join(cwd,'out.txt'),'utf8')).toBe('keep');
 }finally{await f.close();}
});

it('reports only checked Windows and WSL readiness without opening extra connections',async()=>{
 const f=await fixture('codex','control');
 try{
  const calls:string[]=[];
  f.runners.run=async(_,op:any)=>{calls.push(op.kind);return {code:op.environment==='wsl'?1:0,stdout:'coffee-runner-ready',stderr:''};};
  const {matches}=await f.send('search',{query:'runner.inspect'});
  const info=()=>f.send('call',{handle:matches[0].handle,arguments:{}});
  expect(await info()).toMatchObject({state:'unverified',localExecution:'unverified'});
  expect(calls).toEqual([]);
  await f.runners.handle({action:'test',id:f.runner.id});
  expect(await info()).toMatchObject({state:'checked',windowsReady:true,wslReady:false,checkedAt:expect.any(Number)});
  const exec=(await f.send('search',{query:'runner.exec'})).matches[0];
  expect(await f.send('call',{handle:exec.handle,arguments:{environment:'wsl',command:'fixture'}}))
   .toMatchObject({status:'refused',reason:'wsl_unavailable',dispatch:'not_sent'});
  expect(calls).toEqual(['test','test']);
 }finally{await f.close();}
});

it('uploads the measured private copy despite a source rename and refuses to publish a corrupt download',async()=>{
 const {writeFile,readFile,rename,symlink,stat}=await import('node:fs/promises');
 const {createHash}=await import('node:crypto');
 const f=await fixture('codex','control');
 try{
  const cwd=await f.ws.file('demo','');
  const source=join(cwd,'sample.txt');
  await writeFile(source,'original');
  await writeFile(join(f.root,'other.txt'),'unrelated');
  const sha=createHash('sha256').update('original').digest('hex');
  let sent='',path='';
  f.runners.run=async(_id,op:any)=>{
   if(op.kind==='upload'){
    await rename(source,source+'.saved');
    await symlink(join(f.root,'other.txt'),source);
    path=op.local;
    sent=await readFile(path,'utf8');
   }
   if(op.kind==='download')await writeFile(op.local,'changed');
   return {code:0,stdout:JSON.stringify({bytes:8,sha256:sha,root:'C:/isolated/demo'}),stderr:''};
  };
  const {matches}=await f.send('search',{query:'runner.transfer'});
  const call=(direction:string,local:string)=>f.send('call',{handle:matches[0].handle,arguments:{direction,local,remote:'sample.txt'}});
  expect((await call('upload','sample.txt')).status).toBe('verified');
  expect(sent).toBe('original');
  await expect(stat(path)).rejects.toMatchObject({code:'ENOENT'});
  expect((await call('download','first-copy.txt')).status).toBe('error');
  await expect(stat(join(cwd,'first-copy.txt'))).rejects.toMatchObject({code:'ENOENT'});
 }finally{await f.close();}
});

it('isolated Codex can read, search and patch a bounded source file without any local command capability',async()=>{
 const {ToolSessions}=await import('../src/host/tool-registry/service.js');
 const {desktopRequest}=await import('../src/host/desktop/client.js');
 const {createServer}=await import('node:http');
 const {once}=await import('node:events');
 const {writeFile,readFile,symlink}=await import('node:fs/promises');
 const service=new ToolSessions();
 const server=createServer((req,res)=>void service.handle(req,res));
 server.listen(0,'127.0.0.1');await once(server,'listening');
 const workspace=await mkdtemp(join(tmpdir(),'tools-source-'));
 try{
  const file=join(workspace,'sample.ts');
  await writeFile(file,'export const value=1;');
  await symlink(file,join(workspace,'other.ts'));
  const launch=service.open('http://127.0.0.1:'+(server.address() as any).port+'/coffee-tools',
   {isolated:true,workspace,mode:'control',scope:'test',task:'demo',target:async()=>undefined,current:async()=>true});
  const invoke=async(name:string,args:object)=>{
   const {matches}=await desktopRequest(launch,'search',{query:name});
   return desktopRequest(launch,'call',{handle:matches[0].handle,arguments:args});
  };
  for(const path of ['.env','../foreign.ts','other.ts']){
   expect((await invoke('source.read',{path})).status).toBe('refused');
  }
  const found=await invoke('source.read',{path:'sample.ts',query:'value'});
  expect(found.lines).toEqual([{line:1,text:'export const value=1;'}]);
  const edit={path:'sample.ts',sha256:found.sha256,match:'value=1',replacement:'value=2'};
  expect((await invoke('source.edit',edit)).status).toBe('verified');
  expect((await invoke('source.edit',edit)).status).toBe('refused');
  expect(await readFile(file,'utf8')).toBe('export const value=2;');
 }finally{service.close();server.closeAllConnections();server.close();await rm(workspace,{recursive:true,force:true});}
});

it('returns an anonymous operation trace even when a command cannot reach a target',async()=>{
 const f=await fixture('codex','control');
 try{
  const {matches}=await f.send('search',{query:'runner.exec'});
  f.runners.run=async()=>{throw Error('private host token');};
  const response=await f.send('call',{handle:matches[0].handle,arguments:{environment:'wsl',command:'secret-body'}});
  expect(response).toMatchObject({provider:'runner',traceId:expect.any(String),stage:'dispatch',dispatch:'unknown',effect:'unknown',canReplay:false});
  expect(JSON.stringify(response)).not.toMatch(/secret-body|private host token/);
 }finally{await f.close();}
});

it('blocks an interrupted runner command even if a new CLI session rediscovers it and changes its timeout',async()=>{
 const {desktopRequest}=await import('../src/host/desktop/client.js');
 const {readFile,readdir}=await import('node:fs/promises');
 const f=await fixture('codex','control');
 try{
  let calls=0;
  f.runners.run=async()=>{calls++;return {code:255,stdout:'',stderr:''};};
  const call=async(ctx:any,timeoutMs:number,command='fixture-opaque-command')=>{
   const {matches}=await desktopRequest(ctx,'search',{query:'runner.exec'});
   return desktopRequest(ctx,'call',{handle:matches[0].handle,arguments:{environment:'wsl',command,timeoutMs}});
  };
  const first=await call(f.launch,900);
  expect(first).toMatchObject({dispatch:'unknown',state:'unknown'});
  f.launch!.dispose?.();
  const resumed=await f.host.desktopAgent(undefined,'demo');
  const retry=await call(resumed,1800);
  expect(retry).toMatchObject({status:'refused',reason:'pending_command',dispatch:'not_sent',canReplay:false});
  expect(calls).toBe(1);
  const dir=join(f.runners.root,'command-fences');
  const entries=await readdir(dir);
  expect(entries).toHaveLength(1);
  expect(await readFile(join(dir,entries[0]),'utf8')).toBe('');
  f.runners.run=async()=>{calls++;return {code:0,stdout:'ok',stderr:''};};
  expect((await call(resumed,950,'unrelated')).code).toBe(0);
  expect((await call(resumed,950,'unrelated')).code).toBe(0);
  expect(calls).toBe(3);
  expect(await readdir(dir)).toEqual(entries);
 }finally{await f.close();}
});
