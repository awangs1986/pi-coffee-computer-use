import {documentPath} from './document.mjs';

// Windows command-only Work may never call desktop.inspect. Its trusted
// launcher reports actual process identity via the private controller API,
// never via runner.exec stdout, HTTP arguments or a model-visible tool.
const register=`  const register=async(record:LaunchRecord)=>{
   const receipt=await work.register(record);
   if(record.source==='runner'||record.source==='child'||record.source==='scheduled'||record.source==='verifier')
    this.hasCommandResources=true;
   return receipt;
  };
  return {
   register,retain:work.retain,
   commandLaunched:async(eventId:string,identity?:ProcessIdentity)=>{
    if(!this.commandProbe||!eventId?.trim()||this.binding.signal.aborted||!await this.current())
     throw Error('binding_changed');
    const launchId='runner/'+eventId;
    if(!identity)return register({source:'runner',launchId,retention:'unknown'});
    const {pid,sessionId,createdAt}=identity;
    return register({source:'runner',launchId,pid,sessionId,createdAt});
   },`;

const finish=` async finish(){
  const b=this.binding;
  if(this.busy||b.signal.aborted||!await this.current())return;
  if(this.session){
   const session:DesktopSession & Partial<Pick<ProviderSession,'checkResources'>>=await this.session;
   if(b.signal.aborted||!await this.current())return;
   const result=await session.checkResources?.('finish');
   if(result&&(!('reason' in result)||result.reason!=='inspect_first'))return result;
  }
  if(!this.hasCommandResources||!this.commandProbe||!this.provider.resources)return;
  const work=this.provider.work?.(b);
  if(!work||b.signal.aborted||!await this.current())return;
  const query=await this.provider.resources.probe(b);
  if(b.signal.aborted||!await this.current())return;
  const snapshot=query?await this.commandProbe(query).catch(()=>undefined):undefined;
  if(b.signal.aborted||!await this.current())return;
  return work.check({stage:'finish',snapshot});
 }`;

// Probe only PIDs previously registered by the Host. This callback stays
// private to the current turn and cannot activate a desktop or send input.
const probe=`   if(selected.windows&&selected.runner){
    const runner=selected.runner;
    turn.desktop.setCommandProbe(async command=>{
     if(!await current()||turn.cancel.signal.aborted)return;
     const signal=AbortSignal.any([turn.cancel.signal,AbortSignal.timeout(8000)]);
     const result=await runner.run({kind:'exec',environment:'windows',command,signal});
     if(result.code!==0||signal.aborted||!await current())return;
     return JSON.parse(result.stdout);
    });
   }`;

// Transform new lines in a single known hunk. Recompute all later line
// numbers for that file, leaving the historical base and blob data alone.
function edit(patch,path,from,to){
 const start=patch.indexOf('diff --git a/'+path+' b/'+path+'\n');
 if(start<0)throw Error('missing command integration file '+path);
 const next=patch.indexOf('\ndiff --git ',start);
 const end=next<0?patch.length:next;
 const body=patch.slice(start,end);
 const at=body.indexOf(from);
 if(at<0||body.lastIndexOf(from)!==at)throw Error('changed command integration anchor '+path);
 const delta=to.split('\n').length-from.split('\n').length;
 const hunk=body.lastIndexOf('\n@@ ',at)+1;
 if(!hunk||from.includes('\n@@ '))throw Error('bad command integration hunk');
 const updated=body.replace(from,()=>to).replace(/^(@@ -\d+(?:,\d+)? \+)(\d+),(\d+)( @@.*)$/gm,
  (_,prefix,offset,count,suffix,i)=>prefix+(Number(offset)+(i>hunk?delta:0))+','+
    (Number(count)+(i===hunk?delta:0))+suffix);
 return patch.slice(0,start)+updated+patch.slice(end);
}
const added=s=>s.split('\n').map(line=>'+'+line).join('\n');
export function addCommandPatch(patch){
 const desktop='src/host/tool-registry/desktop.ts';
 const service='src/host/tool-registry/service.ts';
 const authority='src/host/desktop-authority.ts';
 const parser=documentPath.toString().replace('documentPath(text)','documentPath(text:string)');
 const types='+// The registry validates the string-field schema. Report IDs must be exclusive.';
 patch=edit(patch,service,types,added(parser)+'\n'+types);
 const owner='+   turn.documentOwner=documentOwner;';
 patch=edit(patch,service,owner,owner+'\n'+added(`   if(documentOwner&&selected.windows&&!automatedConversationRequest(requestId)){
    const path=documentPath(text);
    if(path&&ch.document?.spec.path!==path)ch.document={owner:documentOwner,spec:{path}};
    else if(!path&&/[a-z]:\\\\/i.test(text))delete ch.document;
   }`));
 const work="+ work?:WindowsProvider['work'];";
 patch=edit(patch,authority,work,work+"\n+ resources?:WindowsProvider['resources'];");
 patch=edit(patch,desktop,"+import type {ProviderSession} from '@pi-coffee/desktop-provider';",
  "+import type {LaunchRecord,ProcessIdentity,ProcessSnapshot,ProviderSession} from '@pi-coffee/desktop-provider';");
 patch=edit(patch,desktop,'+ private journaled=false;',added(` private journaled=false;
 private hasCommandResources=false;
 private commandProbe?:(query:string)=>Promise<ProcessSnapshot|undefined>;
 setCommandProbe(probe:(query:string)=>Promise<ProcessSnapshot|undefined>){this.commandProbe=probe;}`));
 patch=edit(patch,desktop,'+  return {\n+   register:work.register,retain:work.retain,',added(register));
 patch=edit(patch,desktop,added(` async finish(){
  if(!this.session||this.busy||this.binding.signal.aborted||!await this.current())return;
  const session:DesktopSession & Partial<Pick<ProviderSession,'checkResources'>>=await this.session;
  if(!this.binding.signal.aborted&&await this.current())return session.checkResources?.('finish');
 }`),added(finish));
 const turn='    turn.desktop=new DesktopTurn(ch.provider,binding,mode);';
 patch=edit(patch,service,turn,turn+'\n'+added(probe));
 return edit(patch,service,"+      (name==='desktop.inspect'||name==='desktop.run')&&await current()){",
  "+      (name==='desktop.inspect'||name==='desktop.run'||name==='runner.exec')&&await current()){");
}
