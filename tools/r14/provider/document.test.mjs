import test from 'node:test';
import assert from 'node:assert/strict';
import {documentPath} from './document.mjs';

test('only one explicit local document path can supply a path-only observation target',()=>{
 const path=String.raw`D:\项目\工作 草稿.txt`;
 assert.equal(documentPath('请打开“'+path+'”，修改后保存。'),path);
 assert.equal(documentPath(String.raw`另存为 D:\文件\输出.txt。`),String.raw`D:\文件\输出.txt`);
 assert.equal(documentPath('打开 '+path+' 修改'),undefined);
 for(const s of [String.raw`查看 D:\x.txt 和 D:\y.txt`,String.raw`C:\..\x.txt`,String.raw`\\share\a.txt`,
  String.raw`C:\x.txt:ads`,String.raw`C:\Tools\program.exe`,String.raw`C:\Windows\Temp\run.cmd`])
  assert.equal(documentPath(s),undefined,s);
});
