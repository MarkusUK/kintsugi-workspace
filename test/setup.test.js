'use strict'
const {test} = require('node:test')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const assert = require('node:assert/strict')
const {execFileSync} = require('node:child_process')

test('agent setup is opt-in, preserves other instructions and backups, and can be repeated',t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'kin-setup-'))
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}))
  const env={...process.env,HOME:dir,USERPROFILE:dir}
  const node=(...args)=>execFileSync(process.execPath,args,{env,encoding:'utf8'})
  assert.equal(node('-p','require("os").homedir()').trim(),dir)
  const rules=path.join(dir,'.codex','AGENTS.md')
  fs.mkdirSync(path.dirname(rules))
  fs.writeFileSync(rules,'Keep me')
  fs.writeFileSync(rules+'.bak','Prior')
  assert.match(node('setup.js'),/Preview only/)
  assert.equal(fs.readFileSync(rules,'utf8'),'Keep me')
  for(let i=0;i<2;i++)node('log/configure-agents.js')
  assert.equal(fs.readFileSync(rules+'.bak','utf8'),'Prior')
  assert.equal(fs.readFileSync(rules+'.bak.1','utf8'),'Keep me')
  for(const file of [rules,path.join(dir,'.claude/CLAUDE.md'),path.join(dir,'.gemini/GEMINI.md')]){
    assert.equal(fs.readFileSync(file,'utf8').split('## Local Activity Dashboard').length,2)
  }
})
