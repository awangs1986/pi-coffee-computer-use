import type {Readable,Writable} from 'node:stream';
export interface Binding {
 scope:string; task:string; generation:string|number;
 target:{revision:string;domain?:string}; mode?:'view'|'background'|'control';
}
export interface Connection {
 stdin:Writable; stdout:Readable; on(event:string,handler:()=>void):unknown;
 once(event:string,handler:()=>void):unknown; kill?():unknown;
}
export interface Options {
 current:(binding:Binding)=>boolean|Promise<boolean>; signal:AbortSignal; root?:string;
 channel:(request:{context:Binding;signal:AbortSignal})=>Promise<Connection>;
}
export interface Reply {
 status:'ok'|'refused'|'error'|'stopped'|'needs_decision'|'effect_unknown';
 phase?:string; reason?:string; result:Record<string,unknown>;
 image?:{data:string;mimeType:string}
}
export interface Observation {window:string;offset?:number;query?:string;image?:boolean;
 region?:{x:number;y:number;width:number;height:number};requestControl?:boolean}
export interface Release {confirmed:boolean;displayReturned?:boolean;eventId?:string}
export interface Session {
 status():Promise<Reply>; inspect(args:Observation):Promise<Reply>;
 run(args:{base:string;steps:Record<string,unknown>[]},operationId:string):Promise<Reply>;
 close():Promise<Release>; receipt(id:string):Promise<Reply>;
 reconcile(id:string):Promise<unknown>; resumeReceipt(id:string):Promise<unknown>;
}
export const release:Readonly<{protocol:number;assistant:string;driver:string}>;
export function createComputerUse(options:Options):{
 describe():{release:typeof release;tools:{name:string;fields:string[];required:string[];effect:string}[]};
 open(binding:Binding):Promise<Session>;shutdown():Promise<Release[]>
};
