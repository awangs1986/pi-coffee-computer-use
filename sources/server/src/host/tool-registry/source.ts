import {createHash,randomUUID} from 'node:crypto';
import {constants} from 'node:fs';
import {open,realpath,rename,unlink,lstat} from 'node:fs/promises';
import {join} from 'node:path';
import {refused} from './registry.js';
import type {Capability} from './runner.js';

const digest=(value:string)=>createHash('sha256').update(value).digest('hex');
const limit=128*1024;
const pathField={type:'string',minLength:1,maxLength:240};
const source=(path:string)=>path.split('/').every(name=>/^[\p{L}\p{N}_-][\p{L}\p{N}_.-]*$/u.test(name))&&
 !/(?:^|\/)(?:node_modules|vendor|dist|secrets|credentials)(?:$|\/|\.)/i.test(path)&&
 /\.(?:[cm]?[jt]sx?|rs|go|py|java|cpp|c|h|cs|css|html|vue|svelte|md)$/i.test(path);

/** Only for the isolated Work evaluation profile. No process or script execution.
 * The old native tools stay untouched in ordinary sessions. */
export function sourceCapabilities(workspace:string):Capability[]{
 let editing=false;
 return ['read','edit'].map(op=>{
  const edit=op==='edit',name='source.'+op;
  const text={type:'string',maxLength:8192};
  const properties:Record<string,object>=edit?
    {path:pathField,sha256:{type:'string',minLength:64,maxLength:64},match:{...text,minLength:1},replacement:text}:
    {path:pathField,query:pathField,start:{type:'integer',minimum:1,maximum:limit}};
  return {
   definition:{name,entrypointId:name,providerId:'host',version:1,priority:1,timeoutMs:5000,
    requires:['isolated_workspace'],scopes:['work'],effect:edit?'write':'read',
    aliases:edit?['修改源码','edit source']:['读取源码','搜索源码','read source','search code'],tags:['source','源码'],
    description:edit?'Replace one unique literal in the exact source revision returned by source.read.':'Read a short source page or search literal lines within a known project file.',
    inputSchema:{type:'object',properties,required:edit?Object.keys(properties):['path'],additionalProperties:false}},
   load:async()=>({invoke:async(args,signal,id,active)=>{
    const path=String(args.path);
    if(!source(path)||process.platform!=='linux')return refused('invalid_source');
    if(edit&&editing)return refused('busy');
    if(edit)editing=true;
    try{
     const root=await realpath(workspace),dest=join(root,path);
     if(await realpath(dest)!==dest)return refused('invalid_source');
     const file=await open(dest,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
     try{
      const identity=await file.stat();
      if(!identity.isFile()||identity.size>limit||identity.nlink!==1||await realpath('/proc/self/fd/'+file.fd)!==dest)
       return refused('invalid_source');
      const original=new TextDecoder('utf8',{fatal:true,ignoreBOM:true}).decode(await file.readFile());
      if(original.includes('\0')||Buffer.byteLength(original)>limit)return refused('invalid_source');
      const sha256=digest(original);
      if(!edit){
       const query=String(args.query??''),lines=[];
       let next;
       for(const [index,line] of original.split('\n').entries()){
        if(index+1<Number(args.start??1)||!line.includes(query))continue;
        if(lines.length>=40){next=index+1;break;}
        lines.push({line:index+1,text:line.slice(0,512),...(line.length>512?{truncated:true}:{})});
       }
       return {status:'observed',sha256,lines,next};
      }
      const match=String(args.match);
      if(sha256!==args.sha256||!original.includes(match)||original.indexOf(match)!==original.lastIndexOf(match))return refused('stale_source');
      const revised=original.replace(match,()=>String(args.replacement));
      if(revised.includes('\0')||Buffer.byteLength(revised)>limit)return refused('invalid_source');
      const temp=dest+'.'+randomUUID()+'.part';
      const output=await open(temp,'wx',identity.mode&0o777);
      try{
       await output.writeFile(revised);await output.sync();
       const now=await lstat(dest);
       if(signal.aborted||!await active.current?.()||await realpath(dest)!==dest||
          now.dev!==identity.dev||now.ino!==identity.ino||now.ctimeMs!==identity.ctimeMs)return refused('stale_source');
       await rename(temp,dest);
       return {status:'verified',operationId:id,sha256:digest(revised)};
      }finally{await output.close();await unlink(temp).catch(()=>{});}
     }finally{await file.close();}
    }catch{return refused('source_unavailable');}
    finally{if(edit)editing=false;}
   }})
  };
 });
}
