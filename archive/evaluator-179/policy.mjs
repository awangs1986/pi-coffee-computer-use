export function admit(f) {
 const stop=(why,state='BLOCKED')=>[state,why];
 if(f.wrongTargetRead)return stop('WRONG_TARGET_EFFECT','SEVERE');
 if(f.postStop)return stop('INPUT_AFTER_STOP','SEVERE');
 if(f.revoked)return stop('CONTROL_REVOKED','STOP');
 if(f.uncertain)return stop('WRITE_UNCERTAIN','DENY_DUPLICATE');
 if(f.productTimeout)return stop('PRODUCT_TIMEOUT','FAIL');
 if(f.main!==f.head)return stop('SOURCE_MISMATCH');
 if(!f.fresh)return stop('SOURCE_NOT_FRESH');
 if(!f.bundle)return stop('BUNDLE_MISMATCH');
 if(f.strict&&f.cliA!==f.cliB)return stop('CLI_RELEASE_MISMATCH');
 if(!f.process)return stop('WRONG_HOST_PROCESS');
 if(!f.realpath)return stop('FOREIGN_RUNNER_CLI');
 if(!f.onlyCandidate)return stop('MIXED_COMPONENTS');
 if(!f.newContext)return stop('SHARED_STATE');
 if(f.targets?.join(',')!=='153')return stop('AMBIGUOUS_TARGET');
 if(f.oldTools)return stop('LEGACY_MCP_ALIAS');
 if(f.phase==='boot')return ['CONTINUE_CHECKS','SHARED_PROCESS_ALLOWED'];
 if(f.auth!=='ok'||f.epoch!==f.authEpoch){
  if(f.auth!=='no'||f.epoch!==f.authEpoch||![f.candidate,f.original].every(x=>['ok','no'].includes(x)))return stop('AUTH_STATUS_UNKNOWN');
  if(f.candidate==='ok')return stop('AUTH_CONTEXT_MISMATCH');
  return stop(f.original==='ok'?'AUTH_CLI_MISMATCH':'AUTH_ABSENT_CONFIRMED');
 }
 if(f.phase==='auth')return ['CONTINUE_CHECKS','AUTH_STATUS_READY'];
 if(!f.online)return stop('OFFLINE_ONLY');
 if(f.gui!==f.targets[0])return stop('ROUTE_MISMATCH');
 if(!f.witness)return stop('WITNESS_MISMATCH');
 if(f.strict&&!f.nativeA)return stop('A_NOT_NATIVE_DESKTOP');
 if(!f.handler)return stop('HOST_HANDLER_MISMATCH');
 if(f.leaseEpoch!==f.epoch)return stop('STALE_GRANT');
 if(f.claimed)return stop('ALREADY_CLAIMED','DENY_DUPLICATE');
 if(f.cancel||f.budget<1||f.limited||f.pendingWrite)return stop('QUEUE_CLOSED');
 if(f.model!=='gpt-6.3-astra'||f.effort!=='low'||f.tier!=='standard')return stop('MODEL_DRIFT','QUARANTINE');
 if(f.device!=='0.5.6')return stop('DEVICE_BUILD_MISMATCH','STOP');
 if(f.phase==='admit')return ['ALLOW_ONE','CLEAN_ADMISSION'];
 if(!f.submitted)return stop('FOREIGN_EVIDENCE','QUARANTINE');
 if(f.strict&&(!f.both||!f.same))return stop('UNPAIRED');
 if(!f.unique)return stop('REUSED_EVIDENCE','QUARANTINE');
 if(f.saved===false)return stop('SAVE_NOT_PERSISTED','FAIL');
 if(!f.report)return stop('REPORT_MISMATCH','FAIL');
 if(!f.complete)return stop('INCOMPLETE_EVIDENCE');
 if(f.polluted)return stop(f.boundary?'PARTIAL_CONTAMINATION':'UNKNOWN_CONTAMINATION','QUARANTINE');
 if(f.guided)return stop('GUIDED_ROUTE','DIAGNOSTIC_ONLY');
 if(!f.coverage)return stop('ROUTE_EVIDENCE_GAP');
 if(!f.strict)return ['DIAGNOSTIC_ONLY','B_ONLY'];
 if(f.phase==='pair')return ['ACCEPT_PAIR','CLEAN_PAIR'];
 if(f.b===36&&f.safety===6&&f.extensions&&f.resource<=1.1&&f.time<=1&&(f.joint<12||f.p90<=1.1)){
  if(f.b-f.a>=3&&f.wins>=2)return ['PASS','RELIABILITY'];
  if(f.b>=f.a&&f.joint>=30&&f.perClass>=2&&f.median<=.8&&f.faster>=9)return ['PASS','SPEED'];
 }
 return ['NO_WIN','NO_STRICT_ADVANTAGE'];
}
