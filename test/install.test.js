'use strict'
const {test}=require('node:test')
const assert=require('node:assert/strict')
const path=require('node:path')
const fs=require('node:fs')
const os=require('node:os')
const {execFileSync}=require('node:child_process')

test('install the CLI in an isolated Windows npm prefix and configure a clean home',{
  skip:process.platform!=='win32'||!process.env.npm_execpath
},t=>{
  const home=fs.mkdtempSync(path.join(os.tmpdir(),'kin-install-'))
  t.after(()=>fs.rmSync(home,{recursive:true,force:true,maxRetries:5}))
  const prefix=path.join(home,'prefix')
  const env={
    SystemRoot:process.env.SystemRoot,ComSpec:process.env.ComSpec,TEMP:home,TMP:home,
    PATH:[path.dirname(process.execPath),path.join(process.env.SystemRoot,'System32'),prefix].join(';'),
    HOME:home,USERPROFILE:home,APPDATA:home,LOCALAPPDATA:home,
    npm_execpath:process.env.npm_execpath,npm_config_prefix:prefix,npm_config_cache:path.join(home,'cache'),
    npm_config_offline:'true',npm_config_audit:'false',npm_config_fund:'false',npm_config_update_notifier:'false'
  }
  const node=(...args)=>execFileSync(process.execPath,args,{env,encoding:'utf8'})
  // Fail before applying anything if npm or Node resolve paths outside this test.
  assert.equal(node('-p','require("os").homedir()').trim(),home)
  assert.equal(node(env.npm_execpath,'prefix','--global').trim(),prefix)
  assert.match(node('setup.js','--apply'),/Install global klog/)
  const installed=path.join(prefix,'node_modules','kintsugi-log')
  assert.equal(fs.lstatSync(installed).isSymbolicLink(),false)
  for(const tool of ['klog','kintsugi-server','kintsugi-mcp','kintsugi-hook']){
    assert.ok(fs.existsSync(path.join(prefix,tool+'.cmd')),tool)
  }
  assert.match(node('setup.js','--apply'),/Keeping existing klog/)
  const rules=path.join(home,'.codex','AGENTS.md')
  assert.match(fs.readFileSync(rules,'utf8'),/log_agent_work/)
  // Simulate the original npm folder junction. The original folder must survive.
  const old=path.join(home,'old checkout')
  fs.renameSync(installed,old)
  fs.writeFileSync(path.join(old,'old-only.txt'),'keep')
  fs.symlinkSync(old,installed,'junction')
  fs.writeFileSync(rules,'My rules')
  assert.match(node('setup.js'),/Linked to/)
  assert.match(node('setup.js','--migrate'),/Verified independent Log commands/)
  assert.equal(fs.lstatSync(installed).isSymbolicLink(),false)
  assert.equal(fs.readFileSync(path.join(old,'old-only.txt'),'utf8'),'keep')
  assert.equal(fs.readFileSync(rules,'utf8'),'My rules')
  assert.match(node(path.join(installed,'bin/klog.js'),'--help'),/Kintsugi Log CLI/)
})
