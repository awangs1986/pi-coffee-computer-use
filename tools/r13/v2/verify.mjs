// Restricted to the selected remote test machine. No GUI or network dependency.
// Stage the V2 source snapshot privately. Never patch the supplied tree in place.
import {execFileSync} from 'node:child_process'
import {createRequire} from 'node:module'
import {cp,mkdir,mkdtemp,readFile,rm,symlink,writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join,resolve} from 'node:path'
import assert from 'node:assert/strict'

function required(key){
  assert.ok(process.env[key],key+' must point to the remote fixture')
  return resolve(process.env[key])
}
const source=required('PI_COFFEE_V2_SOURCE')
const deps=required('PI_COFFEE_V2_DEPS')
const windows=required('PI_COFFEE_R12_TGZ')
const root=resolve(import.meta.dirname,'..')
const patch=join(root,'v2/host.patch')
const ts=createRequire(import.meta.url)(join(deps,'typescript'))
const stage=await mkdtemp(join(tmpdir(),'coffee-v2-'))
const run=(bin,args)=>execFileSync(bin,args,{cwd:stage,stdio:'inherit'})
const test='test/r13-desktop.test.ts'
const checked=['src/host/desktop-r10.ts','src/host/desktop-authority.ts','src/host/runners.ts',
 'src/host/tool-registry/service.ts','src/host/tool-registry/desktop.ts',test]
try{
  for(const file of ['package.json','tsconfig.json','src','plugin','packages','public/index.html','public/runners.js',
    'test/desktop-r10.test.ts','test/runners-http.test.ts','test/runners-ui.test.ts']){
    await cp(join(source,file),join(stage,file),{recursive:true})
  }
  run('git',['apply','--check',patch])
  run('git',['apply',patch])
  run(process.execPath,['--check','public/runners.js'])
  const modules=join(stage,'node_modules')
  const provider=join(modules,'@pi-coffee/desktop-provider')
  await mkdir(join(provider,'windows'),{recursive:true})
  await cp(join(root,'package.json'),join(provider,'package.json'))
  await cp(join(root,'provider/index.d.mts'),join(provider,'provider/index.d.mts'))
  run('tar',['-xzf',windows,'-C',join(provider,'windows'),'--strip-components=1','--wildcards','package/*.d.mts'])
  for(const name of ['typebox','@types','undici-types','ws'])await symlink(join(deps,name),join(modules,name),'dir')
  // Native assertions. Only replace the test runner import in this private stage.
  const file=join(stage,test)
  const original=await readFile(file,'utf8')
  const native=original.replace("import {it} from 'vitest'","import {it} from 'node:test'")
  assert.notEqual(native,original)
  await writeFile(file,native)
  const config=ts.readConfigFile(join(stage,'tsconfig.json'),ts.sys.readFile)
  assert.ok(!config.error)
  const options=ts.convertCompilerOptionsFromJson(config.config.compilerOptions,stage)
  assert.equal(options.errors.length,0)
  const files=new Set(checked.map(name=>join(stage,name)))
  const program=ts.createProgram([...files],{...options.options,noEmit:true,strict:true,typeRoots:[join(modules,'@types')]})
  const diagnostics=ts.getPreEmitDiagnostics(program)
  const errors=diagnostics.filter(d=>!d.file||files.has(d.file.fileName))
  console.log('V2 scoped TS '+ts.version+': '+errors.length+' errors in '+files.size+
    ' files, '+(diagnostics.length-errors.length)+' transitive diagnostics outside scope')
  for(const d of errors)console.error(d.file?.fileName,d.start,ts.flattenDiagnosticMessageText(d.messageText,' '))
  assert.equal(errors.length,0)
  const runtime=['shared/http','shared/conversation-relay','host/runner-ssh','host/runners','host/desktop-authority',
    'host/desktop-display','host/desktop-r10','host/tool-registry/client','host/tool-registry/desktop',
    'host/tool-registry/transfer','host/tool-registry/registry','host/tool-registry/runner','host/tool-registry/service']
  for(const name of [...runtime.map(path=>'src/'+path+'.ts'),test,'test/desktop-r10.test.ts',
    'test/runners-http.test.ts','test/runners-ui.test.ts']){
    const source=await readFile(join(stage,name),'utf8')
    const result=ts.transpileModule(source,{fileName:name,reportDiagnostics:true,
      compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ES2022}})
    assert.equal(result.diagnostics?.length??0,0,name+' syntax')
    await writeFile(join(stage,name.replace(/\.ts$/,'.js')),result.outputText)
  }
  run(process.execPath,['--test','test/r13-desktop.test.js'])
}finally{
  await rm(stage,{recursive:true,force:true,maxRetries:3})
}
