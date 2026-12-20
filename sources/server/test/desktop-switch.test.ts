import {it,expect} from 'vitest';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {desktopCapabilities} from '../src/host/tool-registry/desktop.js';
import {ToolSessions} from '../src/host/tool-registry/service.js';
import {desktopRequest} from '../src/host/desktop/client.js';

it.each(['provider_unavailable','desktop_profile_conflict','declined','target_changed','stop_unknown','desktop_login_required','desktop_session_locked','desktop_session_disconnected','desktop_session_unknown','desktop_input_unavailable','desktop_display_unavailable','desktop_shell_pending','desktop_stopped','desktop_profile_identity'])('preserves target, requires a fresh observation and never routes a denial through another plugin (%s)',async failure=>{
 const calls:string[]=[],opens:string[]=[];
 const sessions=new ToolSessions();
 const server=createServer(async(req,res)=>{
  if(req.url==='/coffee-tools'){await sessions.handle(req,res);return;}
  const chunks=[];for await(const block of req)chunks.push(block);
  const {tool}=JSON.parse(Buffer.concat(chunks).toString());
  calls.push(req.url+'/'+tool);
  res.setHeader('content-type','application/json');
  res.end(JSON.stringify(req.url==='/primary'?{status:'refused',reason:failure,dispatch:'not_sent'}:
    tool==='inspect'?{status:'observed',view:'B',access:'control'}:{status:'verified'}));
 });
 server.listen(0,'127.0.0.1');await once(server,'listening');
 try{
  const url='http://127.0.0.1:'+(server.address() as any).port;
  const provider=(name:string)=>({status:async()=>({state:'ready'}),retire:async()=>true,
   open:async()=>{opens.push(name);return {url:url+'/'+name,access:'session' as const,token:'fixture',reportToolsReady:()=>{}};}});
  const routes=desktopCapabilities('control',provider('primary'),provider('backup'));
  const ctx=sessions.open(url+'/coffee-tools',{scope:'demo',task:'one',mode:'control',target:async()=>({purpose:'testing',windows:true,revision:'R1',match:async()=>async()=>true}),
    current:async()=>true,extensions:routes.capabilities,dispose:routes.dispose});
  async function invoke(name:string,args:object){
   const match=(await desktopRequest(ctx,'search',{query:'desktop.'+name})).matches[0];
   return desktopRequest(ctx,'call',{handle:match.handle,arguments:args});
  }
  const view=await invoke('inspect',{window:'Counter',requestControl:true});
  if(failure!=='provider_unavailable'){
   expect(opens).toEqual(['primary']);expect(view.reason).toBe(failure);expect(calls).toEqual(['/primary/inspect']);return;
  }
  expect(opens).toEqual(['primary','backup']);
  expect(view).toMatchObject({status:'observed',provider:'hcu',view:'B'});
  const run=(base:string)=>invoke('run',{base,steps:[{op:'invoke',ref:'go'}]});
  expect((await run('old')).status).toBe('refused');
  expect(await run('B')).toMatchObject({status:'verified',provider:'hcu'});
  await run('B');
  expect(calls).toEqual(['/primary/inspect','/backup/inspect','/backup/run']);
 }finally{sessions.close();server.closeAllConnections();server.close();}
});

it('after verified stage one, failed primary health requires a new observation tied to the same window before input',async()=>{
 const sessions=new ToolSessions();
 const calls:any[]=[],opens:string[]=[];
 let offline=false,ack=false;
 const server=createServer(async(req,res)=>{
  if(req.url==='/coffee-tools'){await sessions.handle(req,res);return;}
  const chunks=[];for await(const block of req)chunks.push(block);
  const {tool,args}=JSON.parse(Buffer.concat(chunks).toString());calls.push([req.url,tool,args]);
  res.setHeader('content-type','application/json');
  res.end(JSON.stringify(tool==='inspect'?{status:'observed',windowId:'stable-key',view:req.url,access:'control'}:{status:'verified'}));
 });
 server.listen(0,'127.0.0.1');await once(server,'listening');
 try{
  const url='http://127.0.0.1:'+(server.address() as any).port;
  const access=(name:string)=>({status:async()=>({state:offline&&name==='main'?'disabled':'ready'}),retire:async()=>ack,
   open:async()=>{opens.push(name);return {url:url+'/'+name,access:'session' as const,token:'fixture',reportToolsReady:()=>{}};}});
  const routes=desktopCapabilities('control',access('main'),access('spare'));
  const ctx=sessions.open(url+'/coffee-tools',{scope:'demo',task:'one',mode:'control',target:async()=>({purpose:'testing',windows:true,revision:'R1',match:async()=>async()=>true}),
    current:async()=>true,extensions:routes.capabilities,dispose:routes.dispose});
  const invoke=async(name:string,args:object)=>desktopRequest(ctx,'call',{handle:(await desktopRequest(ctx,'search',{query:'desktop.'+name})).matches[0].handle,arguments:args});
  const onceView=await invoke('inspect',{window:'Counter',requestControl:true});
  expect((await invoke('run',{base:onceView.view,steps:[{op:'invoke',ref:'one'}]})).status).toBe('verified');
  offline=true;
  expect((await invoke('inspect',{window:'Counter'})).status).toBe('refused');
  expect(calls).toHaveLength(2);expect(opens).toEqual(['main']);
  ack=true;
  expect(await invoke('inspect',{window:'Counter',since:'old',offset:10,requestControl:true})).toMatchObject({provider:'hcu',view:'/spare'});
  expect(opens).toEqual(['main','spare']);
  expect(calls[2]).toEqual(['/spare','inspect',{window:'stable-key',requestControl:true}]);
  expect((await invoke('run',{base:'/main',steps:[{op:'invoke',ref:'one'}]})).status).toBe('refused');
 }finally{sessions.close();server.closeAllConnections();server.close();}
});

it.each(['swapped','no-id','changed-request','new-turn','new-target','missing-window','return-main','hold-backup'] as const)(
 'binds the fallback to the actual selection and never carries the prior window across scope (%s)',async scenario=>{
 const sessions=new ToolSessions();
 let primaryAvailable=true,revision='one';
 const visits:string[]=[];
 let writes=0,opens=0,closed=0;
 const server=createServer(async(req,res)=>{
  if(req.url==='/coffee-tools'){await sessions.handle(req,res);return;}
  let data='';for await(const part of req)data+=part;
  const {tool,args}=JSON.parse(data);
  if(tool==='run')writes++;
  const backup=req.url==='/backup';
  if(backup)visits.push(args.window);
  const windowId=!backup?'old-id':scenario==='no-id'?undefined:'different-id';
  res.setHeader('content-type','application/json');
  res.end(JSON.stringify({status:'observed',access:'control',view:backup?'second':'first',windowId,
   controls:[{name:'synthetic-marker'}],image:{mimeType:'image/png',data:'synthetic'}}));
 });
 server.listen(0,'127.0.0.1');await once(server,'listening');
 try{
  const url='http://127.0.0.1:'+(server.address() as any).port;
  const provider=(name:string)=>({
   status:async()=>({state:primaryAvailable?'ready':'disabled'}),retire:async()=>name!=='backup'||scenario!=='hold-backup',
   open:async()=>{
    if(name==='backup')opens++;
    if(name==='primary'&&!primaryAvailable)return;
    return {url:url+'/'+name,access:'session' as const,token:'demo',reportToolsReady:()=>{},
     dispose(){if(name==='backup')closed++;}};
   }});
  const routes=desktopCapabilities('control',provider('primary'),provider('backup'));
  const endpoint=sessions.open(url+'/coffee-tools',{scope:'scope',task:'case',mode:'control',
   target:async()=>({purpose:'testing',windows:true,revision,match:async()=>async()=>true}),
   current:async()=>true,extensions:routes.capabilities,dispose:routes.dispose});
  async function invoke(name:string,args:object){
   const search=await desktopRequest(endpoint,'search',{query:'desktop.'+name});
   return desktopRequest(endpoint,'call',{handle:search.matches[0].handle,arguments:args});
  }
  if(scenario!=='missing-window')expect((await invoke('inspect',{window:'Counter'})).view).toBe('first');
  primaryAvailable=false;
  if(scenario==='new-turn')sessions.begin('scope','case');
  if(scenario==='new-target')revision='two';
  if(scenario==='return-main'||scenario==='hold-backup'){
   expect((await invoke('inspect',{window:'Counter'})).status).toBe('refused');
   sessions.begin('scope','case');
   expect((await invoke('inspect',{window:'Counter'})).provider).toBe('hcu');
   primaryAvailable=true;
   sessions.begin('scope','case');
   if(scenario==='hold-backup'){
    expect(await invoke('inspect',{window:'Counter'})).toMatchObject({reason:'stop_unknown'});
    expect(closed).toBe(1);
    return;
   }
   expect((await invoke('inspect',{window:'Counter'})).provider).toBe('desktop-runner');
   expect(closed).toBe(2);
   return;
  }
  const same=scenario==='swapped'||scenario==='no-id';
  const result=await invoke('inspect',scenario==='missing-window'?{}:{window:same?'Counter':'Notepad',requestControl:true});
  if(scenario==='new-turn'||scenario==='new-target'){
   expect(visits).toEqual(['Notepad']);
   expect(result).toMatchObject({status:'observed',provider:'hcu',windowId:'different-id'});
  }else{
   expect(result.status).toBe('refused');
   expect(result).not.toHaveProperty('image');
   expect(result).not.toHaveProperty('controls');
   expect(visits).toEqual(same?['old-id']:[]);
   expect(opens).toBe(same?1:0);
   expect(closed).toBe(same?1:0);
   expect((await invoke('run',{base:'second',steps:[{op:'invoke',ref:'go'}]})).status).toBe('refused');
   expect(writes).toBe(0);
   if(scenario==='missing-window'){
    primaryAvailable=true;
    if(scenario==='hold-backup'){
    expect(await invoke('inspect',{window:'Counter'})).toMatchObject({reason:'stop_unknown'});
    expect(closed).toBe(1);
    return;
   }
   expect((await invoke('inspect',{window:'Counter'})).provider).toBe('desktop-runner');
   }
   if(same){
    primaryAvailable=true;
    expect((await invoke('inspect',{window:'Counter'})).status).toBe('refused');
    sessions.begin('scope','case');
    expect(await invoke('inspect',{window:'Notepad'})).toMatchObject({status:'observed',provider:'desktop-runner'});
   }
  }
 }finally{sessions.close();server.closeAllConnections();server.close();}
});
