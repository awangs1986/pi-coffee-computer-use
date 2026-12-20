import {describe,it,expect,vi} from 'vitest';
import {resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {assertSourceGroupLock,sourceGroupLockIdentity} from '../src/host/source-group-lock.js';

// Exercise the real identity reader/comparator with a simulated stat boundary.
// Nothing is opened for writing. The Linux suite separately uses real flock.
const sys=vi.hoisted(()=>({
 path:'',parent:'',dev:2049,parentDev:2049,ino:3028960,parentIno:3028914,
 namedDev:2049,namedIno:3028960,links:1,mode:0o600,closed:0
}));
vi.mock('node:fs',async importOriginal=>{
 const fs=await importOriginal<typeof import('node:fs')>();
 const stat=(file:boolean,named=false)=>({
  isDirectory:()=>!file,isFile:()=>file,isSymbolicLink:()=>false,uid:process.getuid?.(),
  mode:file?sys.mode:0o700,nlink:sys.links,
  dev:file?(named?sys.namedDev:sys.dev):sys.parentDev,
  ino:file?(named?sys.namedIno:sys.ino):sys.parentIno
 });
 return {...fs,
  realpathSync:(p:string)=>p===sys.parent?p:fs.realpathSync(p),
  lstatSync:(p:string)=>p===sys.parent?stat(false):p===sys.path?stat(true,true):fs.lstatSync(p),
  openSync:(p:string,flags:number,mode:number)=>p===sys.path?-777:fs.openSync(p,flags,mode),
  closeSync:(fd:number)=>{if(fd===-777)sys.closed++;else fs.closeSync(fd);},
  fstatSync:(fd:number)=>fd===-777?stat(true):fs.fstatSync(fd)
 };
});

describe('writer lock identity on reboot (synthetic stat values)',()=>{
 it.each(['both devices','file device','parent device','file inode','parent inode','fd and path differ','multiple links','unsafe mode'] as const)(
  'does not silently adopt a different identity for %s',fault=>{
   const parent=resolve(tmpdir(),'coffee-synthetic-lock');
   Object.assign(sys,{parent,path:resolve(parent,'writers.lock'),dev:2049,parentDev:2049,ino:3028960,
    parentIno:3028914,namedDev:2049,namedIno:3028960,links:1,mode:0o600,closed:0});
   const now=sourceGroupLockIdentity(sys.path);
   const stale={...now};
   expect(now).toMatchObject({dev:2049,parentDev:2049,ino:3028960,parentIno:3028914});
   if(fault==='both devices'||fault==='file device')stale.dev=2065;
   if(fault==='both devices'||fault==='parent device')stale.parentDev=2065;
   if(fault==='file inode')stale.ino++;
   if(fault==='parent inode')stale.parentIno++;
   if(fault==='fd and path differ')sys.namedIno++;
   if(fault==='multiple links')sys.links=2;
   if(fault==='unsafe mode')sys.mode=0o644;
   const snapshot=JSON.stringify(stale);
   expect(()=>assertSourceGroupLock(stale)).toThrow(/Source group lock (identity )?changed/);
   expect(JSON.stringify(stale)).toBe(snapshot);
   expect(sys.closed).toBe(2);
   sys.namedIno=sys.ino;sys.links=1;sys.mode=0o600;
   expect(()=>assertSourceGroupLock(now)).not.toThrow();
   expect(sys.closed).toBe(3);
  });
});
