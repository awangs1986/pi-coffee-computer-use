import {spawn} from 'node:child_process';
import type {Writable} from 'node:stream';
import {SshWire} from '../../../packages/desktop-runner/ssh-wire.mjs';
import {sshReason,wireSession,type RemoteChannel} from '../../../packages/desktop-runner/ssh-session.js';
import {runnerInvocation,windowsLauncher} from '../runner-ssh.js';
import type {Runner} from '../runners.js';
import {sshPackages} from './ssh-packages.js';

// Keep the adapter disjoint from runRunner: command stdout is text with a
// 1 MiB aggregate limit, while this channel is binary and bounded per frame.
export function sshDesktopInvocation(row:Runner,hosts:string,channel:RemoteChannel,password:boolean){
 const {id,slot,provider,instance}=channel;
 if(instance!==undefined&&(typeof instance!=='string'||!/^[a-f0-9]{64}$/.test(instance)))throw Error('desktop_invalid_device');
 if(row.platform!=='windows'||!/^[a-f0-9-]{36}$/.test(id)||!/^[a-f0-9]{64}$/.test(slot)||
   !['primary','hcu'].includes(provider))throw Error('desktop_invalid_device');
 const result=runnerInvocation(row,hosts,{kind:'test',environment:'windows'},password);
 const folder='assistant-'+sshPackages[provider][1].slice(0,16);
 // The request body and model-controlled window names never enter this command.
 const boot=String.raw`$ErrorActionPreference='Stop'
$entry=Join-Path $env:LOCALAPPDATA '.coffee-desktop/${folder}/ssh-start.ps1'
& $entry -Device '${id}' -Slot '${slot}'${instance?" -ExpectedInstance '"+instance+"'":""}`;
 result.args.pop();
 result.args.unshift('-T');
 const trust=result.args.indexOf('StrictHostKeyChecking=accept-new');
 if(trust<0)throw Error('desktop_invalid_device');
 result.args[trust]='StrictHostKeyChecking=yes';
 result.args.push(windowsLauncher(boot,true));
 return result;
}
export function openSshDesktop(row:Runner,hosts:string,channel:RemoteChannel,password?:string){
 if(!channel.current())throw Error('target_changed');
 const {program,args}=sshDesktopInvocation(row,hosts,channel,!!password);
 const child=spawn(password?'sshpass':program,password?['-d','3',program,...args]:args,{
  windowsHide:true,stdio:['pipe','pipe','pipe',password?'pipe':'ignore']
 });
 const wire=new SshWire(child.stdout!,child.stdin!,'host');
 if(channel.probe?.reason==='desktop_session_active'&&channel.probe.login&&channel.instance&&
    channel.probe.instance===channel.instance)wireSession.set(wire,channel.probe.login+':'+channel.instance);
 const close=(reason:string)=>{wire.reason??=reason;wire.terminate();};
 let diagnostics='';
 child.stderr!.on('data',(chunk:Buffer)=>{
  // Parse only device-defined reason codes. Never echo shell or SSH output.
  diagnostics=(diagnostics+chunk.toString('utf8')).slice(-2048);
  const reason=diagnostics.match(/coffee:(desktop_[a-z_]+)[\r\n]/)?.[1];
  if(reason)close(sshReason(reason));
 });
 child.once('error',()=>close('desktop_ssh_failed'));
 child.once('close',code=>close(code===255?'desktop_ssh_failed':'desktop_ssh_closed'));
 wire.once('close',()=>{
  child.stdin?.destroy();
  if(child.exitCode===null&&child.signalCode===null)child.kill();
 });
 if(password){
  const fd=child.stdio[3] as Writable;
  fd.on('error',()=>close('desktop_ssh_failed'));
  fd.end(password+'\n');
 }
 return wire;
}
