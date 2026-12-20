import {matchesProfile} from './desktop-profile.mjs';
/** The operator records native inventory without credentials. An inventory never substitutes for R00 and R01. */
export function qualifyNative(report){
 const blocked=reason=>({status:'BLOCKED',reason});
 if(!report||report.enabled!==true||!matchesProfile(report,'A'))
  return blocked('wrong_profile');
 if(!Array.isArray(report.servers)||!report.servers.includes('cua_repl'))return blocked('missing_native');
 if(report.servers.some(s=>/coffee|desktop.runner|hcu|oh.my.pi/i.test(s)))return blocked('mixed_providers');
 if(!Array.isArray(report.surfaces)||!report.surfaces.length)return blocked('unknown_surface');
 if(report.surfaces.every(s=>s==='browser'))return blocked('browser_only');
 if(!report.surfaces.some(s=>['desktop','windows','native'].includes(s)))return blocked('unknown_surface');
 return {status:'PENDING',reason:'requires_same_target_evidence'};
}
