import {openWindows} from './session.mjs';
import {createChannel} from './channel.mjs';
import {describe,identifier,release} from './contract.mjs';
export {release};

// Callbacks belong to a single trusted consumer, never to the tool schema.
export function createComputerUse(options){
 const {channel,current,signal,extensions={}}=options;
 if(typeof channel!=='function'||typeof current!=='function'||!(signal instanceof AbortSignal))
  throw Error('invalid_connection');
 const sessions=new Set();
 let stopped=false;
 async function open(input){
  const {scope,task,generation,target,mode='view'}=input;
  const purpose=target?.domain??'default';
  if(![scope,task,purpose,target?.revision].every(identifier)||
     !(identifier(generation)||Number.isSafeInteger(generation))||
     !['view','background','control'].includes(mode))throw Error('invalid_binding');
  const binding=Object.freeze({scope,task,generation,signal,
    target:Object.freeze({purpose,revision:target.revision}),
    current:async()=>!stopped&&!signal.aborted&&await current(context)===true});
  const context=Object.freeze({scope,task,generation,mode,target:Object.freeze({domain:purpose,revision:target.revision})});
  const grant={mode,current:()=>true};
  const work={record:async()=>{}};
  const connect=async({valid,authorized,signal})=>{
   if(!await valid())throw Error('binding_changed');
   const child=await channel({context,signal});
   if(signal.aborted||!await valid()){child.stdin.destroy();child.kill?.();throw Error('binding_changed')}
   return createChannel(child,{valid,authorized,signal});
  };
  const session=await openWindows({binding,grant,work,connect,options:{root:options.root},onClose:s=>sessions.delete(s)});
  sessions.add(session);
  const invoke=(name,args={},operationId)=>session.invoke({name:'desktop.'+name,arguments:args,operationId});
  return Object.freeze({
   status:()=>invoke('status'),inspect:args=>invoke('inspect',args),
   run:(args,operationId)=>invoke('run',args,operationId),close:session.close,
   receipt:session.receipt,reconcile:session.reconcile,resumeReceipt:session.resumeReceipt
  });
 }
 async function shutdown(){stopped=true;return Promise.all([...sessions].map(s=>s.close()))}
 return Object.freeze({describe,open,shutdown});
}
