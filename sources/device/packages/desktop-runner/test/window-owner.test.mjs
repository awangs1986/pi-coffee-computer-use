import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {powerShellExecutable} from '../windows.mjs';
import {OnDemand} from '../on-demand.mjs';

// Exercise the shipped enumeration and JSON pipeline, without reading the
// desktop. Fixed handles cover a real owner, no owner and a lost owner.
for(const variant of ['system','portable']){
 test('serializes a top-level window as unowned on '+variant+' PowerShell', {
  skip:process.platform!=='win32'||(variant==='portable'&&!process.env.COFFEE_ACCEPTANCE_PWSH),timeout:20000
 },async()=>{
  const script=`
   $ErrorActionPreference='Stop'
   $source=[IO.File]::ReadAllText((Resolve-Path .\\windows-list.ps1).Path)
   $start=$source.IndexOf('$rows=foreach(',[StringComparison]::Ordinal)
   if($start -lt 1){throw 'Enumerator not found'}
   Add-Type -TypeDefinition @'
using System;
public static class CoffeeTop {
 public static IntPtr[] All(){return new IntPtr[]{(IntPtr)1,(IntPtr)2,(IntPtr)3};}
 public static string Title(IntPtr h){return "Case"+h.ToString();}
}
public static class CoffeeWindow {
 public static bool IsWindowVisible(IntPtr h){return true;}
 public static bool IsWindowEnabled(IntPtr h){return true;}
 public static uint GetWindowThreadProcessId(IntPtr h,out int p){p=987654;return 1;}
 public static IntPtr GetWindow(IntPtr h,uint kind){return h==(IntPtr)1?(IntPtr)2:h==(IntPtr)2?IntPtr.Zero:(IntPtr)4;}
}
'@
   function Get-Process {param([int]$Id) [pscustomobject]@{ProcessName='Fixture'}}
   function Get-WindowIdentity($h){if([int]$h -eq 4){throw 'closed'}; "$h/987654/123/2"}
   . ([scriptblock]::Create($source.Substring($start)))`;
  const exe=variant==='system'?powerShellExecutable():process.env.COFFEE_ACCEPTANCE_PWSH;
  const rows=JSON.parse(execFileSync(exe,['-NoProfile','-NonInteractive','-EncodedCommand',Buffer.from(script,'utf16le').toString('base64')],
    {cwd:import.meta.dirname+'/..',encoding:'utf8',windowsHide:true,timeout:15000}));
  assert.equal(rows.length,2);
  assert.equal(rows[0].owner,rows[1].identity);
  assert.equal(rows[1].owner,null);
  const desktop=new OnDemand({dir:'.',list:async()=>rows,open:row=>({
    async scan(){return {identity:row.identity,controls:[]};},close(){}
  }),report:()=>{}});
  desktop.grant('lab','view');
  try{
   assert.equal((await desktop.call('lab','a','inspect',{window:'Case1'})).reason,'modal_owner_unverified');
   assert.equal((await desktop.call('lab','b','inspect',{window:'Case2'})).status,'observed');
  }finally{desktop.stop();}
 });
}
