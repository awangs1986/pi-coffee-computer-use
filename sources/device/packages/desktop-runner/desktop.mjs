import {sessionReason} from './session.mjs';
import {randomUUID,createHash} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {label,Memory,pulseValid,validState,when,safeRoutine,difference as diff} from './realtime.mjs';
import {WindowCapture} from './capture.mjs';
import {commands,validCommand} from './commands.mjs';
import {Journal} from './receipts.mjs';

const string=(v,n=128)=>typeof v==='string'&&v.length>0&&v.length<=n&&!v.includes('\0');
const exact=(v,keys)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).every(k=>keys.includes(k));
const duration=(v,max)=>Number.isInteger(v)&&v>0&&v<=max;
const regionKeys=['x','y','width','height'];
const validRegion=r=>exact(r,regionKeys)&&regionKeys.every(key=>Number.isInteger(r[key])&&
  (key==='x'||key==='y'?r[key]>=0&&r[key]<32768:duration(r[key],32768)));
function checkedScope(image,region){
  const {windowWidth,windowHeight,dpi,width:outputWidth,height:outputHeight}=image;
  if(region){
    if(!validRegion(image.region)||regionKeys.some(k=>region[k]!==image.region[k])||
       !duration(windowWidth,32768)||!duration(windowHeight,32768)||
       region.x+region.width>windowWidth||region.y+region.height>windowHeight||
       !duration(outputWidth,region.width)||!duration(outputHeight,region.height))throw Error('Invalid crop');
  }else if(image.region)throw Error('Unexpected crop');
  return {windowWidth,windowHeight,dpi,outputWidth,outputHeight,region};
}
const refuse=reason=>({status:'refused',reason});
function observation(result,ocr=false){
  const method=result.visual?.unchanged?'unchanged':result.image?result.visual.region?'region':'window':
    result.capture?'unavailable':ocr?'ocr':'controls';
  return {method,images:result.image?1:0,bytes:result.image?.data.length??0};
}
// Describe this observation only. A pattern or a permission is never proof of input.
function capabilities(state,control,args,extra){
  const writeCandidate=state.controls.some(c=>c.enabled!==false&&c.actions?.includes('set'));
  const permitted=available=>!control?'not_authorized':available?'untested':'unavailable';
  const noDisplay=state.display==='unavailable'||extra.captureReason==='desktop_display_unavailable';
  const image=extra.visual?'verified':'unavailable';
  return {
    controls:state.controls.length?'verified':state.truncated?'unknown':'unavailable',
    writeCandidate,write:!control?'not_authorized':writeCandidate?'untested':'unknown',
    menu:permitted(state.commands?.includes('menu')),
    foreground:state.canSwitch?permitted(state.commands?.includes('focus')):'not_authorized',
    ocr:!args.ocr?'untested':extra.ocrStatus==='read'?'verified':extra.ocrStatus==='empty'?'unknown':'unavailable',
    region:args.region?image:'untested',window:args.image&&!args.region?image:'untested',
    click:permitted(!noDisplay&&(!args.image||!!extra.frame)),
    display:noDisplay?'unavailable':state.display==='available'?'verified':'unknown'
  };
}
function valid(step) {
  if(commands.includes(step?.op))return validCommand(step);
  if(step?.op==='pulse')return exact(step,['op','key','durationMs','metric','direction'])&&pulseValid(step);
  if(step?.when!==undefined){
    const {when:c,...action}=step;
    return ['set','select','expand','invoke','scroll'].includes(action.op)&&exact(c,['name','role','value'])&&
      string(c.role,40)&&string(c.name)&&(string(c.value,512)||typeof c.value==='boolean')&&valid(action);
  }
  if(!exact(step,['op','ref','find','value','timeoutMs','frame','x','y']))return false;
  if(step.op==='click')return exact(step,['op','frame','x','y'])&&string(step.frame)&&[step.x,step.y].every(n=>Number.isInteger(n)&&n>=0&&n<8192);
  if(!['invoke','select','set','expand','scroll','wait','check'].includes(step.op))return false;
  const selector=step.find;
  if((step.ref!==undefined)===(selector!==undefined))return false;
  if(selector!==undefined?!(exact(selector,['role','name'])&&string(selector.name)&&string(selector.role,40)):!string(step.ref))return false;
  if(step.timeoutMs!==undefined&&(step.op!=='wait'||!duration(step.timeoutMs,5000)))return false;
  if(step.frame!==undefined||step.x!==undefined||step.y!==undefined)return false;
  if(['invoke','select'].includes(step.op))return step.value===undefined;
  if(step.op==='expand')return typeof step.value==='boolean';
  if(step.op==='scroll')return ['up','down','left','right'].includes(step.value);
  if(step.op==='wait'&&step.value===undefined)return true;
  return typeof step.value==='boolean'||(typeof step.value==='string'&&step.value.length<=512&&!step.value.includes('\0'));
}
const observationScope=state=>JSON.stringify([state.provider,state.display,state.layout]);
const sameSubject=(a,b)=>a.id===b.id&&a.role===b.role&&a.name===b.name;
function matches(step,control,previous){
  switch(step.op){
    case 'set':return control.value===step.value&&!control.valueTruncated;
    case 'select':return control.selected===true;
    case 'expand':return control.expanded===step.value;
    case 'scroll':{
      if(!previous)return false;
      const axis=['up','down'].includes(step.value)?'vertical':'horizontal';
      const direction=['up','left'].includes(step.value)?-1:1;
      return control[axis]>=0&&previous[axis]>=0&&(control[axis]-previous[axis])*direction>0;
    }
    default:return false;
  }
}

export class Desktop {
  #captureSource; #visualBase; #scope; #memory=new Memory(); #journal; #lease; #busy=false; #view; #uncertain=false; #frame;
  constructor({driver,dir,identity,maxAccess,testDocument}) {
    this.testDocument=testDocument;
    this.driver=driver;this.identity=identity;this.maxAccess=maxAccess;
    this.#journal=new Journal(dir);
    this.#captureSource=new WindowCapture(driver,identity);
  }
  useCapture(reader){
    if(this.#busy)throw Error('Finish the current batch before switching capture');
    this.#captureSource.use(reader);
    this.#view=undefined;this.#frame=undefined;this.#visualBase=undefined;
    this.#memory.clear();this.driver.reset?.();
  }
  receipt(grant,id,digest){return this.#journal.read(grant,id,digest);}
  grant(id,access) {
    if(this.#busy||!string(id)||!['view','control'].includes(access)||access==='control'&&this.maxAccess!=='control')return false;
    this.stop();
    this.#lease={id,access,controller:new AbortController()};
    return true;
  }
  stop(){
    this.#memory.clear();this.#visualBase=undefined;
    this.driver.reset?.();
    this.#lease?.controller.abort();this.#lease=undefined;
    this.#captureSource.reset();
    this.#view=undefined;this.#frame=undefined;
  }
  async call(grant,id,tool,args){
    const lease=this.#lease;
    if(!lease||lease.id!==grant||!string(id))return refuse('grant');
    if(this.#busy)return refuse('busy');
    this.#busy=true;
    const {signal}=lease.controller;
    const started=performance.now();
    try{
      if(tool==='inspect'){
        const result=await this.#inspect(args,signal);
        return {...result,observation:observation(result,args?.ocr),timing:{deviceMs:Math.round(performance.now()-started),observationMs:result.visual?.ageMs??null}};
      }
      if(tool!=='run'||lease.access!=='control')return refuse('view_only');
      if(this.#uncertain)return {status:'effect_unknown',reason:'inspect_before_replanning'};
      if(!exact(args,['base','steps','deadlineMs','evidence','routine','remember','region'])||
         args.region!==undefined&&(!validRegion(args.region)||!['on_exception','final'].includes(args.evidence)))return refuse('bad_plan');
      const submitted=args;
      if(args.routine!==undefined){
        if(!label(args.routine)||args.steps!==undefined||args.remember!==undefined)return refuse('bad_plan');
        const steps=this.#memory.plan(args.routine);
        if(!steps)return refuse('routine_missing');
        args={...args,steps};
      }
      if(!string(args.base)||!Array.isArray(args.steps)||!args.steps.length||args.steps.length>12||
        !args.steps.every(valid)||!duration(args.deadlineMs??8000,15000)||!['none','on_exception','final'].includes(args.evidence??'none'))return refuse('bad_plan');
      if(args.remember!==undefined&&(!label(args.remember)||!safeRoutine(args.steps)))return refuse('routine_refused');
      // Native commands terminate a batch. Reobserve after focus or
      // input changes instead of treating a delivered key as an ACK.
      if(args.steps.some((step,i)=>step.op==='focus'&&args.steps.length!==1||commands.includes(step.op)&&i!==args.steps.length-1))return refuse('bad_plan');
      const reserved=args.steps.reduce((total,s)=>total+(s.op==='wait'?(s.timeoutMs??2000):s.op==='pulse'?s.durationMs:0),0);
      if(reserved>(args.deadlineMs??8000)||args.steps.some((s,i)=>i>0&&s.op==='click'))return refuse('bad_plan');
      const pulses=args.steps.filter(s=>s.op==='pulse');
      if(pulses.length&&(!this.driver.game||!this.driver.pulse||!this.driver.gameState||
        pulses.reduce((n,s)=>n+s.durationMs,0)>(args.deadlineMs??8000)))return refuse('game_unavailable');
      const end=performance.now()+(args.deadlineMs??8000);
      const record=await this.#journal.lookup(grant,id,submitted);
      if(record.result)return record.result;
      if(args.remember&&(this.#memory.plan(args.remember)||this.#memory.names().length>=8)){
        await record.save('refused',0);
        return refuse('routine_refused');
      }
      const result=signal.aborted?{status:'stopped'}:performance.now()>=end?refuse('deadline'):await this.#run(args,signal,end);
      if(result.status==='effect_unknown')this.#uncertain=true;
      await record.save(result.status,result.verifiedThrough??0);
      if(!signal.aborted&&result.status==='verified'&&args.remember&&result.sentThrough>0&&!result.skipped?.length){
        this.#memory.save(args.remember,args.steps);
        result.remembered=args.remember;
      }
      result.observation=observation(result);
      result.timing={...result.timing,deviceMs:Math.round(performance.now()-started)};
      return result;
    }catch(error){
      if(tool==='run'){this.#uncertain=true;return {status:'effect_unknown',reason:'receipt_unavailable'};}
      const session=sessionReason(error?.message);
      if(session)this.stop();
      return refuse(session??'target_unavailable');
    }finally{this.#busy=false;}
  }
  async #scan(signal) {
    signal.throwIfAborted();
    const state=await this.driver.scan(signal);
    signal.throwIfAborted();
    if(state.identity!==this.identity||state.blocked||!Array.isArray(state.controls))throw Error('target_changed');
    const scope=observationScope(state);
    if(this.#scope!==scope){
      this.#memory.clear();
      this.#visualBase=undefined;
      this.#frame=undefined;
      this.#scope=scope;
    }
    return state;
  }
  async #capture(signal,region) {
    this.#frame=undefined;
    const image=await this.#captureSource.read(signal,false,region);
    signal.throwIfAborted();
    if(!image||image.identity!==this.identity||!Buffer.isBuffer(image.data)||!image.data.length||image.data.length>262144)throw Error('capture_unavailable');
    const scope=checkedScope(image,region);
    const ageMs=Math.max(0,Math.ceil(image.ageMs??0));
    if(!Number.isFinite(ageMs)||ageMs>15000)throw Error('stale_frame');
    // A third-party reader can supply evidence, never a coordinate transform.
    const mapped=!region||(duration(image.dpi,960)&&duration(image.seq,Number.MAX_SAFE_INTEGER)&&
      ['print','wgc','dxgi'].includes(image.source));
    if(mapped&&image.clickable&&this.#lease?.access==='control'){
      const {data,...metadata}=image;
      this.#frame={id:randomUUID(),stamp:performance.now()-ageMs,image:metadata};
    }
    return {image,frame:this.#frame?.id,visual:{...scope,bytes:image.data.length,focused:image.focused,clickable:!!this.#frame,source:image.source??'external',seq:image.seq,fallback:image.fallback??undefined,ageMs,changed:image.changed}};
  }
  async #inspect(args,signal) {
    const offset=args?.offset??0;
    if(!exact(args,['query','image','ocr','offset','since','region'])||
      args.region!==undefined&&(!args.image||!validRegion(args.region))||args.since!==undefined&&!string(args.since)||args.query!==undefined&&!string(args.query)||args.image!==undefined&&typeof args.image!=='boolean'||
      args.ocr!==undefined&&typeof args.ocr!=='boolean'||args.ocr&&args.image||
      !Number.isInteger(offset)||offset<0||offset>255)return refuse('bad_query');
    this.#view=undefined;this.#frame=undefined;
    let state=await this.#scan(signal);
    let extra=state.provider?{commands:state.commands,focused:state.focused,canSwitch:state.canSwitch,executor:state.provider,runtime:state.runtime,unavailable:state.unavailable}:{};
    const captureFailure=error=>{
      const reason=sessionReason(error?.message);
      if(reason&&reason!=='desktop_display_unavailable')throw error;
      if(reason||['blank_frame','stale_frame'].includes(error?.message))extra.captureReason=error.message;
    };
    if((args.ocr||args.image)&&state.display==='unavailable'){
      extra.capture=args.ocr?'ocr_unavailable':'unavailable';
      extra.captureReason='desktop_display_unavailable';
      if(args.ocr)extra.ocrStatus='unavailable';
    }else if(args.ocr){
      let read,failed=false;
      try{read=await this.#captureSource.read(signal,true);}catch(error){captureFailure(error);failed=true;}
      signal.throwIfAborted();
      if(read&&read.identity!==this.identity)return refuse('target_changed');
      if(typeof read?.text==='string'){
        const bytes=Buffer.from(read.text);
        Object.assign(extra,{ocr:new TextDecoder().decode(bytes.subarray(0,3072),{stream:true}),
          ocrTruncated:bytes.length>3072||read.truncated===true,ocrScope:'window',
          ocrStatus:read.text.length?'read':'empty'});
      }else{
        state=await this.#scan(signal);
        extra.ocrStatus=failed?'failed':'unavailable';
        extra.capture='ocr_unavailable';
      }
    }else if(args.image){
      try{Object.assign(extra,await this.#capture(signal,args.region));}
      catch(error){
        captureFailure(error);
        // Preserve semantic access on an unsupported canvas, but never return
        // the previous window's controls after the target changed or was locked.
        state=await this.#scan(signal);
        extra.capture='unavailable';
      }
    }
    const query=args.query?.toLowerCase();
    const controls=state.controls.filter(c=>!query||[c.name,c.role,c.id].some(v=>v?.toLowerCase().includes(query)));
    const page=controls.slice(offset,offset+60);
    const more=offset+page.length<controls.length;
    const game=this.driver.game?await this.driver.gameState(signal):null;
    signal.throwIfAborted();
    this.#view={id:randomUUID(),state,issued:performance.now(),game};
    if(validState(game))extra.game=game;
    // Suppress only a byte-identical image of the same scope. The luma grid is
    // a hint, and cannot justify dropping a small colour or text change.
    if(extra.image){
      const hash=createHash('sha256').update(extra.image.data).digest('hex');
      const scope=JSON.stringify([args.query??'',offset,extra.visual.source,extra.image.width,extra.image.height,extra.visual.windowWidth,extra.visual.windowHeight,extra.visual.dpi,args.region]);
      const last=this.#visualBase;
      if(last&&args.since===last.view&&last.hash===hash&&last.scope===scope&&performance.now()-last.at<60000){
        extra.visual.unchanged=true;extra.visual.bytes=0;extra.visual.clickable=false;
        delete extra.image;delete extra.frame;this.#frame=undefined;
      }
      this.#visualBase={view:this.#view.id,hash,scope,at:performance.now()};
    }else this.#visualBase=undefined;
    if(this.#lease?.access==='control')extra.routines=this.#memory.names();
    this.#uncertain=false;
    return {status:'observed',view:this.#view.id,capabilities:capabilities(state,this.#lease?.access==='control',args,extra),
      ...this.#memory.report(args,this.#view.id,page,more||state.truncated),offset,ocrAvailable:this.#captureSource.ocr&&extra.ocrStatus!=='unavailable',
      ...(more?{nextOffset:offset+page.length}:{}),truncated:more||!!state.truncated,...extra};
  }
  async #run(args,signal,end){
    if(this.#view?.id!==args.base||performance.now()-this.#view.issued>60_000)return refuse('stale_view');
    this.#visualBase=undefined;
    const previous=this.#view.state;
    // A ref always identifies a single subject of this observation. A caller
    // waiting for a newly created control must use an explicit role and name.
    const refs=new Map();
    for(const {ref} of args.steps){
      if(!ref||refs.has(ref))continue;
      const observed=previous.controls.filter(c=>c.id===ref);
      if(observed.length!==1)return refuse(observed.length?'ambiguous':'stale_ref');
      refs.set(ref,observed[0]);
    }
    const locate=(snapshot,step)=>{
      if(!step.ref){
        if(snapshot.truncated)throw Error('ambiguous');
        return snapshot.controls.filter(c=>c.role===step.find.role&&c.name===step.find.name);
      }
      const live=snapshot.controls.filter(c=>c.id===step.ref);
      if(live.length>1)throw Error('ambiguous');
      if(live.length&&!sameSubject(refs.get(step.ref),live[0]))throw Error('stale_ref');
      return live;
    };
    let game=this.#view.game;
    if(args.steps.some(s=>s.op==='pulse')&&!validState(game))return refuse('game_unavailable');
    const skipped=[];
    const timing={dispatchMs:null,appResponseMs:null,observationMs:null};
    let dispatchAt;
    const sent=()=>{timing.dispatchMs=(timing.dispatchMs??0)+Math.round(performance.now()-dispatchAt);dispatchAt=performance.now();};
    const confirmed=()=>{if(dispatchAt!==undefined)timing.appResponseMs=(timing.appResponseMs??0)+Math.round(performance.now()-dispatchAt);dispatchAt=undefined;};
    const frame=this.#frame;
    this.#frame=undefined;
    this.#view=undefined;
    const abort=AbortSignal.any([signal,AbortSignal.timeout(Math.max(0,Math.ceil(end-performance.now())))]);
    let state=previous,verifiedThrough=0,sentThrough=0,pending;
    const guard=()=>{abort.throwIfAborted();if(performance.now()>=end)throw Error('deadline');};
    let status='verified',reason,effect;
    try{
      state=await this.#scan(abort);
      const allowed=this.testDocument
        ?this.testDocument.allow(this.identity,args.base,args.steps,state)
        :!args.steps.some(step=>step.op==='menu'&&step.value.endsWith('TestDocument'));
      if(!allowed)return refuse('not_actionable');
      for(const [index,step] of args.steps.entries()){
        guard();
        if(!['wait','check'].includes(step.op)&&previous.activity&&
          (state.activity?.lastInput!==previous.activity.lastInput||
           state.activity?.foreground!==previous.activity.foreground))throw Error('control_lost');
        if(step.op==='focus'&&state.focused===false&&!state.canSwitch)throw Error('control_lost');
        if(step.find&&state.truncated)throw Error('ambiguous');
        if(pending&&!['wait','check'].includes(step.op))throw Error('verify_before_next_input');
        let subject;
        if(step.when&&!when(state,step.when)){skipped.push(index+1);continue;}
        if(commands.includes(step.op)){
          if(!this.driver.command||!state.commands?.includes(step.op))throw Error('unsupported');
          if(step.ref&&!locate(state,step).length)throw Error('stale_ref');
          guard();pending=state;dispatchAt=performance.now();
          const receipt=await this.driver.command(step,abort,previous.activity);
          sent();sentThrough=index+1;effect=receipt.effect;
          status='delivered';break;
        }else if(step.op==='pulse'){
          const before=await this.driver.gameState(abort);
          if(!validState(before)||!validState(game)||game.epoch!==before.epoch||game.scene!==before.scene||game.seq!==before.seq||before.released!==before.seq)throw Error('game_changed');
          guard();
          pending=state;dispatchAt=performance.now();
          const dispatched=()=>{sent();sentThrough=index+1;};
          await this.driver.pulse(step,before,abort,dispatched);
          if(sentThrough!==index+1)dispatched();
          const until=Math.min(end,performance.now()+400);
          for(;;){
            guard();
            const after=await this.driver.gameState(abort);
            if(!validState(after)||before.epoch!==after.epoch||before.scene!==after.scene||after.seq>before.seq+1)throw Error('game_changed');
            if(after.seq===before.seq+1&&after.released===after.seq&&(after[step.metric]-before[step.metric])*step.direction>0){
              game=after;pending=undefined;verifiedThrough=index+1;confirmed();break;
            }
            if(performance.now()>=until)throw Error('no_readback');
            await delay(25,null,{signal:abort});
          }
          state=await this.#scan(abort);
          continue;
        }else if(step.op==='click'){
          const f=frame;
          if(!f||step.frame!==f.id||observationScope(previous)!==this.#scope||performance.now()-f.stamp>15000||index!==0||step.x>=f.image.width||step.y>=f.image.height)throw Error('stale_frame');
          guard();
          pending=state;
          dispatchAt=performance.now();timing.observationMs=Math.round(dispatchAt-f.stamp);
          try{await this.driver.click(step,f.image,abort);}
          catch(error){if(error.notSent===true)pending=undefined;throw error;}
          sent();
        }else if(['wait','check'].includes(step.op)){
          const until=Math.min(end,performance.now()+(step.timeoutMs??2000));
          // A condition that already held is not evidence of a preceding input.
          if(pending&&locate(pending,step).some(c=>step.value===undefined||c.value===step.value))throw Error('unchanged_condition');
          let pause=50;
          for(;;){
            guard();
            const found=locate(state,step);
            if(found.length>1)throw Error('ambiguous');
            if(found.length===1&&(step.value===undefined||!found[0].valueTruncated&&found[0].value===step.value))break;
            if(step.op==='check'||performance.now()>=until)throw Error('condition_not_met');
            await delay(Math.min(pause,until-performance.now()),null,{signal:abort});
            pause=Math.min(400,pause*2);
            state=await this.#scan(abort);
          }
          pending=undefined;verifiedThrough=index+1;confirmed();
          continue;
        }else{
          const found=locate(state,step);
          if(found.length!==1)throw Error(found.length?'ambiguous':'missing');
          const control=subject=found[0];
          if(!control.actions.includes(step.op)||control.enabled===false)throw Error('not_actionable');
          if(step.op==='set'&&typeof control.value!==typeof step.value)throw Error('value_type');
          if(step.op==='scroll'&&!(control[['up','down'].includes(step.value)?'vertical':'horizontal']>=0))throw Error('not_actionable');
          if(matches(step,control)){verifiedThrough=index+1;skipped.push(index+1);continue;}
          guard();
          pending=state;
          dispatchAt=performance.now();
          await this.driver.act({...step,ref:control.id},control,abort);
          sent();
        }
        sentThrough=index+1;
        this.#frame=undefined;
        state=await this.#scan(abort);
        guard();
        if(['set','select','expand','scroll'].includes(step.op)){
          const read=locate(state,step);
          if(read.length!==1||!sameSubject(read[0],subject)||
            !matches(step,read[0],subject))throw Error('no_readback');
          pending=undefined;verifiedThrough=index+1;confirmed();
        }
      }
      if(pending)status='delivered';
    }catch(error){
      status=pending?'effect_unknown':signal.aborted?'stopped':verifiedThrough?'needs_decision':'refused';
      const session=sessionReason(error.message);
      reason=session??(abort.aborted?'stopped_or_timed_out':/^(control_lost|unsupported|missing|ambiguous|not_actionable|no_readback|condition_not_met|unchanged_condition|verify_before_next_input|stale_ref|stale_frame|value_type|deadline|target_changed|stale_target|game_changed|game_unavailable)$/.test(error.message)?error.message:'driver_error');
      if(session)this.stop();
    }
    const result={status,reason,...(effect?{effect}:{}),sentThrough,verifiedThrough,timing,changes:diff(previous.controls,state.controls)};
    if(state.truncated){
      result.truncated=true;
      result.changes=result.changes.filter(change=>!change.removed);
    }
    if(skipped.length)result.skipped=skipped;
    if(validState(game)&&!pending&&args.steps.some(s=>s.op==='pulse'))result.game=game;
    if(!effect&&!abort.aborted&&['verified','delivered'].includes(status)){
      this.#view={state,id:randomUUID(),issued:performance.now(),game};
      result.nextView=this.#view.id;
    }
    if(!abort.aborted&&(args.evidence==='final'||args.evidence==='on_exception'&&status!=='verified')){
      try{Object.assign(result,await this.#capture(abort,args.region));
        // Final evidence can outlive the dispatch context. A new click always
        // needs an explicit observation of the resulting window.
        this.#frame=undefined;delete result.frame;result.visual.clickable=false;}
      catch{result.capture='unavailable';}
    }
    return result;
  }
}
