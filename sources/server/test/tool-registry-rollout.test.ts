import {expect,it} from 'vitest';
import {toolPolicy,workHint} from '../src/host/tool-registry/policy.js';
import {toolCallOf,toolResultOf} from '../src/host/codex/translate.js';
it('fails closed except for an exact reviewed scope and task, and never lists internal tools',()=>{
 expect(toolPolicy()('a','b')).toBeUndefined();
 expect(toolPolicy('on')('a','b')).toBeUndefined();
 expect(toolPolicy('a/b=observe')('a','b')).toBe('observe');
 expect(toolPolicy('a/b=control')('c','b')).toBeUndefined();
 expect(toolPolicy('a/b=observe,a/b=control')('a','b')).toBeUndefined();
 expect(workHint).toMatch(/never run tests on this host/i);
 expect(workHint).not.toMatch(/runner\.exec|coffee_desktop|runners\.json/);
});
it('shows only a safe registry outcome, even for non-desktop tools',()=>{
 const item={type:'mcpToolCall',server:'coffee_tools',tool:'search',arguments:{query:'private'},result:{content:[{type:'text',text:'{"matches":[{"handle":"private"}]}'}]}};
 expect(toolCallOf(item)).toEqual({name:'coffee_tools.search',args:{}});
 const result=toolResultOf(item);
 expect(result?.isError).toBe(false);
 expect(JSON.stringify(result)).not.toContain('private');
});

import {ToolSessions} from '../src/host/tool-registry/service.js';
import {desktopRequest} from '../src/host/desktop/client.js';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
it('expires handles at settlement, cancels in-flight work and blocks a new search until the next prompt',async()=>{
 const stateRoot=await mkdtemp(join(tmpdir(),'coffee-tool-command-'));
 const service=new ToolSessions();
 const server=createServer((req,res)=>void service.handle(req,res));
 server.listen(0,'127.0.0.1');await once(server,'listening');
 try{
  const url='http://127.0.0.1:'+(server.address() as any).port+'/coffee-tools';
  const started=Promise.withResolvers<void>();let stopped=false;
  const ctx=service.open(url,{scope:'A',task:'task',mode:'control',current:async()=>true,
   target:async()=>({purpose:'testing',revision:'rev',windows:true,match:async()=>async()=>true,valid:async()=>true,
    runner:{stateRoot,workdir:'',run:async op=>{started.resolve();await once(op.signal!,'abort');stopped=true;throw Error('aborted');}}})});
  const search=()=>desktopRequest(ctx,'search',{query:'runner.exec'});
  const handle=(await search()).matches[0].handle;
  const invoke=()=>desktopRequest(ctx,'call',{handle,arguments:{environment:'wsl',command:'fixture'}});
  const call=invoke().catch(()=>null);
  // Surface a rejected call immediately instead of hanging on a loader
  // that will never reach the simulated transport.
  expect(await Promise.race([started.promise.then(()=>true),call.then(()=>false)])).toBe(true);
  service.end('A','task');
  await call;
  await expect.poll(()=>stopped).toBe(true);
  await expect(search()).rejects.toThrow();
  service.begin('A','task');
  expect((await invoke()).reason).toBe('stale_handle');
  expect((await search()).matches[0].handle).not.toBe(handle);
 }finally{service.close();server.closeAllConnections();server.close();await rm(stateRoot,{recursive:true,force:true});}
});
