import {createHash} from 'node:crypto';
import type {DesktopEndpoint} from '../desktop/client.js';
const object={type:'object',additionalProperties:false} as const;
export const fixedTools=[
 {name:'search',annotations:{readOnlyHint:true,openWorldHint:false},description:'Find task capabilities, including tests and remote GUI. Search before calling.',
  inputSchema:{...object,properties:{query:{type:'string',minLength:1,maxLength:256},limit:{type:'integer',minimum:1,maximum:5}},required:['query']}},
 {name:'call',description:'Use the returned handle and arguments. Check the result. Never replay uncertain input.',
  inputSchema:{...object,properties:{handle:{type:'string',maxLength:128},arguments:{type:'object',additionalProperties:true}},required:['handle','arguments']}}
];
export function registryEndpoint(env=process.env):DesktopEndpoint|undefined{
 const url=env.COFFEE_TOOLS_URL,token=env.COFFEE_TOOLS_TOKEN;
 if(url&&/^http:\/\/127\.0\.0\.1:\d+\/coffee-tools$/.test(url)&&token)
  return {registry:true,url,token,access:'session'};
}
export async function requestTool(endpoint:DesktopEndpoint,tool:string,args:unknown,signal?:AbortSignal,nativeId?:string|number){
 const deadline=AbortSignal.timeout(350000);
 const callId=nativeId===undefined?undefined:createHash('sha256').update(JSON.stringify(nativeId)).digest('hex');
 const response=await fetch(endpoint.url,{method:'POST',redirect:'error',signal:signal?AbortSignal.any([deadline,signal]):deadline,
  headers:{authorization:'Bearer '+endpoint.token,'content-type':'application/json'},body:JSON.stringify({tool,args,callId})});
 if(!response.ok)throw Error('Coffee tools unavailable. Do not repeat pending input.');
 const {image,...report}=await response.json();
 const content:({type:'text';text:string}|{type:'image';data:string;mimeType:string})[]=[{type:'text',text:JSON.stringify(report)}];
 if(image?.mimeType==='image/png'||image?.mimeType==='image/jpeg')content.push({type:'image',data:image.data,mimeType:image.mimeType});
 return {isError:['refused','error','effect_unknown','stopped','needs_decision'].includes(report.status),content};
}
