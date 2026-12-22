import type {ProviderSession} from '@pi-coffee/desktop-provider';
import type {DesktopBinding,DesktopCapability,DesktopSession} from '../desktop-provider.js';
import {refused,type Params} from './registry.js';
import type {Capability} from './runner.js';
import type {ManagedProvider as DesktopProvider,Mode as Level} from '../desktop-authority.js';
// Interpret common user restrictions only. A phrase cannot authorize a
// device or override an existing restriction. Keep the original text out
// of leases and journals. Explicit stop always takes the normal stop path.
export function desktopLimit(text:string):Level{
 // “改用” can prohibit switching methods without prohibiting an edit.
 // Match a method complement, not every word beginning with “用” (用户,
 // 用量, 用途). Preserve the negative so “不要改用鼠标” still narrows input.
 // A read-only command is scoped to the command. Keep every independent
 // desktop restriction in the same message, including an earlier turn's cap.
 const s=text.normalize('NFKC').toLowerCase().replace(/\s+/g,'')
   .replace(/(?:使用|用|通过|执行)(?:一条|一次|独立|单独|的)*只读命令/g,'执行命令')
   .replace(/(不要|不许|别|禁止|不准|勿)改用(?=其它|其他|别的|另(?:外|一)|不同|替代|备用|脚本|命令行|终端|快捷键|鼠标|键盘|前台|手动|外部|第三方|别种)/g,'$1使用');
 if(/只(?:能|需|要|许)?(?:看|读|查阅|查看|观察|截图|检查)|仅(?:限)?(?:查看|观察|只读|截图)|(?:不要|不许|别|禁止|不准|勿)(?:进行)?(?:改|编辑|操作|输入|点击|写入|动电脑)|read[-_]?only|(?:observe|view|inspect)only|(?:do(?:not|n't)|never)(?:change|edit|modify|click)/.test(s))return 'view';
 if(/(?:不(?:要|能|许|准|可以)?|禁止|别|勿|无需|避免)(?:再|去|来|直接)?(?:抢|动|干扰|打断|打扰|影响|碰|占用|接管|切换?到?前台|激活|移动鼠标|控制鼠标|使用(?:鼠标|键盘|前台))|(?:只能|只在|只用|仅限?|必须在)后台|后台操作就好|background[-_]?only|donotdisturb|(?:never|do(?:not|n't))(?:(?:touch|use|move|take|steal|grab|switch)(?:my|the)?(?:mouse|cursor|keyboard|focus|foreground)|interrupt)/.test(s))return 'background';
 return 'control';
}
const vocabulary={
 status:['desktop status','desktop availability','桌面状态'],
 inspect:['远端窗口','远程窗口','remote window','remote computer','computer use','remote gui','screenshot','remote screen','远端屏幕','远程屏幕',
  '查看窗口','读屏','桌面','截图','检查界面','打开计算器','打开记事本','open notepad','查看记事本','保存记事本'],
 run:['操作窗口','操作桌面','保存记事本','输入文字','单击','点击','click','type','scroll','save','paste','launch','启动应用']
};

export class DesktopTurn {
 private session?:Promise<DesktopSession>;
 private view?:string;
 private busy=false;
 private pending=false;
 private watchable=false;
 constructor(private provider:DesktopProvider,private binding:DesktopBinding,private mode:Level){}
 async invoke(name:DesktopCapability['name'],args:Params,signal:AbortSignal,operationId:string):Promise<Params>{
  const b=this.binding;
  if(signal.aborted||!await b.current())return refused('desktop_permission_changed');
  if(this.busy)return refused('desktop_busy');
  if(name==='desktop.status'&&!this.session)return {previousStop:await this.provider.lastStop?.(b),status:'observed',state:'unverified',access:this.mode,purpose:b.target.purpose,alias:b.target.alias};
  if(this.mode==='view'&&(name==='desktop.run'||args.requestControl===true))return refused('view_only');
  if(name==='desktop.run'){
   if(this.pending)return refused('effect_unknown');
   if(!this.view||this.view!==args.base)return refused('inspect_first');
   const steps=Array.isArray(args.steps)?args.steps:[];
   if(steps.some(s=>['click','doubleClick','drag'].includes(s?.op))&&
      (!this.watchable||steps.length!==2||steps[1]?.op!=='waitChange'))
    return {...refused('visual_postcondition_required'),next:'No input sent. Inspect a tight image region with visual.canWatch and use steps [{op:"click",frame,x,y},{op:"waitChange"}]. Omit region on run. Check the new image.'};
   this.pending=true;
  }
  if(name!=='desktop.status'){this.view=undefined;this.watchable=false;}
  this.busy=true;
  try{
   let session:DesktopSession;
   try{session=await (this.session??=this.provider.open(b));}
   catch(error){
    this.session=undefined;
    const detail=error as {eventId?:unknown;message?:unknown;reportUnavailable?:unknown};
    const reason=typeof detail?.message==='string'&&['target_changed','target_unavailable','desktop_not_authorized','binding_changed'].includes(detail.message)
     ?detail.message:'desktop_unavailable';
    return {...refused(reason),...(typeof detail?.eventId==='string'&&/^[0-9a-f-]{36}$/.test(detail.eventId)?{eventId:detail.eventId}:{}),
     ...(detail?.reportUnavailable===true?{reportUnavailable:true}:{})};
   }
   if(signal.aborted||!await b.current())return refused('desktop_permission_changed');
   const reply=await session.invoke({name,arguments:args,operationId,signal});
   const r=reply.result;
   // The device cannot attest a disk write. Only the provider's positive,
   // same-operation verification can settle a pending save-dialog receipt.
   const proof=r.fileEvidence;
   if(name==='desktop.run'&&reply.status==='ok'&&r.status==='effect_unknown'&&
      r.reason==='pending_receipt'&&r.dispatch==='sent'&&typeof r.id==='string'&&r.id&&
      r.progress==='waiting_reopen'&&proof&&typeof proof==='object'&&
      'state' in proof&&proof.state==='disk_verified'){
    this.pending=false;
    const {status:deviceStatus,reason:deviceReason,effect:deviceEffect,...rest}=r;
    return {...rest,deviceStatus,deviceReason,deviceEffect,status:'verified',canReplay:false,
     ...(reply.image?{image:reply.image}:{}),...(reply.phase?{phase:reply.phase}:{})};
   }
   const status=reply.status==='ok'?r.status??'observed':reply.status;
   if(name==='desktop.run')this.pending=status==='effect_unknown'||r.effect==='unknown'||r.dispatch==='unknown';
   if(name==='desktop.inspect'&&status==='observed'&&r.access==='control'&&typeof r.view==='string'){
    this.view=r.view;
    this.watchable=!!r.visual&&typeof r.visual==='object'&&'canWatch' in r.visual&&r.visual.canWatch===true;
   }
   return {...r,status,...(reply.image?{image:reply.image}:{}),...(reply.reason?{reason:reply.reason}:{}),...(reply.phase?{phase:reply.phase}:{})};
  }finally{this.busy=false;}
 }
 current(){return this.binding.current();}
 // Only the authenticated task controller has this interface. It cannot
 // create a new desktop session just to claim a successful verification.
 work(){
  const work=this.provider.work?.(this.binding);
  if(!work)return;
  return {
   register:work.register,retain:work.retain,
   verifyReopenedText:async(id:string,proof:{openedPath:string;ref:string})=>{
    if(!this.session||this.busy||this.binding.signal.aborted||!await this.current())return false;
    const session:DesktopSession & Partial<Pick<ProviderSession,'verifyReopenedText'>>=await this.session;
    return await session.verifyReopenedText?.(id,proof)===true;
   }
  };
 }
 async finish(){
  if(!this.session||this.busy||this.binding.signal.aborted||!await this.current())return;
  const session:DesktopSession & Partial<Pick<ProviderSession,'checkResources'>>=await this.session;
  if(!this.binding.signal.aborted&&await this.current())return session.checkResources?.('finish');
 }
 async close(){const s=await this.session;return s?.close();}
}
export function desktopEntries(provider:DesktopProvider|undefined,current:()=>DesktopTurn|undefined):Capability[]{
 return (provider?.capabilities??[]).map(cap=>{
  const name=cap.name.split('.')[1] as keyof typeof vocabulary;
  return {definition:{name:cap.name,description:(name==='run'?'Image click requires {base,steps:[{op:"click",frame,x,y},{op:"waitChange"}]} after a fresh watchable region. Do not put region or frame at top level. ':'' )+cap.description,version:1,scopes:['work'],effect:cap.effect,
   priority:100,providerId:'desktop-runner',entrypointId:cap.name,timeoutMs:name==='inspect'?340000:20000,
   aliases:vocabulary[name],tags:['desktop',name],inputSchema:cap.inputSchema},
   load:async()=>({invoke:async(args,signal,operationId)=>current()?.invoke(cap.name,args,signal,operationId)??refused('desktop_permission_required')})};
 });
}
