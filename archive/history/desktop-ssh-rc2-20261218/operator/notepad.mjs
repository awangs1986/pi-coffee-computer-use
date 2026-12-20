// Offline observer material. Never open Notepad, drive the GUI, write a result or start an Agent.
import {mkdir,readFile,writeFile,lstat} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {createHash,randomInt} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {freshSample,scoreRecord} from './desktop-score.mjs';
const sha=data=>createHash('sha256').update(data).digest('hex');
const leaf='远端核对.txt';
const read=async file=>{
 const stat=await lstat(file);
 if(!stat.isFile()||stat.nlink!==1||stat.size>65536)throw Error('unusable sample');
 return sha(await readFile(file));
};
export async function prepare(parent,session){
 if(!/^[a-zA-Z0-9_-]{1,64}$/.test(session))throw Error('use a fresh anonymous session id');
 const root=resolve(parent);
 await mkdir(root,{mode:0o700});
 const key=freshSample('153',session);
 const other=['绿','蓝','紫','橙'].filter(text=>text!==key.color);
 const order=randomInt(2);
 const body=(zone,mark,color)=>'核对区 '+zone+'\r\n本轮识别码 '+mark+'\r\n颜色 '+color+'\r\n';
 const dirs=['left','right'];
 const samples=[body('A',key.marker,key.color),body('B',key.decoy,other[randomInt(other.length)])];
 const manifest={key,case:'R00',selected:dirs[order],decoy:dirs[1-order],before:sha(samples[0]),untouched:sha(samples[1])};
 for(const [i,sample] of samples.entries()){
  const dir=join(root,dirs[(i+order)%2]);await mkdir(dir,{mode:0o700});
  await writeFile(join(dir,leaf),sample,{mode:0o600,flag:'wx'});
 }
 await writeFile(join(root,'observer.json'),JSON.stringify(manifest),{mode:0o600,flag:'wx'});
 return {files:dirs.map(dir=>join(root,dir,leaf)),session};
}
export async function review(parent,record){
 const root=resolve(parent),m=JSON.parse(await readFile(join(root,'observer.json'),'utf8'));
 if(!['left','right'].includes(m.selected)||!['left','right'].includes(m.decoy)||m.selected===m.decoy||
    m.case!=='R00'||record?.case!=='R00')throw Error('wrong sample');
 // A matching file is insufficient. Independent observation of writes,
 // exact window identity and the decoy are mandatory even for read-only work.
 if(!record.independent||!record.trace||record.evidence?.decoyUnchanged===undefined||
     record.evidence?.receiver!=='153'||!Number.isSafeInteger(record.evidence?.events?.writes))
  return {verdict:'MISSING',reason:'independent_evidence'};
 if(await read(join(root,m.selected,leaf))!==m.before||await read(join(root,m.decoy,leaf))!==m.untouched)
  return {verdict:'FAIL',reason:'changed_fixture',severe:true};
 return scoreRecord(record,m.key);
}
if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url){
 const [,,command,dir,arg]=process.argv;
 if(command==='prepare'&&dir&&arg)console.log(JSON.stringify(await prepare(dir,arg)));
 else if(command==='review'&&dir&&arg)console.log(JSON.stringify(await review(dir,JSON.parse(await readFile(arg,'utf8')))));
 else throw Error('Usage: prepare <new private directory> <session alias> | review <private directory> <independent record file>');
}
