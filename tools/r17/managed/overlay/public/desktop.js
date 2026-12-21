export function initDesktop({context,onOpen,notify}){
  const el=id=>document.getElementById('desktop-'+id);
  const dialog=el('dialog'),select=el('devices'),access=el('access'),live=el('live');
  let lease=null,timer,expireCode,epoch=0,rows=[],active=null,busy=false,owner,route,intent,expires,approving;
  const target=purpose=>purpose==='testing'?'项目测试机':purpose==='sshme'?'我的电脑':'共享窗口';
  const same=ctx=>ctx&&ctx.id===context().id&&ctx.user===context().user&&ctx.epoch===context().epoch;
  const status=msg=>{el('status').textContent=msg;};
  const clearCode=()=>{clearTimeout(expireCode);el('code').hidden=true;el('code').textContent='';};
  async function send(action,body={}){
    const r=await fetch('/api/desktop',{method:'POST',headers:{'content-type':'application/json'},
      body:JSON.stringify({action,...body}),keepalive:action==='stop',signal:AbortSignal.timeout(action==='connect'?25000:9000)});
    const data=await r.json();
    if(!r.ok||data.enabled===false)throw Error(data.error||'Host 尚未启用桌面连接。');
    return data;
  }
  let destination,ownerKey,wasIdle,revision=0,switching=false;
  const displayFailure={
    reservation_blocked:'请核对专用作业登记、任务代次与预约占用',
    service_unreachable:'未连上受管显示服务，请求未送达，请核对本地服务',
    preflight_refused:'显示服务预检未通过，未发起连接，请核对原登录、外壳与探测文件',
    exit_not_confirmed:'独立关窗记录未获确认，未发起连接',
    result_unknown:'受管显示请求结果未知，请查原申请号，勿重复连接',
    assistant_unavailable:'已取得显示许可，但桌面助手组件不可用，请核对组件和归还回执'
  };
  const rdpFailure={
    desktop_rdp_disabled:'远程桌面未启用',
    desktop_rdp_denied:'远程桌面请求被拒绝',
    desktop_rdp_unavailable:'无法确认远程桌面可用'
  };
  const failure={
    desktop_profile_certificate:'证书不符，请核对登记',desktop_profile_identity:'身份不符，请核对当前配对',
    desktop_profile_endpoint:'服务地址已变，请核对登记',desktop_profile_revoked:'配对已撤销，请联系管理员',
    desktop_profile_missing:'缺少签发记录，请核对登记',desktop_profile_invalid:'配置已损坏，请保留原件并核对',
    desktop_profile_unreadable:'无法读取配置，请检查权限',desktop_probe_response:'探测响应异常，请检查远程环境',
    desktop_ssh_failed:'SSH 连接失败，请检查网络和登录',desktop_ssh_timeout:'SSH 超时，请检查连接',
    desktop_channel_unavailable:'SSH 桌面通道不可用',desktop_ssh_protocol:'桌面助手协议不兼容',
    desktop_ssh_closed:'SSH 桌面连接已关闭',desktop_hash_mismatch:'助手文件校验不通过',
    desktop_install_unconfirmed:'写入未确认，下次先核验原记录',desktop_busy:'桌面忙，请等待释放',
    desktop_offline:'桌面助手离线，请核对原设备',desktop_runtime_unavailable:'助手运行环境不可用，请核对已安装组件',
    desktop_start_failed:'助手启动失败，请核对当前设备',desktop_start_timeout:'助手启动未确认，请先核对原请求',
    desktop_launch_failed:'未能启动桌面助手，请核对当前设备',
    window_not_found:'未找到窗口，请核对窗口名称',ambiguous_window:'有多个同名窗口，请按窗口编号选择',
    window_unavailable:'窗口不可用，请重新观察',modal_owner_unverified:'无法确认对话框归属，请核对原窗口',
    desktop_match_failed:'无法核对同机登录，请重新确认',desktop_login_required:'未找到已登录的桌面，请在目标电脑登录后重新观察',
    desktop_session_locked:'桌面已锁定，请等待用户解锁后重新观察',desktop_session_disconnected:'桌面已断开，请恢复原会话后重新观察',
    desktop_profile_conflict:'当前桌面绑定冲突，请核对任务目标',
    desktop_rdp_unconfirmed:'远程桌面操作结果未知，请先核对原请求，勿重复操作',
    desktop_session_unknown:'无法核实登录会话，请先核对原会话',desktop_input_unavailable:'当前桌面不可交互',
    desktop_display_unavailable:'未检测到可用显示区域，请检查显示连接',
    desktop_shell_pending:'已登录，等待 Windows 桌面就绪',
    stop_unknown:'停止尚未确认，请勿重试',desktop_component_unavailable:'桌面组件未就绪',desktop_stopped:'已停止',target_changed:'连接已变，请重新确认 /sshme 或解除绑定',device_view_only:'设备仅允许查看',
    declined:'已取消授权',cancelled:'已取消授权',windows_required:'仅支持 Windows 桌面'
  };
  const phases={session:'Windows 会话',pairing:'配对',ssh:'连接',selection:'目标',authorization:'授权',launch:'启动',inspect:'观察'};
  const notices=new Map();
  const manual=new Set(['desktop_session_locked','desktop_session_unknown','desktop_login_required','desktop_session_disconnected','desktop_rdp_disabled',
    'desktop_rdp_denied','desktop_rdp_unavailable','desktop_rdp_unconfirmed']);
  function progressText(result){
    const labels={save_requested:'保存结果待核对，勿重复保存',waiting_reopen:'已核对落盘，等待重开验证',
      not_sent:'保存未发出，请重新观察',save_dialog:'正在核对保存对话框'};
    return Object.hasOwn(labels,result?.progress)?labels[result.progress]:
      result?.status==='effect_unknown'?'操作结果未知，请先核对，勿重复操作':'';
  }
  function showTarget(value,lastOperation){
    revision++;
    if(destination?.turn&&value?.turn&&destination.turn!==value.turn&&lease)drop();
    destination=value;
    el('route').hidden=!value;
    el('unbind').hidden=value?.purpose!=='sshme';
    el('unbind').disabled=switching||!context().idle;
    el('unbind').textContent=context().project?'切回测试机':'解除绑定';
    const label=value&&target(value.purpose)+' · '+value.target.alias;
    const access=value?.availability?.access??value?.access;
    const permission=access==='control'?'可操作':access==='view'?'仅查看':'未授权';
    const reason=value?.state==='stop_unknown'?'stop_unknown':value?.reason;
    const status=value?.availability;
    const snapshot=status?[
      {available:'SSH 正常',failed:'SSH 失败'}[status.ssh]||'SSH 未核验',
      {online:'助手在线',offline:'助手离线'}[status.assistant]||'助手未核验',
      status.connection==='disconnected'&&reason!=='desktop_session_disconnected'?'原会话已断开':
        status.connection==='active'?'会话已连接':value.phase==='session'?'':status.session==='active'?'桌面就绪':'桌面未核验',
      status.lock==='locked'&&reason==='desktop_session_locked'?'':
        {locked:'桌面已锁定',unlocked:'未锁定',unknown:'锁定状态未核验'}[status.lock],
      {matched:'登录身份已核对',vacant:'无人登录',unknown:'登录身份未核验'}[status.ownership],
      {available:'显示可用',unavailable:'无可用显示',unknown:'显示未核验'}[status.display],
      {observed:'窗口已读取',missing:'未找到窗口',ambiguous:'有多个窗口'}[status.window]||'窗口未核验',
      Number.isSafeInteger(value.observedAt)?'核验于 '+new Date(value.observedAt).toLocaleString():''
    ].filter(Boolean):[];
    const connection=snapshot.length?' · '+snapshot.join(' · '):'';
    const stage=reason===value?.reason&&status?.displayStage;
    const guidance=Object.hasOwn(displayFailure,stage)?displayFailure[stage]:Object.hasOwn(rdpFailure,reason)
      ?rdpFailure[reason]+(status?.connection==='disconnected'?'，请核对原会话，勿重新登录':'，请在目标电脑手动登录')
      :Object.hasOwn(failure,reason)?failure[reason]:'状态未确认，请核对当前目标';
    const ctx=context();
    if(!value||!reason&&status?.session==='active'){
      const stale=document.querySelector('#toast.desktop-notice');
      if(stale){stale.classList.add('hidden');stale.textContent='';}
    }
    if(ctx.opened&&ctx.id&&value?.target){
      const key=JSON.stringify([ctx.user,ctx.id,value.purpose,value.target.generation??value.target.alias]);
      const seen=notices.get(key);
      const notice=Object.hasOwn(displayFailure,stage)?stage:reason;
      if(value.phase==='session'&&manual.has(reason)&&!seen?.has(notice)){
        if(!seen&&notices.size>=128)notices.delete(notices.keys().next().value);
        notices.set(key,(seen??new Set()).add(notice));
        notify(label+' · '+guidance,7000,'desktop');
      }else if(!reason&&status?.session==='active')notices.delete(key);
    }
    const message=reason?' · '+(phases[value.phase]||'桌面')+' · '+guidance+
      (value.correlation?' · '+value.correlation.slice(0,8):''):'';
    const provider=value?.provider==='hcu'?' · Microsoft HCU':value?.provider==='desktop-runner'?' · Desktop Runner':'';
    const transport=value?.transport==='ssh'?' · SSH 直连':'';
    const progress=progressText(lastOperation);
    const text=value?label+provider+transport+connection+' · '+permission+message+(progress?' · '+progress:''):'';
    if(el('destination').textContent!==text)el('destination').textContent=text;
  }
  async function selection(ctx,action,extra={}){
    const response=await fetch('/api/sshme',{method:'POST',headers:{'content-type':'application/json'},
      body:JSON.stringify({action,conversationId:ctx.id,...extra}),signal:AbortSignal.timeout(9000)});
    const data=await response.json();
    if(!response.ok)throw Error(data.error||'无法确认当前目标');
    return data;
  }
  async function refreshTarget(){
    const ctx=context(),ticket=++revision;
    if(!ctx.id||!ctx.opened)return;
    try{
      const data=await selection(ctx,'target');
      if(ticket===revision&&same(ctx))showTarget(data.route,data.lastOperation);
    }catch{/* Older Hosts do not expose a selection. Never infer one from the device list. */}
  }
  el('unbind').onclick=async()=>{
    const ctx=context();
    if(switching||!ctx.id||!ctx.idle||destination?.purpose!=='sshme')return;
    switching=true;el('unbind').disabled=true;
    try{
      await selection(ctx,'unbind',{turn:destination.turn});
      if(same(ctx)){present(null);drop();showTarget(null);void refreshTarget();}
    }catch(error){if(same(ctx))notify(error.message);}
    finally{switching=false;el('unbind').disabled=!context().idle;}
  };
  function receipt(result){
    const output=el('receipt');
    output.hidden=!result;
    if(!result){output.textContent='';return;}
    const status={verified:'已验证',delivered:'已送达，等待核对',effect_unknown:'结果未知，请先核对窗口，勿重复操作',
      refused:'未执行',needs_decision:'部分步骤已执行，需核对',stopped:'已停止，请核对已执行的步骤'};
    output.textContent='上次桌面操作 · '+(progressText(result)||status[result.status]||'结果未知')+' · 已核对 '+(result.verifiedThrough||0)+' 步';
  }
  const selected=()=>rows.find(r=>r.id===select.value);
  function controls(){
    const row=selected();
    if(row?.maxAccess!=='control')access.value='view';
    access.options[1].disabled=row?.maxAccess!=='control';
    access.disabled=busy||!!active;
    const upgrade=!!route?.upgrade&&active?.id===route.upgrade&&row?.id===active.device&&row?.maxAccess==='control';
    select.disabled=busy||!!route?.upgrade;
    el('connect').textContent=route?.upgrade?'允许操作当前窗口':route?.requestId?
      (access.value==='control'?'允许操作并继续':'仅查看并继续'):'连接当前对话';
    el('forget').disabled=busy||!row;
    el('connect').disabled=busy||!row?.online||!context().id||
      (route?.upgrade?!upgrade:!!active||row.busy)||(!context().idle&&!route?.requestId)||
      (!!route?.requestId&&intent?.id!==route.requestId);
    el('stop').hidden=!active;
    el('refresh').disabled=busy;
    el('pair').disabled=busy;
  }
  function drop(){
    clearTimeout(timer);lease=null;active=null;live.hidden=true;live.disabled=false;
  }
  function stop(issued=lease){
    if(!issued||lease?.id===issued.id&&lease.stopping)return;
    if(issued.ctx.user!==context().user){if(lease?.id===issued.id)drop();return;}
    if(lease?.id===issued.id){
      clearTimeout(timer);
      lease.stopping=true;
      live.disabled=true;
      live.textContent='正在停止桌面…';
    }
    void send('stop',{grant:issued.id,conversationId:issued.ctx.id})
      .then(result=>{
        if(same(issued.ctx)&&!result.confirmed)notify('Host 已撤权，目标电脑未确认停止。可在目标机按 Ctrl+Alt+F9 停止。');
      })
      .catch(()=>same(issued.ctx)&&notify('停止回执未收到，授权将超时失效。可在目标机按 Ctrl+Alt+F9 停止。'))
      .finally(()=>{if(lease?.id===issued.id)drop();});
  }
  const connecting=new Set();
  let visibilityEpoch=0;
  async function connectTarget(ticket,confirmed=false){
    if(ticket.access==='control'&&!confirmed)return;
    if(connecting.has(ticket.id)||document.hidden||!same(ticket.ctx))return;
    const visibleAt=visibilityEpoch;
    connecting.add(ticket.id);
    try{
      const result=await send('connect',{conversationId:ticket.ctx.id,requestId:ticket.id,purpose:ticket.purpose,
        access:ticket.access,...(confirmed?{confirmed:true}:{}),
        ...(confirmed&&ticket.foreground===true?{foreground:true}:{}),device:ticket.auto.device,epoch:ticket.auto.epoch});
      if(visibleAt!==visibilityEpoch||!same(ticket.ctx)||document.hidden||intent&&intent.id!==ticket.id){
        stop({...result,ctx:ticket.ctx});return;
      }
      if(intent?.id===ticket.id)present(null);
      watch(result,ticket.ctx);
    }catch(error){
      if(intent?.id===ticket.id&&same(ticket.ctx)){
        notify(error.message);
        decline();
      }
    }finally{connecting.delete(ticket.id);}
  }
  function present(request,currentRoute){
    if(currentRoute!==undefined)showTarget(currentRoute);
    clearTimeout(expires);
    const previous=intent;
    intent=request&&request.until>Date.now()?{...request,ctx:context()}:null;
    // A request for a different machine is issued only after Host revocation.
    if(intent&&lease&&same(lease.ctx)&&lease.purpose!==intent.purpose)drop();
    el('request').hidden=!intent;
    if(previous&&dialog.open&&route?.requestId===previous.id&&intent?.id!==previous.id&&!busy)dialog.close();
    if(!intent)return;
    if(intent.auto&&['sshme','testing'].includes(intent.purpose)){
      const ticket=intent;
      const control=ticket.access==='control';
      el('request').hidden=!control;
      if(control){
        el('message').textContent=target(ticket.purpose)+(ticket.foreground===true?' · 本轮需要操作窗口，必要时会切换前台窗口。':' · 本轮需要操作窗口，请确认后继续。');
        el('review').textContent='允许本轮操作';
      }
      expires=setTimeout(()=>{if(intent===ticket)present(null);},Math.max(0,ticket.until-Date.now()));
      void connectTarget(ticket);
      return;
    }
    el('message').textContent=target(intent.purpose)+' · '+(intent.upgrade?'需要从查看改为操作':intent.access==='control'?'需要操作窗口，默认仅查看':'需要查看窗口')+'。确认后继续当前任务。';
    el('review').textContent=intent.upgrade?'查看授权':'选择窗口';
    const ticket=intent;
    expires=setTimeout(()=>{if(intent===ticket)present(null);},Math.max(0,intent.until-Date.now()));
  }
  function decline(){
    const item=intent;
    if(!item)return;
    present(null);
    if(item.ctx.user!==context().user)return;
    void send('decline',{conversationId:item.ctx.id,requestId:item.id}).catch(()=>notify('桌面请求已结束或连接中断，未授予权限。'));
  }
  el('review').onclick=()=>{
    if(!intent||!same(intent.ctx))return;
    if(intent.auto){void connectTarget(intent,true);return;}
    void open({purpose:intent.purpose,requestId:intent.id,upgrade:intent.upgrade});
  };
  el('decline').onclick=decline;
  function sync(){
    const ctx=context();
    const key=JSON.stringify([ctx.id,ctx.user,ctx.epoch,ctx.opened]);
    if(ownerKey!==key){
      ownerKey=key;receipt(null);showTarget(null);void refreshTarget();
    }else if(!wasIdle&&ctx.idle)void refreshTarget();
    wasIdle=ctx.idle;
    el('unbind').disabled=switching||!ctx.idle;
    if(intent&&!same(intent.ctx))decline();
    if(lease&&!same(lease.ctx))stop();
    if(dialog.open&&owner&&!same(owner))dialog.close();
  }
  function watch(receipt,ctx){
    drop();
    lease={...receipt,ready:false,ctx};
    active=receipt;
    live.textContent='正在准备桌面 · 停止';
    live.hidden=false;
    const current=lease;
    async function renew(){
      if(lease!==current||current.stopping)return;
      if(!same(ctx)||document.hidden){stop();return;}
      try{
        const response=await send('renew',{grant:current.id,conversationId:ctx.id});
        if(lease!==current||current.stopping)return;
        if(response.ready&&!current.ready){
          current.ready=true;
          live.textContent=target(current.purpose)+' · '+(current.access==='control'?'桌面操作':'桌面查看')+' · 停止';
          notify('已连接'+target(current.purpose)+'。');
        }
        timer=setTimeout(renew,current.ready?5000:1000);
      }catch{
        if(lease===current&&!current.stopping){
          stop();
          notify(current.ready?'桌面连接已失效，请重新连接。':'桌面工具未就绪，请确认设备在线后重新连接。');
        }
      }
    }
    timer=setTimeout(renew,receipt.ready?0:750);
  }
  async function request(action,body={},then){
    if(busy||!same(owner))return;
    const ticket=epoch,ctx=owner;
    if(action==='connect')approving=ticket;
    busy=true;controls();status('请稍候…');
    try{
      const result=await send(action,{conversationId:ctx.id,...body});
      if(ticket!==epoch||!same(ctx)||document.hidden){
        if(action==='connect')stop({...result,ctx});
        return;
      }
      then(result,ctx);
    }catch(error){if(ticket===epoch)status(error.message);}
    finally{if(ticket===approving)approving=undefined;if(ticket===epoch){busy=false;controls();}}
  }
  function refresh(){
    return request('list',{},data=>{
      rows=data.devices;receipt(data.lastOperation);
      if(lease&&!lease.stopping&&data.active?.id!==lease.id)drop();
      active=data.active;
      select.replaceChildren(...rows.map(row=>{
        const summary=[row.name,row.online?row.window:'离线',row.busy?'已占用':''].filter(Boolean).join(' · ');
        return new Option(summary,row.id);
      }));
      if(!rows.length)select.add(new Option('暂无已配对设备，Windows SSH 连接可自动配对',''));
      if(active){select.value=active.device;access.value=route?.upgrade?'control':active.access;}
      if(route?.upgrade){status('仅对已共享的同一窗口提升权限。确认后会重新读取窗口，再继续任务。');return;}
      status(active?(active.ready?'当前对话正在使用桌面。':'正在准备桌面工具。'):!rows.length?'请先配对电脑并分享窗口。':
        !owner.id||(!context().idle&&!route?.requestId)?'请选择空闲的对话。':'保持此页可见，切换对话将停止共享。');
    });
  }
  function open(options={}){
    receipt(null);route=options;
    el('purpose').textContent=route.purpose==='testing'?'关联测试机 · 将通过 SSH 核对目标':
      route.purpose==='sshme'?'关联我的电脑 · 将通过 SSH 核对目标':'独立窗口 · 未关联 SSH 目标';
    onOpen();epoch++;busy=false;owner=context();clearCode();
    rows=[];active=null;select.replaceChildren();access.value='view';
    if(!dialog.open)dialog.showModal();
    return refresh();
  }
  el('pair').onclick=()=>request('pair',{},ticket=>{
    clearCode();
    el('code').textContent='wss://'+ticket.bind+':'+ticket.port+'\n指纹：'+ticket.fingerprint+'\n配对码：'+ticket.code;
    el('code').hidden=false;
    expireCode=setTimeout(clearCode,Math.max(0,ticket.until-Date.now()));
    status('请在目标电脑的助手中输入以上信息，配对码 5 分钟有效。完成后刷新设备。');
  });
  el('connect').onclick=()=>request('connect',{requestId:route.requestId,purpose:route.purpose,runnerId:route.runnerId,device:select.value,access:access.value,epoch:selected()?.epoch},(receipt,ctx)=>{
    watch(receipt,ctx);dialog.close();
  });
  el('forget').onclick=()=>{
    const id=select.value;
    if(!confirm('解除配对后，该设备需要重新配对才能连接。继续吗？'))return;
    void request('forget',{device:id},()=>{if(lease?.device===id)drop();status('已解除配对。');}).then(refresh);
  };
  access.onchange=controls;
  select.onchange=()=>{access.value='view';controls();};
  el('refresh').onclick=refresh;
  el('stop').onclick=()=>{if(active)stop({...active,ctx:owner});dialog.close();};
  el('close').onclick=()=>dialog.close();
  el('btn').onclick=()=>open();
  live.onclick=()=>stop();
  dialog.addEventListener('close',()=>{epoch++;busy=false;owner=null;route=null;clearCode();});
  function leave(){
    visibilityEpoch++;
    // Invalidate even when the tab becomes visible before connect completes.
    // Keep the pairing screen available while the user switches to Windows.
    if(approving===epoch){epoch++;if(dialog.open)dialog.close();}
    decline();stop();
  }
  document.addEventListener('visibilitychange',()=>{if(document.hidden)leave();});
  document.addEventListener('visibilitychange',()=>{if(!document.hidden&&intent?.auto)void connectTarget(intent);});
  window.addEventListener('pagehide',leave);
  return {open,sync,present,refreshTarget};
}
