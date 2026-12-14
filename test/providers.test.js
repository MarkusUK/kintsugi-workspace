'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const {execFileSync} = require('node:child_process')
const {providers,shellOptions,quickShells,quickShellOptions} = require('../desktop/providers')

function fixture(t) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(),"kin user's home "))
  t.after(()=>fs.rmSync(home,{recursive:true,force:true}))
  return home
}

test('Codex homes are separate launch choices, copied into only the chosen environment', t=>{
  const home=fixture(t)
  const names=['.codex','.codex-account2']
  for(const name of [...names,'other','.codex-unsafe;'])fs.mkdirSync(path.join(home,name))
  fs.writeFileSync(path.join(home,'.codex-file'),'')
  const choices=providers(home)
  assert.deepEqual([...choices.keys()].filter(k=>k.startsWith('codex ·')),names.map(n=>'codex · '+n))
  const parent={...process.env,CODEX_HOME:'inherited'}
  for(const name of names){
    const provider=choices.get('codex · '+name)
    const {env,args}=shellOptions(provider,parent)
    assert.equal(env.CODEX_HOME,path.join(home,name))
    if(process.platform==='win32'){
      const script="function codex { $env:CODEX_HOME }; $env:CODEX_HOME='profile'; "+args.at(-1)
      assert.equal(execFileSync('powershell.exe',['-NoProfile','-Command',script],{env,encoding:'utf8'}).trim(),env.CODEX_HOME)
    }
    fs.rmdirSync(provider.codexHome)
    assert.throws(()=>shellOptions(provider,parent),/Missing Codex environment/)
  }
  assert.equal(shellOptions(choices.get('codex'),parent).env.CODEX_HOME,'inherited')
  assert.equal(parent.CODEX_HOME,'inherited')
})

test('agy launches the local installation when PowerShell has a stale PATH',{skip:process.platform!=='win32'},t=>{
  const home=fixture(t)
  const bin=path.join(home,'agy','bin')
  fs.mkdirSync(bin,{recursive:true})
  // A harmless stand-in prints the current hostname and takes no input.
  fs.copyFileSync(path.join(process.env.SystemRoot,'System32','hostname.exe'),path.join(bin,'agy.exe'))
  const {args,env}=shellOptions(providers(home).get('agy'))
  const script="$env:Path=''; "+args.at(-1)
  const result=execFileSync('powershell.exe',['-NoProfile','-Command',script],{
    env:{...env,LOCALAPPDATA:home},encoding:'utf8'
  })
  assert.equal(result.trim().toLowerCase(),os.hostname().toLowerCase())
})

test('quick shells expose PowerShell, Command Prompt and optional PowerShell 7 with sanitized environments', t=>{
  const dir=fixture(t)
  const parent={SystemRoot:'C:\\Windows',Path:dir,ProgramFiles:dir,KIN_SESSION:'leak',ELECTRON_RUN_AS_NODE:'1'}
  const basic=quickShells(parent)
  assert.deepEqual([...basic.keys()],['PowerShell','Command Prompt'])
  const cmd=quickShellOptions(basic.get('Command Prompt'),parent)
  assert.match(cmd.exe,/cmd\.exe$/i)
  assert.deepEqual(cmd.args,[])
  assert.equal(cmd.env.KIN_SESSION,undefined)
  assert.equal(cmd.env.ELECTRON_RUN_AS_NODE,undefined)
  const ps=quickShellOptions(basic.get('PowerShell'),parent)
  assert.match(ps.exe,/powershell\.exe$/i)
  assert.ok(ps.args.includes('-NoExit'))
  assert.equal(ps.env.KIN_SESSION,undefined)
  fs.writeFileSync(path.join(dir,'pwsh.exe'),'')
  const withPwsh=quickShells(parent)
  assert.deepEqual([...withPwsh.keys()],['PowerShell','Command Prompt','PowerShell 7'])
})
