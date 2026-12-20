// Only opaque reason codes may cross the interactive-process boundary.
const states=new Set(['desktop_session_disconnected','desktop_session_locked','desktop_session_unknown','desktop_display_unavailable','desktop_input_unavailable']);
export function sessionReason(value){
  return states.has(value)?value:undefined;
}
