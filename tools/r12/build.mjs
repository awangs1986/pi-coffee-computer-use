// Build a standalone, npm-packable Provider from the compiled R9 Windows SSH path.
// Build tools and offline desktop runtime assets stay outside the package.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {isBuiltin, createRequire} from 'node:module';
import {lstatSync, mkdirSync, readFileSync, readdirSync, writeFileSync} from 'node:fs';
import {dirname, join, posix, resolve} from 'node:path';

assert.equal(process.argv.length, 6, 'node build.mjs <server/dist> <node_modules> <new-output-directory> <device-release>');
const [dist, modules, out, release] = process.argv.slice(2).map(p => resolve(p));
const src = join(import.meta.dirname, 'provider');
const ts = createRequire(import.meta.url)(join(modules, 'typescript'));
const ws = join(modules, 'ws');
const runner = 'packages/desktop-runner/';
const bundle = 'coffee-070.zip';
const pin = 'a3e07e83ad2b67d06713d05110837d564d2f3190467358560ba98f6d6fff7935';
const filesHash = '03010cf5d1fdac862c079295c1850d7b739be2c0bb0e20a120a61c3e9a7b40c2';
const json = path => JSON.parse(readFileSync(path));
const pkg = json(join(src, 'package.json'));
assert.equal(json(join(ws, 'package.json')).version, '8.21.3');
assert.equal(pkg.dependencies.ws, '8.21.3');
assert.equal(json(join(dist, runner, 'package.json')).version, '0.7.0');
const next={file:'coffee-090.zip',version:'0.9.0',hash:'d7c99913a5663a77f5ee942979d0d0e84592e0dc5f373864dd1a256ea3fa9cd2',manifest:'ff0fc793449038dcd2640479906a945fa30c4f641f2f8662dac924711d1501d6'};
assert.deepEqual(json(join(release,'pins.json')),next,'wrong Windows release');
const pins = readFileSync(join(dist, 'src/host/desktop/ssh-packages.js'), 'utf8');
for (const value of [bundle, pin, filesHash]) assert(pins.includes(value), 'R9 release mismatch');

mkdirSync(out);
const sums = new Map();
function copy(path, name) {
  assert(lstatSync(path).isFile(), name);
  let data=readFileSync(path);
  if(name==='dist/src/host/desktop/ssh-packages.js')
    data=Buffer.from(data.toString().replace(bundle,next.file).replace(pin,next.hash).replace(filesHash,next.manifest));
  if(name==='dist/src/host/desktop/ssh-stream.js'){
    assert(data.toString().includes("version: '0.7.0'"),'unknown SSH version handshake');
    data=Buffer.from(data.toString().replace("version: '0.7.0'","version: '"+next.version+"'"));
  }
  return put(name, data);
}
function put(name, data) {
  const dest = join(out, name);
  mkdirSync(dirname(dest), {recursive:true});
  writeFileSync(dest, data, {flag:'wx'});
  sums.set(name, createHash('sha256').update(data).digest('hex'));
  return data;
}

// Preserve relative paths and import.meta.url. Resolve only dependencies reached
// from the public entry point. Reject unexpected external packages.
function include(name) {
  if (sums.has(name)) return;
  assert(/^(?:dist\/)?[\w./-]+\.m?js$/.test(name) && !name.includes('..'), name);
  const path = name.startsWith('dist/') ? join(dist, name.slice(5)) : join(src, name);
  const code = copy(path, name).toString('utf8');
  for (const {fileName} of ts.preProcessFile(code, true, true).importedFiles) {
    if (isBuiltin(fileName) || fileName === 'ws') continue;
    assert(fileName.startsWith('./') || fileName.startsWith('../'), fileName);
    include(posix.join(posix.dirname(name), fileName));
  }
}
// Keep the declarations derived from the pinned V2 boundary. Its directory
// implementation is Host code and is not part of the installed Provider.
const contract = readFileSync(join(import.meta.dirname, 'contract/desktop-provider.ts'), 'utf8');
assert.equal(createHash('sha256').update(contract).digest('hex'),
  '5a9e4f313f4e1bbb45ecd8c8fecf49029e2756c4d6d35a9f964368daff2026b2');
const end = contract.indexOf('\nexport function desktopDirectory(');
assert(end > 0);
put('contract.d.mts', Buffer.from(contract.slice(0, end)));
copy(join(src, 'package.json'), 'package.json');
for (const file of readdirSync(src)) {
  if (file.endsWith('.d.mts')) copy(join(src, file), file);
}
assert(sums.has(pkg.exports['.'].types.slice(2)), 'missing public declarations');
include(pkg.exports['.'].import.slice(2));
assert(sums.has('dist/' + runner + 'ssh-wire.mjs'));
assert(sums.has('dist/src/host/desktop/ssh-packages.js'));
const metadata=json(join(dist,runner,'package.json'));
put('dist/'+runner+'package.json',Buffer.from(JSON.stringify({...metadata,version:next.version},null,2)+'\n'));
copy(join(release,next.file),'dist/'+runner+next.file);
assert.equal(sums.get('dist/'+runner+next.file),next.hash);

const lib = readdirSync(join(ws, 'lib')).filter(file => file.endsWith('.js')).map(file => 'lib/' + file);
for (const file of ['LICENSE', 'package.json', 'index.js', 'browser.js', 'wrapper.mjs', ...lib]) {
  copy(join(ws, file), 'node_modules/ws/' + file);
}
const manifest = [...sums.keys()].sort().map(name => sums.get(name) + '  ' + name + '\n').join('');
writeFileSync(join(out, 'FILES.sha256'), manifest, {flag:'wx'});
console.log(JSON.stringify({version:pkg.version, files:sums.size, assistant:next.version}));
