import type {DesktopBridge} from '../../../packages/desktop-runner/bridge.js';
import type {Workspaces} from '../workspaces.js';
import type {RunnerManager} from '../runners.js';

type Sources={workspaces:Workspaces;runners?:RunnerManager;sshme?:RunnerManager};

/** Select before native delivery. Text, window names and agent parameters
 * cannot replace the authenticated account's conversation preference. */
export function remoteGuidance(scope:string,sources:Sources,desktop?:DesktopBridge,options:{registry?:boolean}={}){
  return async(id:string,text:string,requestId?:string)=>{
    const task=await sources.workspaces.lookup(id);
    if(!task)return;
    const personal=await sources.sshme?.assistance(id,text,requestId,task.createdAt);
    const attached=(await desktop?.status(scope,id))?.purpose;
    const work=!personal&&task.workspaceKind==='project'&&attached!=='standalone';
    const registry=options.registry&&task.workspaceKind==='project'&&(!task.engine||task.engine==='pi'||task.engine==='codex');
    const target=personal?.target??(work?await sources.runners?.desktopTarget():undefined);
    const testing=work&&!registry?await sources.runners?.guidance():undefined;
    const guidance=personal?.text??testing?.text;
    const purpose=target?.purpose??(attached==='standalone'?attached:undefined);
    if(desktop?.enabled&&(target||attached!=='standalone'))desktop.select(scope,id,target);
    if(registry)return purpose?{revision:JSON.stringify([purpose,target?.revision])}:undefined;
    if(!purpose&&!guidance)return;
    const prefix=(task.engine??'pi')==='pi'?'coffee_desktop_':'coffee_desktop.';
    const instruction=!purpose||target&&'blocked' in target&&target.blocked?'':
      !desktop?.enabled?(personal?'Desktop Runner is disabled. Ask the operator to enable it for GUI tasks.':''):
      target&&!target.windows?'Desktop sharing requires the Windows assistant.':
      'For GUI on this '+purpose+' target use '+prefix+'inspect first. Windows pairs and starts its assistant on inspect. Select the intended app with window. Resolve ambiguity using the returned ids. Set requestControl for edits and wait for approval. If pairing fails report the target, phase and recovery once. Stop without switching computers, reinstalling or replaying uncertain input. SSH is for commands and files only.';
    return {revision:JSON.stringify([testing?.revision,purpose,target?.revision]),repeat:!!personal,
      text:[guidance,instruction].filter(Boolean).join('\n')};
  };
}
