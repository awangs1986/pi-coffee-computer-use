import {win32} from 'node:path';

// A deployment-side observer supplies the permit out of band. No tool argument
// can start this sequence, choose a file, or assert a close/open event.
export class TestDocument {
  #bound; #phase; #menu; #view;
  constructor(grant,current){this.grant=grant;this.current=current;}
  #permit(){
    const p=this.current();
    if(!p||p.grant!==this.grant||!p.owner||typeof p.path!=='string'||!win32.isAbsolute(p.path))return;
    if(this.#bound&&(this.#bound.owner!==p.owner||this.#bound.path!==p.path))return;
    return p;
  }
  observe(identity,result){
    this.#view=result.view;
    this.#menu=undefined;
    const p=this.#permit();
    if(!p||identity!==p.owner||!result.commands?.includes('menu'))return;
    if(!this.#bound&&p.phase==='saved'){
      this.#bound={owner:p.owner,path:p.path};
      this.#phase='saved';
    }
    if(this.#phase==='saved'&&p.phase==='saved')this.#menu='closeTestDocument';
    if(this.#phase==='closing'&&p.phase==='closed')this.#menu='openTestDocument';
    if(this.#menu)result.documentMenu=this.#menu;
  }
  allow(identity,base,steps,state){
    const step=steps[0];
    if(!this.#bound)return !steps.some(s=>s.op==='menu'&&s.value.endsWith('TestDocument'));
    const p=this.#permit();
    if(!p||base!==this.#view||steps.length!==1||state.truncated)return false;
    if(identity===p.owner&&this.#menu&&step.op==='menu'&&step.value===this.#menu){
      const close=this.#menu==='closeTestDocument';
      if(p.phase!==(close?'saved':'closed'))return false;
      this.#phase=close?'closing':'opening';
      this.#menu=undefined;
      return true;
    }
    if(p.phase!=='opening'||p.dialog!==identity||identity===p.owner)return false;
    const field=state.controls.filter(c=>c.id===p.filenameRef&&c.role==='edit');
    if(field.length!==1||field[0].valueTruncated)return false;
    if(this.#phase==='opening'&&step.op==='set'&&step.ref===p.filenameRef&&step.value===p.path){
      this.#phase='naming';
      return true;
    }
    if(this.#phase==='named'&&step.op==='invoke'&&step.ref===p.openRef&&field[0].value===p.path&&
       state.controls.some(c=>c.id===p.openRef&&c.role==='button')){
      this.#phase='submitted';
      return true;
    }
    return false;
  }
  finish(result){
    if(this.#phase==='naming'&&result.status==='verified'){
      this.#phase='named';
      this.#view=result.nextView;
    }
  }
}
