// Run against the unpacked npm tarball in a fresh directory, before npm install.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {lstatSync, readFileSync, readdirSync} from 'node:fs';
import {join, resolve, sep} from 'node:path';
import {pathToFileURL} from 'node:url';

assert.equal(process.argv.length, 3, 'node test/pack-check.mjs <unpacked-package>');
const root = resolve(process.argv[2]);
const read = name => readFileSync(join(root, name));
const json = name => JSON.parse(read(name));
const sha256 = name => createHash('sha256').update(read(name)).digest('hex');
const files = [];
for (const path of readdirSync(root, {recursive:true})) {
  const info = lstatSync(join(root, path));
  assert(!info.isSymbolicLink(), path);
  if (info.isDirectory()) continue;
  assert(info.isFile(), path);
  const name = path.split(sep).join('/');
  if (name !== 'FILES.sha256') files.push(name);
}
const expected = files.sort().map(name => sha256(name) + '  ' + name + '\n').join('');
assert.equal(read('FILES.sha256').toString(), expected);
assert.deepEqual(files.filter(name => name.endsWith('.zip')), ['dist/packages/desktop-runner/coffee-070.zip']);
assert.equal(sha256('dist/packages/desktop-runner/coffee-070.zip'),
  'a3e07e83ad2b67d06713d05110837d564d2f3190467358560ba98f6d6fff7935');
assert.equal(json('dist/packages/desktop-runner/package.json').version, '0.7.0');
assert.equal(json('node_modules/ws/package.json').version, '8.21.3');
assert(files.includes('node_modules/ws/LICENSE'));
const pkg = json('package.json');
assert.equal(pkg.name, '@pi-coffee/desktop-provider');
assert(files.includes(pkg.exports['.'].types.slice(2)));
assert(files.includes('contract.d.mts'), 'missing V2 public contract declaration');
const api = await import(pathToFileURL(join(root, pkg.exports['.'].import)));
assert.equal(typeof api.createDesktopProvider, 'function');
assert.equal(typeof api.taskMode, 'function');
console.log(JSON.stringify({verifiedFiles:files.length, version:pkg.version, inventory:sha256('FILES.sha256')}));
