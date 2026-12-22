import type {DesktopBinding} from './contract.mjs';

type Owner = Pick<DesktopBinding,'scope'|'task'|'target'>;
export type ProcessRetention = 'shared'|'requested'|'pending'|'unsaved'|'active'|'unknown';
export type ProcessPressure = 'normal'|'low'|'critical';
export type ProcessStage = 'before_batch'|'pressure'|'finish'|'verify';
export type ProcessIdentity = {
  pid:number;
  sessionId:number;
  /** UTC Windows .NET ticks as a decimal string, never a rounded JS number. */
  createdAt:string;
};
export type LaunchRecord = {
  launchId:string;
  /** A short, Host-assigned label, never raw text from a window or command. */
  label?:string;
} & (
  | {source:'runner'|'desktop'|'verifier'}
  | {source:'scheduled';scheduleId:string}
  | {source:'child';parentRef:string}
) & (ProcessIdentity & {retention?:ProcessRetention} | {retention:'unknown'});
export interface ProcessSnapshot {
  complete:boolean;
  queried?:readonly number[];
  observedAt:number;
  availableMB:number;
  totalMB:number;
  processes:ReadonlyArray<(ProcessIdentity & {workingSetMB:number})|{pid:number;error:'unreadable'}>;
}
export interface ProcessCheck {
  stage:ProcessStage;
  snapshot?:ProcessSnapshot;
  pressure?:ProcessPressure;
}
export interface ProcessItem {
  ref:string;
  parentRef?:string;
  label?:string;
  source:LaunchRecord['source'];
  status:'running'|'retained'|'unknown'|'exited';
  reason?:ProcessRetention|'untracked'|'probe_unavailable';
  workingSetMB?:number;
  runtimeMs?:number;
}
export interface ProcessSummary {
  items:ProcessItem[];
  counts:Record<ProcessItem['status'],number>;
  availableMB?:number;
  pressure:ProcessPressure;
  reminder?:string;
}
/** The trusted Host must verify binding and launch identity. No model-supplied PIDs. */
export interface ProcessTracker {
  register(binding:Owner,record:LaunchRecord):Promise<{ref:string}>;
  retain(binding:Owner,ref:string,reason:ProcessRetention|null):Promise<void>;
  probe(binding:Owner):Promise<string|undefined>;
  check(binding:Owner,check:ProcessCheck):Promise<ProcessSummary>;
}
export declare function createProcessTracker(root:string):ProcessTracker;
export declare function windowsProcessQuery(pids:readonly number[]):string;
