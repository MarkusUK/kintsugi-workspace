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

function resolveNode(env) {
  if (!process.versions.electron) return process.execPath
  const dirs = (env.Path || env.PATH || '').split(';')
    .map(p => p.trim().replace(/^"|"$/g, ''))
    .filter(p => path.isAbsolute(p))
  if (env.ProgramFiles) dirs.push(path.join(env.ProgramFiles, 'nodejs'))
  return dirs.map(p => path.join(p, 'node.exe')).find(p => fs.existsSync(p))
}

function claudeStatusLineSettings(env) {
  try {
    const userSettings = path.join(os.homedir(), '.claude', 'settings.json')
    if (fs.existsSync(userSettings)) {
      const parsed = JSON.parse(fs.readFileSync(userSettings, 'utf8'))
      if (parsed?.statusLine) return null
    }
    const node = resolveNode(env)
    if (!node) return null
    const hook = path.resolve(__dirname, 'claude-usage.js')
    const dir = env.KINTSUGI_DATA_DIR || path.join(os.homedir(), '.kintsugi-log')
    const file = path.join(dir, 'claude-statusline.json')
    fs.mkdirSync(dir, { recursive: true })
    const content = JSON.stringify({
      statusLine: { type: 'command', command: `"${node}" "${hook}"`, refreshInterval: 10 }
    })
    if (!fs.existsSync(file) || fs.readFileSync(file, 'utf8') !== content) {
      fs.writeFileSync(file, content, 'utf8')
    }
    return file
  } catch {
    return null
  }
}

function agyHasKinMcp(env) {
  try {
    const home = env.USERPROFILE || env.HOME || os.homedir()
    const file = path.join(home, '.gemini', 'config', 'mcp_config.json')
    if (!fs.existsSync(file)) return false
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'))
    return !!(parsed?.mcpServers && Object.hasOwn(parsed.mcpServers, 'kin'))
  } catch {
    return false
  }
}

function shellOptions({command, codexHome}, parent = process.env, session, resume = false) {
  const args = ['-NoLogo']
  const env = { ...parent }
  for (const key of Object.keys(env)) {
    if (/^(ELECTRON_|NODE_OPTIONS|npm_|INIT_CWD$)/i.test(key)) delete env[key]
  }
  delete env.KIN_SESSION
  delete env.KIN_MCP_EMBED
  const quote = value => "'" + value.replaceAll("'", "''") + "'"
  let mcpFlags = ''
  if (session) {
    env.KIN_SESSION = session
    if (command === 'agy') {
      if (!agyHasKinMcp(env)) env.KIN_MCP_EMBED = '1'
    } else if (command === 'codex' || command === 'claude') {
      const script = path.resolve(__dirname, '../log/mcp-server.js').replaceAll('\\','/')
      // Use an absolute Node path. A checkout may contain its own node.exe.
      const node = resolveNode(env)
      if (!node) throw Error('Install Node.js or turn off Kin MCP for this launch.')
      if (command === 'codex') {
        const toml = value => value.includes("'") ? "'''" + value + "'''" : quote(value)
        const options = ['command='+toml(node.replaceAll('\\','/')), "args=["+toml(script)+",'--workspace']", "env_vars=['KIN_SESSION']"]
        mcpFlags = options.map(option=>' -c '+quote('mcp_servers.kin.'+option)).join('')
      } else if (command === 'claude') {
        const config = JSON.stringify({mcpServers:{kin:{command:node.replaceAll('\\','/'),args:[script,'--workspace']}}})
        mcpFlags = ' --mcp-config ' + quote(config.replaceAll(' ','\\u0020').replaceAll('"','\\"'))
      }
    }
  }
  if (command === 'claude') {
    const settingsFile = claudeStatusLineSettings(env)
    if (settingsFile) mcpFlags += ' --settings ' + quote(settingsFile)
  }
  const withFallback = (primary, fallback) =>
    `$kinT = [DateTime]::UtcNow; ${primary}; if ($LASTEXITCODE -ne 0 -and ([DateTime]::UtcNow - $kinT).TotalSeconds -lt 4) { ${fallback} }`
  let launch = ''
  if (command === 'codex') {
    const fresh = 'codex' + mcpFlags
    launch = resume === 'last' ? withFallback('codex resume --last' + mcpFlags, fresh) :
      resume === 'picker' ? 'codex resume' + mcpFlags : fresh
  } else if (command === 'claude') {
    const fresh = 'claude' + mcpFlags
    launch = resume === 'last' ? withFallback('claude --continue' + mcpFlags, fresh) :
      resume === 'picker' ? 'claude --resume' + mcpFlags : fresh
  } else if (command === 'gemini') {
    launch = resume === 'last' ? withFallback('gemini --resume latest', 'gemini') : 'gemini'
  } else if (command === 'agy') {
    // Explorer and tray launches can inherit a PATH that predates installation.
    const runAgy = resume === 'last' ? withFallback('& $kinAgy --continue', '& $kinAgy') : '& $kinAgy'
    launch = "$kinAgy = $null; if (Get-Command agy -ErrorAction SilentlyContinue) { $kinAgy = 'agy' } " +
      "elseif (Test-Path -LiteralPath (Join-Path $env:LOCALAPPDATA 'agy\\bin\\agy.exe') -PathType Leaf) " +
      "{ $kinAgy = (Join-Path $env:LOCALAPPDATA 'agy\\bin\\agy.exe') }; " +
      "if ($kinAgy) { " + runAgy + " } " +
      "else { Write-Error 'Antigravity CLI not found. Install agy or add its bin folder to PATH.' }"
  } else if (command !== 'PowerShell') {
    launch = command
  }
  if (codexHome) {
    if (!fs.statSync(codexHome, {throwIfNoEntry:false})?.isDirectory()) throw Error('Missing Codex environment ' + codexHome)
    // Set it before loading the profile and reapply afterwards if the profile sets a default.
    env.CODEX_HOME = codexHome
    launch = "$env:CODEX_HOME = '" + codexHome.replaceAll("'", "''") + "'; " + launch
  }
  // Preserve the user's prompt and report the shell directory after cd.
  const prompt = "$global:KinPrompt = $function:prompt; function global:prompt { " +
    "$result = & $global:KinPrompt; if ($PWD.Provider.Name -eq 'FileSystem') { " +
    "[Console]::Write(([char]27).ToString() + ']9;9;' + $PWD.Path + [char]7) }; $result }; "
  args.push('-NoExit', '-Command', prompt + launch)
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
  delete env.KIN_MCP_EMBED
  if (shellDef.kind === 'cmd') {
    return { exe: shellDef.exe, args: [], env }
  }
  const prompt = "$global:KinPrompt = $function:prompt; function global:prompt { " +
    "$result = & $global:KinPrompt; if ($PWD.Provider.Name -eq 'FileSystem') { " +
    "[Console]::Write(([char]27).ToString() + ']9;9;' + $PWD.Path + [char]7) }; $result }; "
  return { exe: shellDef.exe, args: ['-NoLogo', '-NoExit', '-Command', prompt], env }
}

module.exports = {providers, shellOptions, quickShells, quickShellOptions}
