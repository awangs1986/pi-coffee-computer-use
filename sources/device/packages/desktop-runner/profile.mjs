import {readFile} from 'node:fs/promises';
import {join} from 'node:path';

// A profile is selected by the trusted launcher. A missing or damaged slot
// must never cause automatic startup to borrow the legacy picker identity.
export async function loadProfile(root,id,slot){
  if(slot!==undefined&&!/^[a-f0-9]{64}$/.test(slot))throw Error('Invalid desktop profile');
  const dir=slot===undefined?root:join(root,'profiles',slot);
  const config=JSON.parse(await readFile(join(dir,'device.json'),'utf8'));
  if(!id||config.id!==id)throw Error('Unexpected device');
  return {dir,config};
}
