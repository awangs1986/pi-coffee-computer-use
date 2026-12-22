import type {DesktopBinding} from './contract.mjs';

export type DisplayStart=(client:string,signal:AbortSignal)=>Promise<{
  active():boolean;
  close():Promise<void>;
}>;
export interface FreeRdpOptions {
  host:string;
  user:string;
  domain:string;
  /** SHA-256 certificate fingerprint, 64 hex digits. */
  fingerprint:string;
  /** Optional directory of the verified R9 Linux client distribution. */
  runtimeRoot?:string;
  /** Resolves only after the trusted client and private display are ready. */
  password(signal:AbortSignal):Promise<string>;
}
export type DisplaySeat =
  | {ready:true;newLogin:boolean;current():Promise<boolean>;release():Promise<boolean>}
  | {ready:false;reason:'display_unavailable'|'desktop_session_disconnected'|'desktop_locked'|
    'desktop_login_required'|'desktop_session_changed'|'display_busy'|'display_return_unconfirmed'|
    'desktop_package_invalid'|'desktop_hash_mismatch'|'desktop_transfer_timeout'|'desktop_package_probe_failed'};

export interface DisplayOperatorOptions {
  /** One Host-selected RunnerManager.desktopTarget() per operator. */
  target:{
    alias?:string;
    purpose:'testing'|'sshme';
    revision:string;
    windows:boolean;
    blocked?:boolean;
    valid?():Promise<boolean>;
    runner?:{
      run(operation:({kind:'exec';command:string;environment:'windows';desktopInput?:Uint8Array}
        |{kind:'upload';local:string;remote:string})&{desktopSetup:true;desktopTimeoutMs:number;
        signal?:AbortSignal}):Promise<{code:number;stdout:string}>;
    };
  };
  allowReconnect?:boolean;
  allowLogin?:boolean;
  start?:DisplayStart;
}

export declare function freeRdpConnector(options:FreeRdpOptions):DisplayStart;
export declare function createDisplayOperator(options:DisplayOperatorOptions):
  (binding:DesktopBinding,signal:AbortSignal)=>Promise<DisplaySeat>;
