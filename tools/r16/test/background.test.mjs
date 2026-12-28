import test from 'node:test';
import assert from 'node:assert/strict';
import {createDesktop} from '../windows/desktop.mjs';
import {openScheduler} from '../windows/scheduler.mjs';

// The two Cua windows have identical captions and the same PID.
// Only the selected private element token can identify which field changed.
async function fixture(t,mode){
 const scheduler=await openScheduler({command:process.env.CU_SCHEDULER,mode});
 t.after(()=>scheduler.close());
 const windows=[1,2].map(window_id=>({pid:71,window_id,title:'Edit',app_name:'Editor'}));
 const app={foreground:2,events:[],values:['A','B'],sequence:0};
 const desktop=createDesktop({mode,scheduler,current:async()=>true,supports:()=>true,
  guard:async({window_id})=>({birth:'first',owner:0,layout:'stable',
   focused:window_id===app.foreground,foreground:app.foreground}),
  async schedule(step,command){
   const {command:name}=await scheduler.dispatch({operationId:'op-'+(++app.sequence),
    op:step.op,chord:!!command.args.keys,delivery:command.args.delivery_mode??'foreground'});
   app.onScheduled?.();
   return name;
  },
  async call(name,args){
   if(name==='list_windows')return {windows};
   if(name==='get_window_state'){
    const index=args.window_id-1;
    return {pid:71,window_id:args.window_id,elements:[{role:'Edit',is_password:false,
      element_token:'field-'+index,value:app.values[index],enabled:true}]};
   }
   app.events.push([name,args.delivery_mode]);
   if(app.error)return app.error;
   if(name==='set_value')app.values[Number(args.element_token.slice(6))]=args.value;
   if(name==='bring_to_front')app.foreground=args.window_id;
   return {committed:true};
  }
 });
 const {windows:choices}=await desktop.inspect({window:'Edit'});
 const window=choices[0].id;
 const view=await desktop.inspect({window});
 const control=()=>desktop.inspect({window,requestControl:true});
 const set=a=>desktop.run({base:a.view,steps:[{op:'set',ref:a.controls[0].id,value:'修订'}]});
 return {app,desktop,window,view,control,set};
}

test('ordinary activity in another window preserves a background edit, explicit takeover cancels even during scheduling',async t=>{
 const {app,desktop,control,set}=await fixture(t,'background');
 app.onScheduled=()=>{app.foreground=3};
 const a=await control();
 assert.equal(a.image,undefined);
 assert.deepEqual(a.controls[0].actions,['set']);
 assert.equal((await set(a)).effect,'value_readback');
 assert.deepEqual(app.values,['修订','B']);
 assert.equal(app.foreground,3);
 app.onScheduled=()=>desktop.invalidate();
 const revoked=await set(await control());
 assert.equal(revoked.dispatch,'not_sent');
 assert.equal(revoked.reason,'binding_changed');
 assert.deepEqual(app.events,[['set_value','background']]);
});
