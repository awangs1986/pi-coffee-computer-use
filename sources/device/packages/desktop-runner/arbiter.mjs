// The visible panel must own the Windows emergency hotkey before a provider
// starts. Inside that interactive session only one provider can hold input.
export class InputArbiter {
 #writer;
 #epoch=0;
 #stopped=false;
 acquire(stop){
  if(this.#writer||this.#stopped)return;
  const epoch=++this.#epoch;
  this.#writer={epoch,stop};
  return {
   valid:()=>!this.#stopped&&this.#writer?.epoch===epoch,
   release:()=>{if(this.#writer?.epoch===epoch)this.#writer=undefined;}
  };
 }
 stop(){
  this.#stopped=true;
  this.#writer?.stop();
 }
}
