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

test('resume mode passes provider resume flags with fast-fail fallback and picker mode',{skip:process.platform!=='win32'},t=>{
  const home=fixture(t)
  const codexLast=shellOptions({command:'codex',codexHome:home},process.env,null,'last')
  assert.match(codexLast.args.at(-1),/codex resume --last/)
  assert.match(codexLast.args.at(-1),/\$LASTEXITCODE -ne 0/)
  const codexPicker=shellOptions({command:'codex'},process.env,null,'picker')
  assert.match(codexPicker.args.at(-1),/codex resume(?:\s|$)/)
  assert.doesNotMatch(codexPicker.args.at(-1),/--last/)
  const claudeLast=shellOptions({command:'claude'},process.env,null,'last')
  assert.match(claudeLast.args.at(-1),/claude --continue/)
  const claudePicker=shellOptions({command:'claude'},process.env,null,'picker')
  assert.match(claudePicker.args.at(-1),/claude --resume/)
  const agyLast=shellOptions({command:'agy'},process.env,null,'last')
  assert.match(agyLast.args.at(-1),/--continue/)
  // Verify fast-fail fallback actually runs fresh command when resume exits non-zero.
  const script="function codex { if ($args[0] -eq 'resume') { $global:LASTEXITCODE = 1; return }; Write-Output ('FRESH:' + ($args -join ',')) }; "+codexLast.args.at(-1)
  const out=execFileSync('powershell.exe',['-NoProfile','-Command',script],{env:codexLast.env,encoding:'utf8'})
  assert.equal(out.trim(),'FRESH:')
})
