// The signed/pinned executables must be staged by the trusted operator.
// No model-selectable path, automatic download, logon agent or global daemon.
import {join} from 'node:path';
import {OnDemand} from './on-demand.mjs';
import {openDriver} from './cua-transport.mjs';
import {createDesktop,windowsPreview} from './preview.mjs';

export function createPanelDesktop(root,options){
 const directory=join(root,'components','cua-driver-0.84.1-win-x64');
 return createDesktop(OnDemand,options,windowsPreview(directory,openDriver));
}
