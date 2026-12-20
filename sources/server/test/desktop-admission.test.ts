import {it,expect,vi} from 'vitest';
import {mkdtemp,mkdir,readFile,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {CodexSessionFactory} from '../src/host/codex-adapter.js';
import {discoverDesktop,desktopToolsReady} from '../src/host/codex/desktop.js';
import hostEnvironment from '../src/host/pi-environment-extension.js';

it.each([false,true])('Codex reserves input only with an endpoint (connected=%s)',async connected=>{
 const root=await mkdtemp(join(tmpdir(),'coffee-admission-'));
 const home=join(root,'home'),cli=join(root,'codex.mjs');
 await mkdir(home);
 await writeFile(cli,`import {appendFileSync} from 'node:fs';
import {join} from 'node:path';
for(const arg of process.argv.slice(2)){
 const flag=arg==='features.computer_use=false'?'disabled':arg.startsWith('mcp_servers.coffee_desktop.command=')?'coffee':arg==='app-server'?'started':null;
 if(flag)appendFileSync(join(process.env.CODEX_HOME,'flags'),flag+'\\n');
}
await import(${JSON.stringify(pathToFileURL(resolve('test/fixtures/fake-codex-app-server.mjs')).href)});
`);
 const reports:boolean[]=[];
 const factory=new CodexSessionFactory({cwd:root,codexHome:home,cliPath:process.execPath,commandArgs:[cli],
  desktopStatus:async()=>({state:'disabled'}),desktopContext:async()=>connected?{
   url:'http://127.0.0.1:42/desktop',token:'fixture',access:'session',reportToolsReady:ok=>reports.push(ok)
  }:undefined});
 try{
  if(connected)await writeFile(join(home,'desktop-incomplete'),'');
  await factory.create({sessionId:'sample'});
  expect((await readFile(join(home,'flags'),'utf8')).trim().split('\n').sort()).toEqual(connected?['coffee','disabled','started']:['started']);
  expect(reports).toEqual(connected?[false]:[]);
 }finally{await factory.close();await rm(root,{recursive:true,force:true});}
});

it('never recommends an unavailable inspect tool after a partial MCP inventory',async()=>{
 const ok=await desktopToolsReady({request:async()=>({data:[{name:'coffee_desktop',tools:{inspect:{},run:{}}}]})},'task','session');
 expect(ok).toBe(false);
 const reply=await discoverDesktop({threadId:'task',tool:'coffee_remote_status',arguments:{}},'task',async()=>({state:'tools_unavailable'}));
 expect(reply.success).toBe(true);
 expect(JSON.stringify(reply)).not.toContain('coffee_desktop.inspect');
});

it.each([false,true])('Pi suppresses native input only for a configured channel (%s)',async connected=>{
 const handlers:Record<string,Function>={};
 try{
  vi.stubEnv('PI_COFFEE_DESKTOP_ROUTER','on');
  vi.stubEnv('COFFEE_DESKTOP_URL',connected?'http://127.0.0.1:42/desktop':undefined);
  vi.stubEnv('COFFEE_DESKTOP_ACCESS',connected?'session':undefined);
  vi.stubEnv('COFFEE_DESKTOP_TOKEN',connected?'fixture':undefined);
  await hostEnvironment({on:(key:string,fn:Function)=>handlers[key]=fn,registerTool(){},registerCommand(){}} as never);
  expect(handlers.tool_call({toolName:'computer_use'})?.block??false).toBe(connected);
 }finally{vi.unstubAllEnvs();}
});
