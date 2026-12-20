import {WindowTransport,type Options} from '../../../../packages/desktop-runner/transport.js';

/** Independent device channel and loopback endpoint. Legacy TLS is optional. No primary client,
 * process or connection is required. The Host supplies the common journal. */
export class HcuTransport extends WindowTransport {
 constructor(config:Options){super({...config,provider:'hcu'});}
}
