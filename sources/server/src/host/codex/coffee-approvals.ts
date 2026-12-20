import {randomUUID} from 'node:crypto';
import type {UiResponse} from '../../shared/protocol.js';
import type {DesktopLaunch} from './desktop.js';
import type {CodexAppServer,Json,Obj,PendingServerRequest} from './rpc.js';

export const MCP_ELICITATION='mcpServer/elicitation/request';
// "never" blocks approval-required MCP tools before they reach the client.
// For an unconfigured registry thread, permit only the MCP question, not
// any operation. Explicit operator settings always take precedence.
export function coffeeApprovalPolicy(configured:'never'|'untrusted'|'on-request'|undefined,registry:boolean):Json{
 return configured??(registry?{granular:{mcp_elicitations:true,request_permissions:false,
  rules:false,sandbox_approval:false,skill_approval:false}}:'never');
}
const record=(v:unknown):v is Obj=>!!v&&typeof v==='object'&&!Array.isArray(v);
type Lookup=NonNullable<DesktopLaunch['registryApproval']>;

// This is Codex's own empty approval form. Never translate data entry, URL
// elicitation, a remote registration or a server-supplied message into consent.
function describe(p:Obj,lookup:Lookup){
 const meta=p._meta,schema=p.requestedSchema;
 if(p.serverName!=='coffee_tools'||p.environmentId!=null||p.mode!=='form'||
    !record(schema)||schema.type!=='object'||!record(schema.properties)||Object.keys(schema.properties).length||
    (schema.required!==undefined&&(!Array.isArray(schema.required)||schema.required.length))||
    !record(meta)||meta.codex_approval_kind!=='mcp_tool_call'||!record(meta.tool_params))return;
 const params=meta.tool_params;
 if(meta.tool_name==='search'&&typeof params.query==='string')return lookup();
 if(meta.tool_name==='call'&&typeof params.handle==='string'&&record(params.arguments))return lookup(params.handle);
}

export class CoffeeApprovals{
 private readonly pending=new Map<string,{id:Json;current:()=>boolean}>();
 constructor(private readonly server:Pick<CodexAppServer,'respond'>,
  private readonly lookup:Lookup|undefined,private readonly emit:(event:Json)=>void){}
 request({id,params}:PendingServerRequest,thread:string,turn?:string){
  const label=this.lookup&&turn&&params.threadId===thread&&params.turnId===turn
   ?describe(params,this.lookup):undefined;
  if(!label){this.server.respond(id,{action:'cancel'});return;}
  const key='codex-mcp-'+randomUUID();
  this.pending.set(key,{id,current:label.current});
  const effect={read:'只读查询',observe:'观察或准备环境',write:'可能更改数据或操作设备'}[label.effect];
  this.emit({type:'extension_ui_request',id:key,method:'confirm',title:'Codex 请求调用 Coffee 工具',
   message:'本次操作为 '+label.name+'（'+effect+'）。仅确认这一次调用，桌面控制仍需独立授权。'});
 }
 answer(response:UiResponse){
  const p=this.pending.get(response.id);
  if(!p)return false;
  this.pending.delete(response.id);
  const cancelled=response.cancelled===true||!p.current();
  this.server.respond(p.id,cancelled?{action:'cancel'}:
   response.confirmed===true?{action:'accept',content:{}}:{action:'decline'});
  return true;
 }
 cancel(){
  for(const {id} of this.pending.values())this.server.respond(id,{action:'cancel'});
  this.clear();
 }
 clear(){this.pending.clear();}
}
