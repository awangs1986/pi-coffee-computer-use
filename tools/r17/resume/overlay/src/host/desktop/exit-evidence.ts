// Only the operator observer owns this object. No model/tool action can label
// an exit, set the authorization flags or provide the remote session sample.
import {isDeepStrictEqual} from 'node:util';
import {validConsolePermit} from '../../../packages/desktop-runner/console-broker.js';
import {validExisting,type ConsolePermit,type ExistingLogin} from '../../../packages/desktop-runner/dedicated.js';
import type {Target} from '../../../packages/desktop-runner/agents.js';
import {probe} from './vm-console.js';

export type RegisteredSeat={permit:ConsolePermit;retained:ExistingLogin;job:string;registeredRecord:number};
export type Binding=RegisteredSeat & {client:string};
export type Authority=Binding & {
 source:'operator';allowReconnect:true;complete:true;revoked:false;userLocked:false;takenOver:false;
};
type Pulse={job:string;client:string;seq:number;at:number;state:'connected'|'closed'};
export type Seat={
 Login:string;Instance:string;Ownership:string;Connection:string;Lock:string;Console:boolean;Client:string;
 Reason:string;Event:number;Record:number;EventAt:number;Previous:number;
};
export type ExitProof=Authority & {
 humanClients:0;confirmedAt:number;observedAt:number;baselineRecord:number;disconnectRecord:number;
};
const bad=()=>Error('Independent exit not established');
const recent=(at:number,now:number,age:number)=>Number.isSafeInteger(at)&&at>0&&at<=now&&now-at<=age;
export function validateRegisteredSeat(seat:RegisteredSeat){
 if(!seat||!Number.isSafeInteger(seat.registeredRecord)||seat.registeredRecord<=0||
    !validExisting(seat.retained)||!seat.permit||!validConsolePermit(seat.permit)||
    typeof seat.job!=='string'||!/^[a-f0-9]{32}$/.test(seat.job))throw bad();
}
export function validateBinding(b:Binding){
 validateRegisteredSeat(b);
 if(typeof b.client!=='string'||!/^[a-z0-9_-]{1,63}$/i.test(b.client))throw bad();
}
export function checkAuthority(value:unknown,b:Binding):asserts value is Authority{
 validateBinding(b);
 const {permit,retained,job,client,registeredRecord}=b;
 if(!isDeepStrictEqual(value,{permit,retained,job,client,registeredRecord,source:'operator',allowReconnect:true,
   complete:true,revoked:false,userLocked:false,takenOver:false}))throw bad();
}
export function currentProof(proof:ExitProof,b:Binding,now:number,firstUse=true,seat?:Seat){
 if(!proof)return false;
 const {confirmedAt,observedAt,baselineRecord,disconnectRecord,humanClients,...authority}=proof;
 try{checkAuthority(authority,b);}catch{return false;}
 if(seat&&(seat.Event!==24||seat.Previous!==baselineRecord||seat.Record!==disconnectRecord||
    seat.Connection!=='disconnected'||seat.Console!==false||seat.Ownership!=='matched'||
    seat.Reason!=='desktop_session_disconnected'||!['locked','unlocked'].includes(seat.Lock)||
    seat.Login!==b.retained.login||seat.Instance!==b.retained.instance||
    !recent(seat.EventAt,confirmedAt,30000)))return false;
 return humanClients===0&&baselineRecord===b.registeredRecord&&Number.isSafeInteger(baselineRecord)&&baselineRecord>0&&
  Number.isSafeInteger(disconnectRecord)&&disconnectRecord>baselineRecord&&
  recent(observedAt,now,5000)&&recent(confirmedAt,now,firstUse?30000:7200000)&&
  confirmedAt<=observedAt&&now<b.permit.expiresAt;
}

// Add only the two most recent session transitions for the selected user.
// No raw account, address, arbitrary event detail or command is exported.
const tail=probe.indexOf('$s | Select-Object Reason,Login');
if(tail<0)throw Error('Missing WTS observation contract');
export const transitionProbe=probe.slice(0,tail)+String.raw`$n=[Security.Principal.WindowsIdentity]::GetCurrent().Name
$ev=@(Get-WinEvent -FilterHashtable @{LogName='Microsoft-Windows-TerminalServices-LocalSessionManager/Operational';Id=21,23,24,25} -MaxEvents 32|Where-Object {$_.Properties.Count -ge 2 -and $_.Properties[1].Value -eq $s.Id -and $_.Properties[0].Value -eq $n}|Select-Object -First 2)
if(!$ev.Count){throw 'events'}
@{Login=$s.Login;Instance=$s.Instance;Connection=$s.Connection;Lock=$s.Lock;Ownership=$s.Ownership;Reason=$s.Reason;Console=$seat;Client=[CoffeeConsoleSeat]::Client($s.Id);Event=$ev[0].Id;Record=$ev[0].RecordId;Previous=$ev[1].RecordId;EventAt=([DateTimeOffset]$ev[0].TimeCreated).ToUnixTimeMilliseconds()}|ConvertTo-Json -Compress
}`;
export async function readTransition(target:Target,signal:AbortSignal):Promise<Seat>{
 if(!target.windows||target.blocked||target.purpose!=='testing'||!target.runner||
    signal.aborted||!await target.valid?.())throw bad();
 const result=await target.runner.run({kind:'exec',environment:'windows',desktopSetup:true,
  desktopTimeoutMs:8500,command:transitionProbe,signal});
 if(signal.aborted||result.code!==0||result.stdout.length>2048||!await target.valid?.())throw bad();
 return JSON.parse(result.stdout);
}

// This profile supports one independently enrolled human client. The operator
// must exclude other client sources. A disconnected-only start is never enough.
export class ExitObserver {
 private last?:Pulse;
 private receivedAt=0;
 private prior?:{record:number;at:number};
 private closedAt?:number;
 private first?:number;
 private confirmed?:number;
 private disconnected?:number;
 private failed=false;
 constructor(private readonly binding:Binding){validateBinding(binding);}
 private reject():never{this.failed=true;throw bad();}
 stop(){this.failed=true;}
 heartbeat(p:Pulse,now:number){
  if(this.failed||!p||p.job!==this.binding.job||p.client!==this.binding.client||
    !Number.isSafeInteger(p.seq)||p.seq!==(this.last?.seq??0)+1||
    !Number.isSafeInteger(p.at)||p.at>now+1000||now-p.at>4000||now>=this.binding.permit.expiresAt||
    this.last&&(!recent(this.receivedAt,now,5000)||p.at<=this.last.at||p.at-this.last.at>5000)||
    !['connected','closed'].includes(p.state))this.reject();
  if(p.state==='closed'){
   if(!this.prior)this.reject();
   this.closedAt??=p.at;
  }else if(this.closedAt!==undefined)this.reject();
  this.last={...p};this.receivedAt=now;
 }
 live(now:number){
  if(this.failed||!this.last||!recent(this.receivedAt,now,5000)||now>=this.binding.permit.expiresAt)this.reject();
 }
 observe(row:Seat,now:number){
  this.live(now);
  const {retained,client}=this.binding;
  if(!row||row.Login!==retained.login||row.Instance!==retained.instance||
    row.Ownership!=='matched'||row.Console!==false||!Number.isSafeInteger(row.Record)||row.Record<=0||
    !Number.isSafeInteger(row.EventAt)||row.EventAt<=0||row.EventAt>now+1000||this.confirmed!==undefined)this.reject();
  if(row.Connection==='active'){
   if(row.Record!==this.binding.registeredRecord||this.disconnected||this.closedAt||row.Lock!=='unlocked'||row.Client!==client||
     row.Reason!=='desktop_session_active'||![21,25].includes(row.Event)||
     this.prior&&this.prior.record!==row.Record)this.reject();
   this.prior??={record:row.Record,at:now};
   return 'armed';
  }
  if(!this.prior||row.Connection!=='disconnected'||row.Reason!=='desktop_session_disconnected'||
     !['locked','unlocked'].includes(row.Lock)||row.Event!==24||row.Record<=this.prior.record||
     row.Previous!==this.prior.record||row.EventAt<this.prior.at||!recent(row.EventAt,now,30000)||
     this.disconnected!==undefined&&this.disconnected!==row.Record)this.reject();
  this.disconnected=row.Record;
  if(!this.closedAt)return 'waiting';
  if(Math.abs(row.EventAt-this.closedAt)>10000||!recent(this.closedAt,now,30000))this.reject();
  if(!this.first){this.first=now;return 'waiting';}
  if(now-this.first<500||now-this.first>10000)this.reject();
  this.confirmed=now;
  return 'confirmed';
 }
 snapshot(authority:unknown,now:number):ExitProof{
  this.live(now);
  try{checkAuthority(authority,this.binding);}catch{return this.reject();}
  if(!this.confirmed||!this.prior||!this.disconnected||this.last?.state!=='closed')this.reject();
  return {...authority,humanClients:0,confirmedAt:this.confirmed,observedAt:this.receivedAt,
    baselineRecord:this.prior.record,disconnectRecord:this.disconnected};
 }
}
