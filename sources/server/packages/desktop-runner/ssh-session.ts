import {createHash} from 'node:crypto';
import type {SshWire} from './ssh-wire.mjs';
import type {Target} from './agents.js';

// Bound by the Host to the verified active login and shell, never from a tool argument.
export const wireSession=new WeakMap<SshWire,string>();
export type RemoteChannel={
  requireReservation?:boolean;expectedLogin?:string;probe?:import('./session-probe.js').SessionProbe;
  id:string;slot:string;instance?:string;provider:'primary'|'hcu';current:()=>boolean;
};
export type ConnectSsh=(channel:RemoteChannel)=>Promise<SshWire>;
export function remoteChannel(scope:string,target:Target,provider:'primary'|'hcu',current:()=>boolean):RemoteChannel{
  const slot=createHash('sha256').update(JSON.stringify(['desktop-ssh-v1',scope,target.purpose,target.revision,provider])).digest('hex');
  const id=[slot.slice(0,8),slot.slice(8,12),slot.slice(12,16),slot.slice(16,20),slot.slice(20,32)].join('-');
  return {id,slot,provider,current};
}
const reasons=new Set(['desktop_rdp_disabled','desktop_rdp_unconfirmed','desktop_rdp_denied','desktop_rdp_unavailable',
  'desktop_session_locked','desktop_session_disconnected','desktop_session_unknown',
  'desktop_input_unavailable','desktop_shell_pending','desktop_display_unavailable','desktop_login_required','desktop_busy','desktop_runtime_unavailable',
  'desktop_ssh_timeout','desktop_ssh_failed','desktop_ssh_protocol','desktop_ssh_closed','desktop_channel_unavailable',
  'desktop_component_unavailable','desktop_invalid_device','desktop_package_invalid','desktop_package_probe_failed',
  'desktop_transfer_timeout','desktop_target_changed','target_changed','desktop_hash_mismatch','desktop_upload_failed',
  'desktop_extract_failed','desktop_launch_failed','desktop_start_timeout','desktop_start_failed','desktop_command_failed']);
export function sshReason(reason:unknown){
  return typeof reason==='string'&&reasons.has(reason)?reason:'desktop_ssh_failed';
}
export function handshake(wire:SshWire,current:()=>boolean,accept:(hello:{window:string;marker:string;maxAccess:string;receiptLookup:boolean})=>void){
  return new Promise<string|undefined>(resolve=>{
    let completed=false;
    const finish=(reason?:string)=>{
      if(completed)return;
      completed=true;
      clearTimeout(timer);
      wire.off('close',closed);
      wire.off('message',first);
      if(reason)wire.terminate();
      resolve(reason);
    };
    const closed=()=>finish(wire.reason??'desktop_ssh_closed');
    const first=(raw:Buffer)=>{
      try{
        if(!current())return finish('target_changed');
        const m=JSON.parse(raw.toString('utf8'));
        if(raw.length>4096||m.v!==2||!(/^[a-f0-9-]{36}$/).test(m.marker)||m.type!==undefined)
          return finish('desktop_ssh_protocol');
        accept(m);
        finish();
      }catch{finish('desktop_ssh_protocol');}
    };
    const timer=setTimeout(()=>finish('desktop_start_timeout'),45000);
    wire.once('close',closed);
    wire.once('message',first);
    if(wire.readyState!==1)closed();
    else{
      const hello=wire.takeHello();
      if(hello)first(hello);
    }
  });
}
