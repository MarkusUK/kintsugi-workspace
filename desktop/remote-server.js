'use strict'
const http = require('node:http')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const crypto = require('node:crypto')
const { WebSocketServer } = require('ws')
const { getGitStatus, getGitFileDiff } = require('./git-diff')
const { saveAttachment, attachmentLimitForMime } = require('./attachments')

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2'
}

const WS_MAX_BUFFERED = 512 * 1024
const MAX_CLIPBOARD_SYNC_CHARS = 512 * 1024
const FOCUS_SEQ_RE = /^(?:\x1b\[[IO])+$/

function readJsonBody(req, maxBytes = 2 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let total = 0
    const chunks = []
    req.on('data', chunk => {
      total += chunk.length
      if (total > maxBytes) {
        reject(Error('Payload too large'))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      try {
        const raw = Buffer.concat(chunks).toString('utf8')
        resolve(raw ? JSON.parse(raw) : {})
      } catch {
        reject(Error('Invalid JSON payload'))
      }
    })
    req.on('error', reject)
  })
}

function readRawBody(req, maxBytes = 20 * 1024 * 1024, tooLargeMessage = null) {
  return new Promise((resolve, reject) => {
    let total = 0
    const chunks = []
    req.on('data', chunk => {
      total += chunk.length
      if (total > maxBytes) {
        const fallback = `Payload too large (max ${Math.round(maxBytes / (1024 * 1024))} MB).`
        reject(Error(tooLargeMessage || fallback))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => resolve(Buffer.concat(chunks)))
    req.on('error', reject)
  })
}

function sendJson(res, status, data, headers = {}) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...headers
  })
  res.end(JSON.stringify(data))
}

function isSecureRequest(req) {
  const proto = String(req.headers['x-forwarded-proto'] || '').toLowerCase()
  return proto === 'https' || !!req.socket?.encrypted
}

function originAllowed(req) {
  const origin = req.headers.origin
  if (!origin) return true
  try {
    const parsed = new URL(origin)
    const hostHeader = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim()
    if (!hostHeader) return false
    return parsed.host.toLowerCase() === hostHeader.toLowerCase()
  } catch {
    return false
  }
}

function sendStaticFile(res, filePath, cacheControl = 'no-cache') {
  fs.readFile(filePath, (err, buf) => {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' })
      res.end('Not found')
      return
    }
    const ext = path.extname(filePath).toLowerCase()
    res.writeHead(200, {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Cache-Control': cacheControl,
      'X-Content-Type-Options': 'nosniff'
    })
    res.end(buf)
  })
}

function createRemoteServer({
  host,
  store,
  auth,
  log,
  github,
  whisper = null,
  readHostClipboard = null,
  clipboardPollMs = 300,
  clipboardWindowMs = 8000,
  appVersion = '0.0.0',
  desktopDir = __dirname,
  onClientsChanged = () => {}
}) {
  const rootDir = path.resolve(desktopDir, '..')
  const remoteDir = path.join(desktopDir, 'remote')
  let server = null
  let wss = null
  let listeningPort = null
  let heartbeatTimer = null
  let clipWatchTimer = null
  let clipWatchUntil = 0
  let clipWatchClientId = ''
  let clipBaseline = ''
  const clients = new Map() // ws -> { clientId, device, alive, staleSessions: Set }

  const staticRoutes = new Map([
    ['/manifest.webmanifest', path.join(remoteDir, 'manifest.webmanifest')],
    ['/sw.js', path.join(remoteDir, 'sw.js')],
    ['/remote/icon.svg', path.join(remoteDir, 'icon.svg')],
    ['/remote/pair.js', path.join(remoteDir, 'pair.js')],
    ['/remote/kin-remote.js', path.join(remoteDir, 'kin-remote.js')],
    ['/remote/mobile.css', path.join(remoteDir, 'mobile.css')],
    ['/remote/mobile.js', path.join(remoteDir, 'mobile.js')],
    ['/design/concepts/style.css', path.join(rootDir, 'design/concepts/style.css')],
    ['/design/concepts/art.js', path.join(rootDir, 'design/concepts/art.js')],
    ['/node_modules/@xterm/xterm/css/xterm.css', path.join(rootDir, 'node_modules/@xterm/xterm/css/xterm.css')],
    ['/node_modules/@xterm/xterm/lib/xterm.js', path.join(rootDir, 'node_modules/@xterm/xterm/lib/xterm.js')],
    ['/node_modules/@xterm/addon-fit/lib/addon-fit.js', path.join(rootDir, 'node_modules/@xterm/addon-fit/lib/addon-fit.js')],
    ['/node_modules/marked/lib/marked.umd.js', path.join(rootDir, 'node_modules/marked/lib/marked.umd.js')],
    ['/node_modules/dompurify/dist/purify.min.js', path.join(rootDir, 'node_modules/dompurify/dist/purify.min.js')],
    ['/desktop/desktop.css', path.join(desktopDir, 'desktop.css')],
    ['/desktop/icons.js', path.join(desktopDir, 'icons.js')],
    ['/desktop/dashboard.js', path.join(desktopDir, 'dashboard.js')],
    ['/desktop/projects.js', path.join(desktopDir, 'projects.js')],
    ['/desktop/board.js', path.join(desktopDir, 'board.js')],
    ['/desktop/issues.js', path.join(desktopDir, 'issues.js')],
    ['/desktop/memory.js', path.join(desktopDir, 'memory.js')],
    ['/desktop/messages.js', path.join(desktopDir, 'messages.js')],
    ['/desktop/voice.js', path.join(desktopDir, 'voice.js')],
    ['/desktop/alerts.js', path.join(desktopDir, 'alerts.js')],
    ['/desktop/git-drawer.js', path.join(desktopDir, 'git-drawer.js')],
    ['/desktop/terminal.js', path.join(desktopDir, 'terminal.js')]
  ])

  const publicPaths = new Set([
    '/manifest.webmanifest',
    '/sw.js',
    '/remote/icon.svg',
    '/remote/pair.js',
    '/remote/mobile.css',
    '/design/concepts/style.css',
    '/desktop/desktop.css'
  ])

  function sendToClientId(targetClientId, payload) {
    if (!targetClientId) return false
    for (const [ws, info] of clients) {
      if (info.clientId === targetClientId && ws.readyState === 1) {
        sendWs(ws, payload)
        return true
      }
    }
    return false
  }

  function safeReadHostClipboard() {
    if (typeof readHostClipboard !== 'function') return ''
    try {
      const text = readHostClipboard()
      return typeof text === 'string' ? text : ''
    } catch {
      return ''
    }
  }

  function stopHostClipboardWatch() {
    if (clipWatchTimer) {
      clearInterval(clipWatchTimer)
      clipWatchTimer = null
    }
    clipWatchUntil = 0
    clipWatchClientId = ''
  }

  function armHostClipboardWatch(targetClientId, inputData = '') {
    if (typeof readHostClipboard !== 'function' || !targetClientId) return
    if (typeof inputData === 'string' && FOCUS_SEQ_RE.test(inputData)) return
    if (!clipWatchTimer) {
      clipBaseline = safeReadHostClipboard()
    }
    clipWatchClientId = targetClientId
    clipWatchUntil = Date.now() + clipboardWindowMs
    if (clipWatchTimer) return
    clipWatchTimer = setInterval(() => {
      if (Date.now() > clipWatchUntil || !clipWatchClientId) {
        stopHostClipboardWatch()
        return
      }
      let targetOnline = false
      for (const [ws, info] of clients) {
        if (info.clientId === clipWatchClientId && ws.readyState === 1) {
          targetOnline = true
          break
        }
      }
      if (!targetOnline) {
        stopHostClipboardWatch()
        return
      }
      const current = safeReadHostClipboard()
      if (!current || current === clipBaseline) return
      clipBaseline = current
      if (current.length <= MAX_CLIPBOARD_SYNC_CHARS) {
        sendToClientId(clipWatchClientId, { type: 'clipboard:copy', text: current, source: 'host' })
      }
    }, Math.max(50, clipboardPollMs))
    clipWatchTimer.unref?.()
  }

  function sendWs(ws, payload) {
    if (ws.readyState !== 1) return
    try { ws.send(JSON.stringify(payload)) } catch {}
  }

  function broadcast(payload) {
    if (!clients.size) return
    const text = JSON.stringify(payload)
    for (const ws of clients.keys()) {
      if (ws.readyState === 1) {
        try { ws.send(text) } catch {}
      }
    }
  }

  let staleDrainTimer = null
  function scheduleStaleDrain() {
    if (staleDrainTimer) return
    staleDrainTimer = setTimeout(() => {
      staleDrainTimer = null
      let anyRemaining = false
      const snapCache = new Map()
      for (const [ws, info] of clients) {
        if (ws.readyState !== 1 || !info.staleSessions.size) continue
        if (ws.bufferedAmount > WS_MAX_BUFFERED / 2) {
          anyRemaining = true
          continue
        }
        for (const key of [...info.staleSessions]) {
          info.staleSessions.delete(key)
          let snap = snapCache.get(key)
          if (snap === undefined) {
            const [wId, sId] = key.split(':').map(Number)
            snap = host.getSnapshot(wId, sId) || null
            snapCache.set(key, snap)
          }
          if (snap) sendWs(ws, { type: 'pty:snapshot', ...snap })
        }
      }
      if (anyRemaining) scheduleStaleDrain()
    }, 180)
    staleDrainTimer.unref?.()
  }

  function broadcastPtyData({ workspace, id, data }) {
    if (!clients.size) return
    const key = workspace + ':' + id
    const text = JSON.stringify({ type: 'pty:data', workspace, id, data })
    for (const [ws, info] of clients) {
      if (ws.readyState !== 1) continue
      if (ws.bufferedAmount > WS_MAX_BUFFERED) {
        // Never block the PC's ConPTY for a sleeping or slow phone; resync via snapshot later.
        info.staleSessions.add(key)
        scheduleStaleDrain()
        continue
      }
      if (info.staleSessions.has(key)) {
        scheduleStaleDrain()
        continue
      }
      try { ws.send(text) } catch {}
    }
  }

  const onPtyData = payload => broadcastPtyData(payload)
  const onPtyExit = payload => broadcast({ type: 'pty:exit', ...payload })
  const onPtyResized = payload => broadcast({ type: 'pty:resized', ...payload })
  const onHostState = payload => broadcast({ type: 'workspace:state', ...payload })
  const onHostToast = message => broadcast({ type: 'toast', message })
  const onHostAlert = alert => broadcast({ type: 'agent:alert', alert })

  function notifyLogChanged() {
    broadcast({ type: 'log:changed' })
  }

  function notifyUsageChanged() {
    broadcast({ type: 'usage:changed' })
  }

  function notifyStoreChanged(all) {
    broadcast({ type: 'store:changed', all })
  }

  function remoteMeta() {
    const cfg = auth.settings()
    return {
      label: cfg.hostLabel,
      accent: cfg.accent,
      theme: cfg.theme
    }
  }

  function renderTintedIconSvg() {
    const theme = auth.settings().theme
    const seam = theme?.accent || '#67d5c2'
    const ring = theme?.line || '#2d5750'
    const bg = theme?.bg || '#101517'
    const disk = theme?.surface || '#151c1f'
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
  <rect width="512" height="512" rx="112" fill="${bg}"/>
  <circle cx="256" cy="256" r="196" fill="${disk}" stroke="${ring}" stroke-width="14"/>
  <g fill="none" stroke="${seam}" stroke-width="24" stroke-linecap="round" stroke-linejoin="round">
    <path d="M168 88 L216 206 L338 182 L326 84"/>
    <path d="M338 182 L442 224"/>
    <path d="M216 206 L264 274 L176 350 L84 394"/>
    <path d="M264 274 L344 434"/>
  </g>
</svg>`
  }

  let drivesCache = { at: 0, list: [] }
  async function getWindowsDrives() {
    if (process.platform !== 'win32') return [{ label: '/', path: '/' }]
    const now = Date.now()
    if (drivesCache.list.length && now - drivesCache.at < 30000) return drivesCache.list
    const letters = 'CDEFGHIJKLMNOPQRSTUVWXYZ'.split('')
    const checks = letters.map(letter => {
      const drive = letter + ':\\'
      return Promise.race([
        fs.promises.access(drive).then(() => ({ label: letter + ':', path: drive })),
        new Promise((_, reject) => setTimeout(() => reject(Error('timeout')), 600))
      ]).catch(() => null)
    })
    const results = (await Promise.all(checks)).filter(Boolean)
    drivesCache = { at: now, list: results }
    return results
  }

  async function listHostFolders(requestedDir = '') {
    let scanDirs = []
    try {
      const snap = await log.snapshot()
      if (Array.isArray(snap?.settings?.scanDirs)) scanDirs = snap.settings.scanDirs
    } catch {}
    const roots = []
    const seenRoots = new Set()
    const addRoot = async (label, dirPath) => {
      if (!dirPath) return
      try {
        const resolved = await fs.promises.realpath(dirPath)
        const st = await fs.promises.stat(resolved)
        if (!st.isDirectory()) return
        const key = resolved.toLowerCase()
        if (seenRoots.has(key)) return
        seenRoots.add(key)
        roots.push({ label, path: resolved })
      } catch {}
    }
    for (const d of scanDirs) {
      const base = d.split(/[\\/]/).filter(Boolean).pop() || d
      await addRoot(base, d)
    }
    await addRoot('Home', os.homedir())
    for (const drv of await getWindowsDrives()) {
      await addRoot(drv.label, drv.path)
    }

    const startDir = (requestedDir && typeof requestedDir === 'string' && requestedDir.trim())
      ? requestedDir.trim()
      : (roots[0]?.path || os.homedir())
    const cwd = host.workspaceDirectory(startDir)
    const parsed = path.parse(cwd)
    const parent = parsed.root.toLowerCase() === cwd.toLowerCase() ? null : path.dirname(cwd)

    let entries = []
    try {
      entries = await fs.promises.readdir(cwd, { withFileTypes: true })
    } catch (err) {
      throw Error('Cannot read folder: ' + (err.message || err))
    }

    const dirEntries = entries.filter(e => e.isDirectory() && !e.name.startsWith('.') && !e.name.startsWith('$') && !/^System Volume Information$/i.test(e.name))
    const folders = []
    for (let i = 0; i < dirEntries.length; i += 16) {
      const batch = dirEntries.slice(i, i + 16)
      const checked = await Promise.all(batch.map(async entry => {
        const fullPath = path.join(cwd, entry.name)
        let isGit = false
        try {
          await fs.promises.access(path.join(fullPath, '.git'))
          isGit = true
        } catch {}
        return { name: entry.name, path: fullPath, isGit }
      }))
      folders.push(...checked)
    }
    folders.sort((a, b) => Number(b.isGit) - Number(a.isGit) || a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }))
    return { cwd, parent, roots, folders }
  }

  function notifyWhisperChanged() {
    broadcast({ type: 'voice:changed' })
  }

  function notifyRemoteMetaChanged() {
    broadcast({ type: 'remote:meta', remoteHost: remoteMeta() })
  }

  function revokeDeviceConnections(deviceId) {
    for (const [ws, info] of clients) {
      if (!deviceId || info.device.id === deviceId) {
        try { ws.close(4001, 'Device revoked') } catch {}
      }
    }
  }

  async function handleHttp(req, res) {
    let urlObj
    try {
      urlObj = new URL(req.url, 'http://127.0.0.1')
    } catch {
      return sendJson(res, 400, { error: 'Invalid URL' })
    }
    const pathname = urlObj.pathname

    if (req.method !== 'GET' && req.method !== 'HEAD' && !originAllowed(req)) {
      return sendJson(res, 403, { error: 'Cross-origin request denied' })
    }

    // Dynamically tinted remote icon matching active Remote accent color
    if (req.method === 'GET' && pathname === '/remote/icon.svg') {
      const svg = renderTintedIconSvg()
      res.writeHead(200, {
        'Content-Type': 'image/svg+xml; charset=utf-8',
        'Cache-Control': 'no-cache',
        'X-Content-Type-Options': 'nosniff'
      })
      res.end(svg)
      return
    }

    // Public pairing & PWA shell routes
    if (req.method === 'GET' && publicPaths.has(pathname)) {
      return sendStaticFile(res, staticRoutes.get(pathname))
    }

    if (req.method === 'GET' && pathname === '/api/remote/session') {
      const device = auth.verifyRequest(req)
      return sendJson(res, 200, {
        authenticated: !!device,
        device: device || null,
        version: appVersion,
        remoteHost: remoteMeta()
      })
    }

    if (req.method === 'POST' && pathname === '/api/remote/pair') {
      try {
        const body = await readJsonBody(req, 16 * 1024)
        const result = auth.redeemPairing(body.code || body.token, {
          name: body.name,
          userAgent: req.headers['user-agent'] || ''
        })
        onClientsChanged()
        return sendJson(res, 200, { ok: true, device: result.device, token: result.token }, {
          'Set-Cookie': auth.sessionCookie(result.token, isSecureRequest(req))
        })
      } catch (err) {
        return sendJson(res, 401, { ok: false, error: err.message })
      }
    }

    if (req.method === 'POST' && pathname === '/api/remote/restore') {
      const authHeader = String(req.headers.authorization || '')
      const rawToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : ''
      const device = rawToken ? auth.verifyToken(rawToken) : null
      if (!device) {
        return sendJson(res, 401, { ok: false, error: 'Saved device session is no longer valid.' }, {
          'Set-Cookie': auth.clearCookie(isSecureRequest(req))
        })
      }
      return sendJson(res, 200, { ok: true, device }, {
        'Set-Cookie': auth.sessionCookie(rawToken, isSecureRequest(req))
      })
    }

    if (req.method === 'POST' && pathname === '/api/remote/logout') {
      const current = auth.verifyRequest(req)
      if (current) {
        auth.revokeDevice(current.id)
        revokeDeviceConnections(current.id)
        onClientsChanged()
      }
      return sendJson(res, 200, { ok: true }, {
        'Set-Cookie': auth.clearCookie(isSecureRequest(req))
      })
    }

    if (req.method === 'GET' && (pathname === '/' || pathname === '/index.html')) {
      const device = auth.verifyRequest(req)
      const file = device ? path.join(remoteDir, 'index.html') : path.join(remoteDir, 'pair.html')
      return sendStaticFile(res, file, 'no-store')
    }

    // Everything below requires an authenticated paired device.
    const device = auth.verifyRequest(req)
    if (!device) {
      if (pathname.startsWith('/api/')) return sendJson(res, 401, { error: 'Authentication required' })
      res.writeHead(302, { Location: '/' })
      res.end()
      return
    }

    if (req.method === 'GET' && staticRoutes.has(pathname)) {
      return sendStaticFile(res, staticRoutes.get(pathname))
    }

    try {
      if (req.method === 'GET' && pathname === '/api/initial') {
        return sendJson(res, 200, {
          launch: null,
          notice: '',
          version: appVersion,
          commands: [...host.commands.keys()],
          shells: [...host.shells.keys()],
          background: { runInTray: true, startWithWindows: false },
          store: store.all(),
          workspaces: host.listWorkspaces(),
          remote: true,
          remoteHost: remoteMeta(),
          device
        })
      }

      if (req.method === 'POST' && pathname === '/api/fs/list') {
        const body = await readJsonBody(req, 16 * 1024)
        return sendJson(res, 200, await listHostFolders(body.dir || ''))
      }

      if (req.method === 'GET' && pathname === '/api/log/list') {
        return sendJson(res, 200, await log.snapshot())
      }

      if (req.method === 'POST' && pathname === '/api/log/change') {
        const body = await readJsonBody(req)
        return sendJson(res, 200, await log.change(body.op, body.data))
      }

      if (req.method === 'GET' && pathname === '/api/store') {
        return sendJson(res, 200, store.all())
      }

      if (req.method === 'POST' && pathname === '/api/store/set') {
        const body = await readJsonBody(req)
        store.set(body.key, body.value)
        return sendJson(res, 200, { ok: true })
      }

      if (req.method === 'POST' && pathname === '/api/issues/origin') {
        const body = await readJsonBody(req)
        return sendJson(res, 200, { slug: await github.projectOrigin(body.folder) })
      }

      if (req.method === 'POST' && pathname === '/api/issues/list') {
        const body = await readJsonBody(req)
        return sendJson(res, 200, await github.publicIssues(body.repo, body.state, body.page, github.requestIssues))
      }

      if (req.method === 'POST' && pathname === '/api/resolveFolder') {
        const body = await readJsonBody(req)
        return sendJson(res, 200, { cwd: host.workspaceDirectory(body.folder) })
      }

      if (req.method === 'GET' && pathname === '/api/voice/status') {
        if (!whisper) return sendJson(res, 200, { enabled: false, ready: false, running: false })
        const s = await whisper.status()
        return sendJson(res, 200, {
          enabled: s.enabled,
          ready: s.ready,
          running: s.running,
          loaded: s.loaded,
          loading: s.loading,
          model: s.model,
          activeDevice: s.activeDevice,
          computeType: s.computeType,
          error: s.error
        })
      }

      if (req.method === 'POST' && pathname === '/api/voice/transcribe') {
        if (!whisper) return sendJson(res, 400, { error: 'Local Whisper is unavailable on this host.' })
        const buf = await readRawBody(req, 20 * 1024 * 1024, 'Audio payload too large (max 20 MB)')
        const mimeType = String(req.headers['content-type'] || 'audio/wav')
        const rawPrompt = String(req.headers['x-voice-prompt'] || '')
        let prompt = rawPrompt
        try { prompt = decodeURIComponent(rawPrompt) } catch {}
        const language = String(req.headers['x-voice-lang'] || '')
        const preview = req.headers['x-voice-preview'] === '1'
        const result = await whisper.transcribe(buf, { mimeType, prompt, language, preview })
        return sendJson(res, 200, result)
      }

      if (req.method === 'GET' && pathname === '/api/workspaces') {
        return sendJson(res, 200, { workspaces: host.listWorkspaces() })
      }

      if (req.method === 'POST' && pathname === '/api/workspaces/start') {
        const body = await readJsonBody(req)
        const result = host.startWorkspace({
          workspace: body.workspace ?? null,
          folder: body.folder,
          team: body.team,
          connected: body.connected === true,
          resume: body.resume === true,
          layout: body.layout || null,
          controllerId: body.clientId || ('remote:' + device.id)
        })
        return sendJson(res, 200, result)
      }

      if (req.method === 'POST' && pathname === '/api/workspaces/terminal') {
        const body = await readJsonBody(req)
        const result = host.startQuickTerminal({
          workspace: body.workspace ?? null,
          shellName: body.shellName || 'PowerShell',
          folder: body.folder || '',
          controllerId: body.clientId || ('remote:' + device.id)
        })
        return sendJson(res, 200, result)
      }

      if (req.method === 'POST' && pathname === '/api/workspaces/stop') {
        const body = await readJsonBody(req)
        return sendJson(res, 200, { ok: host.stopWorkspace(Number(body.workspace)) })
      }

      if (req.method === 'POST' && pathname === '/api/workspaces/session/new') {
        const body = await readJsonBody(req)
        const result = host.addSession(Number(body.workspace), body.id ?? null, body.command, {
          mode: body.mode || 'park',
          resume: body.resume ?? false,
          split: body.split || 'columns',
          slot: Number.isInteger(body.slot) ? body.slot : null,
          controllerId: body.clientId || ('remote:' + device.id)
        })
        return sendJson(res, 200, result)
      }

      if (req.method === 'POST' && pathname === '/api/workspaces/session/stop') {
        const body = await readJsonBody(req)
        return sendJson(res, 200, {
          ok: host.stopSession(Number(body.workspace), Number(body.id), { closeSlot: body.closeSlot === true })
        })
      }

      if (req.method === 'POST' && pathname === '/api/workspaces/session/resync') {
        const body = await readJsonBody(req, 16 * 1024)
        const snap = host.resyncSession(Number(body.workspace), Number(body.id))
        if (!snap) return sendJson(res, 404, { error: 'Session not found' })
        return sendJson(res, 200, snap)
      }

      if (req.method === 'POST' && pathname === '/api/workspaces/layout') {
        const body = await readJsonBody(req)
        return sendJson(res, 200, { ok: host.updateLayout(Number(body.workspace), body) })
      }

      if (req.method === 'POST' && pathname === '/api/workspaces/usage') {
        const body = await readJsonBody(req)
        return sendJson(res, 200, { usage: await host.getUsage(Number(body.workspace)) })
      }

      if (req.method === 'POST' && pathname === '/api/workspaces/branches') {
        const body = await readJsonBody(req)
        return sendJson(res, 200, { branches: await host.getBranches(Number(body.workspace)) })
      }

      if (req.method === 'POST' && pathname === '/api/workspaces/inbox/prompt') {
        const body = await readJsonBody(req)
        return sendJson(res, 200, host.promptInboxMessage(Number(body.workspace), Number(body.id), Number(body.msgId)))
      }

      if (req.method === 'POST' && pathname === '/api/workspaces/input') {
        const body = await readJsonBody(req)
        if (typeof body.data !== 'string' || body.data.length > 256 * 1024) {
          return sendJson(res, 400, { error: 'Invalid input payload' })
        }
        const senderId = body.clientId || ('remote:' + device.id)
        armHostClipboardWatch(senderId, body.data)
        const ok = host.writeInput(Number(body.workspace), Number(body.id), body.data, senderId)
        return sendJson(res, 200, { ok })
      }

      if (req.method === 'POST' && pathname === '/api/git/status') {
        const body = await readJsonBody(req, 16 * 1024)
        const w = host.getWorkspace(Number(body.workspace))
        if (!w || w.kind === 'terminal') return sendJson(res, 400, { error: 'Open a repository workspace to inspect Git changes.' })
        return sendJson(res, 200, await getGitStatus(w.cwd))
      }

      if (req.method === 'POST' && pathname === '/api/git/diff') {
        const body = await readJsonBody(req, 16 * 1024)
        const w = host.getWorkspace(Number(body.workspace))
        if (!w || w.kind === 'terminal') return sendJson(res, 400, { error: 'Open a repository workspace to inspect Git changes.' })
        return sendJson(res, 200, await getGitFileDiff(w.cwd, body.path, {
          staged: body.staged === true,
          untracked: body.untracked === true
        }))
      }

      if (req.method === 'POST' && pathname === '/api/attachments/upload') {
        const mimeType = String(req.headers['content-type'] || 'image/png')
        const isVideo = mimeType.split(';')[0].trim().toLowerCase().startsWith('video/')
        const maxBytes = attachmentLimitForMime(mimeType)
        const maxMb = Math.round(maxBytes / (1024 * 1024))
        const tooLargeMsg = `${isVideo ? 'Video' : 'Image'} is too large (max ${maxMb} MB).`
        const declaredLen = Number(req.headers['content-length'] || 0)
        if (Number.isFinite(declaredLen) && declaredLen > maxBytes) {
          return sendJson(res, 413, { error: tooLargeMsg })
        }
        const buf = await readRawBody(req, maxBytes, tooLargeMsg)
        const rawName = String(req.headers['x-file-name'] || (isVideo ? 'clip.mp4' : 'screenshot.png'))
        let filename = rawName
        try { filename = decodeURIComponent(rawName) } catch {}
        return sendJson(res, 200, saveAttachment(buf, { mimeType, filename }))
      }

      const snapMatch = pathname.match(/^\/api\/workspaces\/(\d+)\/sessions\/(\d+)\/snapshot$/)
      if (req.method === 'GET' && snapMatch) {
        const snap = host.getSnapshot(Number(snapMatch[1]), Number(snapMatch[2]))
        if (!snap) return sendJson(res, 404, { error: 'Workspace not found' })
        return sendJson(res, 200, snap)
      }

      return sendJson(res, 404, { error: 'Not found' })
    } catch (err) {
      return sendJson(res, 400, { error: err.message || 'Request failed' })
    }
  }

  function handleWsConnection(ws, device) {
    const clientId = 'remote:' + device.id + ':' + crypto.randomBytes(4).toString('hex')
    const info = { clientId, device, alive: true, staleSessions: new Set() }
    clients.set(ws, info)
    onClientsChanged()

    ws.on('pong', () => { info.alive = true })
    sendWs(ws, {
      type: 'hello',
      clientId,
      device,
      remoteHost: remoteMeta(),
      workspaces: host.listWorkspaces(),
      store: store.all()
    })

    ws.on('message', raw => {
      let msg
      try { msg = JSON.parse(String(raw)) } catch { return }
      if (!msg || typeof msg !== 'object') return
      try {
        switch (msg.type) {
          case 'ping':
            sendWs(ws, { type: 'pong', ts: Date.now() })
            break
          case 'pty:attach': {
            const snap = host.getSnapshot(Number(msg.workspace), Number(msg.id))
            if (snap) sendWs(ws, { type: 'pty:snapshot', ...snap })
            break
          }
          case 'pty:input':
            if (typeof msg.data === 'string' && msg.data.length <= 256 * 1024) {
              armHostClipboardWatch(clientId, msg.data)
              host.writeInput(Number(msg.workspace), Number(msg.id), msg.data, clientId)
            }
            break
          case 'pty:resize':
            host.resize(Number(msg.workspace), Number(msg.id), Number(msg.cols), Number(msg.rows), clientId, msg.force === true)
            break
          case 'pty:claimResize':
            host.claimResize(
              Number(msg.workspace),
              Number(msg.id),
              clientId,
              Number.isInteger(msg.cols) ? msg.cols : null,
              Number.isInteger(msg.rows) ? msg.rows : null
            )
            break
          case 'pty:releaseResize':
            host.releaseClient(clientId)
            break
        }
      } catch {}
    })

    ws.on('close', () => {
      clients.delete(ws)
      host.releaseClient(clientId)
      onClientsChanged()
    })
    ws.on('error', () => {
      try { ws.terminate() } catch {}
    })
  }

  let lifecycleLock = Promise.resolve()
  function withLifecycleLock(fn) {
    const run = lifecycleLock.then(fn, fn)
    lifecycleLock = run.catch(() => {})
    return run
  }

  function start(port = auth.settings().port) {
    return withLifecycleLock(async () => {
      if (server && listeningPort === port) return status()
      if (server) await stopInternal()

      const httpServer = http.createServer((req, res) => {
        handleHttp(req, res).catch(err => {
          if (!res.headersSent) sendJson(res, 500, { error: err.message || 'Internal error' })
        })
      })
      const wsServer = new WebSocketServer({ noServer: true, maxPayload: 512 * 1024 })

      httpServer.on('upgrade', (req, socket, head) => {
        let urlObj
        try { urlObj = new URL(req.url, 'http://127.0.0.1') } catch {
          socket.destroy(); return
        }
        if (urlObj.pathname !== '/ws' || !originAllowed(req)) {
          socket.write('HTTP/1.1 403 Forbidden\r\n\r\n')
          socket.destroy()
          return
        }
        const device = auth.verifyRequest(req)
        if (!device) {
          socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n')
          socket.destroy()
          return
        }
        wsServer.handleUpgrade(req, socket, head, ws => handleWsConnection(ws, device))
      })

      await new Promise((resolve, reject) => {
        httpServer.once('error', reject)
        httpServer.listen(port, '127.0.0.1', () => {
          httpServer.off('error', reject)
          resolve()
        })
      })

      server = httpServer
      wss = wsServer
      listeningPort = server.address().port

      host.on('pty:data', onPtyData)
      host.on('pty:exit', onPtyExit)
      host.on('pty:resized', onPtyResized)
      host.on('state', onHostState)
      host.on('toast', onHostToast)
      host.on('agent:alert', onHostAlert)

      heartbeatTimer = setInterval(() => {
        for (const [ws, info] of clients) {
          if (!info.alive) {
            try { ws.terminate() } catch {}
            continue
          }
          info.alive = false
          try { ws.ping() } catch {}
        }
      }, 25000)
      heartbeatTimer.unref?.()

      return status()
    })
  }

  async function stopInternal() {
    if (!server) return status()
    clearInterval(heartbeatTimer)
    heartbeatTimer = null
    clearTimeout(staleDrainTimer)
    staleDrainTimer = null
    stopHostClipboardWatch()
    host.off('pty:data', onPtyData)
    host.off('pty:exit', onPtyExit)
    host.off('pty:resized', onPtyResized)
    host.off('state', onHostState)
    host.off('toast', onHostToast)
    host.off('agent:alert', onHostAlert)

    for (const [ws, info] of clients) {
      host.releaseClient(info.clientId)
      try { ws.terminate() } catch {}
    }
    clients.clear()
    const srv = server
    const wsSrv = wss
    server = null
    wss = null
    listeningPort = null
    try { wsSrv?.close() } catch {}
    try { srv.closeAllConnections?.() } catch {}
    await new Promise(resolve => {
      const fallback = setTimeout(resolve, 1500)
      srv.close(() => { clearTimeout(fallback); resolve() })
    })
    onClientsChanged()
    return status()
  }

  function stop() {
    return withLifecycleLock(() => stopInternal())
  }

  function status() {
    return {
      running: !!server,
      port: listeningPort || auth.settings().port,
      address: listeningPort ? `http://127.0.0.1:${listeningPort}` : '',
      connectedClients: clients.size,
      activeDevices: [...new Map([...clients.values()].map(c => [c.device.id, c.device])).values()]
    }
  }

  return {
    start,
    stop,
    status,
    notifyLogChanged,
    notifyUsageChanged,
    notifyStoreChanged,
    notifyWhisperChanged,
    notifyRemoteMetaChanged,
    revokeDeviceConnections
  }
}

module.exports = { createRemoteServer }
