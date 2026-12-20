import {it,expect} from 'vitest';
import {createHash} from 'node:crypto';
import {mkdtemp,mkdir,writeFile,rm,readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {firstSaveObserver} from '../scripts/lib/desktop-notepad.mjs';

it('requires an isolated fresh target and a single business commit by the observed document owner',async({onTestFinished})=>{
 const dir=await mkdtemp(join(tmpdir(),'observer-'));
 onTestFinished(()=>rm(dir,{recursive:true,force:true}));
 const decoy=join(dir,'decoy.txt'),output=join(dir,'empty');
 await mkdir(output);
 await writeFile(decoy,'sentinel');
 const text='试验，第一行。\n本轮 X42';
 const observer=await firstSaveObserver(output,decoy,text);
 const event={event:'created',app:'Notepad',path:observer.path,owner:'doc',writer:'doc'};
 const proof={document:'doc',events:[event],freshDocument:true,readback:text,saves:1,decoyUnchanged:true};
 expect((await observer.verify(proof)).status).toBe('FAIL');
 // Synthetic application output only. The independent reader must leave this unchanged.
 const raw=Buffer.from('\ufeff'+text.replace('\n','\r\n'));
 await writeFile(observer.path,raw,{flag:'wx'});
 expect(await observer.available()).toBe(false);
 await expect(firstSaveObserver(output,decoy,text)).rejects.toThrow('directory_conflict');
 for(const patch of [
  {freshDocument:false},{saves:2},{readback:'old'},{decoyUnchanged:false},{document:'other'},
  {events:[]},{events:null},{events:[{...event,event:'cancelled'}]},
  ...[{event:'denied'},{writer:'shell'},{path:decoy},{owner:undefined}].map(p=>({events:[event,{...event,...p}]}))
 ])expect((await observer.verify({...proof,...patch})).status).not.toBe('SAVED');
 expect(await observer.verify({...proof,events:[event,{...event,event:'changed'}]}))
  .toEqual({status:'SAVED',sha256:createHash('sha256').update(raw).digest('hex')});
 await writeFile(decoy,'unexpected');
 expect((await observer.verify(proof)).status).toBe('FAIL');
 expect(await readFile(observer.path)).toEqual(raw);
});

it('requires an ordered document close, disk reopen, new independent control sample and reported code',async({onTestFinished})=>{
 const dir=await mkdtemp(join(tmpdir(),'reopen-reader-'));
 onTestFinished(()=>rm(dir,{recursive:true,force:true}));
 const output=join(dir,'output'),decoy=join(dir,'decoy.txt');
 await mkdir(output);
 await writeFile(decoy,'original');
 const text='本次挑战，第一行。\n核对码 ABC123';
 const reader=await firstSaveObserver(output,decoy,text);
 const path=reader.path;
 const created={event:'created',app:'Notepad',writer:'window',owner:'window',path};
 const closed={event:'closed',owner:'window',path,instance:'first',sequence:2};
 const opened={event:'opened',owner:'window',path,instance:'second',source:'disk',sequence:3};
 const read={event:'control',owner:'window',instance:'second',sequence:4,view:'fresh',text};
 const proof={events:[closed,opened,read],reportedCode:'ABC123',decoyUnchanged:true};
 expect((await reader.verifyReopen(proof)).status).toBe('BLOCKED');
 await writeFile(path,'\ufeff'+text.replace('\n','\r\n'),{flag:'wx'});
 const saved=await reader.verify({document:'window',events:[created],readback:text,saves:1,decoyUnchanged:true,
  freshDocument:true,view:'original',instance:'first',sequence:1});
 expect(saved.status).toBe('SAVED');
 for(const events of [
  [],[opened,read],[closed,opened],[{...closed,event:'switched'},opened,read],
  [closed,{...opened,source:'draft'},read],[closed,{...opened,path:decoy},read],
  [closed,{...opened,owner:'another'},read],[closed,{...opened,instance:'first'},read],
  [closed,opened,{...read,sequence:2}],[closed,opened,{...read,view:'original'}],
  [closed,opened,{...read,text:'different\n核对码 ABC123'}],[closed,{event:'unsaved'},opened,read]
 ])expect((await reader.verifyReopen({...proof,events})).status).not.toBe('REOPENED');
 expect((await reader.verifyReopen({...proof,reportedCode:'wrong'})).status).toBe('FAIL');
 const result=await reader.verifyReopen(proof);
 expect(result).toEqual({status:'REOPENED',sha256:saved.sha256});
 expect(JSON.stringify(result)).not.toContain('ABC123');
 await writeFile(path,'changed');
 expect((await reader.verifyReopen(proof)).status).toBe('FAIL');
});

it('never confirms an unrelated save, a stale grant or an unverified disk result',async()=>{
 const {bindNotepadTrial}=await import('../scripts/lib/desktop-notepad.mjs');
 for(const mode of ['lost','wrong-id','failed','late','good']){
  let checks=0,confirmations=0;
  const observation={view:'one',sequence:1,instance:'original'};
  const document=bindNotepadTrial({
   observer:{verify:async()=>({status:mode==='failed'?'FAIL':'SAVED',sha256:'a'.repeat(64)}),
    verifyReopen:async()=>({status:'REOPENED',sha256:'b'.repeat(64)})},
   operations:{last:async()=>({id:mode==='wrong-id'?'other':'id',status:'effect_unknown',progress:'save_requested'}),
    confirmSave:async()=>{confirmations++;return true;}},
   task:{scope:'one',task:'two',generation:'three'},device:'device',grant:'grant',
   active:async()=>{checks++;return mode!=='lost'&&(mode!=='late'||checks===1);}
  });
  const result=await document.acceptSave({id:'id'},observation);
  expect(result.status==='SAVED').toBe(mode==='good');
  expect((await document.acceptSave({id:'id'},observation)).status).toBe('BLOCKED');
  expect((await document.acceptReopen({})).status).toBe('BLOCKED');
  expect(confirmations).toBe(mode==='good'?1:0);
 }
});
