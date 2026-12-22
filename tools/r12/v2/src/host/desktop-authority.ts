import type {ReportStore,TurnDecision,WindowsProvider} from '@pi-coffee/desktop-provider';
import type {DesktopBinding,DesktopProvider} from './desktop-provider.js';

export type Mode='view'|'background'|'control';
export interface DesktopAuthority {
 runnerRoot:string;
 grantId:string;
 mode:Mode;
 saveTarget?:TurnDecision['saveTarget'];
 current():Promise<boolean>;
 stopped():void;
}
export type DesktopWithdrawal={confirmed:boolean;outcome:'none'|'verified'|'delivered'|'refused'|'effect_unknown'};
export type WithdrawalListener=(binding:DesktopBinding,notice:DesktopWithdrawal)=>void;
export type ManagedProvider=DesktopProvider & {
 work?:WindowsProvider['work'];
 reports?:ReportStore;
 deliversReminders?:boolean;
 subscribe?:(listener:WithdrawalListener)=>()=>void;
 accepts?:(scope:string,task:string)=>boolean;
 lastStop?:(binding:DesktopBinding)=>Promise<unknown>;
 shutdown?:()=>Promise<void>;
};
// Private capabilities are keyed by object identity. A reconstructed binding
// from JSON or a second task can never select a directory or issue a grant.
const active=new WeakMap<DesktopBinding,DesktopAuthority>();
export function authorize(binding:DesktopBinding,grant:DesktopAuthority){
 active.set(binding,grant);
}
export function retireTurn(binding:DesktopBinding){
 const grant=active.get(binding);
 if(!grant)return;
 active.delete(binding);
 grant.stopped();
}
export async function resolveAuthorizedWindowsTurn(binding:DesktopBinding){
 const grant=active.get(binding);
 if(!grant||binding.target.purpose!=='testing'||binding.signal.aborted||
    !await binding.current()||!await grant.current()||binding.signal.aborted)return;
 return grant;
}
