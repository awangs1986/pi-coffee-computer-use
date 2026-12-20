import type {Mode} from './registry.js';

export const workHint='Use Coffee Tools to find testing, remote GUI and other capabilities. Run tests only on the designated machine. Never run tests on this Host. SSH is for commands and files only.';

/** Operator-only, explicit task rollout. Ambiguous and wildcard entries fail closed. */
export function toolPolicy(config=''){
 const active=new Map<string,Mode|undefined>();
 for(const entry of config.split(',')){
  const match=/^([a-zA-Z0-9_@.-]{1,100}\/[a-zA-Z0-9_-]{1,128})=(observe|control)$/.exec(entry.trim());
  if(match)active.set(match[1],active.has(match[1])?undefined:match[2] as Mode);
 }
 return (scope:string,id:string)=>active.get((scope||'default')+'/'+id);
}
