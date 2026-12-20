import {createHash,randomUUID} from 'node:crypto';
import {createReadStream} from 'node:fs';
import {lstat,mkdir,readdir,rename,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {ompPin} from './omp-pin.mjs';

const digest=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
async function verify(path,sha){
 const info=await lstat(path);
 if(!info.isFile()||info.nlink!==1)throw Error('unsafe_asset');
 const h=createHash('sha256');
 for await(const chunk of createReadStream(path))h.update(chunk);
 if(h.digest('hex')!==sha)throw Error('corrupt_asset');
}
async function verifyTree(path,pin){
 const files=new Set(Object.keys(pin.files));
 async function visit(folder){
  const dir=join(path,folder);
  if(!(await lstat(dir)).isDirectory())throw Error('unsafe_folder');
  for(const entry of await readdir(dir,{withFileTypes:true})){
   const rel=folder+entry.name;
   if(entry.isDirectory()){await visit(rel+'/');continue;}
   if(!files.delete(rel))throw Error('unexpected_file');
   await verify(join(path,rel),pin.files[rel]);
  }
 }
 await visit('');
 if(files.size)throw Error('missing_asset');
}
const destination=(root,pin)=>join(root,'components',digest(pin));
export async function resolveEngine(root,pin){
 if(pin.arch!==process.arch)throw Error('unsupported_arch');
 const path=destination(root,pin);
 await verifyTree(path,pin);
 return path;
}
// Immutable directories: publish the complete verified tree by renaming it.
// A failed upgrade never changes the prior package or any running process.
export async function stage(root,pin,prepare){
 const start=performance.now();
 const result=(path,cached)=>({path,cached,build:digest(pin).slice(0,16),ms:Math.ceil(performance.now()-start)});
 try{return result(await resolveEngine(root,pin),true);}
 catch(error){if(error.code!=='ENOENT')throw error;}
 const path=destination(root,pin),temp=path+'.'+randomUUID();
 await mkdir(temp,{recursive:true,mode:0o700});
 try{
  await prepare(temp);
  await verifyTree(temp,pin);
  try{await rename(temp,path);}
  catch(error){
   if(!['EEXIST','ENOTEMPTY','EPERM'].includes(error.code))throw error;
   return result(await resolveEngine(root,pin),true);
  }
  return result(path,false);
 }finally{await rm(temp,{recursive:true,force:true});}
}
export async function prepareOmp(root){
 if(process.platform!=='win32'||process.arch!==ompPin.arch)throw Error('unsupported_runtime');
 return stage(root,ompPin,async dir=>{
  for(const file of ompPin.archives){
   const source=join(root,'assets',file.sha256+'.tgz');
   await verify(source,file.sha256);
   const folder=join(dir,file.dir);
   await mkdir(folder,{recursive:true});
   await promisify(execFile)(join(process.env.SystemRoot,'System32','tar.exe'),
    ['-xzf',source,'--strip-components','1','-C',folder],{timeout:30000,windowsHide:true});
  }
 });
}
