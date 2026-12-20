import {it,expect} from 'vitest';
import {HcuTransport} from '../src/host/tool-registry/providers/hcu.js';
import {desktopRequest} from '../src/host/desktop/client.js';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {mkdtemp,rm} from 'node:fs/promises';
it('independent secondary endpoint is scoped and able to start with no primary bridge',async()=>{
 const root=await mkdtemp(join(tmpdir(),'coffee-hcu-'));
 const hcu=new HcuTransport({root,bind:'127.0.0.1',port:0});
 try{
  await hcu.start();
  const endpoint=hcu.openAgent({scope:'scope',task:'task',engine:'codex',generation:'v1',current:async()=>true})!;
  endpoint.reportToolsReady(true);
  expect((await desktopRequest(endpoint,'status',{})).state).toBe('unpaired');
  expect(hcu.live('other','task')).toBe(false);
  expect((await desktopRequest(endpoint,'inspect',{window:'Example'})).reason).toBe('target_required');
  endpoint.dispose?.();
  await expect(desktopRequest(endpoint,'status',{})).rejects.toThrow();
 }finally{await hcu.close();await rm(root,{recursive:true,force:true});}
});
