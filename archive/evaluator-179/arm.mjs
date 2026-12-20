import {k,cal,log,shutdown,calibrate,stats,out} from './route.mjs';
import {writeFileSync} from 'node:fs';
let good=false;
try{
 if(cal){await calibrate();good=true}
 else {const mod=await import('./model.mjs');good=await mod.start();}
}catch(e){log('failure',{why:String(e.message??e).slice(0,195),frame:e.stack?.split('\n')[1]?.slice(0,180)})}
finally{
 const released=await shutdown(); if(!cal)await (await import("./model.mjs")).close();
 if(cal&&good&&released)writeFileSync('/state/results/calibrated.json',JSON.stringify({k,out,released,stats}));
 process.exitCode=good&&released?0:1;
}
