import {expect,it} from 'vitest';
import {displayArguments} from '../src/host/desktop/freerdp-display.js';
import {prepareJobDisplay} from '../src/host/desktop/job-display.js';

const registration={host:'192.0.2.8',user:'fixture',domain:'WORK',display:':177',fingerprint:'d'.repeat(64)};
const client='PC0123456789ab';
it('holds a bounded standard authenticated display without control or password arguments',()=>{
 const args=displayArguments(registration,client);
 expect(args).toEqual(expect.arrayContaining(['/sec:nla','/from-stdin:force','-clipboard','-auto-reconnect',
  '/cert:fingerprint:sha256:'+registration.fingerprint,'/client-hostname:'+client]));
 expect(args.some(a=>/^\/(p:|drive|shell|app|cert:ignore)/.test(a))).toBe(false);
 for(const patch of [{host:'target:3389'},{display:'remote:1'},{user:'u /extra'},{domain:''},{fingerprint:'ignore'}])
  expect(()=>displayArguments({...registration,...patch},client)).toThrow();
});

const retained={login:'1'.repeat(64),instance:'2'.repeat(64)};
const permit={scope:'a',task:'test',generation:'g',identity:'test',revision:'3'.repeat(64),expiresAt:Date.now()+100000};
it.each(['same','other','changed','revoked','shutdown'] as const)('checks ownership after starting without replay on %s',async mode=>{
 const abort=new AbortController();
 const samples:string[]=[];
 let receipt='',probes=0,opened=0,released=0;
 const target={purpose:'testing' as const,revision:permit.revision,windows:true,valid:async()=>true,match:async()=>async()=>true,
  runner:{stateRoot:'fixture',workdir:'',run:async()=>{
   probes++;
   return {code:0,stderr:'',stdout:JSON.stringify({Ownership:'matched',Login:retained.login,Console:false,Display:'unknown',
    Instance:receipt&&mode==='changed'?'9'.repeat(64):retained.instance,
    Lock:receipt?'unlocked':'locked',Connection:receipt?'active':'disconnected',Client:mode==='other'?'other':receipt,
    Reason:receipt?'desktop_session_active':'desktop_session_disconnected'})};
  }}};
 const result=prepareJobDisplay({target,permit,retained,onProbe:reason=>{
  samples.push(reason);
  if(samples.length===1)throw Error('telemetry unavailable');
 },approvedExit:async()=>true,start:async id=>{
  opened++;receipt=id;if(mode==='revoked')abort.abort();
  return {active:()=>mode!=='shutdown',close:async()=>{released++;receipt='';}};
 }},abort.signal);
 if(mode==='same'){
  const display=await result;
  const before=probes;
  expect(await Promise.all([display.current(),display.current()])).toEqual([true,true]);
  expect(probes).toBe(before+1);
  expect(samples).toEqual(['desktop_session_disconnected','desktop_session_disconnected',
    'desktop_session_active','desktop_session_active']);
  await display.current();expect(probes).toBe(before+2);
  await Promise.all([display.release('reservation'),display.release('reservation')]);
  expect(await display.current()).toBe(false);
 }else await expect(result).rejects.toThrow();
 expect([opened,released]).toEqual([1,1]);
 expect(samples).toHaveLength(probes);
 if(mode==='changed'||mode==='other')expect(samples.at(-1)).toBe('desktop_console_mismatch');
 if(mode==='same')expect(samples.at(-1)).toBe('desktop_session_disconnected');
});
