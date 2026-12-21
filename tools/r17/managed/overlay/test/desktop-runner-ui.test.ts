// @vitest-environment jsdom
import {readFileSync} from 'node:fs';
import {it,expect,vi,afterEach} from 'vitest';
import {initDesktop} from '../public/desktop.js';
const node=(k:string)=>document.getElementById('desktop-'+k)!;
afterEach(()=>{vi.unstubAllGlobals();vi.useRealTimers();});
it('binds only the chosen Codex task, defaults to view, and stops on a task switch',async()=>{
 vi.useFakeTimers();
 document.documentElement.innerHTML=readFileSync('public/index.html','utf8');
 HTMLDialogElement.prototype.showModal=function(){this.setAttribute('open','');};
 HTMLDialogElement.prototype.close=function(){this.removeAttribute('open');this.dispatchEvent(new Event('close'));};
 let id='selected';
 const calls:any[]=[];
 vi.stubGlobal('fetch',vi.fn(async(path,init)=>{
  expect(path).toBe('/api/desktop');
  const body=JSON.parse(init.body);calls.push(body);
  return {ok:true,json:async()=>body.action==='list'?{enabled:true,devices:[{id:'PC',online:true,window:'<b>Window</b>',maxAccess:'control',name:'Test'}]}:
    body.action==='renew'?{ready:true}:{id:'lease',access:'view',device:'PC',ready:false}};
 }));
 const controller=initDesktop({context:()=>({id,user:'one',engine:'codex',idle:true}),onOpen:vi.fn(),notify:vi.fn()});
 await controller.open();
 expect(node('devices').querySelector('b')).toBeNull();
 expect((node('access') as HTMLSelectElement).value).toBe('view');
 node('connect').click();await vi.advanceTimersByTimeAsync(1);
 expect(calls.at(-1)).toMatchObject({action:'connect',access:'view',conversationId:'selected',device:'PC'});
 expect(node('live').textContent).toContain('正在准备');
 await vi.advanceTimersByTimeAsync(1100);
 expect(node('live').textContent).toContain('桌面查看');
 const renews=calls.filter(c=>c.action==='renew').length;
 id='other';controller.sync();await vi.advanceTimersByTimeAsync(6000);
 expect(calls.at(-1)).toMatchObject({action:'stop',conversationId:'selected',grant:'lease'});
 expect(calls.filter(c=>c.action==='renew')).toHaveLength(renews);
});
it('keeps stop pending until a receipt arrives and warns on loss of device acknowledgement',async()=>{
 vi.useFakeTimers();
 document.documentElement.innerHTML=readFileSync('public/index.html','utf8');
 HTMLDialogElement.prototype.showModal=function(){this.setAttribute('open','');};
 HTMLDialogElement.prototype.close=function(){this.removeAttribute('open');this.dispatchEvent(new Event('close'));};
 const notify=vi.fn();
 const stopping=Promise.withResolvers<unknown>();
 vi.stubGlobal('fetch',vi.fn(async(_path,init)=>{
  const {action}=JSON.parse(init.body);
  return {ok:true,json:async()=>action==='stop'?stopping.promise:action==='list'?{enabled:true,devices:[{id:'PC',online:true,maxAccess:'control',name:'Test'}]}:{id:'lease2',access:'view',device:'PC'}};
 }));
 const controller=initDesktop({context:()=>({id:'one',user:'me',engine:'codex',idle:true}),onOpen:vi.fn(),notify});
 await controller.open();
 node('connect').click();await vi.advanceTimersByTimeAsync(1);
 node('live').click();await vi.advanceTimersByTimeAsync(1);
 expect(node('live').hidden).toBe(false);
 expect(node('live').textContent).toContain('正在停止');
 stopping.resolve({ok:true,confirmed:false});
 await vi.advanceTimersByTimeAsync(1);
 expect(notify).toHaveBeenCalledWith(expect.stringContaining('Ctrl+Alt+F9'));
 expect(node('live').hidden).toBe(true);
});
it('keeps SSHME inline, expires the choice and never posts the previous account’s request under another login',async()=>{
 vi.useFakeTimers();
 document.documentElement.innerHTML=readFileSync('public/index.html','utf8');
 HTMLDialogElement.prototype.showModal=function(){this.setAttribute('open','');};
 HTMLDialogElement.prototype.close=function(){this.removeAttribute('open');this.dispatchEvent(new Event('close'));};
 const calls:any[]=[];
 let user='one';
 vi.stubGlobal('fetch',vi.fn(async(_path,init)=>{
  const body=JSON.parse(init.body);calls.push(body);
  return {ok:true,json:async()=>({enabled:true,devices:[{id:'PC',epoch:'e',online:true,maxAccess:'control',name:'Test'}]})};
 }));
 const controller=initDesktop({context:()=>({id:'selected',user,engine:'pi',idle:false}),onOpen:vi.fn(),notify:vi.fn()});
 controller.present({id:'initial',purpose:'sshme',until:Date.now()+60000,access:'view'});
 expect(node('message').textContent).toContain('我的电脑');
 expect(calls).toEqual([]);
 node('review').click();await vi.advanceTimersByTimeAsync(1);
 expect(node('dialog').hasAttribute('open')).toBe(true);
 await vi.advanceTimersByTimeAsync(60000);
 expect(node('dialog').hasAttribute('open')).toBe(false);
 expect(node('request').hidden).toBe(true);
 controller.present({id:'other',purpose:'sshme',until:Date.now()+60000,access:'view'});
 user='two';controller.sync();await vi.advanceTimersByTimeAsync(5);
 expect(node('request').hidden).toBe(true);
 expect(calls.map(c=>c.action)).toEqual(['list']);
});
it('asks explicitly before upgrading the original share, with a clear last-operation status',async()=>{
 vi.useFakeTimers();
 document.documentElement.innerHTML=readFileSync('public/index.html','utf8');
 HTMLDialogElement.prototype.showModal=function(){this.setAttribute('open','');};
 HTMLDialogElement.prototype.close=function(){this.removeAttribute('open');this.dispatchEvent(new Event('close'));};
 const calls:any[]=[];
 const request={id:'pending',purpose:'testing',access:'control',upgrade:'prev',until:Date.now()+60000};
 vi.stubGlobal('fetch',vi.fn(async(_path,init)=>{
  const body=JSON.parse(init.body);calls.push(body);
  return {ok:true,json:async()=>body.action==='list'?{enabled:true,devices:[{id:'PC',epoch:'e',online:true,busy:true,maxAccess:'control',name:'Test'}],
   active:{device:'PC',access:'view',id:'prev',ready:true},request,lastOperation:{status:'effect_unknown',verifiedThrough:2}}:
   {id:'lease',access:'control',device:'PC',ready:true}};
 }));
 const view=initDesktop({context:()=>({id:'work',user:'one',engine:'pi',idle:false}),onOpen:vi.fn(),notify:vi.fn()});
 view.present(request);
 node('review').click();await vi.advanceTimersByTimeAsync(1);
 expect(node('receipt').textContent).toContain('结果未知');
 expect(node('receipt').textContent).toContain('2');
 expect((node('devices') as HTMLSelectElement).disabled).toBe(true);
 expect(node('connect').textContent).toContain('允许操作');
 expect(calls.map(c=>c.action)).toEqual(['list']);
 node('connect').click();await vi.advanceTimersByTimeAsync(1);
 expect(calls[1]).toMatchObject({action:'connect',device:'PC',requestId:'pending',access:'control'});
});

it('does not resume a pending approval when the tab is hidden and restored before the HTTP response',async()=>{
 vi.useFakeTimers();
 document.documentElement.innerHTML=readFileSync('public/index.html','utf8');
 HTMLDialogElement.prototype.showModal=function(){this.setAttribute('open','');};
 HTMLDialogElement.prototype.close=function(){this.removeAttribute('open');this.dispatchEvent(new Event('close'));};
 const calls:any[]=[],approve=Promise.withResolvers<unknown>();
 vi.stubGlobal('fetch',vi.fn(async(_path,init)=>{
  const body=JSON.parse(init.body);calls.push(body);
  return {ok:true,json:async()=>body.action==='list'?{enabled:true,devices:[{id:'PC',epoch:'e',online:true,maxAccess:'control',name:'Test'}]}:
    body.action==='connect'?approve.promise:{ok:true,confirmed:true,ready:true}};
 }));
 const view=initDesktop({context:()=>({id:'a',user:'alice',engine:'codex',idle:false}),onOpen:vi.fn(),notify:vi.fn()});
 view.present({id:'choose',purpose:'testing',access:'view',until:Date.now()+60000});
 node('review').click();await vi.advanceTimersByTimeAsync(2);
 node('connect').click();await vi.advanceTimersByTimeAsync(2);
 const hidden=vi.spyOn(document,'hidden','get').mockReturnValue(true);
 try{
  document.dispatchEvent(new Event('visibilitychange'));
  hidden.mockReturnValue(false);
  document.dispatchEvent(new Event('visibilitychange'));
  approve.resolve({id:'late',device:'PC',ready:true,access:'view',purpose:'testing'});
  await vi.advanceTimersByTimeAsync(1200);
  expect(calls.some(c=>c.action==='renew'&&c.grant==='late')).toBe(false);
  expect(calls.filter(c=>c.action==='stop'&&c.grant==='late')).toHaveLength(1);
  expect(node('live').hidden).toBe(true);
  expect(node('dialog').hasAttribute('open')).toBe(false);
 }finally{hidden.mockRestore();}
});

it.each(['testing','sshme'])('connects a verified %s window only after the user approves control for this turn',async purpose=>{
 vi.useFakeTimers();
 document.documentElement.innerHTML=readFileSync('public/index.html','utf8');
 const calls:any[]=[];
 vi.stubGlobal('fetch',vi.fn(async(_path,init)=>{
  const body=JSON.parse(init.body);calls.push(body);
  return {ok:true,json:async()=>({id:'lease',device:'bound',purpose,access:'control',ready:true})};
 }));
 const controller=initDesktop({context:()=>({id:'task',user:'me',epoch:1}),onOpen:vi.fn(),notify:vi.fn()});
 const ticket={id:'request',purpose,access:'control',until:Date.now()+60000,auto:{device:'bound',epoch:'window'}};
 controller.present(ticket);controller.present(ticket);
 await vi.advanceTimersByTimeAsync(5);
 expect(calls).toHaveLength(0);
 expect(node('request').hidden).toBe(false);
 node('review').click();
 await vi.advanceTimersByTimeAsync(5);
 expect(calls.filter(c=>c.action==='connect')).toEqual([{action:'connect',conversationId:'task',requestId:'request',purpose,access:'control',confirmed:true,device:'bound',epoch:'window'}]);
 expect(node('dialog').hasAttribute('open')).toBe(false);
 expect(node('live').hidden).toBe(false);
});

it('shows one scoped target even before connection, clears it on switch and ignores a stale refresh',async()=>{
 vi.useFakeTimers();
 document.documentElement.innerHTML=readFileSync('public/index.html','utf8');
 const calls:any[]=[],pending=Promise.withResolvers<unknown>();
 vi.stubGlobal('fetch',vi.fn(async(_path,init)=>{
  const body=JSON.parse(init.body);calls.push(body);
  return {ok:true,json:async()=>body.action==='target'?pending.promise:{ok:true}};
 }));
 let id='a';
 const c=initDesktop({context:()=>({id,user:'one',engine:'pi',idle:true,opened:true,project:true}),onOpen:vi.fn(),notify:vi.fn()});
 c.sync();
 const route={purpose:'sshme',target:{alias:'abcdabcd'},phase:'pairing',reason:'desktop_profile_certificate',correlation:'ticket',turn:'now'};
 c.present(null,route);c.present(null,route);
 expect(node('destination').textContent).toContain('abcdabcd');
 expect(node('destination').textContent).toContain('证书');
 c.present(null,{...route,transport:'ssh',observedAt:Date.now(),access:'control',phase:'session',reason:'desktop_session_disconnected',
  availability:{ssh:'available',assistant:'online',session:'disconnected',window:'unknown',access:'none'}});
 expect(node('destination').textContent).toContain('桌面已断开');
 expect(node('destination').textContent).toContain('SSH 正常');
 expect(node('destination').textContent).toContain('SSH 直连');
 expect(node('destination').textContent).toContain('助手在线');
 expect(node('destination').textContent).toContain('窗口未核验');
 expect(node('destination').textContent).toContain('核验于');
 expect(node('destination').textContent).not.toContain('可操作');
 c.present(null,{...route,phase:'session',reason:'desktop_display_unavailable'});
 expect(node('destination').textContent).toContain('可用显示区域');
 c.present(null,{...route,phase:'session',reason:'desktop_rdp_unconfirmed'});
 expect(node('destination').textContent).toContain('勿重复操作');
 c.present(null,{...route,phase:'session',reason:'desktop_rdp_denied'});
 expect(node('destination').textContent).toContain('手动登录');
 c.present(null,{...route,phase:'session',reason:'desktop_shell_pending'});
 expect(node('destination').textContent).toContain('已登录');
 expect(node('unbind').textContent).toContain('切回测试机');
 node('unbind').click();
 await vi.advanceTimersByTimeAsync(1);
 expect(calls.filter(v=>v.action==='unbind')).toEqual([{action:'unbind',conversationId:'a',turn:'now'}]);
 id='b';c.sync();
 pending.resolve({});await vi.advanceTimersByTimeAsync(5);
 expect(node('destination').textContent).not.toContain('abcdabcd');
 expect(node('route').hidden).toBe(true);
});

it('offers a window switch only within the existing explicit per-turn control confirmation',async()=>{
 vi.useFakeTimers();
 document.documentElement.innerHTML=readFileSync('public/index.html','utf8');
 const calls:any[]=[];
 vi.stubGlobal('fetch',vi.fn(async(_path,init)=>{
  const body=JSON.parse(init.body);calls.push(body);
  return {ok:true,json:async()=>({id:'lease',device:'bound',purpose:'testing',access:'control',ready:true})};
 }));
 const controller=initDesktop({context:()=>({id:'task',user:'one'}),onOpen:vi.fn(),notify:vi.fn()});
 controller.present({id:'ticket',purpose:'testing',access:'control',foreground:true,
  until:Date.now()+60000,auto:{device:'bound',epoch:'desktop'}});
 expect(node('message').textContent).toContain('切换前台窗口');
 expect(calls).toHaveLength(0);
 node('review').click();await vi.advanceTimersByTimeAsync(2);
 expect(calls.map(c=>c.action)).toEqual(['connect','renew']);
 expect(calls[0]).toMatchObject({confirmed:true,foreground:true,requestId:'ticket'});
 expect(calls[1].foreground).toBeUndefined();
 await vi.advanceTimersByTimeAsync(4997);
 expect(calls).toHaveLength(2);
 await vi.advanceTimersByTimeAsync(1);
 expect(calls.map(c=>c.action)).toEqual(['connect','renew','renew']);
});

it('shows one recovery notice per task and target until the desktop is active again',()=>{
 document.documentElement.innerHTML=readFileSync('public/index.html','utf8');
 let id='one';
 const notify=vi.fn();
 const c=initDesktop({context:()=>({id,user:'u',opened:true}),notify,onOpen:vi.fn()});
 const problem={purpose:'testing',target:{alias:'12345678'},phase:'session',reason:'desktop_login_required'};
 c.present(null,problem);
 c.present(null,{...problem,correlation:'next-poll'});
 expect(notify).toHaveBeenCalledTimes(1);
 expect(notify.mock.calls[0][0]).toContain('登录');
 id='two';c.present(null,problem);
 id='one';c.present(null,problem);
 expect(notify).toHaveBeenCalledTimes(2);
 c.present(null,{...problem,phase:'inspect',reason:undefined,availability:{session:'active'}});
 c.present(null,problem);
 expect(notify).toHaveBeenCalledTimes(3);
 expect(node('dialog').hasAttribute('open')).toBe(false);
});

it('keeps lock, connection, display and ownership distinct and deduplicates until confirmed recovery',()=>{
 document.documentElement.innerHTML=readFileSync('public/index.html','utf8');
 let user='first';
 const notify=vi.fn();
 const c=initDesktop({context:()=>({id:'one',user,opened:true}),notify,onOpen:vi.fn()});
 const route={purpose:'testing',target:{alias:'abcdef00',generation:'abcdef123456'},phase:'session',
   correlation:'abcdef01-bcaf-40d1-a14e-a4959214efaa',reason:'desktop_session_locked',observedAt:Date.now(),
   availability:{connection:'disconnected',lock:'locked',ownership:'matched',display:'unknown',ssh:'available',access:'none'}};
 const prompt=document.getElementById('prompt') as HTMLTextAreaElement;
 prompt.value='draft';
 c.present(null,route);
 const text=node('destination').textContent;
 for(const s of ['项目测试机','abcdef00','Windows 会话','已断开','已锁定','登录身份已核对','显示未核验','核验于','abcdef01','等待用户'])
  expect(text).toContain(s);
 expect(text).not.toContain('可操作');
 c.present(null,{...route,correlation:'other'});
 expect(notify).toHaveBeenCalledTimes(1);
 c.present(null,{...route,reason:'desktop_session_unknown',availability:{...route.availability,lock:'unknown'}});
 expect(node('destination').textContent).toContain('锁定状态未核验');
 c.present(null,route);
 expect(notify).toHaveBeenCalledTimes(2);
 user='second';c.present(null,route);
 expect(notify).toHaveBeenCalledTimes(3);
 c.present(null,{...route,phase:'inspect',reason:undefined,availability:{session:'active'}});
 c.present(null,route);
 expect(notify).toHaveBeenCalledTimes(4);
 expect(prompt.value).toBe('draft');
 expect(node('dialog').hasAttribute('open')).toBe(false);
});

it('restores save progress inline without device requests and discards a late response after a task switch',async()=>{
 document.documentElement.innerHTML=readFileSync('public/index.html','utf8');
 let id='one';
 const route={purpose:'testing',target:{alias:'0123abcd'},phase:'inspect',reason:'window_not_found'};
 const current={route,lastOperation:{status:'effect_unknown',progress:'save_requested',title:'PRIVATE'}};
 const late=Promise.withResolvers<object>();
 const calls:string[]=[];
 vi.stubGlobal('fetch',vi.fn(async(path,init)=>{
  const body=JSON.parse(init.body);
  calls.push(path+'/'+body.action);
  return {ok:true,json:async()=>calls.length===2?late.promise:body.conversationId==='one'?current:{}};
 }));
 const panel=initDesktop({context:()=>({id,user:'owner',opened:true}),notify:vi.fn(),onOpen:vi.fn()});
 await panel.refreshTarget();
 expect(node('destination').textContent).toContain('保存结果待核对');
 expect(node('destination').textContent).toContain('勿重复保存');
 expect(node('destination').textContent).toContain('未找到窗口');
 expect(node('destination').textContent).not.toContain('PRIVATE');
 const pending=panel.refreshTarget();
 id='another';panel.sync();late.resolve(current);await pending;
 expect(node('destination').textContent).toBe('');
 expect(node('dialog').hasAttribute('open')).toBe(false);
 expect(calls).toEqual(Array(3).fill('/api/sshme/target'));
});

it('shows an unresolved stop alongside a locked session and never suggests a new login',()=>{
 document.documentElement.innerHTML=readFileSync('public/index.html','utf8');
 const panel=initDesktop({context:()=>({id:'one',user:'me',opened:true}),notify:vi.fn(),onOpen:vi.fn()});
 const route={purpose:'testing',target:{alias:'abcdef00'},phase:'session',
  state:'stop_unknown',reason:'desktop_session_locked',availability:{connection:'disconnected',lock:'locked',access:'none'}};
 panel.present(null,route);
 expect(node('destination').textContent).toContain('停止尚未确认');
 expect(node('destination').textContent).toContain('桌面已锁定');
 expect(node('destination').textContent).not.toContain('已停止');
 panel.present(null,{...route,state:undefined,reason:'desktop_rdp_disabled'});
 expect(node('destination').textContent).toContain('远程桌面未启用，请核对原会话，勿重新登录');
});

it('does not notify the next account about an earlier unconfirmed desktop stop',async()=>{
 vi.useFakeTimers();
 document.documentElement.innerHTML=readFileSync('public/index.html','utf8');
 HTMLDialogElement.prototype.showModal=function(){this.setAttribute('open','');};
 HTMLDialogElement.prototype.close=function(){this.removeAttribute('open');this.dispatchEvent(new Event('close'));};
 const notify=vi.fn(),stopping=Promise.withResolvers<unknown>();
 let user='first';
 vi.stubGlobal('fetch',vi.fn(async(_path,init)=>{
  const {action}=JSON.parse(init.body);
  return {ok:true,json:async()=>action==='stop'?stopping.promise:action==='list'?{enabled:true,devices:[{id:'PC',online:true,maxAccess:'control',name:'Test'}]}:{id:'lease',access:'view',device:'PC'}};
 }));
 const panel=initDesktop({context:()=>({id:'one',user,engine:'codex',idle:true}),onOpen:vi.fn(),notify});
 await panel.open();
 node('connect').click();await vi.advanceTimersByTimeAsync(1);
 node('live').click();await vi.advanceTimersByTimeAsync(1);
 user='second';panel.sync();
 notify.mockClear();
 stopping.resolve({ok:true,confirmed:false});
 await vi.advanceTimersByTimeAsync(1);
 expect(notify).not.toHaveBeenCalled();
});

it('keeps missing managed display IPC separate from a vacant Windows login and gives stop priority',()=>{
 document.documentElement.innerHTML=readFileSync('public/index.html','utf8');
 const notify=vi.fn();
 const panel=initDesktop({context:()=>({user:'local',id:'r17',project:true,idle:true,opened:true}),onOpen:vi.fn(),notify});
 const route={purpose:'testing',phase:'session',reason:'desktop_rdp_unavailable',
   target:{alias:'f17ea000'},availability:{displayStage:'service_unreachable',ssh:'unknown',session:'unknown'}};
 panel.present(null,route);panel.present(null,route);
 expect(node('destination').textContent).toContain('未连上受管显示服务');
 expect(node('destination').textContent).not.toMatch(/手动登录|SSH 正常/);
 expect(notify).toHaveBeenCalledTimes(1);
 panel.present(null,{...route,availability:{...route.availability,displayStage:'preflight_refused'}});
 expect(node('destination').textContent).toContain('预检未通过');
 expect(notify).toHaveBeenCalledTimes(2);
 panel.present(null,{...route,state:'stop_unknown'});
 expect(node('destination').textContent).toContain('停止尚未确认');
 expect(node('destination').textContent).not.toContain('未连上受管显示服务');
});
