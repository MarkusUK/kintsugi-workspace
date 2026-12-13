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
  for(const tool of ['klog','kintsugi-server','kintsugi-mcp']){
    assert.ok(fs.existsSync(path.join(prefix,tool+'.cmd')),tool)
  }
  assert.match(node('setup.js','--apply'),/Keeping existing klog/)
  assert.match(fs.readFileSync(path.join(home,'.codex','AGENTS.md'),'utf8'),/log_agent_work/)
})
