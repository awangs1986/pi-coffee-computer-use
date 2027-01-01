// In-memory application stand-in for model exercises only. This fixture
// cannot open SSH, launch a desktop or consume an existing binding.
import {EventEmitter} from 'node:events';
import {randomBytes} from 'node:crypto';
import {createInterface} from 'node:readline';
import {PassThrough} from 'node:stream';

export function isolatedEditor(release,platform) {
  const token=()=>randomBytes(6).toString('hex');
  const instance=token().padStart(64,'0');
  const windowId=token(), ref=token();
  let view, value='draft', writes=0, control=false, observed=false, readback=false, closed=false;
  const input= new PassThrough();
  const output=new PassThrough();
  const child=Object.assign(new EventEmitter(),{stdin:input,stdout:output});
  const no=reason=>({status:'refused',dispatch:'not_sent',reason});
  function request(name,args){
    if(name==='open')return {platform,assistantVersion:release.assistant,profile:release.profile,
      driverVersion:release.driver,buildId:release.buildId,instance,workerId:token(),
      executor:'cua',scheduler:{engine:'rust',version:release.assistant,protocol:1},
      capabilities:{input:{background:true,foreground:false}}};
    if(name==='inspect'){
      if(!['Sample Editor',windowId].includes(args.window))return no('window_not_found');
      control=args.requestControl===true;
      if(control&&(!observed||args.window!==windowId))return no('inspect_first');
      observed=true;
      view=control?token():undefined;
      if(!control && writes===1)readback=true;
      return {status:'observed',title:'Sample Editor',windowId,access:control?'control':'view',
        view,commands:[],controls:[{id:ref,role:'Edit',label:'Note',value,enabled:true,actions:control?['set']:[]}]};
    }
    if(name==='run'){
      const s=args.steps[0], operationId=args.operationId;
      if(!control || args.base!==view || s?.op!=='set'||s.ref!==ref||typeof s.value!=='string'||writes)
        return {...no('invalid_request'),operationId};
      writes++;control=false;value=s.value;
      return {operationId,route:'background',status:'verified',dispatch:'sent',effect:'value_readback'};
    }
    if(name==='close'){closed=true;return {confirmed:true}}
    throw Error('unexpected_request');
  }
  output.once('end',()=>child.emit('close',0));
  createInterface({input}).on('line',line=>{
    const {id,name,args}=JSON.parse(line);
    if(!id)return;
    output.write(JSON.stringify({id,result:request(name,args)})+'\n');
    if(name==='close')output.end();
  });
  return {channel:()=>child,proof:expected=>({kind:'simulation',platform,exact:expected===value,writes,readback,closed})};
}
