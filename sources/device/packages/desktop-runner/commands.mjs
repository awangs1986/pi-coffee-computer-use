const short=(s,n=128)=>typeof s==='string'&&s.length>0&&s.length<=n&&!s.includes('\0');
const exact=(step,keys)=>Object.keys(step).every(k=>k==='op'||keys.includes(k));
export const commands=['key','type','focus','menu','copy','paste','replace'];
export function validCommand(step){
 if(!step||typeof step!=='object')return false;
 if(step.op==='menu')return exact(step,['value'])&&['save','saveAs','closeTestDocument','openTestDocument'].includes(step.value);
 if(!short(step.ref))return false;
 if(step.op==='replace')return exact(step,['ref','value','match'])&&short(step.match)&&short(step.value,128);
 if(step.op==='copy')return exact(step,['ref','value'])&&short(step.value,128);
 if(step.op==='paste')return exact(step,['ref']);
 if(step.op==='focus')return exact(step,['ref']);
 if(step.op==='type')return exact(step,['ref','value'])&&short(step.value,512)&&!/[\x00-\x1f]/.test(step.value);
 return step.op==='key'&&exact(step,['ref','key'])&&['Ctrl+S','Tab','Enter','Ctrl+Enter'].includes(step.key);
}

// The Windows clipboard content never crosses the process boundary.
// Only one observed change can authorize a paste into a different window.
export class CopyState {
 #receipt;
 clear(){this.#receipt=undefined;}
 copied(source,before,after){
  this.clear();
  if(!Number.isInteger(after)||!before||after!==before+1)throw Error('clipboard_ambiguous');
  this.#receipt={source,after,until:performance.now()+30000};
 }
 consume(destination,sequence){
  const receipt=this.#receipt;
  this.clear();
  if(!receipt||sequence!==receipt.after||performance.now()>=receipt.until||destination===receipt.source)
   throw Error('clipboard_changed');
 }
}
