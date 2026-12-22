import type {DesktopBinding} from './contract.mjs';
import type {ProcessStage,ProcessSummary} from './processes.mjs';
import type {ReportEvent} from './reports.mjs';

type Owner=Pick<DesktopBinding,'scope'|'task'|'target'>;
export interface InsightPoint {
  readonly stage:ProcessStage;
  readonly at:number;
  readonly running:number;
  readonly retained:number;
  readonly unknown:number;
  readonly exited:number;
  /** Sum of measured process working sets, not total machine usage. */
  readonly workingSetMB:number;
  readonly availableMB?:number;
}
export interface InsightSummary {
  readonly errors:ReadonlyArray<{
    kind:ReportEvent['kind'];code:string;phase:string;count:number;
  }>;
  /** At most 32 tasks on the same account and device revision, oldest first. */
  readonly recentTasks:ReadonlyArray<{
    current:boolean;first:InsightPoint;last:InsightPoint;
    peakWorkingSetMB:number;lowestAvailableMB?:number;
  }>;
}
export interface Insights {
  sample(owner:Owner,sample:ProcessSummary,stage:ProcessStage):Promise<void>;
  /** Host must provide only ReportStore.list(owner) events, never model input. */
  summary(owner:Owner,events?:ReadonlyArray<ReportEvent>):Promise<InsightSummary>;
}
export declare function createInsights(root:string):Insights;
