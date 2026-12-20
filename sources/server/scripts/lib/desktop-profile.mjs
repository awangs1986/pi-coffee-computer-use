// One A/B protocol per score sheet. Terra records stay in their original archive.
export const desktopEvaluation=Object.freeze({model:'gpt-6.3-astra',model_reasoning_effort:'low'});
export function matchesProfile(row,arm){
 return !!row&&row.model===desktopEvaluation.model&&row.effort===desktopEvaluation.model_reasoning_effort&&row.tier==='standard'&&
  row.source==='153'&&(arm==='A'?row.controller==='windows-local'&&row.targetCodex===true:
   arm==='B'&&row.controller==='host'&&row.targetCodex===false);
}
