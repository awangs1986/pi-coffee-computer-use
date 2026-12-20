import {createHash,randomUUID} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import type {ConsolePermit} from './dedicated.js';

type Phase='lost'|'enabling'|'opening'|'held'|'releasing'|'released';
type Entry={id:string;instance:string;phase:Phase;started:number;ownership:string};

// One private operator file per physical desktop. Keep spent permits and
// enforce a single unresolved job even across competing service processes.
export class ConsoleJournal {
 private readonly db:DatabaseSync;
 private readonly owner=randomUUID();
 private readonly key:string;
 constructor(file:string,p:ConsolePermit){
  this.key=createHash('sha256').update(JSON.stringify([p.scope,p.task,p.generation,p.identity,p.revision,p.expiresAt])).digest('hex');
  this.db=new DatabaseSync(file);
  this.db.exec(`CREATE TABLE IF NOT EXISTS leases (
    permit TEXT PRIMARY KEY,id TEXT UNIQUE,owner TEXT,instance TEXT,phase TEXT,started INTEGER,expires INTEGER,ownership TEXT);
    CREATE UNIQUE INDEX IF NOT EXISTS occupied ON leases((1)) WHERE phase!='released'`);
 }
 restore(){
  return this.db.prepare('UPDATE leases SET owner=? WHERE permit=? RETURNING id,instance,phase,started,ownership')
   .get(this.owner,this.key) as Entry|undefined;
 }
 claim(id:string,expires:number,phase:'enabling'|'opening'='opening'){
  if(phase==='opening'&&this.db.prepare("UPDATE leases SET phase='opening' WHERE id=? AND owner=? AND phase='enabling'")
   .run(id,this.owner).changes)return true;
  return this.db.prepare("INSERT OR IGNORE INTO leases VALUES (?,?,?,'',?,?,?,'')")
   .run(this.key,id,this.owner,phase,Date.now(),expires).changes===1;
 }
 fence(){
  this.db.prepare("UPDATE leases SET phase='lost' WHERE owner=? AND phase IN ('opening','held')").run(this.owner);
 }
 current(){
  return !!this.db.prepare('SELECT 1 FROM leases WHERE permit=? AND owner=?').get(this.key,this.owner);
 }
 set(phase:Phase,instance:string,ownership?:string){
  if(!this.db.prepare('UPDATE leases SET phase=?,instance=?,ownership=coalesce(?,ownership) WHERE permit=? AND owner=?')
    .run(phase,instance,ownership??null,this.key,this.owner).changes)throw Error('Console ownership changed');
 }
 close(){this.db.close();}
}
