import {connect} from 'node:net';
import {join} from 'node:path';
import {SshWire} from './ssh-wire.mjs';

export async function openPipe(root,slot,channel){
  if(!/^[0-9a-f]{32}$/.test(channel)||!/^[0-9a-f]{64}$/.test(slot))throw Error('desktop_channel_unavailable');
  const pipe=connect('\\\\.\\pipe\\coffee-desktop-'+channel);
  await new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>pipe.destroy(Error('desktop_start_timeout')),8000);
    pipe.once('connect',()=>{clearTimeout(timer);resolve();});
    pipe.once('error',err=>{clearTimeout(timer);reject(err);});
  });
  return {dir:join(root,'ssh',slot),config:{wire:new SshWire(pipe,pipe,'device')}};
}
