// Node host adapter. The Rust Provider owns operation state, deployment order,
// heartbeat timing and the decisions represented by each callback request.
import {spawn} from 'node:child_process';
import {createHash, randomBytes} from 'node:crypto';
import {once} from 'node:events';
import {readFile} from 'node:fs/promises';
import {createServer,isIPv6} from 'node:net';
import {tmpdir} from 'node:os';
import {isAbsolute, join} from 'node:path';

const fullPath=value=>typeof value==='string'&&isAbsolute(value)&&!/[\x00-\x1f"%]/.test(value);

function validDestination(path){
 return typeof path==='string'&&/^[a-z]:\\(?:[\p{L}\p{N}_ .-]+\\)*ComputerUse\\windows\\[a-f0-9]{32}\.zip$/iu.test(path)&&
  !path.split('\\').some(name=>/[. ]$/.test(name));
}

// Bind once inside the trusted Host. No address, auth material or command
// arguments come from an Agent. Hosts with their own SSH adapter can instead
// supply transfer.scp directly and reuse that adapter's connection policy.
export function openSshScp({host,username,knownHosts,identityFile,controlPath,port=22}){
 if(typeof host!=='string'||!(/^[a-z0-9][a-z0-9.-]*$/i.test(host)||isIPv6(host))||
    typeof username!=='string'||!/^\w[\w.-]*$/.test(username)||
    !Number.isInteger(port)||port<1||port>65535||!fullPath(knownHosts)||
    controlPath!==undefined&&!fullPath(controlPath)||
    identityFile!==undefined&&!fullPath(identityFile))throw Error('invalid_scp_binding');
 const peer=username+'@'+(isIPv6(host)?'['+host+']':host);
 const flags=['-B','-q','-F','none','-P',String(port),'-o','StrictHostKeyChecking=yes',
  '-o','UpdateHostKeys=no','-o','GlobalKnownHostsFile=none',
  '-o','UserKnownHostsFile="'+(process.platform==='win32'?knownHosts.replaceAll('\\','/'):knownHosts)+'"'];
 if(identityFile)flags.push('-o','IdentitiesOnly=yes','-i',identityFile);
 if(controlPath)flags.push('-o','ControlPath="'+controlPath+'"');
 return async({source,destination,signal})=>{
  signal?.throwIfAborted();
  if(!fullPath(source)||!validDestination(destination))throw Error('invalid_scp_path');
  const remote=peer+':/'+destination.replaceAll('\\','/');
  await new Promise((resolve,reject)=>{
   const child=spawn('scp',[...flags,'--',source,remote],{signal,timeout:180000,windowsHide:true,stdio:'ignore'});
   child.once('error',()=>reject(Error('scp_failed')));
   child.once('close',code=>code===0?resolve():reject(Error('scp_failed')));
  });
 };
}

const requestLimit = 2 * 1024 * 1024;
const responseLimit = 48 * 1024 * 1024;
const cliBindings = new WeakMap();

// Host capabilities can ignore cancellation. Stop waiting without treating it
// as a negative delivery acknowledgement. Late resource handles stay local.
async function untilAborted(signal, action) {
  signal.throwIfAborted();
  let cancel;
  const interrupted = new Promise((_,reject) => {
    cancel = () => reject(Error('host_callback_unconfirmed'));
    signal.addEventListener('abort',cancel,{once:true});
  });
  try { return await Promise.race([interrupted,action()]); }
  finally { signal.removeEventListener('abort',cancel); }
}

class FramedProcess {
  #pending;
  #dead = false;
  #callback;
  #answering;
  #inFlight = 0;
  #stateBeforeClose;

  constructor(child, callback) {
    this.child = child;
    this.#callback = callback;
    this.exited = new Promise(resolve => {
      child.once('close', code => {this.#fail(); resolve(code);});
      child.on('error', () => {this.#fail(); resolve(undefined);});
    });
    child.stdin.on('error', () => this.#fail());
    child.stdout.on('error', () => this.#fail());
    void this.#read();
  }

  get neverStarted() {
    return this.#stateBeforeClose === 'never_started';
  }

  #fail() {
    if (this.#dead) return;
    this.#dead = true;
    this.#answering?.abort();
    this.#pending?.reject(Error('transport_closed'));
    this.#pending = undefined;
    this.child.stdin.destroy();
  }

  async #answer({id,method,args}, attempt) {
    this.#inFlight++;
    try {
      let answer;
      try { answer = {id,result:await this.#callback(method,args,attempt.signal)}; }
      catch { answer = {id,error:'host_callback_failed'}; }
      if (attempt.signal.aborted) return;
      this.#answering = undefined;
      await this.send({answer},responseLimit);
    } finally { this.#inFlight--; }
  }

  async #read() {
    let chunks = [], used = 0;
    const decoder = new TextDecoder('utf-8', {fatal:true});
    try {
      for await (const chunk of this.child.stdout) {
        for (let start = 0; start < chunk.length;) {
          const newline = chunk.indexOf(10, start);
          const end = newline < 0 ? chunk.length : newline;
          used += end - start;
          if (used > responseLimit) throw Error('frame_too_large');
          chunks.push(chunk.subarray(start, end));
          if (newline < 0) break;
          const message = JSON.parse(decoder.decode(Buffer.concat(chunks, used)));
          chunks = [];
          used = 0;
          start = newline + 1;
          // Broker::host waits for one callback at a time. Its next frame
          // supersedes a timed-out call, even if that call never responds.
          this.#answering?.abort();
          if (message.callback && this.#callback) {
            if (this.#inFlight >= 8) throw Error('host_callback_overflow');
            this.#answering = new AbortController();
            void this.#answer(message.callback,this.#answering).catch(() => this.#fail());
          } else {
            const pending = this.#pending;
            if (!pending || message.id !== pending.id || ('result' in message) === ('error' in message))
              throw Error('unexpected_reply');
            if (pending.name === 'open' && message.workerStarted === false &&
                /^desktop_[a-z_]{1,55}$/.test(message.error))
              this.#stateBeforeClose = 'never_started';
            this.#pending = undefined;
            pending.resolve(message);
          }
        }
      }
    } catch {}
    this.#fail();
  }

  send(message, limit = requestLimit) {
    if (this.#dead) return Promise.reject(Error('transport_closed'));
    const line = JSON.stringify(message);
    if (Buffer.byteLength(line) > limit) return Promise.reject(Error('request_too_large'));
    return new Promise((resolve,reject) => {
      this.child.stdin.write(line + '\n', error => error ? reject(error) : resolve());
    });
  }

  request(message, deadlineMs) {
    if (this.#dead || this.#pending) return Promise.reject(Error('transport_closed_or_busy'));
    const timer = deadlineMs ? setTimeout(() => this.#fail(),deadlineMs) : undefined;
    timer?.unref();
    const response = new Promise((resolve,reject) => {
      this.#pending = {id:message.id,name:message.name,resolve,reject};
    });
    this.send(message).catch(() => this.#fail());
    return timer ? response.finally(() => clearTimeout(timer)) : response;
  }

  async close() {
    this.child.stdin.end();
    // No success is inferred from dropping local descriptors or killing SSH.
    const timer = setTimeout(() => this.child.kill?.(), 5000);
    timer.unref();
    try {
      const expired = new Promise(resolve => {
        const finish = setTimeout(resolve, 6000);
        finish.unref();
        void this.exited.then(() => clearTimeout(finish));
      });
      return await Promise.race([this.exited, expired]);
    } finally {
      clearTimeout(timer);
    }
  }
}

function response(port, id, name, args = {}) {
  // Allow the longest startup callback (300s) plus a control interval.
  return port.request({id, name, args},name === 'retire' ? 120000 : 330000).then(message => {
    if ('error' in message) throw Error(message.error);
    return message.result;
  });
}

// Only the trusted Host supplies the authenticated Windows route. FreeRDP
// credentials go to the paired native supervisor through its private pipe.
export function freeRdpConnector(binary, {host,user,domain,fingerprint,runtimeRoot,password}) {
  if (!isAbsolute(binary) || typeof password !== 'function') throw Error('display_unavailable');
  return async (client,signal) => {
    signal.throwIfAborted();
    const secret = await password(signal);
    signal.throwIfAborted();
    const child = spawn(binary,['--rdp-stdio'],{stdio:['pipe','pipe','ignore']});
    const port = new FramedProcess(child);
    let closing;
    const close = () => closing ??= port.close().then(code => {
      if (code !== 0) throw Error('display_return_unconfirmed');
    });
    const abort = () => { void close().catch(() => {}); };
    signal.addEventListener('abort',abort,{once:true});
    try {
      const ready = await response(port,1,'open',{host,user,domain,fingerprint,runtimeRoot,client,password:secret});
      if (ready !== true || signal.aborted) throw Error('display_unavailable');
      return {active:() => !closing && child.exitCode === null && child.signalCode === null,close};
    } catch (error) {
      await close().catch(() => {});
      throw error;
    } finally {
      signal.removeEventListener('abort',abort);
    }
  };
}

export function createReports(binary,root) {
  if (!isAbsolute(binary) || !isAbsolute(root)) throw Error('report_unavailable');
  async function use(name,{scope,task},args) {
    const child = spawn(binary,['--report-stdio',root],{stdio:['pipe','pipe','ignore']});
    const port = new FramedProcess(child);
    try {return await response(port,1,name,{scope,task,args}) ?? undefined;}
    finally {await port.close();}
  }
  return {
    record:(owner,{name,operationId},reply) => use('record',owner,{name,operationId,reply}),
    list:(owner,filter = {}) => use('list',owner,filter),
    report:(owner,args) => use('report',owner,args),
  };
}

function connected(options, input, onClose) {
  const {scope, task, generation, target} = input;
  const context = Object.freeze({
    scope, task, generation, mode:input.mode ?? 'view',
    target:Object.freeze({domain:target?.domain ?? 'default', revision:target?.revision})
  });
  const abort = new AbortController();
  let deviceAbort = new AbortController();
  const signal = AbortSignal.any([options.signal, abort.signal]);
  let revoked = false;
  const current = async live => {
    if (revoked || live.aborted) return false;
    const allowed = await options.current(context);
    if (revoked || live.aborted) return false;
    // A transient callback error can be probed again. An explicit denial
    // ends this binding, including any device-side authority it holds.
    if (allowed === false) {
      revoked = true;
      warnAbort();
    }
    return allowed === true;
  };
  const display = options.extensions?.display;
  let displayLease, displayClosing, returnSignal, displayStarted = false;
  let device, sequence = 0, stopping, launched = false;
  let commandOnce, commandStopped = false;
  async function release({workerAcknowledged = false} = {}) {
    if (commandOnce) return {confirmed:!launched || commandStopped && workerAcknowledged};
    const ok = device ? await device.close() === 0 : !launched;
    deviceAbort.abort();
    const confirmed = ok && (workerAcknowledged || device?.neverStarted === true || !launched);
    return {confirmed};
  }
  function closeDisplay() {
    return displayClosing ??= (async () => {
      if (!displayLease) return false;
      returnSignal = AbortSignal.timeout(12000);
      await untilAborted(returnSignal,() => displayLease.close());
      return true;
    })();
  }
  async function callback(method, args, attempt) {
    if (method === 'device.release') return release(args);
    if (method === 'device.request' && args.name === 'close' && device)
      return device.request(args,25000);
    if (method === 'display.close') return closeDisplay();
    if (method === 'display.probe' && args.returning && displayLease && returnSignal)
      return display.probe({context,signal:returnSignal,command:args.command});
    const closingCommand = method === 'device.command' && args.request?.name === 'close' && commandOnce && args.command === commandOnce;
    if (closingCommand) return invoke(method,args,attempt,true);
    // Count an uncooperative, superseded callback until it returns or the
    // session ends. Its own signal already prevents any further dispatch.
    const live = AbortSignal.any([signal,attempt]);
    return untilAborted(signal,() => invoke(method,args,live,false));
  }
  async function invoke(method,args,signal,closingCommand) {
    const request = {context,signal};
    if (method === 'current') return current(signal);
    if (!closingCommand && !await current(signal)) throw Error('binding_changed');
    signal.throwIfAborted();
    switch (method) {
      case 'document.target': {
        const resolve = options.extensions?.saveTarget;
        if (context.mode === 'view' || typeof resolve !== 'function') return null;
        const spec = await resolve(context,args.operationId);
        if (!await current(signal)) throw Error('binding_changed');
        if (spec == null) return null;
        const {path,sha256,expectedText} = spec;
        return {path,sha256,expectedText};
      }
      case 'device.connect': {
        if (deviceAbort.signal.aborted) {
          deviceAbort = new AbortController();
          device = undefined;
          commandOnce = undefined;
          commandStopped = false;
          launched = false;
        }
        if (args.command && (!options.launch || args.commandOnly) && args.commandOnce && options.executeCommand) {
          commandOnce = args.commandOnce;
          return {dispatch:'not_sent',reason:'rpc_unavailable'};
        }
        launched = true;
        const connection = {...request,signal:deviceAbort.signal};
        let child;
        try {
          child = args.command ? await options.launch(args.command, connection) : await options.channel(connection);
        } catch (error) {
          signal.throwIfAborted();
          if (error?.message === 'rpc_unavailable' && args.commandOnce && options.executeCommand) {
            commandOnce = args.commandOnce;
            launched = false;
            return {dispatch:'not_sent',reason:'rpc_unavailable'};
          }
          throw error;
        }
        const candidate = new FramedProcess(child);
        try {
          if (!await untilAborted(signal,() => current(signal)) || signal.aborted) throw Error('binding_changed');
          device = candidate;
          return true;
        } catch (error) {
          await candidate.close();
          throw error;
        }
      }
      case 'device.request':
        return device.request(args,args.name==='open' ? 85000 : args.name==='inspect' ? 50000 : 25000);
      case 'device.command': {
        if (!commandOnce || commandOnce !== args.command || commandStopped)
          throw Error('command_session_unavailable');
        const input = Buffer.from(JSON.stringify(args.request)+'\n');
        if (input.length > requestLimit) throw Error('request_too_large');
        launched = true;
        const limit = args.request.name === 'open' ? 85000 : args.request.name === 'inspect' ? 50000 : 25000;
        const result = await options.executeCommand(commandOnce,input,{
          ...request,signal:closingCommand ? AbortSignal.timeout(limit) : AbortSignal.any([signal,AbortSignal.timeout(limit)])
        });
        signal.throwIfAborted();
        if (result.code !== 0 || typeof result.stdout !== 'string' || Buffer.byteLength(result.stdout) > responseLimit - 1024)
          throw Error('command_reply_unconfirmed');
        const reply = JSON.parse(result.stdout);
        if (reply?.id !== args.request.id || Object.hasOwn(reply,'result') === Object.hasOwn(reply,'error'))
          throw Error('command_reply_mismatch');
        if (args.request.name === 'close' && reply.result?.confirmed === true ||
            args.request.name === 'open' && reply.workerStarted === false && /^desktop_[a-z_]{1,55}$/.test(reply.error))
          commandStopped = true;
        return reply;
      }
      case 'device.ping':
        await device.send({name:'ping'});
        return true;
      case 'display.probe':
        return display.probe({...request,command:args.command});
      case 'display.rdpProbe':
        return display.rdp.probe(request);
      case 'display.rdpEnable':
        await display.rdp.enable(request);
        return true;
      case 'display.start': {
        displayStarted = true;
        displayLease = displayClosing = returnSignal = undefined;
        const live = AbortSignal.any([signal,AbortSignal.timeout(30000)]);
        const lease = await display.start({...request,client:args.client,newLogin:args.newLogin,signal:live});
        if (live.aborted) {
          await lease.close();
          throw Error('display_return_unconfirmed');
        }
        displayLease = lease;
        return true;
      }
      case 'display.active':
        return displayLease?.active() === true;
      case 'ssh.execute':
        return options.execute(args.command, args.input ? Buffer.from(args.input, 'base64') : undefined, request);
      case 'ssh.executeBatch': {
        if (!Array.isArray(args.jobs) || !args.jobs.length || args.jobs.length > 4)
          throw Error('invalid_ssh_batch');
        const results = await Promise.allSettled(args.jobs.map(async ({command, input}) => {
          if (!await current(signal) || signal.aborted) throw Error('binding_changed');
          return options.execute(command,Buffer.from(input,'base64'),request);
        }));
        if (results.some(row => row.status !== 'fulfilled')) throw Error('ssh_batch_unconfirmed');
        return results.map(row => row.value);
      }
      case 'transfer.localSend':
      case 'transfer.scp': {
        const send = method === 'transfer.localSend' ? options.transfer?.localSend : options.transfer?.scp;
        if (method === 'transfer.localSend' && options.boundLocalSend) {
          return options.boundLocalSend.send({
            operationId:args.operationId, local:args.source,
            remote:args.destination.replaceAll('\\','/'), bytes:args.size,
            sha256:args.sha256, signal
          });
        }
        if (!send) return {operationId:args.operationId,state:'unavailable'};
        const result = await send({...request,...args});
        // Existing SCP adapters may acknowledge success by returning void.
        // Only the Provider's remote hash proves a staged file is complete.
        return result ?? {operationId:args.operationId,state:'unknown'};
      }
      case 'transfer.stream': {
        if (!Number.isSafeInteger(args.size) || args.size < 1 || args.size > 256 * 1024 * 1024)
          throw Error('invalid_stream_size');
        const payload = await readFile(args.source, {signal});
        if (payload.length !== args.size || createHash('sha256').update(payload).digest('hex') !== args.sha256)
          return {operationId:args.operationId,state:'not_sent'};
        if (!await current(signal) || signal.aborted) throw Error('binding_changed');
        const deadline = AbortSignal.any([signal, AbortSignal.timeout(180000)]);
        // An SSH exception can follow a partial write. Leave dispatch
        // unresolved for the Provider's original-stage and receipt checks.
        await options.execute(args.command,payload,{...request,signal:deadline});
        return {operationId:args.operationId,state:'unknown'};
      }
      case 'transfer.status':
        if (args.method === 'localSend' && options.boundLocalSend)
          return options.boundLocalSend.status(args.operationId);
        return await options.transfer?.status?.(args, request) ?? {operationId:args.operationId,state:'unknown'};
      default:
        throw Error('unsupported_callback');
    }
  }
  const child = spawn(options.binary, ['--stdio', options.root], {stdio:['pipe','pipe','ignore'], windowsHide:true});
  const provider = new FramedProcess(child, callback);
  let activeRequest;
  const dispatch = (name,args) => response(provider,++sequence,name,args);
  function send(name,args) {
    if (stopping || activeRequest) return Promise.reject(Error('provider_closed_or_busy'));
    const pending = dispatch(name,args);
    activeRequest = pending;
    const clear = () => { activeRequest = undefined; };
    void pending.then(clear,clear);
    return pending;
  }
  async function notify(action) {
    const timer = new AbortController();
    const timeout = setTimeout(() => timer.abort(),30000);
    const live = AbortSignal.any([signal,timer.signal]);
    try {
      await untilAborted(live,async () => {
        if (!await current(live) || live.aborted) throw Error('binding_changed');
        return action();
      });
    } finally { clearTimeout(timeout); }
  }
  async function notifyEvent(result) {
    const event = result._event;
    delete result._event;
    if (event && typeof options.extensions?.onEvent === 'function') {
      try {
        await notify(() => options.extensions.onEvent(context,event));
      } catch {
        if (!result.status && !Object.hasOwn(result,'confirmed')) result.notificationFailed = true;
      }
    }
  }
  async function notifyReminder(summary,stage) {
    if (summary?.reminder && typeof options.extensions?.onReminder === 'function') {
      try {
        await notify(() => options.extensions.onReminder(context,structuredClone(summary),stage));
      } catch { summary.notificationFailed = true; }
    }
  }
  async function withEvent(name,args) {
    const result = await send(name,args);
    await notifyEvent(result);
    const summary = result._resources;
    delete result._resources;
    if (summary) {
      await notifyReminder(summary,'pressure');
      if (typeof options.extensions?.onReminder === 'function' && !summary.notificationFailed)
        delete result.result.reminder;
    }
    return result;
  }
  const warnAbort = () => {
    void provider.send({cancel:true}).catch(() => {});
    void device?.send({name:'cancel'}).catch(() => {});
  };
  signal.addEventListener('abort', warnAbort, {once:true});
  // Package staging and earlier writes can be pending even before the
  // first device connection. Require a durable check on an unclean exit.
  const exitReason = () => launched ? 'stop_unknown' :
    displayStarted ? 'display_return_unconfirmed' : 'receipt_unavailable';
  void provider.exited.then(() => {
    if (!stopping) {
      abort.abort();
      void Promise.allSettled([release(),closeDisplay()]).then(() =>
        onClose(exitReason()));
    }
  });

  async function retire() {
    // Publish the shutdown promise before abort listeners can re-enter close().
    if (!stopping) stopping = Promise.resolve().then(async () => {
      let result;
      try {
        if (activeRequest) abort.abort();
        await activeRequest?.catch(() => {});
        result = await dispatch('retire');
        for (const receipt of result.receipts) {
          await notifyEvent(receipt);
          await notifyReminder(receipt.resources,'finish');
        }
      }
      catch {
        const [worker] = await Promise.allSettled([release(),closeDisplay()]);
        result = {ready:false,reason:exitReason(),receipts:[{
          confirmed:worker.status==='fulfilled' && worker.value.confirmed,
          ...(displayStarted ? {displayReturned:false} : {})
        }]};
      }
      finally {
        abort.abort();
        signal.removeEventListener('abort', warnAbort);
        await provider.close();
      }
      onClose(result.ready ? undefined : result.reason ?? 'stop_unknown');
      return result;
    });
    return stopping;
  }

  const connection = {
    async open() {
      try {
        await send('open', {
          binding:context,mode:context.mode,release:options.release,
          images:options.extensions?.images !== false,
          allowProcesses:options.extensions?.allowProcesses === true,
          linuxReconnect:options.platform === 'linux' && options.extensions?.linuxReconnect === true,
          linuxVirtual:options.platform === 'linux' ? options.extensions?.linuxVirtual : undefined,
          allowMacSetup:options.platform === 'macos' && options.extensions?.allowMacSetup === true,
          macReconnect:options.platform === 'macos' && options.extensions?.macReconnect === true,
          allowDocumentTarget:context.mode !== 'view' && typeof options.extensions?.saveTarget === 'function',
          allowLaunch:context.mode === 'control' && options.extensions?.allowLaunch === true,
          apps:context.mode === 'control' && ['linux','macos'].includes(options.platform) ?
            options.extensions?.posixPolicy?.apps : undefined,
          posixPolicyFile:['linux','macos'].includes(options.platform) ?
            options.extensions?.posixFile || undefined : undefined,
          documentExecutable:context.mode === 'control' && options.extensions?.allowLaunch === true ?
            options.extensions.documentExecutable : undefined,
          package:options.package && {...options.package,parallelChunks:true},platform:options.platform,
          display:display && {
            allowLogin:display.allowLogin === true && typeof display.start === 'function',
            allowReconnect:display.allowReconnect === true && typeof display.start === 'function',
            rdpProbe:typeof display.rdp?.probe === 'function',
            allowEnable:display.rdp?.allowEnable === true && typeof display.rdp?.enable === 'function'
          }
        });
      } catch (error) {
        await retire();
        throw error;
      }
    },
    session:Object.freeze({
      status:() => send('status'),
      inspect:args => withEvent('inspect',args),
      run:(args, operationId) => withEvent('run', {...args,operationId}),
      receipt:operationId => send('receipt',{operationId}),
      async reconcile(operationId) {
        try { return await send('reconcile',{operationId}); }
        catch (error) { return {settled:false,reason:error.message}; }
      },
      async resolveUncertain(operationId,proof) {
        try {
          return (await send('resolveUncertain',{operationId,proof})).settled === true;
        } catch { return false; }
      },
      async resumeReceipt(operationId) {
        return send('resumeReceipt',{operationId});
      },
      reopen:operationId => withEvent('reopen',{operationId}),
      async verifyReopenedText(operationId,{openedPath,ref} = {}) {
        try { return (await send('verifyReopenedText',{operationId,openedPath,ref})).verified === true; }
        catch { return false; }
      },
      events:(filters = {}) => send('events',filters),
      report:input => withEvent('report',input),
      async setupMac(action) {
        try { return await send('macSetup',{action}); }
        catch (error) { return {state:'unavailable',reason:error.message}; }
      },
      registerProcess:record => send('registerProcess',record),
      async retainProcess(ref,reason) { await send('retainProcess',{ref,reason}); },
      async checkResources(stage = 'finish') {
        let summary;
        try { summary = await send('resources',{stage}); }
        catch (error) {
          const reason = ['inspect_first','invalid_stage','resources_unavailable','binding_changed']
            .includes(error?.message) ? error.message : 'probe_unavailable';
          return {status:'refused',reason,result:{status:'refused',reason,dispatch:'not_sent'}};
        }
        await notifyReminder(summary,stage);
        return summary;
      },
      close:async () => (await retire()).receipts[0],
    }),
    retire,
  };
  cliBindings.set(connection.session, {
    signal,
    cancel:revoked => { if (revoked || activeRequest) abort.abort(); },
    open:receiptId => send('cliOpen',{receiptId}),
    call:command => withEvent('cli',command),
  });
  return connection;
}

// The task-local transport for the existing Rust CLI. Window selection,
// authorization, operation IDs and receipt lookup all live in the Provider.
export async function bindCli(session, {signal, receiptId, idleMs = 300000}) {
  const binding = cliBindings.get(session);
  if (!binding || !(signal instanceof AbortSignal) || !Number.isSafeInteger(idleMs) ||
      idleMs <= 0 || idleMs > 2147483647) throw Error('invalid_cli_binding');
  signal = AbortSignal.any([signal,binding.signal]);
  signal.throwIfAborted();
  const name = 'cu-' + randomBytes(16).toString('hex');
  const path = process.platform === 'win32' ? '\\\\.\\pipe\\' + name : join(tmpdir(),name);
  const token = randomBytes(32).toString('hex');
  let closing, timer;
  const sockets = new Set();
  const server = createServer(socket => {
    sockets.add(socket);
    socket.once('close',() => sockets.delete(socket));
    socket.on('error',() => socket.destroy());
    socket.setTimeout(5000,() => socket.destroy());
    void serve(socket).catch(() => socket.destroy());
  });
  server.maxConnections = 8;
  function close(replySocket) {
    if (!closing) {
      clearTimeout(timer);
      signal.removeEventListener('abort',expire);
      // Revoke the session before retirement waits for any active CLI request.
      if (!replySocket) binding.cancel(signal.aborted);
      server.close();
      for (const socket of sockets) if (socket !== replySocket) socket.destroy();
      closing = session.close();
    }
    return closing;
  }
  const expire = () => { void close().catch(() => {}); };
  async function serve(socket) {
    const parts = [];
    let bytes = 0;
    for await (const chunk of socket.iterator({destroyOnReturn:false})) {
      const end = chunk.indexOf(10);
      const length = end < 0 ? chunk.length : end;
      bytes += length;
      if (bytes > requestLimit) throw Error('frame_too_large');
      parts.push(chunk.subarray(0,length));
      if (end < 0) continue;
      const frame = new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(parts,bytes));
      const {token:capability,...command} = JSON.parse(frame);
      if (capability !== token || closing || signal.aborted) {
        const reason = capability !== token ? 'invalid_session' : 'binding_changed';
        socket.end(JSON.stringify({status:'refused',reason,phase:'cli',
          result:{status:'refused',reason,dispatch:'not_sent',canReplay:false}})+'\n');
        return;
      }
      timer.refresh();
      socket.setTimeout(150000);
      const reply = await binding.call(command);
      if (command.name === 'stop' && reply.phase === 'cleanup') await close(socket);
      socket.end(JSON.stringify(reply)+'\n');
      return;
    }
    socket.destroy();
  }
  server.listen(path);
  try {
    await once(server,'listening');
    await binding.open(receiptId);
  } catch (error) {
    server.close();
    for (const socket of sockets) socket.destroy();
    throw error;
  }
  timer = setTimeout(expire,idleMs);
  signal.addEventListener('abort',expire,{once:true});
  if (signal.aborted) {
    await close();
    signal.throwIfAborted();
  }
  return {env:{CU_CLI_PATH:path,CU_CLI_TOKEN:token},close:() => close()};
}

export function createComputerUse(options) {
  if (options.extensions?.images !== undefined && typeof options.extensions.images !== 'boolean')
    throw Error('invalid_image_capability');
  if (options.package && !options.executeCommand && typeof options.execute === 'function')
    options = {...options,executeCommand:options.execute};
  if (typeof options.current !== 'function' || !(options.signal instanceof AbortSignal) ||
      !isAbsolute(options.root) || !isAbsolute(options.binary) ||
      (options.package ? typeof options.execute !== 'function' ||
        typeof options.launch !== 'function' && typeof options.executeCommand !== 'function' :
        typeof options.channel !== 'function'))
    throw Error('invalid_connection');
  const sessions = new Set();
  let retirement, rechecking, priorFailure;
  // Retain only unresolved target identities. No session closures or credentials.
  const outstanding = new Map();
  async function checkOutstanding() {
    if (!outstanding.size) return;
    const child=spawn(options.binary,['--stdio',options.root],{stdio:['pipe','pipe','ignore'],windowsHide:true});
    const port = new FramedProcess(child);
    let id=0;
    try {
      for (const [key,binding] of outstanding) {
        const reply=await response(port,++id,'retirementStatus',{binding,platform:options.platform??'windows'});
        if(!reply.ready)return reply.reason??'receipt_unavailable';
        outstanding.delete(key);
      }
    } catch {return 'receipt_unavailable';}
    finally {await port.close();}
  }
  const retire = async () => {
    // Close once. A later call may observe reconciliation by another Provider.
    const results = await (retirement ??= Promise.all([...sessions].map(session => session.retire())));
    const reason = priorFailure ?? await (rechecking ??= checkOutstanding().finally(()=>{rechecking=undefined;}));
    return {ready:!reason, reason, receipts:results.flatMap(result => result.receipts)};
  };
  return Object.freeze({
    describe:() => ({release:options.release,tools:[
      {name:'status',fields:[],required:[],effect:'local'},
      {name:'inspect',effect:'observe',required:['window'],
        fields:options.extensions?.images === false ? ['window','query','offset','requestControl'] :
          ['window','query','offset','image','region','requestControl']},
      {name:'run',fields:['base','steps'],required:['base','steps'],effect:'write'}
    ]}),
    async open(binding) {
      if (retirement || options.signal.aborted) throw Error('provider_retired');
      const owner={scope:binding.scope,task:binding.task,generation:binding.generation,
        target:{domain:binding.target?.domain,revision:binding.target?.revision}};
      const connection = connected(options, binding, reason => {
        sessions.delete(connection);
        if (['pending_receipt','deployment_pending','receipt_unavailable','deployment_state_unavailable'].includes(reason)) {
          const {scope,task,generation,target}=owner;
          const key=JSON.stringify([scope,target.domain??'default',target.revision]);
          outstanding.set(key,{scope,task,generation,target:{domain:target.domain??'default',revision:target.revision}});
        } else if(reason) priorFailure ??= reason;
      });
      sessions.add(connection);
      await connection.open();
      return connection.session;
    },
    shutdown:async () => (await retire()).receipts,
    retire
  });
}
