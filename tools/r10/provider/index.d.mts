import type {DesktopBinding,DesktopProvider,DesktopReply,DesktopSession} from './contract.mjs';
export type * from './contract.mjs';

export type Mode='view'|'background'|'control';
export type DisplayLease =
  | {ready:false;reason:'desktop_session_disconnected'|'desktop_locked'|'display_busy'|'display_unavailable'}
  | {ready:true;release():Promise<boolean>};

export interface TurnDecision {
  readonly runnerRoot:string;
  readonly grantId:string;
  readonly mode:Mode;
  current():Promise<boolean>;
  stopped?():void;
  prepareDisplay?(binding:DesktopBinding,signal:AbortSignal):Promise<DisplayLease>;
}
export interface Withdrawal {
  readonly confirmed:boolean;
  readonly lastOperation?:Readonly<{status:string;id?:string;verifiedThrough?:number;progress?:string}>;
  readonly displayReturned?:boolean;
}
export interface DesktopOptions {
  readonly root:string;
  resolve(binding:DesktopBinding):Promise<TurnDecision|undefined>;
  onStop?(binding:DesktopBinding,receipt:Withdrawal):void|Promise<void>;
}
export interface ProviderSession extends DesktopSession {
  /** Read a summary only. Missing or indeterminate receipts never authorize a retry. */
  receipt(operationId:string):Promise<DesktopReply>;
}
export interface WindowsProvider extends DesktopProvider {
  open(binding:DesktopBinding):Promise<ProviderSession>;
  shutdown():Promise<void>;
}
export declare function createDesktopProvider(options:DesktopOptions):Promise<WindowsProvider>;
export declare function taskMode(allowed:Mode,message:string,previous?:Mode):Mode;
