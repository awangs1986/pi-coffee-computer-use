/** Trusted Host input only. With neither expectation, the read proves a change at most. */
export interface TrustedFileSpec {
  readonly path:string;
  readonly sha256?:string;
  readonly expectedText?:string;
}
export type FileEvidence =
  | {state:'disk_verified'|'observed'|'changed';sha256:string;bytes:number;
      encoding?:'utf8'|'utf8-bom'|'utf16le-bom'|'utf16be-bom'}
  | {state:'missing'|'mismatch'|'unchanged'|'file_unavailable'|'receipt_unavailable'};
export type FileProbe = (request:{
  kind:'exec';environment:'windows';checkDesktop:true;command:string;
})=>Promise<{code:number;stdout:string}>;
export type FileWitness = {verify():Promise<FileEvidence>};
export declare function watchFile(spec:TrustedFileSpec,run:FileProbe):Promise<FileWitness>;
export declare function readBackFile(spec:TrustedFileSpec,run:FileProbe):Promise<FileEvidence>;
export declare function settleFile(
  result:Readonly<Record<string,unknown>>,
  prior:Readonly<Record<string,unknown>>|undefined,
  witness:FileWitness|undefined,
  confirm:(proof:{id:string;status:'SAVED';sha256:string})=>Promise<boolean>
):Promise<FileEvidence|undefined>;
