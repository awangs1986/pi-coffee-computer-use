// Isolated Pi extension for an already bound Computer Use CLI. No login,
// address, operation ID or executable path is accepted from the model.
import {execFile} from 'node:child_process';
import {isAbsolute} from 'node:path';

const string={type:'string',minLength:1};
const natural={type:'integer',minimum:0};
const positive={type:'integer',minimum:1};
const object=(properties={},required=[])=>({type:'object',properties,required,additionalProperties:false});
const region=object({x:natural,y:natural,width:positive,height:positive},['x','y','width','height']);
const inspect=object({window:{...string,maxLength:512},requestControl:{type:'boolean'},query:string,offset:natural,
  image:{type:'boolean'},region},['window']);
const step=object({op:{enum:['activate','launch','invoke','set','select','type','key','keys','click','doubleClick',
  'drag','scroll','check','wait','waitChange'],type:'string'},ref:string,value:{},key:string,keys:{type:'array',items:string,minItems:1,maxItems:1},
  frame:string,x:natural,y:natural,toX:natural,toY:natural,amount:positive,timeoutMs:natural,durationMs:natural},['op']);
const run=object({base:string,steps:{type:'array',items:step,minItems:1,maxItems:32}},['base','steps']);
const tools=[
  ['status','Read connection state. Does not start a desktop.',object()],
  ['inspect','First read a named window. Resolve ambiguity with returned IDs. For an edit inspect that ID again with requestControl true. Request region in window pixels to use a picture. Follow guidance. If modal_owner_unverified, observe its parent first. If the parent is unknown or pending_receipt is reported, stop. Do not repeat an identical refused request.',inspect],
  ['run','Consume the latest control view as base. Follow guidance and use only current control actions and commands. Use at most 16 steps on Windows or an unknown platform, 32 on Linux or macOS. Prefer set(ref,value), invoke(ref) or select(ref) when background control is available. Inspect again after a stale control or activation. For a key provide one chord string. For pixels use a fresh image and steps [{op:"click",frame,x,y},{op:"waitChange"}] with local crop coordinates. Verify the result. Never replay an uncertain action.',run],
  ['receipt','Read the original operation receipt. Do not retry the action.',object()],
  ['reconcile','Check the same operation on its original device without repeating input.',object()],
  ['stop','Stop this task and return its borrowed desktop. This ends this binding.',object()]
];

function execute(binary,name,args,signal) {
  const env=Object.fromEntries(['CU_CLI_PATH','CU_CLI_TOKEN','SystemRoot','WINDIR','TMP','TEMP','PATH','HOME']
    .filter(k=>process.env[k]!==undefined).map(k=>[k,process.env[k]]));
  return new Promise(resolve=>{
    const child=execFile(binary,[name],{signal,env,timeout:320000,maxBuffer:50*1024*1024,windowsHide:true},
      (err,stdout)=>{
        try{
          const reply=JSON.parse(stdout);
          if((err&&err.code!==1)||!reply?.result||typeof reply.status!=='string')throw Error();
          const {image,...record}=reply;
          const content=[{type:'text',text:JSON.stringify(record)}];
          if(image?.data&&['image/png','image/jpeg'].includes(image.mimeType))
            content.push({type:'image',data:image.data,mimeType:image.mimeType});
          resolve({content,details:{status:reply.status,reason:reply.reason,dispatch:reply.result.dispatch,
            effect:reply.result.effect,confirmed:reply.result.confirmed,displayReturned:reply.result.displayReturned}});
        }catch{
          const status=['run','stop','reconcile'].includes(name)?'effect_unknown':'error';
          resolve({content:[{type:'text',text:JSON.stringify({status,reason:'cli_unavailable',canReplay:false})}],details:{status}});
        }
      });
    child.stdin.on('error',()=>{});
    child.stdin.end(JSON.stringify(args));
  });
}

export default function computerUse(pi){
  const binary=process.env.CU_CLI_BINARY;
  if(!binary || !isAbsolute(binary)||!process.env.CU_CLI_PATH||!process.env.CU_CLI_TOKEN)return;
  // A model turn can propose several window reads at once. Each session
  // has one outstanding command and one consumable control view.
  let tail=Promise.resolve();
  function schedule(name,args,signal) {
    const next=tail.then(()=>{
      signal?.throwIfAborted();
      return execute(binary,name,args,signal);
    });
    tail=next.then(()=>undefined,()=>undefined);
    return next;
  }
  for(const [name,description,parameters] of tools){
    pi.registerTool({name:'cu_'+name,label:'Computer Use · '+name,description,parameters,
      execute:(_id,args,signal)=>schedule(name,args,signal)});
  }
}
