import {it,expect,vi} from 'vitest';

it('enforces diagnostic retention independently for each conversation and clears exactly one',async()=>{
 const {Diagnostics,trace}=await import('../packages/desktop-runner/diagnostics.js');
 const d=new Diagnostics();
 const entry=trace({purpose:'testing',revision:'test',windows:true,match:async()=>async()=>true},
  'one',performance.now(),{status:'refused',reason:'desktop_session_unknown'},false);
 d.record('first',entry);
 for(let i=0;i<512;i++)d.record('other',{...entry,turn:String(i)});
 expect(d.read('other')).toHaveLength(512);
 expect(d.read('other')[0].turn).toBe('0');
 d.record('other',{...entry,turn:'512'});
 expect(d.read('first')).toHaveLength(1);
 expect(d.read('other')).toHaveLength(512);
 expect(d.read('other')[0].turn).toBe('1');
 expect(d.read('other',true)).toEqual([]);
 expect(d.read('first')).toHaveLength(1);
});

it('expires each diagnostic at exactly 24 hours even between sweeps',async()=>{
 const {Diagnostics,trace}=await import('../packages/desktop-runner/diagnostics.js');
 const d=new Diagnostics();
 vi.useFakeTimers({toFake:['Date']});
 try{
  const now=Date.now();
  const target={purpose:'testing' as const,revision:'test',windows:true,match:async()=>async()=>true};
  const record=(turn:string)=>d.record('owner',trace(target,turn,performance.now(),{status:'observed'},true));
  record('first');
  vi.setSystemTime(now+1);
  record('second');
  vi.setSystemTime(now+86_399_999);
  expect(d.read('owner').map(r=>r.turn)).toEqual(['first','second']);
  vi.setSystemTime(now+86_400_000);
  expect(d.read('owner').map(r=>r.turn)).toEqual(['second']);
  vi.setSystemTime(now+86_400_001);
  expect(d.read('owner')).toEqual([]);
 }finally{vi.useRealTimers();}
});

it.each(['window_not_found','ambiguous_window'])('allows only scoped ID-based observation to disambiguate %s',async reason=>{
 const {trace,recovery}=await import('../packages/desktop-runner/diagnostics.js');
 const target={purpose:'testing' as const,revision:'test',windows:true,match:async()=>async()=>true};
 const row=trace(target,'sample',performance.now(),{status:'refused',reason,access:'view'},true);
 const next=recovery(row);
 expect(next).toContain('inspect');
 expect(next).toContain('window ID');
 expect(next).toContain('read-only');
 expect(next).toContain('authorized');
 expect(next).toContain('Do not request control');
 expect(row.availability.access).toBe('none');
});
