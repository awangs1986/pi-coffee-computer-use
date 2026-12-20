import {sshPackages} from '../src/host/desktop/ssh-packages.js';
import {execFileSync} from 'node:child_process';
import {createRequire} from 'node:module';
import {mkdir,writeFile,readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';

export interface Assistant {
 grant(id:string,access:string,foreground:boolean):boolean;
 stop():void;
 call(grant:string,id:string,tool:string,args:object):Promise<object>;
}

// Exercise the shipped assistant. Only the external app and window system are synthetic.
export async function notepadApp(dir:string,challenge:string){
 execFileSync('tar.exe',['-xf',join('packages','desktop-runner',sshPackages.primary[0]),'-C',dir]);
 const {OnDemand}=createRequire(import.meta.url)(join(dir,'on-demand.mjs'));
 const output=join(dir,'output'),decoy=join(dir,'decoy.txt');
 await mkdir(output);
 await writeFile(decoy,'unchanged');
 const check={app:'Challenge',title:'Check',identity:'11/22/a'};
 const note={app:'Notepad',title:'New',identity:'12/23/b'};
 const dialog={app:'Notepad',title:'Save As',identity:'13/23/c',owner:note.identity};
 const openDialog={app:'Notepad',title:'Open',identity:'14/23/d',owner:note.identity};
 const other={app:'Decoy',title:'Check',identity:'20/25/d'};
 const windows=[other,check];
 let decoyReads=0;
 let text='',path='',launches=0;
 const events:object[]=[];
 const initialDocument=randomUUID();
 const documentEvents:object[]=[];
 let instance:string=initialDocument,grant='',savedPath='',phase='',openedValue:string|undefined;
 let sequence=1;
 const bindSavedDocument=(file:string)=>{
  if(path!==file||events.length!==1||!grant)throw Error('missing_save');
  savedPath=file;
  phase='saved';
  windows.splice(windows.indexOf(dialog),1);
 };
 const worker=new OnDemand({dir,list:async()=>windows,report:()=>{},
  testDocument:()=>phase?{grant,owner:note.identity,path:savedPath,phase,
   dialog:openDialog.identity,filenameRef:'filename',openRef:'open'}:undefined,
  launch:async()=>{launches++;windows.push(note);},
  open:(win:typeof note)=>({
   close(){},
   async scan(){
    const control=(id:string,value:string,actions:string[],role='edit')=>({id,role,name:id,enabled:true,value,actions});
    if(win===other)decoyReads++;
    if(win===note&&phase==='reopened')openedValue=text;
    const controls=win===check?[control('challenge',challenge,[])]:
     win===note?[control('document',text,['set'],'document')]:
      [control('filename',path,['set']),control(win===openDialog?'open':'save','',['invoke'],'button')];
    return {identity:win.identity,commands:['menu'],provider:'omp',controls};
   },
   async command(step:{value:string}){
    if(win!==note)throw Error();
    if(step.value==='closeTestDocument'&&phase==='saved'){
     documentEvents.push({event:'closed',owner:note.identity,instance,path,sequence:++sequence});
     phase='closed';text='';path='';
     return {effect:'close_requested'};
    }
    if(step.value==='openTestDocument'&&phase==='closed'){
     windows.push(openDialog);phase='opening';
     return {effect:'dialog_requested'};
    }
    if(step.value!=='saveAs')throw Error();
    windows.push(dialog);
    return {effect:'dialog_requested'};
   },
   async act(step:{op:string,ref:string,value:string}){
    if(win===note&&step.ref==='document'&&step.op==='set'){text=step.value;return;}
    if(win===openDialog&&step.ref==='open'&&step.op==='invoke'&&path===savedPath&&phase==='opening'){
     text=(await readFile(path,'utf8')).replaceAll('\r\n','\n');
     instance=randomUUID();phase='reopened';
     documentEvents.push({event:'opened',source:'disk',owner:note.identity,instance,path,sequence:++sequence});
     windows.splice(windows.indexOf(openDialog),1);
     return;
    }
    if((win===dialog||win===openDialog)&&step.ref==='filename'&&step.op==='set'){path=step.value;return;}
    if(win!==dialog||step.ref!=='save'||step.op!=='invoke')throw Error();
    await writeFile(path,text.replace(/\r?\n/g,'\r\n'),{flag:'wx'});
    events.push({event:'created',path,writer:note.identity,owner:dialog.owner,app:'Notepad'});
   }
  })
 });
 const assistant:Assistant={
  grant(id,access,foreground){
   if(!worker.grant(id,access,foreground))return false;
   if(access==='control'&&foreground)grant=id;
   return true;
  },
  stop(){grant='';phase='';worker.stop();},
  async call(...args){
   openedValue=undefined;
   const result=await worker.call(...args);
   if(args[2]==='inspect'&&openedValue!==undefined&&result.status==='observed'){
    documentEvents.push({event:'control',owner:note.identity,instance,sequence:++sequence,
      view:result.view,text:openedValue,truncated:result.truncated||result.controls[0]?.valueTruncated});
   }
   return result;
  }
 };
 return {assistant,output,decoy,events,initialDocument,bindSavedDocument,documentEvents,decoyReads:()=>decoyReads,launches:()=>launches,note,dialog};
}
