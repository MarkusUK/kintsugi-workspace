'use strict'
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')

// The renderer chooses a label. Only this allowlist can supply commands or paths.
function providers(home = os.homedir()) {
  const choices = new Map(['PowerShell', 'codex', 'claude', 'gemini', 'agy'].map(name => [name, {command:name}]))
  let entries
  try { entries = fs.readdirSync(home, {withFileTypes:true}) }
  catch { return choices }
  for (const entry of entries.sort((a,b) => a.name.localeCompare(b.name))) {
    if (!entry.isDirectory() || !/^\.codex(?:[-_.][\w.-]+)?$/i.test(entry.name)) continue
    choices.set('codex · ' + entry.name, { command:'codex', codexHome:path.join(home,entry.name) })
  }
  return choices
}

function shellOptions({command, codexHome}, parent = process.env, session) {
  const args = ['-NoLogo']
  const env = { ...parent }
  for (const key of Object.keys(env)) {
    if (/^(ELECTRON_|NODE_OPTIONS|npm_|INIT_CWD$)/i.test(key)) delete env[key]
  }
  delete env.KIN_SESSION
  if (session) {
    env.KIN_SESSION = session
    const script = path.resolve(__dirname, '../log/mcp-server.js').replaceAll('\\','/')
    // Use an absolute Node path. A checkout may contain its own node.exe.
    const node = process.versions.electron ?
      (env.Path || env.PATH || '').split(';').filter(p=>path.isAbsolute(p))
        .map(p=>path.join(p,'node.exe')).find(p=>fs.existsSync(p)) : process.execPath
    if (!node) throw Error('Install Node.js or turn off Kin MCP for this launch.')
    const quote = value => "'" + value.replaceAll("'", "''") + "'"
    if (command === 'codex') {
      const toml = value => value.includes("'") ? "'''" + value + "'''" : quote(value)
      const options = ['command='+toml(node.replaceAll('\\','/')), "args=["+toml(script)+",'--workspace']", "env_vars=['KIN_SESSION']"]
      command += options.map(option=>' -c '+quote('mcp_servers.kin.'+option)).join('')
    } else if (command === 'claude') {
      const config = JSON.stringify({mcpServers:{kin:{command:node.replaceAll('\\','/'),args:[script,'--workspace']}}})
      command += ' --mcp-config ' + quote(config.replaceAll(' ','\\u0020').replaceAll('"','\\"'))
    }
  }
  if (codexHome) {
    if (!fs.statSync(codexHome, {throwIfNoEntry:false})?.isDirectory()) throw Error('Missing Codex environment ' + codexHome)
    // Set it before loading the profile and reapply afterwards if the profile sets a default.
    env.CODEX_HOME = codexHome
    command = "$env:CODEX_HOME = '" + codexHome.replaceAll("'", "''") + "'; " + command
  }
  if (command === 'agy') {
    // Explorer and tray launches can inherit a PATH that predates installation.
    command = "if (Get-Command agy -ErrorAction SilentlyContinue) { agy } " +
      "elseif (Test-Path -LiteralPath (Join-Path $env:LOCALAPPDATA 'agy\\bin\\agy.exe') -PathType Leaf) " +
      "{ & (Join-Path $env:LOCALAPPDATA 'agy\\bin\\agy.exe') } " +
      "else { Write-Error 'Antigravity CLI not found. Install agy or add its bin folder to PATH.' }"
  }
  // Preserve the user's prompt and report the shell directory after cd.
  const prompt = "$global:KinPrompt = $function:prompt; function global:prompt { " +
    "$result = & $global:KinPrompt; if ($PWD.Provider.Name -eq 'FileSystem') { " +
    "[Console]::Write(([char]27).ToString() + ']9;9;' + $PWD.Path + [char]7) }; $result }; "
  args.push('-NoExit', '-Command', prompt + (command === 'PowerShell' ? '' : command))
  return {args, env}
}

function findPwsh(parent = process.env) {
  const dirs = (parent.Path || parent.PATH || '').split(';').filter(p => path.isAbsolute(p))
  for (const dir of [...dirs, path.join(parent.ProgramFiles || '', 'PowerShell', '7')]) {
    if (!dir) continue
    const candidate = path.join(dir, 'pwsh.exe')
    if (fs.existsSync(candidate)) return candidate
  }
  return null
}

function quickShells(parent = process.env) {
  const sys = path.join(parent.SystemRoot || process.env.SystemRoot || 'C:\\Windows', 'System32')
  const shells = new Map([
    ['PowerShell', { exe: path.join(sys, 'WindowsPowerShell', 'v1.0', 'powershell.exe'), kind: 'powershell' }],
    ['Command Prompt', { exe: path.join(sys, 'cmd.exe'), kind: 'cmd' }]
  ])
  const pwsh = findPwsh(parent)
  if (pwsh) shells.set('PowerShell 7', { exe: pwsh, kind: 'powershell' })
  return shells
}

function quickShellOptions(shellDef, parent = process.env) {
  const env = { ...parent }
  for (const key of Object.keys(env)) {
    if (/^(ELECTRON_|NODE_OPTIONS|npm_|INIT_CWD$)/i.test(key)) delete env[key]
  }
  delete env.KIN_SESSION
  if (shellDef.kind === 'cmd') {
    return { exe: shellDef.exe, args: [], env }
  }
  const prompt = "$global:KinPrompt = $function:prompt; function global:prompt { " +
    "$result = & $global:KinPrompt; if ($PWD.Provider.Name -eq 'FileSystem') { " +
    "[Console]::Write(([char]27).ToString() + ']9;9;' + $PWD.Path + [char]7) }; $result }; "
  return { exe: shellDef.exe, args: ['-NoLogo', '-NoExit', '-Command', prompt], env }
}

module.exports = {providers, shellOptions, quickShells, quickShellOptions}
