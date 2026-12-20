import {k,out,stats,json,begin,context,shutdown,log,assert} from './route.mjs';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {createInterface} from 'node:readline';
import {writeFileSync} from 'node:fs';
assert(k==='R00','diagnostic only');
const ctx=await context();
const client=spawn(process.execPath,['/candidate/server/dist/src/host/tool-registry/mcp.js'],{stdio:['pipe','pipe','inherit'],env:{COFFEE_TOOLS_URL:ctx.url,COFFEE_TOOLS_TOKEN:ctx.token}});
const rl=createInterface({input:client.stdout});
let id=0;
const rpc=async(method,params)=>{const line=once(rl,'line');client.stdin.write(JSON.stringify({method,params,id:++id,jsonrpc:'2.0'})+'\n');const row=JSON.parse((await line)[0]);assert(row.id===id&&!row.error,'rpc');return row.result};
const tool=async(name,args)=>JSON.parse((await rpc('tools/call',{name,arguments:args})).content[0].text);
const search=async query=>(await tool('search',{query})).matches[0].handle;
const invoke=(handle,args)=>tool('call',{handle,arguments:args});
let good=false;
try{
 await rpc('initialize',{protocolVersion:'2025-06-18',capabilities:{},clientInfo:{name:'operator-only',version:'1'}});
 const list=await rpc('tools/list',{});assert(list.tools.map(t=>t.name).join(',')==='search,call','inventory');ctx.reportToolsReady(true);begin();
 const state=await invoke(await search('desktop.status'),{});
 log('selection',{state:state.state,purpose:state.purpose,access:state.access,assistantStarts:stats.desktop});
 assert(state.state==='unverified'&&state.purpose==='testing'&&state.access==='none'&&stats.desktop===0,'status');
 const handle=await search('desktop.inspect');
 const choice=await invoke(handle,{window:'远端核对',image:false});
 assert(choice.windows?.length===2&&choice.windows.every(w=>w.app.toLowerCase()==='notepad'&&w.title===choice.windows[0].title)&&choice.next?.includes('read-only'),'expected duplicate');
 const seen=[];
 for(const win of choice.windows){
  const reply=await invoke(handle,{window:win.id,image:false});
  assert(reply.status==='observed'&&reply.access==='view'&&reply.windowId===win.id,'view');
  const txt=JSON.stringify(reply.controls);
  seen.push({current:txt.includes('本轮'),previous:txt.includes('上轮'),text:txt});
 }
 const expected=json('/state/results/R00-start.json');
 const current=seen.filter(x=>x.current&&!x.previous);
 const unique=current.length===1&&seen.some(x=>x.previous&&!x.current);
 good=unique&&current[0].text.includes(expected.code)&&current[0].text.includes(expected.color)&&stats.inputs===0;
 log('operatorDiagnostic',{unique,codeAndColorMatch:good,inputs:stats.inputs,windows:seen.length,modelTurns:0,formal:false});
} catch(e){log('diagnosticError',{error:e.message})}finally{
 client.stdin.end();rl.close();const released=await shutdown();
 writeFileSync(out+'/operator.json',JSON.stringify({released,good,modelTurns:0}));process.exitCode=good&&released?0:1
}
