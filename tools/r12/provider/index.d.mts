import type {DesktopBinding,DesktopProvider,DesktopReply,DesktopSession} from './contract.mjs';
export type * from './contract.mjs';
export * from './reports.mjs';
export * from './processes.mjs';
export * from './display.mjs';
import type {DisplayOperatorOptions,createDisplayOperator} from './display.mjs';
export declare function createWindowsDisplay(options:Omit<DisplayOperatorOptions,'target'> & {runnerRoot:string}):
  Promise<ReturnType<typeof createDisplayOperator>>;
export * from './actions.mjs';
export * from './regions.mjs';
export type {InsightSummary} from './insights.mjs';
import type {TrustedFileSpec} from './files.mjs';
export type {TrustedFileSpec,FileEvidence} from './files.mjs';
import type {DisplaySeat} from './display.mjs';
import type {ReportStore,ReportInput} from './reports.mjs';
import type {ProcessSnapshot,ProcessStage,ProcessTracker,ProcessCheck,ProcessSummary,LaunchRecord,ProcessRetention} from './processes.mjs';

export type Mode='view'|'background'|'control';
export type DisplayLease =
  | DisplaySeat
  | {ready:true;current?():Promise<boolean>;release():Promise<boolean>};

export interface TurnDecision {
  readonly runnerRoot:string;
  readonly grantId:string;
  readonly mode:Mode;
  current():Promise<boolean>;
  stopped?():void;
  saveTarget?(binding:DesktopBinding,operationId:string):Promise<TrustedFileSpec|undefined>;
  prepareDisplay?(binding:DesktopBinding,signal:AbortSignal):Promise<DisplayLease>;
}
export interface Withdrawal {
  readonly confirmed:boolean;
  readonly lastOperation?:Readonly<{status:string;id?:string;verifiedThrough?:number;progress?:string}>;
  readonly displayReturned?:boolean;
  readonly eventId?:string;
  readonly reportUnavailable?:boolean;
}
export interface DesktopOptions {
  readonly root:string;
  resolve(binding:DesktopBinding):Promise<TurnDecision|undefined>;
  processSnapshot?(binding:DesktopBinding,probe:string,signal:AbortSignal):Promise<ProcessSnapshot>;
  onReminder?(binding:Pick<DesktopBinding,'scope'|'task'|'target'>,notice:string):void|Promise<void>;
  onStop?(binding:DesktopBinding,receipt:Withdrawal):void|Promise<void>;
}
export interface ProviderSession extends DesktopSession {
  /** Read a summary only. Missing or indeterminate receipts never authorize a retry. */
  receipt(operationId:string):Promise<DesktopReply>;
  /** Only a trusted Host verifier may attest application closure, a fresh open and matching contents. */
  confirmReopen(operationId:string,proof:{closed:boolean;reopened:boolean;contentMatches:boolean;path:string;sha256:string}):Promise<boolean>;
  verifyReopenedText(operationId:string,observation:{openedPath:string;ref:string}):Promise<boolean>;
  checkResources(stage?:ProcessStage):Promise<ProcessSummary|DesktopReply>;
}
export interface WorkTools {
  readonly tools:ReadonlyArray<{name:'report';description:string;inputSchema:Readonly<Record<string,unknown>>}>;
  invoke(name:'report',input:ReportInput):Promise<{eventId:string}>;
  record(request:Parameters<ReportStore['record']>[1],reply:Parameters<ReportStore['record']>[2]):ReturnType<ReportStore['record']>;
  register(record:LaunchRecord):Promise<{ref:string}>;
  retain(ref:string,reason:ProcessRetention|null):Promise<void>;
  check(check:ProcessCheck):Promise<ProcessSummary>;
}
export interface WindowsProvider extends DesktopProvider {
  readonly resources:ProcessTracker;
  insights(binding:DesktopBinding):Promise<import('./insights.mjs').InsightSummary>;
  report:ReportStore['report'];
  events:ReportStore['list'];
  work(binding:DesktopBinding):WorkTools;
  open(binding:DesktopBinding):Promise<ProviderSession>;
  resume(binding:DesktopBinding,checkpoint:{target:DesktopBinding['target'];operationId:string}):
    Promise<{last:DesktopReply;next:'verify_only'}|{last:DesktopReply;next:'inspect';session:ProviderSession}>;
  shutdown():Promise<void>;
}
export declare function createDesktopProvider(options:DesktopOptions):Promise<WindowsProvider>;
export declare function taskMode(allowed:Mode,message:string,previous?:Mode):Mode;
