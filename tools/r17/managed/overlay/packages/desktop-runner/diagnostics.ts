import {createHash,randomUUID} from 'node:crypto';
import {probeFacts,type SessionFacts} from './session-probe.js';
import type {Target} from './agents.js';
import type {DisplayStage} from './dedicated.js';

// Only the Host can set this non-wire key. Never trust device-supplied stages.
export const managedFailure=Symbol('managed display failure');
const guidance:Record<DisplayStage,string>={
  reservation_blocked:'Check the dedicated job binding, scope, generation and existing reservation. Do not take over.',
  service_unreachable:'The managed display service could not be reached. No display request was sent. Check the local service.',
  preflight_refused:'The display service stopped before connection. Verify the original session, shell and probe files.',
  exit_not_confirmed:'The display service could not confirm the independent exit record. No connection was started.',
  result_unknown:'Check the original managed display request. Do not reconnect or replay input.',
  assistant_unavailable:'The display was granted but the assistant component was unavailable. Verify the component and release receipt.'
};

const pairing=new Set(['desktop_profile_conflict','desktop_profile_unreadable','desktop_profile_invalid','desktop_profile_certificate',
  'desktop_profile_missing','desktop_profile_revoked','desktop_profile_identity','desktop_profile_endpoint',
  'desktop_pairing_failed','desktop_probe_response','desktop_install_unconfirmed','desktop_limit','desktop_unavailable']);
const transport=new Set(['desktop_ssh_timeout','desktop_ssh_failed','desktop_ssh_closed']);
const launch=new Set(['desktop_ssh_protocol','desktop_channel_unavailable','desktop_command_failed','desktop_offline','desktop_invalid_device','desktop_busy','desktop_login_required',
  'desktop_runtime_unavailable','desktop_start_failed','desktop_start_timeout','desktop_launch_failed',
  'desktop_component_unavailable','desktop_package_invalid','desktop_package_probe_failed','desktop_hash_mismatch','desktop_transfer_timeout',
  'desktop_upload_failed','desktop_extract_failed','desktop_target_changed']);
const access=new Set(['view_only','device_view_only','declined','expired','timeout','desktop_client_unavailable',
  'desktop_stopped','not_ready','inspect_first','busy','cancelled','desktop_match_failed']);
const route=new Set(['target_changed','windows_required','tools_not_ready','invalid_target_argument']);
const sessions=new Map([
  ['desktop_rdp_disabled','login_required'],['desktop_rdp_unconfirmed','login_required'],['desktop_rdp_denied','login_required'],['desktop_rdp_unavailable','login_required'],
  ['desktop_login_required','login_required'],['desktop_session_disconnected','disconnected'],
  ['desktop_session_locked','locked'],['desktop_session_unknown','unknown'],
  ['desktop_input_unavailable','input_unavailable'],['desktop_shell_pending','shell_pending'],
  ['desktop_display_unavailable','display_unavailable']
]);
export const sessionFailure=(code:unknown)=>typeof code==='string'&&sessions.has(code);

// A tool inventory, a device socket and a Windows desktop each have a
// different lifetime. Report only facts observed on this request.
function availability(code:string,observed:boolean,dispatched:boolean,access:unknown){
  const active=observed||['window_not_found','ambiguous_window'].includes(code);
  const started=sessions.has(code)&&!dispatched;
  const answered=dispatched&&code!=='desktop_stopped'&&code!=='expired';
  const usable=observed&&(access==='view'||access==='control')?access:'none';
  return {
    ssh:transport.has(code)?'failed':started||answered?'available':'unknown',
    assistant:answered?'online':started||code==='desktop_offline'?'offline':'unknown',
    session:sessions.get(code)??(active?'active':'unknown'),
    window:observed?'observed':code==='window_not_found'?'missing':code==='ambiguous_window'?'ambiguous':'unknown',
    access:usable
  };
}
const inspect=new Set(['ambiguous_window','window_not_found','window_unavailable','invalid_window','modal_owner_unverified']);
export function pairingFailure(error:unknown){
  const code=error instanceof Error?error.message:'';
  return pairing.has(code)||transport.has(code)||code==='target_changed'?code:'desktop_pairing_failed';
}
export function describe(target:Target){
  const generation=createHash('sha256').update(target.revision).digest('hex').slice(0,12);
  const alias=target.alias&&/^[a-f0-9]{8}$/.test(target.alias)?target.alias:generation.slice(0,8);
  return {purpose:target.purpose,alias,generation};
}
type Entry={at:number;turn:string;target:ReturnType<typeof describe>;ssh:ReturnType<typeof describe>;
  correlation:string;availability:ReturnType<typeof availability>&Partial<SessionFacts>&{displayStage?:DisplayStage};phase:string;reason?:string;elapsedMs:number;dispatched:boolean};
export function trace(target:Target,turn:string,start:number,result:{status:string;reason?:unknown;access?:unknown;[probeFacts]?:SessionFacts;[managedFailure]?:DisplayStage},dispatched:boolean):Entry{
  const code=typeof result.reason==='string'?result.reason:'';
  const phase=sessionFailure(code)?'session':pairing.has(code)?'pairing':transport.has(code)?'ssh':launch.has(code)?'launch':
    access.has(code)?'authorization':route.has(code)?'selection':inspect.has(code)||result.status==='observed'?'inspect':'unknown';
  const displayStage=result[managedFailure];
  const retained=code.startsWith('desktop_rdp_')&&result[probeFacts]?.connection==='disconnected';
  return {at:Date.now(),turn,target:describe(target),ssh:describe(target),correlation:randomUUID(),phase,
    availability:displayStage
      ?{ssh:'unknown',session:'unknown',assistant:'unknown',access:'none',window:'unknown',displayStage}
      :{...availability(code,result.status==='observed'&&code!=='app_not_running',dispatched,result.access),...result[probeFacts],...(retained?{session:'disconnected'}:{})},
    ...(result.status==='observed'?{}:{reason:phase==='unknown'?'unknown':code}),
    elapsedMs:Math.round(performance.now()-start),dispatched};
}
export function sessionAction(code:unknown,purpose:Target['purpose'],connection?:string,displayStage?:DisplayStage){
  if(displayStage)return 'verify_session';
  if(connection==='disconnected'&&typeof code==='string'&&code.startsWith('desktop_rdp_')&&code!=='desktop_rdp_unconfirmed')
    return 'existing_console_required';
  switch(code){
    case 'desktop_rdp_unconfirmed':return 'verify_session';
    case 'desktop_rdp_disabled':case 'desktop_rdp_denied':case 'desktop_rdp_unavailable':return 'manual_login_required';
    case 'desktop_login_required':return purpose==='testing'?'dedicated_authorization_required':'existing_session_required';
    case 'desktop_session_disconnected':return 'existing_console_required';
    case 'desktop_session_locked':return 'wait_for_user';
    case 'desktop_display_unavailable':return 'check_display';
    case 'desktop_shell_pending':return 'wait_for_shell';
    case 'desktop_input_unavailable':case 'desktop_session_unknown':return 'verify_session';
  }
}
export function recovery(row:Entry){
  if(row.availability.displayStage)return guidance[row.availability.displayStage];
  if(row.availability.connection==='disconnected'&&row.reason==='desktop_session_locked')
    return 'Disconnected and locked. Wait for the user. Do not reconnect, unlock or replay input.';
  if(row.reason==='desktop_session_disconnected')return 'Restore the existing Windows session, then inspect again. Do not start another login or replay input.';
  if(row.reason==='desktop_rdp_unconfirmed')return 'Check the original managed request before continuing. Do not repeat it.';
  if(row.availability.connection==='disconnected'&&row.reason?.startsWith('desktop_rdp_'))
    return 'The existing session remains disconnected. Ask the operator to check it. Do not retry the request or start a new login.';
  if(row.availability.connection==='disconnected'&&row.reason==='desktop_session_unknown')
    return 'Disconnected. Verify the original login and lock state before observing. Do not reconnect or replay input.';
  if(row.reason==='desktop_login_required'||row.reason?.startsWith('desktop_rdp_'))return 'Ask the user to sign in on this Windows computer, then inspect again. Do not change settings or replay input.';
  if(row.reason==='desktop_display_unavailable')return 'No usable display. Check the display before a fresh observation. Do not replay input.';
  if(row.reason==='desktop_shell_pending')return 'Already signed in. Wait for the shell and request a fresh observation. Do not start a second login.';
  if(row.reason==='desktop_session_locked')return 'Locked. Wait for the user. Do not unlock or replay input.';
  if(row.phase==='session')return 'Windows interactive session unavailable. Do not reinstall, switch providers, unlock or replay input.';
  if(row.phase==='ssh')return 'Verify SSH reachability and sign-in on this target. Do not switch computers or replay input.';
  if(row.phase==='pairing')return row.reason==='desktop_install_unconfirmed'?
    'Check this target again with inspect only. Never replay input.':
    'Stop. Report the selected target, phase and correlation once. Verify this registration with the operator. Do not delete profiles, reinstall or switch devices.';
  if(row.reason==='desktop_busy')return 'Wait for the current desktop to be released. Do not take over.';
  if(row.phase==='launch')return 'Check the Windows assistant on the original target. Do not reset the pairing or replay input.';
  if(row.reason==='window_not_found'||row.reason==='ambiguous_window')
    return 'Use inspect with a returned window ID. If the task identifies a window by content, compare matching authorized candidates read-only, one ID at a time. Do not request control or write until the target is unique. Stop if scope is unclear.';
  if(row.reason==='modal_owner_unverified')return 'Verify the dialog belongs to the selected window before continuing.';
  if(row.reason==='window_unavailable')return 'Inspect the original window again before any action.';
  if(row.reason==='target_changed')return 'Stop and ask the user to confirm the target or unbind the computer.';
}

// Only allowlisted diagnostics. Process-local retention is deliberately shorter
// than the durable action journal and does not extend any device permission.
export class Diagnostics {
  private entries=new Map<string,Entry[]>();
  private sweepAt=0;
  private bucket(owner:string){
    const id=createHash('sha256').update(owner).digest('hex');
    const now=Date.now(),cutoff=now-86400000;
    if(this.sweepAt<=now){
      for(const [key,rows] of this.entries){
        const live=rows.filter(row=>row.at>cutoff);
        if(live.length)this.entries.set(key,live);else this.entries.delete(key);
      }
      this.sweepAt=now+60000;
    }
    return {id,rows:(this.entries.get(id)??[]).filter(row=>row.at>cutoff)};
  }
  record(owner:string,row:Entry){
    const {id,rows}=this.bucket(owner);
    if(rows.length>=512)rows.shift();
    rows.push(row);this.entries.set(id,rows);
  }
  read(owner:string,clear=false){
    const {id,rows}=this.bucket(owner);
    if(clear||!rows.length)this.entries.delete(id);
    return clear?[]:rows;
  }
}
