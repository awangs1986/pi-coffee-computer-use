import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {readFile,writeFile} from 'node:fs/promises';
import {stripTypeScriptTypes} from 'node:module';
import {join} from 'node:path';
import {createInterface} from 'node:readline';
import {it,expect} from 'vitest';
import {desktopEnvironment,type DesktopEndpoint} from '../src/host/desktop/client.js';
import {clientFixture} from './desktop-client-fixture.js';

// Run the production JSON-RPC entrypoint without requiring a checkout build.
async function codex(root:string,endpoint:DesktopEndpoint){
 for(const file of ['client','mcp']){
  const source=await readFile('src/host/tool-registry/'+file+'.ts','utf8');
  await writeFile(join(root,file+'.js'),stripTypeScriptTypes(source));
 }
 await writeFile(join(root,'package.json'),'{"type":"module"}');
 const child=spawn(process.execPath,['mcp.js'],{cwd:root,env:{...desktopEnvironment(endpoint),SystemRoot:process.env.SystemRoot},
  windowsHide:true,stdio:['pipe','pipe','inherit']});
 const output=createInterface({input:child.stdout});
 let id=0;
 const send=async(method:string,params={}):Promise<any>=>{
  const response=once(output,'line');
  child.stdin.write(JSON.stringify({id:++id,jsonrpc:'2.0',method,params})+'\n');
  const reply=JSON.parse((await response)[0]);
  expect(reply.id).toBe(id);
  return reply.result;
 };
 const invoke=async(name:string,args:object)=>{
  const result=await send('tools/call',{name,arguments:args});
  expect(result.content).toHaveLength(1);
  return JSON.parse(result.content[0].text);
 };
 const search=async(query:string)=>(await invoke('search',{query})).matches;
 const call=(handle:string,args:object)=>invoke('call',{handle,arguments:args});
 const close=async()=>{const exit=once(child,'exit');child.stdin.end();await exit;};
 return {send,search,call,close};
}

it('Codex MCP reads only the selected desktop through ten personal turns, offline and reopen',async()=>{
 const f=await clientFixture('codex');
 let client=await codex(f.root,f.open());
 try{
  expect((await client.send('initialize')).serverInfo.name).toBe('coffee_tools');
  const list=(await client.send('tools/list')).tools;
  expect(list.map((t:any)=>t.name)).toEqual(['search','call']);
  let old='';
  for(let turn=0;turn<10;turn++){
   if(turn===5){
    await client.close();
    client=await codex(f.root,f.open(100));
    expect((await client.send('tools/list')).tools).toEqual(list);
   }
   const marker=f.turn('sshme',turn===3);
   if(old)expect((await client.call(old,{window:'Editor'})).reason).toBe('stale_handle');
   const [entry]=await client.search('desktop.inspect');
   old=entry.handle;
   const observed=await client.call(old,{window:'Editor'});
   if(turn===3)expect(observed.status).toBe('refused');
   else expect(observed).toMatchObject({purpose:'sshme',controls:[{value:marker}],access:'view'});
  }
  expect(f.reads).toEqual(Array(9).fill('sshme'));
  expect(f.logins).toEqual([]);
  const marker=f.turn('testing');
  expect((await client.call(old,{window:'Editor'})).reason).toBe('stale_handle');
  const [entry]=await client.search('desktop.inspect');
  expect(await client.call(entry.handle,{window:'Editor'})).toMatchObject({purpose:'testing',controls:[{value:marker}]});
  expect(f.logins).toEqual(['testing']);
  expect(f.writes).toEqual([]);
 }finally{await client.close();await f.close();}
});

it('disambiguates equal titles, retires the previous writer at handoff and keeps a broken module isolated',async()=>{
 const f=await clientFixture('codex');
 let client=await codex(f.root,f.open(100));
 try{
  f.turn('sshme');
  expect(await client.search('placeholder.99')).toEqual([]);
  const [broken]=await client.search('placeholder.1');
  expect((await client.call(broken.handle,{})).reason).toBe('provider_unavailable');
  expect(f.loads).toEqual(['placeholder.1']);
  expect(f.reads).toEqual([]);
  const [inspect]=await client.search('desktop.inspect');
  const ambiguous=await client.call(inspect.handle,{window:'Duplicate'});
  expect(ambiguous.reason).toBe('ambiguous_window');
  expect(ambiguous.resolution).toMatchObject({state:'multiple',count:2,mode:'read_only',by:'window_id'});
  expect(ambiguous.next).toMatch(/read-only/);
  expect(f.reads).toEqual([]);
  const editor=ambiguous.windows.find((w:any)=>w.app==='Editor');
  const pending=client.call(inspect.handle,{window:editor.id,requestControl:true});
  await f.confirm();
  const prior=await pending;
  expect(prior.access).toBe('control');
  const [write]=await client.search('desktop.run');
  const plan={base:prior.view,steps:[{op:'invoke',ref:'item'}]};
  await client.close();
  client=await codex(f.root,f.open());
  const fresh=f.turn('sshme');
  expect((await client.call(write.handle,plan)).reason).toBe('stale_handle');
  const [current]=await client.search('desktop.run');
  expect((await client.call(current.handle,plan)).reason).toBe('inspect_first');
  const [next]=await client.search('desktop.inspect');
  expect(await client.call(next.handle,{window:'Editor'})).toMatchObject({access:'view',controls:[{value:fresh}]});
  expect(f.reads).toEqual(['sshme','sshme']);
  expect(f.writes).toEqual([]);
  expect(f.loads).toEqual(['placeholder.1']);
 }finally{await client.close();await f.close();}
});
