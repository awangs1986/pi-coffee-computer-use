import {expect,it} from 'vitest';
import {stageComponents} from '../src/host/desktop/components.js';
it('uses cached pins only and refuses a changed target before uploading',async()=>{
 let calls=0;
 const run=async()=>{calls++;return {code:0,stdout:'cached',stderr:''};};
 await stageComponents('/never-read',run,()=>true);
 expect(calls).toBe(3);
 await expect(stageComponents('/never-read',run,()=>false)).rejects.toThrow('target_changed');
 expect(calls).toBe(3);
});
it('prepares pinned offline Node alongside either engine on a machine without Node or Internet',async()=>{
 const scripts:string[]=[];
 const run=async(op:any)=>{scripts.push(op.command);return {code:0,stdout:'cached',stderr:''};};
 for(const provider of ['primary','hcu'] as const){
  scripts.length=0;
  await stageComponents('/offline',run,()=>true,provider,true);
  expect(scripts).toHaveLength(provider==='primary'?4:2);
  expect(scripts.join(' ')).toContain('0d0f5e39f9f3d958');
  expect(scripts.join(' ')).not.toMatch(/https?:/);
 }
});
