'use strict'
const { app, BrowserWindow, dialog, ipcMain, clipboard, session, Tray, Menu, nativeImage } = require('electron')
const path = require('node:path')
const fs = require('node:fs')
const { pathToFileURL } = require('node:url')
const { LogClient } = require('./log-client')
const page = path.join(__dirname, 'index.html')
const localURL = pathToFileURL(page).href
const commands = ['PowerShell', 'codex', 'claude', 'gemini', 'agy']
const terminals = new Map()
const { preferences, trayIcon } = require('./background')
let window, workspacePath, tray, background, quitting = false
let trayError = ''
let initial = launchOptions(process.argv, process.cwd())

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
const log = new LogClient(() => send('log:changed'))
function trusted(event) {
  return event.sender === window.webContents && event.senderFrame === window.webContents.mainFrame &&
    event.senderFrame.url.split('#')[0] === localURL
}
function handle(name, callback) {
  ipcMain.handle(name, (event, ...args) => {
    if (!trusted(event)) throw Error('Invalid window')
    return callback(...args)
  })
}
function confirm(message, detail, accept) {
  return dialog.showMessageBoxSync(window, {
    type: 'question', message, detail, buttons: ['Cancel', accept], defaultId: 0, cancelId: 0
  }) === 1
}

function spawnPane(id, cwd, command) {
  const shell = path.join(process.env.SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe')
  const args = ['-NoLogo']
  if (command !== 'PowerShell') args.push('-NoExit', '-Command', command)
  const env = { ...process.env }
  for (const key of Object.keys(env)) {
    if (/^(ELECTRON_|NODE_OPTIONS|npm_|INIT_CWD$)/i.test(key)) delete env[key]
  }
  const term = require('node-pty').spawn(shell, args, {
    cwd, env, name: 'xterm-256color', cols: 100, rows: 24, useConpty: true
  })
  terminals.set(id, term)
  let queue = '', timer
  function flush() {
    timer = null
    if (terminals.get(id) === term && queue) send('pty:data', { id, data: queue })
    queue = ''
  }
  term.onData(chunk => {
    if (terminals.get(id) !== term) return
    queue += chunk
    if (!timer) timer = setTimeout(flush, 12)
  })
  term.onExit(({ exitCode }) => {
    clearTimeout(timer)
    if (terminals.get(id) !== term) return
    flush()
    terminals.delete(id)
    send('pty:exit', { id, exitCode })
  })
}
function stopAll() {
  workspacePath = null
  for (const [id, term] of terminals) {
    terminals.delete(id)
    try { term.kill() } catch {}
  }
}
function restoreWindow() {
  if (!window || window.isDestroyed()) return
  if (window.isMinimized()) window.restore()
  window.show()
  window.focus()
}

function enableTray() {
  if (tray) return
  const icon = new Tray(trayIcon(nativeImage))
  try {
    icon.setToolTip('Kintsugi Workspace')
    icon.setContextMenu(Menu.buildFromTemplate([
      {label:'Open Kintsugi Workspace', click:restoreWindow},
      {type:'separator'},
      {label:'Quit Kintsugi', click:() => app.quit()}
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
  return {...background.state(), runInTray:!!tray, trayError}
}

function onClose(event) {
  if (!quitting && tray) {
    event.preventDefault()
    if (terminals.size && !confirm('Keep sessions running in the tray?',
      terminals.size + ' running sessions, including parked shells, can still change files. Open Kin from its tray icon or use Quit Kintsugi to stop them.',
      'Keep running')) return
    window.hide()
    return
  }
  if (terminals.size) {
    if (!window.isVisible()) restoreWindow()
    if (!confirm('End running shells and exit?', terminals.size + ' running terminal sessions will be stopped.', 'Stop and exit')) {
      event.preventDefault()
      quitting = false
      return
    }
  }
  quitting = true
  stopAll()
  log.close()
  disableTray()
}

function openWindow() {
  Menu.setApplicationMenu(null)
  background = preferences(app)
  if (background.state().runInTray) {
    try { enableTray() }
    catch { trayError = 'The tray icon is unavailable. Closing the window will quit Kin.' }
  }
  const hidden = !!tray && process.argv.includes('--kin-login') && !initial
  window = new BrowserWindow({
    title: 'Kintsugi', show: !hidden, width: 1460, height: 950, minWidth: 860, minHeight: 600,
    backgroundColor: '#121211', autoHideMenuBar: true,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true, nodeIntegration: false }
  })
  session.defaultSession.setPermissionRequestHandler((_wc, _permission, callback) => callback(false))
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  window.webContents.on('will-navigate', event => event.preventDefault())
  window.webContents.on('before-input-event', (event, input) => {
    if (terminals.size && input.key === 'F5') event.preventDefault()
  })
  window.on('close', onClose)
  window.on('show', () => send('log:changed'))
  window.loadFile(page)
}

handle('initial', () => {
  const launch = initial
  initial = null
  return { launch, commands, background:backgroundSettings() }
})
handle('background:change', (key, value) => {
  if (typeof value !== 'boolean') throw Error('Invalid background preference.')
  if (key === 'startWithWindows') background.setStartup(value)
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
handle('issues:list', (repo, state, page) => require('./github').publicIssues(repo,state,page))
handle('issues:web', (repo, number) => {
  const url = require('./github').issueURL(repo,number)
  if (confirm('Open GitHub in your browser?', url, 'Open GitHub')) return require('electron').shell.openExternal(url)
})
handle('log:change', (op, data) => log.change(op, data))
handle('folder', async () => {
  const result = await dialog.showOpenDialog(window, { properties: ['openDirectory'] })
  return result.filePaths[0]
})
handle('copy', text => {
  if (typeof text === 'string') clipboard.writeText(text)
})
handle('fullscreen', () => window.setFullScreen(!window.isFullScreen()))
handle('start', (folder, team, fullscreen) => {
  if (terminals.size) throw Error('Close the current workspace first.')
  if (typeof folder !== 'string' || !path.isAbsolute(folder) || !Array.isArray(team) ||
      team.length !== 3 || !team.every(c => commands.includes(c))) throw Error('Invalid launch configuration')
  const cwd = fs.realpathSync(folder)
  if (!fs.statSync(cwd).isDirectory()) throw Error('Choose a directory.')
  if (!confirm('Start three terminals?', `${cwd}\n\n${team.join('  •  ')}\n\nPowerShell loads your profile. Each session runs with your Windows permissions. Only open trusted folders.`, 'Start terminals')) return false
  try {
    team.forEach((command, id) => spawnPane(id, cwd, command))
  } catch (error) {
    stopAll()
    throw error
  }
  workspacePath = cwd
  if (fullscreen) window.setFullScreen(true)
  return cwd
})
handle('session:new', (id, command) => {
  if (!workspacePath || !Number.isSafeInteger(id) || id < 3 || terminals.has(id) ||
      !commands.includes(command)) throw Error('Invalid session')
  if (terminals.size >= 9) throw Error('Stop a parked session first. Up to nine shells can run.')
  if (!confirm('Start another session?', workspacePath + '\n\nWindows PowerShell · ' + command +
      '\nThe previous session stays open. These processes share the checkout and your Windows permissions.', 'Start session')) return false
  spawnPane(id, workspacePath, command)
  return true
})
handle('session:stop', id => {
  const term = terminals.get(id)
  if (!term) return true
  if (!confirm('End session ' + (id + 1) + '?', 'This will stop its shell and any running process.', 'Stop session')) return false
  term.kill()
  terminals.delete(id)
  return true
})
handle('stop', () => {
  if (terminals.size && !confirm('Stop this workspace?', 'This stops all visible and parked shells and their running processes.', 'Stop terminals')) return false
  stopAll()
  return true
})
ipcMain.on('pty:input', (event, id, data) => {
  if (trusted(event) && typeof data === 'string') terminals.get(id)?.write(data)
})
ipcMain.on('pty:resize', (event, id, cols, rows) => {
  if (trusted(event) && Number.isInteger(cols) && Number.isInteger(rows) &&
      cols >= 2 && rows >= 1 && cols <= 1000 && rows <= 500) {
    try { terminals.get(id)?.resize(cols, rows) } catch {}
  }
})
if (!app.requestSingleInstanceLock()) app.quit()
else {
  app.on('second-instance', (_event, argv, cwd) => {
    const launch = launchOptions(argv, cwd)
    if (argv.includes('--kin-login') && !launch) return
    if (!window) { if (launch) initial = launch; return }
    restoreWindow()
    if (launch) send('open', launch)
  })
  app.on('before-quit', () => { quitting = true })
  app.whenReady().then(openWindow)
  app.on('window-all-closed', () => app.quit())
}
