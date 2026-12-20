import {request} from 'node:http';
import {expect} from 'vitest';

export function caller(socketPath:string){
 return (path:string,body:object)=>new Promise<{id:string;instance:string;state:string}>((resolve,reject)=>{
  const req=request({socketPath,path,method:'POST',agent:false,headers:{'content-type':'application/json'}},res=>{
   const bytes:Buffer[]=[];
   res.on('error',reject).on('data',chunk=>bytes.push(chunk)).on('end',()=>{
    try{
     const data=Buffer.concat(bytes);
     expect(res.statusCode).toBe(200);
     expect(data.length).toBeLessThanOrEqual(2048);
     resolve(JSON.parse(data.toString()));
    }catch(error){reject(error);}
   });
  });
  req.on('error',reject).end(JSON.stringify(body));
 });
}
