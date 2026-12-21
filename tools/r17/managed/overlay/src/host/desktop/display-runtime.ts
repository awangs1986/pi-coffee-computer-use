import {createHash} from 'node:crypto';
import {lstat,readFile,realpath,readdir,readlink} from 'node:fs/promises';
import {isAbsolute,join} from 'node:path';

export const displayFiles={
 'usr/bin/xfreerdp3':'f111a291be5177344a4a20182c7865fca7c142537acc021168b4c40a3c4c8b2b',
 'usr/lib/x86_64-linux-gnu/libfreerdp-client3.so.3.15.0':'4eaebfaf132af84c9522094c6a11511e291c74dd922407b03e0b29bc168fdfcc',
 'usr/lib/x86_64-linux-gnu/libfreerdp3.so.3.15.0':'95348a7a5f7b77408235d4142703e5d4ee36b17ee2491359ff09f1596769269d',
 'usr/lib/x86_64-linux-gnu/libwinpr3.so.3.15.0':'b15dc7a80c66c335e7fdecfea5225b7b4ffda457adad30b8863ff12fe198f9bf'
};
const invalid=()=>Error('FreeRDP release unavailable');
export async function verifiedRuntime(root:string){
 if(!isAbsolute(root)||root.includes(':')||/\s/.test(root)||process.arch!=='x64')throw invalid();
 const libs=join(root,'usr/lib/x86_64-linux-gnu');
 const safe=async(file:string,dir:boolean)=>{
  const s=await lstat(file);
  if((dir?!s.isDirectory():!s.isFile())||(s.mode&0o022)!==0||
   (s.uid!==0&&s.uid!==process.getuid?.())||await realpath(file)!==file)throw invalid();
 };
 for(const dir of [root,join(root,'usr'),join(root,'usr/bin'),join(root,'usr/lib'),libs])await safe(dir,true);
 const allowed=new Set<string>();
 for(const [rel,expected] of Object.entries(displayFiles)){
  const path=join(root,rel);
  await safe(path,false);
  if(createHash('sha256').update(await readFile(path)).digest('hex')!==expected)throw invalid();
  if(rel.startsWith('usr/lib/')){
   const name=rel.split('/').at(-1)!;
   const link=name.replace(/\.15\.0$/,'');
   if(await readlink(join(libs,link))!==name)throw invalid();
   allowed.add(name);allowed.add(link);
  }
 }
 if((await readdir(libs)).some(name=>!allowed.has(name)))throw invalid();
 return {binary:join(root,'usr/bin/xfreerdp3'),libraries:libs};
}
