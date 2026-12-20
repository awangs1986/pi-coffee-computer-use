import test from 'node:test';
import assert from 'node:assert/strict';
import {hcuDriver} from '../hcu-driver.mjs';
test('fresh independent Microsoft session never exposes whole-desktop input, inherited refs or arbitrary actions',async()=>{
 const calls=[];
 const pipe={send:async command=>{
  calls.push(command);
  if(command.method==='scan')return {identity:'9/42/1/1',controls:[{id:'r1',name:'Confirm',role:'button',actions:['invoke']}]};
  return {sent:true};
 },close(){}};
 let identity='9/42/1/1';
 const guard={guard:async()=>({identity}),close(){},capture:async()=>({identity,clickable:true})};
 const driver=hcuDriver(identity,pipe,guard);
 const signal=new AbortController().signal;
 await assert.rejects(driver.act({op:'invoke'},{id:'r1'},signal));
 const view=await driver.scan(signal);
 await assert.rejects(driver.act({op:'key'},view.controls[0],signal));
 await driver.act({op:'invoke'},view.controls[0],signal);
 await assert.rejects(driver.act({op:'invoke'},view.controls[0],signal));
 assert.equal((await driver.capture(signal)).clickable,false);
 identity='10/42/1/1';
 await assert.rejects(driver.scan(signal));
 assert.deepEqual(calls.map(c=>c.method),['scan','invoke']);
});
