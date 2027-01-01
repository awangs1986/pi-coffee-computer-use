// Component test for the actual V2 LocalSend sender and Windows receiver.
// The caller supplies a pinned, authorized OpenSSH ControlMaster connection.
import {spawn} from 'node:child_process';
import {readFile} from 'node:fs/promises';
import {isIPv4} from 'node:net';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';

const [v2, lan, cert, key, peer, control, pins] = process.argv.slice(2);
// Pin the approved SSH destination independently of the positional argument.
const pinnedPeer = process.env.CU_PROBE_PINNED_PEER;
if (!isIPv4(lan) || !pinnedPeer || peer !== pinnedPeer ||
    !/^[a-zA-Z0-9_][a-zA-Z0-9_.-]*@[a-zA-Z0-9.]+$/.test(peer)) {
  throw Error('invalid_probe_target');
}
const {TransferServer} = await import(pathToFileURL(join(v2, 'dist/src/host/transfer.js')));
const {windowsLauncher} = await import(pathToFileURL(join(v2, 'dist/src/host/runner-ssh.js')));
let input = '';
process.stdin.setEncoding('utf8');
for await (const chunk of process.stdin) {
  input += chunk;
  if (input.length > 8192) throw Error('invalid_probe_input');
}
const file = JSON.parse(input);
if (!/^cu-rust-probe-[a-f0-9]{32}$/.test(file.revision)) throw Error('invalid_probe_revision');
const server = new TransferServer({host:lan,advertiseHost:lan,port:0,workdir:v2,
  tls:{cert:await readFile(cert),key:await readFile(key)}});

function execute({command,input,signal}) {
  return new Promise((resolve,reject) => {
    const args = ['-F','/dev/null','-o','StrictHostKeyChecking=yes','-o','UpdateHostKeys=no',
      '-o','GlobalKnownHostsFile=/dev/null','-o',`UserKnownHostsFile=${pins}`,
      '-o',`ControlPath=${control}`,'-o','BatchMode=yes','-T',peer,windowsLauncher(command,true)];
    const child = spawn('ssh', args, {signal,stdio:['pipe','ignore','ignore']});
    child.stdin.on('error',reject);
    child.once('error',reject);
    child.once('close',code => resolve({code}));
    child.stdin.end(input);
  });
}

await server.start();
try {
  const bound = server.bind({scope:'deployment-probe',task:'package',target:peer,
    revision:file.revision,windows:true,current:async()=>true,execute});
  const receipt = await bound.send({operationId:file.operationId,local:file.source,
    remote:file.destination.replaceAll('\\','/'),bytes:file.size,sha256:file.sha256});
  const status = await bound.status(file.operationId);
  if (receipt.state !== status.state || receipt.operationId !== status.operationId ||
      receipt.bytes !== status.bytes || receipt.sha256 !== status.sha256) throw Error('receipt_mismatch');
  process.stdout.write(JSON.stringify(receipt));
} finally {
  await server.close();
}
