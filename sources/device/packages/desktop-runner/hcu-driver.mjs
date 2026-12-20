// One Microsoft worker per chosen window. No provider 'apps', desktop_execute_batch,
// arbitrary keys or unbounded fallbacks. Only recently observed semantic controls.
export function hcuDriver(identity,pipe,base){
 let controls=new Map();
 const guard=async (signal,readControls=false)=>{
  signal.throwIfAborted();
  const status=await base.guard(signal,readControls);
  if(status.identity!==identity)throw Error('target_changed');
  return status;
 };
 return {
  async scan(signal){
   controls.clear();
   await guard(signal,true);
   const view=await pipe.send({method:'scan'},signal);
   if(view.identity!==identity||!Array.isArray(view.controls)||view.controls.length>256)throw Error('target_changed');
   const {display,layout}=await guard(signal,true);
   controls=new Map(view.controls.map(c=>[c.id,c]));
   return {...view,display,layout,provider:'hcu'};
  },
  async act(step,control,signal){
   if(!['select','invoke'].includes(step.op)||controls.get(control.id)!==control||
      !control.actions.includes(step.op))throw Error('stale_ref');
   controls.clear();
   await guard(signal);
   const result=await pipe.send({method:step.op,ref:control.id},signal);
   if(result?.sent!==true)throw Error('effect_unknown');
  },
  ...(base.readText&&{async readText(signal){
   await guard(signal);
   const result=await base.readText(signal);
   await guard(signal);
   return result;
  }}),
  async capture(signal,region){
   await guard(signal);
   const image=await base.capture(signal,region);
   await guard(signal);
   return {...image,clickable:false};
  },
  close(){controls.clear();pipe.close();base.close();}
 };
}
