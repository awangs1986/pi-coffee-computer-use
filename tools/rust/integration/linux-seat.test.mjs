import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import test from 'node:test';

const binary = process.env.CU_TEST_RUST_LINUX_DEVICE;
const run = (file, args) => execFileSync(file,args,{encoding:'utf8',timeout:5000});

test('the Rust seat probe identifies the same original login as the R13 seat service',
  {skip:!binary,timeout:15000},() => {
    const uid = process.getuid();
    const fields = ['Id','User','Class','Remote','Active','State','Seat','Type','Leader','TimestampMonotonic','LockedHint'];
    const all = run('/usr/bin/loginctl',['list-sessions','--no-legend','--no-pager']).trim().split('\n');
    const seats = all.map(line => line.trim().split(/\s+/))
      .filter(([,owner])=>Number(owner)===uid)
      .map(([id])=>Object.fromEntries(run('/usr/bin/loginctl',[
        'show-session',id,'--no-pager','--all',...fields.map(field=>'--property='+field)
      ]).trim().split('\n').map(line=>line.split('='))))
      .filter(row=>row.Class==='user' && ['wayland','x11'].includes(row.Type));
    assert.equal(seats.length,1);
    const [seat] = seats;
    assert.equal(seat.Active,'yes');
    assert.equal(seat.LockedHint,'yes');
    const boot = readFileSync('/proc/sys/kernel/random/boot_id','utf8').trim();
    const expected = createHash('sha256').update(JSON.stringify([
      boot,uid,seat.Id,seat.Seat,seat.Type,seat.Leader,seat.TimestampMonotonic
    ])).digest('hex');
    const before = JSON.parse(run(binary,['--seat-status']));
    assert.equal(before.state,'locked');
    assert.ok(before.instance===expected,'The pinned R13 identity tuple must keep the numeric UID');
  }
);
