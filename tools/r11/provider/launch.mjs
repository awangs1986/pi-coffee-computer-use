export async function registerLaunch(tracker,binding,launchId,result){
  const job=result.launchProcess;
  delete result.launchProcess;
  if(result.status!=='delivered'||result.dispatch!=='sent'||result.effect!=='launch_requested')return;
  const identity=job?{pid:job.pid,sessionId:job.sessionId,createdAt:job.createdAt}:{retention:'unknown'};
  try{
    const record=await tracker.register(binding,{source:'desktop',launchId,...identity});
    result.resourceRef=record.ref;
    if(!job)result.tracking='unknown';
  }catch{result.tracking='unavailable';}
}
