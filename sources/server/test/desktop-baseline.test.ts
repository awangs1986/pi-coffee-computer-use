import {expect,it} from 'vitest';
import {qualifyNative} from '../scripts/lib/native-eligibility.mjs';

it('does not infer a native Windows win or loss from a Linux browser-only manifest',()=>{
 const inventory={model:'gpt-6.3-astra',tier:'standard',effort:'low',enabled:true,source:'153',controller:'windows-local',targetCodex:true,servers:['cua_repl'],surfaces:['browser']};
 expect(qualifyNative(inventory)).toMatchObject({status:'BLOCKED',reason:'browser_only'});
 expect(qualifyNative({...inventory,surfaces:['desktop'],servers:['coffee_tools','cua_repl']})).toMatchObject({status:'BLOCKED',reason:'mixed_providers'});
 expect(qualifyNative({...inventory,surfaces:['desktop']})).toMatchObject({status:'PENDING',reason:'requires_same_target_evidence'});
});
