import {EventEmitter} from 'node:events';
import type {Readable,Writable} from 'node:stream';
export class SshWire extends EventEmitter {
  constructor(input:Readable,output:Writable,role:'host'|'device');
  readyState:number;
  reason?:string;
  upload(id:string,image:{mimeType:string;data:Buffer},signal:AbortSignal):Promise<void>;
  send(text:string):void;
  takeHello():Buffer|undefined;
  ping():void;
  retire(reason:string):Promise<void>;
  terminate():void;
}
export function packet(value:unknown):Buffer;
