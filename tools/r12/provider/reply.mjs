// Translate the R9 device response to V2 without losing transport details.
export function desktopReply(write,{image,...result},last){
  const success=write?['delivered','verified']:['observed'];
  const failure=['refused','error','stopped','needs_decision','effect_unknown'];
  const status=success.includes(result.status)?'ok':failure.includes(result.status)?result.status:
    write?'effect_unknown':'error';
  if(status==='effect_unknown')result.canReplay=false;
  if(write&&result.status==='effect_unknown'&&result.reason==='pending_receipt'&&result.dispatch==='sent'&&
     result.id&&result.id===last?.id&&last.status==='verified'&&last.progress==='waiting_reopen'&&
     result.fileEvidence?.state==='disk_verified'){
    return {status:'ok',phase:result.phase,result:{...result,progress:last.progress},...(image?{image}:{})};
  }
  if(write&&status==='ok'){
    const same=!!result.id&&last?.id===result.id;
    result.canReplay=false;
    if(same&&last.progress)result.progress=last.progress;
    if(!same||!['verified','delivered'].includes(last.status))
      return {status:'effect_unknown',reason:same?'pending_receipt':'receipt_unavailable',
        phase:result.phase,result,...(image?{image}:{})};
  }
  return {status,reason:result.reason,phase:result.phase,result,...(image?{image}:{})};
}
