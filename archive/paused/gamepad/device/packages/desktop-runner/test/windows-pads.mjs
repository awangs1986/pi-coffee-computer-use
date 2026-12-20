// Run explicitly on an isolated Windows test computer with ViGEmBus.
import assert from 'node:assert/strict';
import {windowsDriver} from '../windows.mjs';
import {setTimeout as delay} from 'node:timers/promises';
const driver=windowsDriver('1');
try {
  assert.equal(driver.pads?.status().available,true);
  const response=await driver.pads.execute({action:'open',count:2},AbortSignal.timeout(7000));
  assert.equal(new Set(response.indices).size,2);
  assert.deepEqual(driver.pads.status().indices,response.indices);
  console.log('Driver opened both slots');
  await driver.pads.execute({action:'close'},AbortSignal.timeout(5000));
  assert.deepEqual(driver.pads.status().indices,[]);
  console.log('Driver released slots');
} finally { driver.close(); }
