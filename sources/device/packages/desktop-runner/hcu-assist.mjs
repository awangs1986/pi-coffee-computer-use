import {join} from 'node:path';
import {createReadStream} from 'node:fs';
import {lstat} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {runPanel} from './provider-panel.mjs';
import {privatePipe} from './private-pipe.mjs';
import {hcuDriver} from './hcu-driver.mjs';
import {windowsDriver} from './windows.mjs';

const root=join(import.meta.dirname,'..');
const pin='48cde1ed94c476c05238ddbf084fca4337a8cc9d6c12414483450e0d26f7b8d0';
if(process.platform!=='win32'||process.arch!=='x64'||process.argv[2]!=='assist')throw Error('hcu_unsupported');
const exe=join(root,'assets',pin+'.exe');
const info=await lstat(exe);
if(!info.isFile()||info.nlink!==1||info.size!==162968114)throw Error('hcu_missing');
const hash=createHash('sha256');
for await(const block of createReadStream(exe))hash.update(block);
if(hash.digest('hex')!==pin)throw Error('hcu_invalid');
await runPanel(root,process.argv[3],process.argv[4],{
 open:row=>hcuDriver(row.identity,privatePipe(exe,[row.identity],import.meta.dirname),windowsDriver(row.handle))
});
