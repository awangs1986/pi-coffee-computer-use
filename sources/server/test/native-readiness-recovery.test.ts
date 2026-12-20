import {expect,it,vi} from 'vitest';
import {mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {NativeWriterCustody} from '../src/host/native-custody.js';
import {NativeAgentFactory} from '../src/host/native/factory.js';
import {Workspaces} from '../src/host/workspaces.js';
import {HostServer} from '../src/host/server.js';
import {WebServer} from '../src/web/server.js';

// Use the Web and Host HTTP routes. Only the Linux custody boundary and CLI
// are substituted. The fixture never logs into an account or starts a model.
it.each(['--version','login status'] as const)('re-checks Codex after custody rejected %s, despite healthy Host and Web',async blocked=>{
 const root=await mkdtemp(join(tmpdir(),'coffee-readiness-'));
 const log=join(root,'calls.txt'),cli=join(root,'probe.mjs');
 const custody=new NativeWriterCustody(join(root,'writers'));
 let recovered=false;
 const prepare=vi.spyOn(custody,'prepare').mockImplementation(async command=>{
  const args=command.args!.join(' ');
  if(!recovered&&args===blocked)throw Error('Source group lock identity changed');
  return {cliPath:cli,env:{FIXTURE_PROBE:args}};
 });
 const factory=new NativeAgentFactory({
  workspaces:new Workspaces(join(root,'projects')),commandCustody:custody,
  pi:{list:async()=>[],delete:async()=>false,create:async()=>{throw Error('No model');}},
  codex:{command:process.execPath}
 });
 const host=new HostServer({port:0,token:'fixture',factory,requireUser:true,scopeForUser:()=>({factory})});
 let web:WebServer|undefined;
 try{
  await writeFile(log,'');
  await writeFile(cli,`import {appendFileSync} from 'node:fs';
const arg=process.env.FIXTURE_PROBE;
appendFileSync(${JSON.stringify(log)},arg+'\\n');
if(arg==='--version') console.log('codex-cli 0.177.3');
else if(arg!=='login status')process.exit(10);`);
  await host.start();
  const base='http://127.0.0.1:'+host.address().port;
  web=new WebServer({port:0,hostUrl:base.replace('http:','ws:')+'/host',hostToken:'fixture',defaultUser:'test',allowUnauthenticated:true});
  await web.start();
  const url='http://127.0.0.1:'+web.address().port;
  const engine=async(name:string)=>{
   const response=await fetch(url+'/api/engines/'+name+'/retry');
   expect(response.status).toBe(200);
   expect(response.headers.get('cache-control')).toContain('no-store');
   return (await response.json()).engine;
  };
  for(const origin of [base,url])expect((await (await fetch(origin+'/healthz')).json()).ok).toBe(true);
  const result=await engine('codex');
  expect(result).toMatchObject({available:false,status:blocked==='--version'?'unavailable':'unverified'});
  expect(JSON.stringify(result)).not.toContain(root);
  const before=blocked==='--version'?'':'--version\n';
  expect(await readFile(log,'utf8')).toBe(before);
  expect(await engine('pi')).toMatchObject({available:true,status:'ready'});
  recovered=true;
  expect(await engine('codex')).toMatchObject({status:'ready',available:true,authentication:'configured',version:'codex-cli 0.177.3'});
  expect(await readFile(log,'utf8')).toBe(before+'--version\nlogin status\n');
  expect(prepare.mock.calls.every(([cmd])=>cmd.engine==='codex')).toBe(true);
 }finally{
  prepare.mockRestore();
  await web?.close();await host.close();
  await rm(root,{recursive:true,force:true});
 }
},20000);
