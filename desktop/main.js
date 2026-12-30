'use strict'
const { app, BrowserWindow, dialog, ipcMain, clipboard, session, Tray, Menu, nativeImage, powerSaveBlocker, powerMonitor } = require('electron')
const path = require('node:path')
const fs = require('node:fs')
const { pathToFileURL } = require('node:url')
const QRCode = require('qrcode')
const { LogClient } = require('./log-client')
const github = require('./github')
const { preferences, trayIcon } = require('./background')
const { createStore } = require('./store')
const { createWorkspaceHost } = require('./workspace-host')
const { createRemoteAuth } = require('./remote-auth')
const { createRemoteServer } = require('./remote-server')
const { createWhisperService } = require('./whisper-service')
const { getGitStatus, getGitFileDiff } = require('./git-diff')
const { saveAttachment } = require('./attachments')
const { getTailscaleStatus, configureTailscaleServe, disableTailscaleServe } = require('./tailscale')
const { randomUUID } = require('node:crypto')

const page = path.join(__dirname, 'index.html')
const localURL = pathToFileURL(page).href
const shell = path.join(process.env.SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe')
const { shellOptions } = require('./providers')

let window, tray, background, quitting = false
let ready = false, recovering = false, recovery = '', shuttingDown = false
let firstShow = true
let trayError = ''
let initial = launchOptions(process.argv, process.cwd())

let store, host, remoteAuth, remoteServer, whisper
let usageWatcher = null, usageNotifyTimer = null
let sleepBlockerId = null

function syncPowerBlocker() {
  const shouldHold = !!(background?.state?.().keepAwakeWhileRunning && host && host.runningCount() > 0)
  if (shouldHold) {
    if (sleepBlockerId === null || !powerSaveBlocker.isStarted(sleepBlockerId)) {
      sleepBlockerId = powerSaveBlocker.start('prevent-app-suspension')
    }
  } else if (sleepBlockerId !== null) {
    try {
      if (powerSaveBlocker.isStarted(sleepBlockerId)) powerSaveBlocker.stop(sleepBlockerId)
    } catch {}
    sleepBlockerId = null
  }
}

function launchOptions(argv, cwd) {
  const idx = argv.indexOf('open')
  const directory = argv[idx + 1]
  return idx < 0 ? null : {
    path: path.resolve(cwd, !directory || directory.startsWith('--') ? '.' : directory),
    fullscreen: argv.includes('--fullscreen')
  }
}

function send(event, data) {
  if (window && !window.isDestroyed()) window.webContents.send(event, data)
}

const log = new LogClient(() => {
  send('log:changed')
  remoteServer?.notifyLogChanged()
})

function trusted(event) {
  return !!window && !window.isDestroyed() && !window.webContents.isDestroyed() &&
    event.sender === window.webContents && event.senderFrame === window.webContents.mainFrame &&
    event.senderFrame.url.split('#')[0] === localURL
}

function handle(name, callback) {
  ipcMain.handle(name, (event, ...args) => {
    if (!trusted(event)) throw Error('Invalid window')
    return callback(...args)
  })
}

function confirmFallback(message, detail, accept, secondary = '') {
  const buttons = secondary ? ['Cancel', secondary, accept] : ['Cancel', accept]
  const index = dialog.showMessageBoxSync(window, {
    type: 'question', message, detail, buttons, defaultId: 0, cancelId: 0
  })
  if (secondary) return index === 2 ? 'accept' : index === 1 ? 'secondary' : 'cancel'
  return index === 1
}

const pendingConfirms = new Map()
ipcMain.on('confirm:result', (event, key, result) => {
  if (!trusted(event)) return
  const entry = pendingConfirms.get(key)
  if (!entry) return
  pendingConfirms.delete(key)
  if (entry.hasSecondary) {
    entry.resolve(result === 'accept' || result === 'secondary' ? result : 'cancel')
  } else {
    entry.resolve(result === true)
  }
})

function cancelPendingConfirms() {
  for (const [key, entry] of pendingConfirms) {
    pendingConfirms.delete(key)
    entry.resolve(entry.hasSecondary ? 'cancel' : false)
  }
}

function askConfirm({ title, detail = '', path: location = '', badge = '', accept = 'Confirm', secondary = '', secondaryTone = 'danger', tone = 'cta', icon = 'alert' }) {
  if (!ready || !window || window.isDestroyed() || window.webContents.isDestroyed()) {
    const fallbackDetail = [location, badge, detail].filter(Boolean).join('\n\n')
    return Promise.resolve(confirmFallback(title, fallbackDetail, accept, secondary))
  }
  return new Promise(resolve => {
    const key = randomUUID()
    pendingConfirms.set(key, { resolve, hasSecondary: !!secondary })
    send('confirm:open', { key, title, detail, path: location, badge, accept, secondary, secondaryTone, tone, icon })
  })
}

function initHostServices() {
  if (host) return
  const userData = app.getPath('userData')
  store = createStore(path.join(userData, 'kin-store.json'), ({ all }) => {
    send('store:changed', all)
    remoteServer?.notifyStoreChanged(all)
  })
  host = createWorkspaceHost({
    store,
    onClaudeStart: () => ensureClaudeUsageWatch()
  })
  host.on('pty:data', payload => send('pty:data', payload))
  host.on('pty:exit', payload => { syncPowerBlocker(); send('pty:exit', payload) })
  host.on('pty:resized', payload => send('pty:resized', payload))
  host.on('state', payload => { syncPowerBlocker(); send('workspace:state', payload) })
  host.on('toast', message => send('app:toast', message))
  host.on('agent:alert', alert => {
    if (alert?.kind === 'attention' && window && !window.isDestroyed() && !window.isFocused()) {
      try { window.flashFrame(true) } catch {}
    }
    send('agent:alert', alert)
  })

  whisper = createWhisperService({
    configFile: path.join(userData, 'whisper.json'),
    onChange: () => {
      send('whisper:changed')
      remoteServer?.notifyWhisperChanged?.()
    }
  })
  remoteAuth = createRemoteAuth(path.join(userData, 'remote-auth.json'))
  remoteServer = createRemoteServer({
    host,
    store,
    auth: remoteAuth,
    log,
    github,
    whisper,
    readHostClipboard: () => clipboard.readText(),
    appVersion: app.getVersion(),
    desktopDir: __dirname,
    onClientsChanged: () => send('remote:changed')
  })

  if (remoteAuth.settings().enabled) {
    remoteServer.start(remoteAuth.settings().port).catch(err => {
      console.error('Remote server failed to start:', err.message)
    })
  }
}

function restoreWindow() {
  if (!window || window.isDestroyed()) return
  if (window.isMinimized()) window.restore()
  window.show()
  if (firstShow) {
    firstShow = false
    window.maximize()
  }
  window.moveTop()
  window.focus()
}

function enableTray() {
  if (tray) return
  const icon = new Tray(trayIcon(nativeImage))
  try {
    icon.setToolTip('Kintsugi Workspace')
    icon.setContextMenu(Menu.buildFromTemplate([
      { label: 'Open Kintsugi Workspace', click: restoreWindow },
      { type: 'separator' },
      { label: 'Quit Kintsugi', click: () => app.quit() }
    ]))
    icon.on('click', restoreWindow)
    tray = icon
    trayError = ''
  } catch (error) {
    icon.destroy()
    throw error
  }
}

function disableTray() {
  tray?.destroy()
  tray = null
}

function backgroundSettings() {
  const runningSessions = host ? host.runningCount() : 0
  const awakeActive = sleepBlockerId !== null && powerSaveBlocker.isStarted(sleepBlockerId)
  return { ...background.state(), runInTray: !!tray, trayError, awakeActive, runningSessions }
}

function claudeUsagePath() {
  return process.env.KIN_CLAUDE_USAGE_FILE ||
    path.join(process.env.KINTSUGI_DATA_DIR || path.join(require('node:os').homedir(), '.kintsugi-log'), 'claude-usage.json')
}

function ensureClaudeUsageWatch() {
  if (usageWatcher) return
  try {
    const file = claudeUsagePath()
    const dir = path.dirname(file)
    const base = path.basename(file).toLowerCase()
    fs.mkdirSync(dir, { recursive: true })
    usageWatcher = fs.watch(dir, (_event, name) => {
      if (name && String(name).toLowerCase() !== base) return
      clearTimeout(usageNotifyTimer)
      usageNotifyTimer = setTimeout(() => {
        usageNotifyTimer = null
        send('usage:changed')
        remoteServer?.notifyUsageChanged()
      }, 150)
    })
    usageWatcher.on('error', () => stopClaudeUsageWatch())
  } catch {}
}

function stopClaudeUsageWatch() {
  clearTimeout(usageNotifyTimer)
  usageNotifyTimer = null
  try { usageWatcher?.close() } catch {}
  usageWatcher = null
}

let closePrompting = false, confirmedQuit = false, exiting = false
function finishQuit() {
  if (exiting) return
  exiting = true
  confirmedQuit = true
  quitting = true
  cancelPendingConfirms()
  stopClaudeUsageWatch()
  host?.stopAll()
  syncPowerBlocker()
  disableTray()
  if (window && !window.isDestroyed()) window.destroy()
  const shutdownWork = Promise.allSettled([
    whisper ? whisper.close() : Promise.resolve(),
    remoteServer ? remoteServer.stop() : Promise.resolve(),
    Promise.resolve(log.close())
  ])
  const deadline = new Promise(resolve => setTimeout(resolve, 4000))
  Promise.race([shutdownWork, deadline]).finally(() => app.exit(0))
}

function onClose(event) {
  if (shuttingDown || confirmedQuit) return
  const count = host ? host.runningCount() : 0
  if (!quitting && tray) {
    event.preventDefault()
    if (!count) { window.hide(); return }
    if (closePrompting) return
    closePrompting = true
    askConfirm({
      title: 'Close Kintsugi Workspace?',
      badge: count + ' running session' + (count === 1 ? '' : 's'),
      detail: 'Keep sessions running in the tray so they can finish in the background (and stay reachable remotely), or stop all running terminals and quit Kintsugi.',
      accept: 'Keep running in tray',
      secondary: 'Stop and quit',
      secondaryTone: 'danger',
      tone: 'cta',
      icon: 'desk'
    }).then(choice => {
      closePrompting = false
      if (choice === 'secondary') { finishQuit(); return }
      quitting = false
      if (choice === 'accept' && window && !window.isDestroyed()) window.hide()
    })
    return
  }
  if (count) {
    event.preventDefault()
    if (!window.isVisible()) restoreWindow()
    if (closePrompting) return
    closePrompting = true
    askConfirm({
      title: 'End running shells and exit?',
      badge: count + ' running session' + (count === 1 ? '' : 's'),
      detail: 'All running terminal sessions across every open workspace and terminal tab will be stopped.',
      accept: 'Stop and exit', tone: 'danger', icon: 'alert'
    }).then(ok => {
      closePrompting = false
      if (!ok) { quitting = false; return }
      finishQuit()
    })
    return
  }
  event.preventDefault()
  finishQuit()
}

function openWindow() {
  Menu.setApplicationMenu(null)
  initHostServices()
  background = preferences(app)
  if (background.state().runInTray) {
    try { enableTray() }
    catch { trayError = 'The tray icon is unavailable. Closing the window will quit Kin.' }
  }
  const hidden = !!tray && process.argv.includes('kin-login') && !initial
  window = new BrowserWindow({
    title: 'Kintsugi', icon: trayIcon(nativeImage, 64), show: false, width: 1460, height: 950, minWidth: 860, minHeight: 600,
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: '#1b1916', symbolColor: '#f4efe6', height: 38 },
    backgroundColor: '#121211', autoHideMenuBar: true,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true, nodeIntegration: false }
  })
  session.defaultSession.setPermissionRequestHandler((wc, permission, callback) => {
    const isLocalWindow = !!window && !window.isDestroyed() && wc === window.webContents && wc.getURL().split('#')[0] === localURL
    callback(isLocalWindow && permission === 'media')
  })
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  window.webContents.on('will-navigate', event => event.preventDefault())
  window.on('query-session-end', () => { shuttingDown = true })
  window.on('session-end', () => { shuttingDown = true; stopClaudeUsageWatch(); host?.stopAll(); syncPowerBlocker(); whisper?.close(); remoteServer?.stop(); log.close() })
  window.webContents.on('render-process-gone', () => {
    ready = false
    cancelPendingConfirms()
    host?.stopAll()
    if (quitting || shuttingDown) return
    if (recovering) return app.quit()
    recovering = true
    recovery = 'Kin restarted after a display failure. Running terminals were stopped.'
    window.setFullScreen(false)
    window.loadFile(page).catch(() => app.quit())
  })
  window.on('close', onClose)
  window.on('enter-full-screen', () => send('fullscreen:changed', true))
  window.on('leave-full-screen', () => send('fullscreen:changed', false))
  window.on('hide', () => host?.setDesktopAttached(false))
  window.on('minimize', () => host?.setDesktopAttached(false))
  window.on('closed', () => host?.setDesktopAttached(false))
  window.on('restore', () => {
    host?.setDesktopAttached(true)
    host?.resetDesktopBackpressure()
  })
  window.on('show', () => {
    host?.setDesktopAttached(true)
    host?.resetDesktopBackpressure()
    send('log:changed')
    send('workspace:state', { reason: 'show', workspace: null, workspaces: host.listWorkspaces() })
  })
  const syncAttached = () => {
    const visible = !!window && !window.isDestroyed() && window.isVisible() && !window.isMinimized()
    host?.setDesktopAttached(visible)
    if (visible) host?.resetDesktopBackpressure()
  }
  powerMonitor.on('lock-screen', () => host?.setDesktopAttached(false))
  powerMonitor.on('suspend', () => host?.setDesktopAttached(false))
  powerMonitor.on('unlock-screen', syncAttached)
  powerMonitor.on('resume', syncAttached)
  if (hidden) host?.setDesktopAttached(false)
  if (!hidden) {
    window.once('ready-to-show', restoreWindow)
    window.webContents.once('did-finish-load', () => {
      if (window && !window.isDestroyed() && !window.isVisible() && !quitting) restoreWindow()
    })
  }
  window.loadFile(page)
}

handle('initial', () => {
  const launch = initial
  initial = null
  ready = true
  recovering = false
  const notice = recovery
  recovery = ''
  return {
    launch,
    notice,
    version: app.getVersion(),
    commands: [...host.commands.keys()],
    shells: [...host.shells.keys()],
    background: backgroundSettings(),
    store: store.all(),
    workspaces: host.listWorkspaces(),
    remote: false
  }
})

handle('store:set', (key, value) => store.set(key, value))
handle('store:import', entries => store.importMissing(entries))
handle('workspace:list', () => host.listWorkspaces())
handle('workspace:layout', (workspace, patch) => host.updateLayout(workspace, patch))
handle('pty:snapshot', (workspace, id) => host.getSnapshot(workspace, id))
handle('pty:resync', (workspace, id) => host.resyncSession(workspace, id))
handle('inbox:prompt', (workspace, id, msgId) => host.promptInboxMessage(workspace, id, msgId))

async function buildRemoteStatus() {
  const cfg = remoteAuth.settings()
  const srv = remoteServer.status()
  const tailscale = await getTailscaleStatus(cfg.port)
  return {
    enabled: cfg.enabled,
    running: srv.running,
    port: cfg.port,
    hostLabel: cfg.hostLabel,
    accent: cfg.accent,
    theme: cfg.theme,
    accents: cfg.accents,
    address: srv.address || `http://127.0.0.1:${cfg.port}`,
    connectedClients: srv.connectedClients,
    activeDevices: srv.activeDevices,
    devices: cfg.devices,
    tailscale
  }
}

handle('remote:status', () => buildRemoteStatus())
handle('remote:toggle', async enabled => {
  if (typeof enabled !== 'boolean') throw Error('Invalid remote setting.')
  remoteAuth.setEnabled(enabled)
  if (enabled) await remoteServer.start(remoteAuth.settings().port)
  else await remoteServer.stop()
  send('remote:changed')
  return buildRemoteStatus()
})
handle('remote:port', async port => {
  const prevPort = remoteAuth.settings().port
  remoteAuth.setPort(port)
  if (remoteAuth.settings().enabled) {
    try {
      await remoteServer.start(remoteAuth.settings().port)
    } catch (err) {
      remoteAuth.setPort(prevPort)
      await remoteServer.start(prevPort).catch(() => {})
      throw err
    }
  }
  send('remote:changed')
  return buildRemoteStatus()
})
handle('remote:appearance', async patch => {
  remoteAuth.setAppearance(patch)
  remoteServer.notifyRemoteMetaChanged()
  send('remote:changed')
  return buildRemoteStatus()
})
handle('remote:pair', async () => {
  if (!remoteAuth.settings().enabled || !remoteServer.status().running) {
    remoteAuth.setEnabled(true)
    await remoteServer.start(remoteAuth.settings().port)
  }
  const pairing = remoteAuth.createPairing()
  const cfg = remoteAuth.settings()
  const ts = await getTailscaleStatus(cfg.port)
  const baseUrl = ts.serveUrl || ts.httpsUrl || `http://127.0.0.1:${cfg.port}`
  const pairUrl = `${baseUrl.replace(/\/+$/, '')}/?pair=${encodeURIComponent(pairing.token)}`
  const qrSvg = await QRCode.toString(pairUrl, {
    type: 'svg',
    margin: 1,
    width: 220,
    color: { dark: '#f4efe6', light: '#141311' }
  })
  send('remote:changed')
  return { ...pairing, pairUrl, baseUrl, qrSvg, hasTailscaleUrl: !!(ts.serveUrl || ts.httpsUrl) }
})
handle('remote:revoke', async deviceId => {
  remoteAuth.revokeDevice(deviceId)
  remoteServer.revokeDeviceConnections(deviceId)
  send('remote:changed')
  return buildRemoteStatus()
})
handle('remote:revokeAll', async () => {
  remoteAuth.revokeAll()
  remoteServer.revokeDeviceConnections(null)
  send('remote:changed')
  return buildRemoteStatus()
})
handle('remote:tailscaleServe', async () => {
  const cfg = remoteAuth.settings()
  await configureTailscaleServe(cfg.port)
  send('remote:changed')
  return buildRemoteStatus()
})
handle('remote:tailscaleOff', async () => {
  const cfg = remoteAuth.settings()
  await disableTailscaleServe(cfg.port)
  send('remote:changed')
  return buildRemoteStatus()
})

handle('voice:status', () => whisper.status())
handle('voice:config', patch => whisper.updateConfig(patch))
handle('voice:install', () => whisper.install())
handle('voice:transcribe', async ({ bytes, mimeType, prompt, language, preview = false } = {}) => {
  const buf = Buffer.isBuffer(bytes) ? bytes
    : bytes instanceof Uint8Array ? Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    : typeof bytes === 'string' ? Buffer.from(bytes, 'base64')
    : Buffer.alloc(0)
  return whisper.transcribe(buf, { mimeType, prompt, language, preview: preview === true })
})

handle('git:status', async workspaceId => {
  const w = host.getWorkspace(workspaceId)
  if (!w || w.kind === 'terminal') throw Error('Open a repository workspace to inspect Git changes.')
  return getGitStatus(w.cwd)
})
handle('git:diff', async (workspaceId, relPath, options = {}) => {
  const w = host.getWorkspace(workspaceId)
  if (!w || w.kind === 'terminal') throw Error('Open a repository workspace to inspect Git changes.')
  return getGitFileDiff(w.cwd, relPath, options)
})
handle('attachment:upload', async ({ bytes, mimeType, filename } = {}) => {
  const buf = Buffer.isBuffer(bytes) ? bytes
    : bytes instanceof Uint8Array ? Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    : typeof bytes === 'string' ? Buffer.from(bytes, 'base64')
    : Buffer.alloc(0)
  return saveAttachment(buf, { mimeType, filename })
})

handle('background:change', (key, value) => {
  if (typeof value !== 'boolean') throw Error('Invalid background preference.')
  if (key === 'startWithWindows') background.setStartup(value)
  else if (key === 'keepAwakeWhileRunning') {
    background.saveKeepAwake(value)
    syncPowerBlocker()
  }
  else if (key === 'runInTray') {
    const hadTray = !!tray
    if (value) enableTray()
    try { background.saveTray(value) }
    catch (error) {
      if (!hadTray) disableTray()
      throw error
    }
    if (!value) disableTray()
  } else throw Error('Unknown background setting.')
  return backgroundSettings()
})
handle('app:quit', () => { setImmediate(() => app.quit()) })
handle('log:list', () => log.snapshot())
handle('issues:origin', github.projectOrigin)
handle('project:github', async folder => {
  const slug = await github.projectOrigin(folder)
  if (!slug) throw Error('No GitHub origin found for this project.')
  await require('electron').shell.openExternal('https://github.com/' + slug)
})
handle('issues:list', (repo, state, pageNum) => github.publicIssues(repo, state, pageNum, github.requestIssues))
handle('issues:web', async (repo, number) => {
  const url = github.issueURL(repo, number)
  if (await askConfirm({ title: 'Open GitHub in your browser?', path: url, accept: 'Open GitHub', tone: 'cta', icon: 'arrow' })) {
    return require('electron').shell.openExternal(url)
  }
})
handle('link:open', async rawUrl => {
  if (typeof rawUrl !== 'string' || rawUrl.length > 4096) throw Error('Invalid URL.')
  let parsed
  try { parsed = new URL(rawUrl) } catch { throw Error('Invalid URL.') }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw Error('Only http and https links can be opened.')
  }
  const href = parsed.href
  if (await askConfirm({
    title: 'Open link in your browser?',
    badge: parsed.host,
    path: href,
    detail: 'Links printed in terminal output can come from untrusted sources. Verify the destination before opening.',
    accept: 'Open link',
    tone: 'cta',
    icon: 'arrow'
  })) {
    await require('electron').shell.openExternal(href)
  }
})
handle('log:change', (op, data) => log.change(op, data))

ipcMain.on('pty:directory', (event, workspace, id, directory) => {
  if (trusted(event)) host.setDirectory(workspace, id, directory)
})
ipcMain.on('pty:ack', (event, workspace, id, bytes) => {
  if (trusted(event)) host.ackOutput(workspace, id, bytes, 'desktop')
})
ipcMain.on('pty:claimResize', (event, workspace, id, cols, rows) => {
  if (trusted(event)) host.claimResize(workspace, id, 'desktop', cols, rows)
})

handle('usage', workspace => host.getUsage(workspace))
handle('branches', workspace => host.getBranches(workspace))
handle('resolveFolder', folder => host.workspaceDirectory(folder))
handle('folder', async () => {
  const result = await dialog.showOpenDialog(window, { properties: ['openDirectory'] })
  return result.filePaths[0]
})
handle('paste', () => clipboard.readText() || (clipboard.availableFormats().some(f => f.startsWith('image/') || f.startsWith('video/')) ? null : ''))
handle('copy', text => {
  if (typeof text === 'string') clipboard.writeText(text)
})
handle('fullscreen', value => window.setFullScreen(value === true))
handle('powershell', async folder => {
  const cwd = host.workspaceDirectory(folder)
  const { env } = shellOptions(host.commands.get('PowerShell'))
  const exec = require('node:util').promisify(require('node:child_process').execFile)
  await exec(shell, ['-NoProfile', '-NonInteractive', '-Command',
    "Start-Process -FilePath (Join-Path $PSHOME 'powershell.exe') -WorkingDirectory (Get-Location).Path -WindowStyle Normal -ErrorAction Stop"],
    { cwd, env, windowsHide: true })
})

handle('start', (workspace, folder, team, connected = false, resume = false, layout = null) => {
  return host.startWorkspace({ workspace, folder, team, connected, resume, layout, controllerId: 'desktop' })
})

handle('terminal:start', (workspace, shellName = 'PowerShell', folder = '') => {
  return host.startQuickTerminal({ workspace, shellName, folder, controllerId: 'desktop' })
})

handle('session:new', async (workspace, id, command, mode = 'park', resume = false, split = 'columns', slot = null) => {
  const w = host.getWorkspace(workspace)
  if (!w || w.kind === 'terminal' || !Number.isSafeInteger(id) || id < 0 || w.terminals.has(id) ||
      !host.commands.has(command)) throw Error('Invalid session')
  if (w.terminals.size >= 9) throw Error('Stop a parked session first. Up to nine shells can run per workspace.')
  const addingPane = mode === 'pane'
  if (!await askConfirm({
    title: addingPane ? 'Add pane to workspace?' : 'Start another session?',
    path: w.cwd,
    badge: 'Windows PowerShell · ' + command,
    detail: addingPane
      ? 'This opens a new pane in the current workspace. Processes share the checkout and your Windows permissions.'
      : 'The previous session stays open while parked. These processes share the checkout and your Windows permissions.',
    accept: addingPane ? 'Add pane' : 'Start session', tone: 'cta', icon: 'terminal'
  })) return false
  host.addSession(workspace, id, command, { mode, resume, split, slot, controllerId: 'desktop' })
  return true
})

handle('session:stop', async (workspace, id, closeSlot = false) => {
  const w = host.getWorkspace(workspace)
  if (!w) throw Error('Unknown workspace')
  const term = w.terminals.get(id)
  if (!term) return true
  if (!await askConfirm({
    title: 'End session ' + (id + 1) + '?',
    detail: 'This will stop its shell and any running process.',
    accept: 'Stop session', tone: 'danger', icon: 'alert'
  })) return false
  if (host.getWorkspace(workspace) !== w) return true
  host.stopSession(workspace, id, { closeSlot: closeSlot === true })
  return true
})

handle('stop', async workspace => {
  const w = host.getWorkspace(workspace)
  if (!w) throw Error('Unknown workspace')
  const count = w.terminals.size
  if (count) {
    const isTerm = w.kind === 'terminal'
    const ok = await askConfirm({
      title: isTerm ? 'Close this terminal?' : 'Stop this workspace?',
      path: w.cwd,
      badge: isTerm ? w.shellName : count + ' running terminal' + (count === 1 ? '' : 's'),
      detail: isTerm ?
        'This closes the running shell. Other open tabs stay untouched.' :
        'This stops its visible and parked shells and clears its workspace messages. Other workspaces stay open.',
      accept: isTerm ? 'Close terminal' : 'Stop terminals',
      tone: 'danger',
      icon: isTerm ? 'terminal' : 'alert'
    })
    if (!ok) return false
  }
  if (host.getWorkspace(workspace) !== w) return true
  host.stopWorkspace(workspace)
  return true
})

ipcMain.on('pty:input', (event, workspace, id, data) => {
  if (trusted(event) && typeof data === 'string') host.writeInput(workspace, id, data, 'desktop')
})
ipcMain.on('pty:resize', (event, workspace, id, cols, rows) => {
  if (trusted(event)) host.resize(workspace, id, cols, rows, 'desktop', false)
})

if (process.platform === 'win32') app.setAppUserModelId('com.kintsugi.workspace')
if (!app.requestSingleInstanceLock()) app.exit(0)
else {
  app.on('second-instance', (_event, argv, cwd) => {
    if (quitting || exiting) return
    const launch = launchOptions(argv, cwd)
    if (argv.includes('kin-login') && !launch) return
    if (!window || window.isDestroyed()) {
      if (launch) initial = launch
      if (app.isReady()) openWindow()
      return
    }
    restoreWindow()
    if (launch && ready) send('open', launch)
    else if (launch) initial = launch
  })
  app.on('before-quit', () => { quitting = true })
  app.whenReady().then(openWindow)
  app.on('window-all-closed', () => finishQuit())
}
