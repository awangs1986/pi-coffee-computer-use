import {createDesktopProvider,taskMode,createDisplayOperator,freeRdpConnector,windowRegion,actionHints} from '@pi-coffee/desktop-provider';
import type {DesktopBinding,DesktopProvider,DesktopInvocation,DesktopReply} from '../contract/desktop-provider.js';

export async function work(binding:DesktopBinding, invocation:DesktopInvocation, root:string) {
  const provider=await createDesktopProvider({
    root,
    async resolve(bound){
      return {
        runnerRoot:root,grantId:'test',mode:taskMode('control','只看'),
        current:()=>bound.current(),
        async prepareDisplay(b,signal){
          if(signal.aborted||!await b.current())return {ready:false,reason:'display_busy'};
          return {ready:true,release:async()=>true};
        }
      };
    },
    async onStop(b,receipt){
      const values:[string,boolean,boolean|undefined]=[b.turn,receipt.confirmed,receipt.displayReturned];
      void values;
    }
  });
  const contract:DesktopProvider=provider;
  const work=provider.work(binding);
  const failure=await work.record({name:'runner.exec'},{status:'error',reason:'connect_failed'});
  if(failure)await work.invoke('report',{eventId:failure.eventId,cause:'unavailable'});
  await work.check({stage:'verify'});
  await provider.events(binding);
  void [windowRegion,actionHints,createDisplayOperator,freeRdpConnector];
  const extended=await provider.open(binding);
  const summary:DesktopReply=await extended.receipt(invocation.operationId);
  void summary;
  await extended.checkResources('finish');
  await extended.close();
  const session=await contract.open(binding);
  try{
    const result:DesktopReply=await session.invoke(invocation);
    return result;
  }finally{
    await session.close();
    await provider.shutdown();
  }
}
