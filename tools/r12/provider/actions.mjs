// Pure planning advice, never a grant or an input plan. No native identifiers,
// captions, text, coordinates or app-specific shortcuts enter the result.
const hint=(route,reason,actions=[])=>({route,reason,actions,canReplay:false});
const text=s=>typeof s==='string'&&s.length>0;
const has=(items,value)=>Array.isArray(items)&&items.includes(value);

function pending(result){
  if(!result)return false;
  return ['effect_unknown','needs_decision','stopped','error'].includes(result.status)||
    ['partial','unknown'].includes(result.dispatch)||
    ['pending_receipt','receipt_unavailable','stop_unknown','effect_unknown','desktop_stopped'].includes(result.reason)||
    ['save_requested','dialog_action'].includes(result.progress)||
    (result.status==='delivered'&&!['region_changed','save_dialog','not_sent'].includes(result.progress));
}

export function actionHints(observation,mode,previous,detail){
  const o=observation??{};
  if([previous,previous?.result,o.lastOperation,o].some(pending))
    return hint('blocked','resolve_previous_outcome');
  if(o.reason==='modal_owner_unverified')return hint('blocked','modal_owner_unverified');
  if(o.reason==='ambiguous_window'){
    const ids=Array.isArray(o.windows)?o.windows.map(w=>w?.id):[];
    if(o.truncated||ids.length<2||ids.length!==o.windowCount||!ids.every(text)||new Set(ids).size!==ids.length)
      return hint('blocked','incomplete_window_choices');
    return hint('select','inspect_ids_read_only',['inspect']);
  }
  if(!['control','background'].includes(mode))return hint('observe','view_only',['inspect']);
  if(o.status!=='observed'||!text(o.windowId)||!text(o.view))return hint('observe','inspect_first',['inspect']);
  if(o.access==='view')return hint('control','inspect_selected_id_with_request_control',['inspect']);
  if(o.access!=='control')return hint('observe','control_unavailable',['inspect']);
  const controls=Array.isArray(o.controls)?o.controls:[];
  if(o.delta||o.truncated||o.nextOffset!==undefined||new Set(controls.map(c=>c?.id)).size!==controls.length)
    return hint('observe','inspect_complete_controls',['inspect']);
  const enabled=controls.filter(c=>c?.enabled===true&&text(c.id));
  const raw=previous?.result??previous;
  const prior=raw?.id&&raw.id===detail?.id&&raw.status==='refused'&&detail.status==='refused'&&
    (!raw.dispatch||raw.dispatch===detail.dispatch)?detail:raw;
  const fallback=prior?.status==='refused'&&
    ['not_actionable','desktop_background_unavailable','unsupported'].includes(prior.reason);
  if(fallback&&prior.dispatch!=='not_sent')return hint('blocked','resolve_previous_outcome');
  // A background-only grant permits one absolute numeric set by observed ref.
  const canSet=enabled.some(c=>has(c.actions,'set')&&!c.valueTruncated&&
    (mode==='control'||(typeof c.value==='string'&&/^(?:0|-?[1-9]\d{0,8})$/.test(c.value))));
  if(!fallback&&canSet){
    const plan=hint('background',mode==='background'?'single_integer_set_by_ref':'semantic_set_candidate',['set','check']);
    if(mode==='control'&&o.canSwitch===true&&o.focused===true&&has(o.commands,'keys'))plan.shortcutRoute='keys';
    return plan;
  }
  if([previous,previous?.result,o.lastOperation].some(r=>r?.progress==='save_dialog'||r?.effect==='dialog_requested'))
    return hint('observe','inspect_owned_dialog_controls',['inspect']);
  if(mode==='background')return hint('blocked','background_unavailable');
  const foreground=o.canSwitch===true&&o.capabilities?.display==='verified';
  if(foreground&&o.focused===false&&has(o.commands,'activate'))
    return hint('foreground','activate_then_reinspect',['activate']);
  const frame=o.visual;
  if(foreground&&o.focused===true&&text(o.frame)&&frame?.focused===true&&frame.clickable===true&&
    frame.canWatch===true&&frame.region&&!frame.unchanged&&Number.isFinite(frame.ageMs)&&
    frame.ageMs>=0&&frame.ageMs<15000)
    return hint('foreground','verify_changed_region',['click','waitChange']);
  return hint('observe','inspect_region',['inspect']);
}
