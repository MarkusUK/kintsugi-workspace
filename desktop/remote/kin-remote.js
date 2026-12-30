'use strict'
window.__KIN_REMOTE__ = true

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('/sw.js').catch(() => {})
}

;(function initKinRemote() {
  const listeners = new Map()
  const emit = (channel, data) => {
    const set = listeners.get(channel)
    if (!set) return
    for (const fn of set) {
      try { fn(data) } catch (err) { console.error('kin-remote listener error:', channel, err) }
    }
  }
  const listen = channel => fn => {
    if (!listeners.has(channel)) listeners.set(channel, new Set())
    listeners.get(channel).add(fn)
  }

  let ws = null
  let clientId = ''
  let connectionState = 'connecting'
  let reconnectDelay = 600
  let reconnectTimer = null
  let pingTimer = null
  let pongTimer = null
  let deviceInfo = null
  let lastCopiedText = ''
  let lastCopiedAt = 0
  let clipBarTimer = null

  async function copyToLocalClipboard(text) {
    if (typeof text !== 'string' || !text.length) return false
    if (navigator.clipboard?.writeText) {
      try {
        await navigator.clipboard.writeText(text)
        return true
      } catch {}
    }
    try {
      const ta = document.createElement('textarea')
      ta.value = text
      ta.setAttribute('readonly', '')
      ta.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0'
      document.body.append(ta)
      ta.focus()
      ta.select()
      const ok = document.execCommand('copy')
      ta.remove()
      return !!ok
    } catch {
      return false
    }
  }

  function dismissClipboardBar() {
    clearTimeout(clipBarTimer)
    clipBarTimer = null
    const bar = document.getElementById('remoteClipboardBar')
    if (bar) bar.hidden = true
  }

  function showClipboardFallbackBar(text) {
    if (!document.body || !text) return
    let bar = document.getElementById('remoteClipboardBar')
    if (!bar) {
      bar = document.createElement('div')
      bar.id = 'remoteClipboardBar'
      bar.setAttribute('role', 'status')
      document.body.append(bar)
    }
    const preview = text.replace(/\s+/g, ' ').trim().slice(0, 72)
    const esc = s => String(s ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
    bar.innerHTML =
      `<span class="rcbText"><strong>Copied on PC</strong><span>${esc(preview)}${text.length > 72 ? '…' : ''}</span></span>` +
      `<button type="button" class="cta rcbCopyBtn">Copy here</button>` +
      `<button type="button" class="tool rcbCloseBtn" aria-label="Dismiss">×</button>`
    bar.hidden = false
    bar.querySelector('.rcbCopyBtn').onclick = async () => {
      const ok = await copyToLocalClipboard(text)
      dismissClipboardBar()
      emit('app:toast', ok ? 'Copied to this device' : 'Could not access clipboard')
    }
    bar.querySelector('.rcbCloseBtn').onclick = dismissClipboardBar
    clearTimeout(clipBarTimer)
    clipBarTimer = setTimeout(dismissClipboardBar, 12000)
  }

  async function receiveTerminalClipboard(text) {
    if (typeof text !== 'string' || !text.length) return false
    const now = Date.now()
    if (text === lastCopiedText && now - lastCopiedAt < 2000) return true
    lastCopiedText = text
    lastCopiedAt = now
    const ok = await copyToLocalClipboard(text)
    if (ok) {
      dismissClipboardBar()
      emit('app:toast', 'Copied to this device')
      return true
    }
    showClipboardFallbackBar(text)
    return false
  }
  let remoteHostInfo = {
    label: 'Remote PC',
    accent: 'jade',
    theme: {
      id: 'jade', name: 'Jade / Cyan',
      accent: '#67d5c2', chip: '#17302c', line: '#2d5750',
      bg: '#101517', surface: '#151c1f', on: '#0a1816',
      cursor: '#67d5c2', selection: '#2b7a6d99'
    }
  }

  function applyRemoteTheme(meta) {
    if (meta && typeof meta === 'object') {
      remoteHostInfo = {
        label: meta.label || remoteHostInfo.label,
        accent: meta.accent || remoteHostInfo.accent,
        theme: meta.theme || remoteHostInfo.theme
      }
    }
    const t = remoteHostInfo.theme || {}
    const targets = [document.documentElement, document.body].filter(Boolean)
    document.documentElement.dataset.remoteAccent = remoteHostInfo.accent || 'jade'
    for (const el of targets) {
      if (t.accent) {
        el.style.setProperty('--accent', t.accent)
        el.style.setProperty('--remote-accent', t.accent)
        el.style.setProperty('--scroll-active', t.accent)
        el.style.setProperty('--scroll-hover', t.accent)
      }
      if (t.chip) el.style.setProperty('--chip', t.chip)
      if (t.line) {
        el.style.setProperty('--line', t.line)
        el.style.setProperty('--remote-line', t.line)
      }
      if (t.bg) {
        el.style.setProperty('--bg', t.bg)
        el.style.setProperty('--remote-bg', t.bg)
      }
      if (t.surface) {
        el.style.setProperty('--panel', t.surface)
        el.style.setProperty('--remote-surface', t.surface)
      }
      if (t.on) el.style.setProperty('--on', t.on)
      if (t.cursor) el.style.setProperty('--remote-cursor', t.cursor)
      if (t.selection) el.style.setProperty('--remote-selection', t.selection)
    }
    document.title = `[${remoteHostInfo.label}] Kintsugi Remote`
    const fav = document.querySelector('link[rel="icon"]')
    if (fav) fav.href = `/remote/icon.svg?v=${encodeURIComponent(remoteHostInfo.accent || 'jade')}`
    const themeMeta = document.querySelector('meta[name="theme-color"]')
    if (themeMeta && t.surface) themeMeta.content = t.surface
    window.dispatchEvent(new CustomEvent('kin:remote-meta', { detail: remoteHostInfo }))
  }
  applyRemoteTheme(remoteHostInfo)

  function openRemoteFolderBrowser() {
    return new Promise(resolve => {
      let box = document.getElementById('folderBrowserDialog')
      if (!box) {
        box = document.createElement('dialog')
        box.id = 'folderBrowserDialog'
        box.className = 'kinConfirm folderBrowserDialog'
        box.setAttribute('aria-labelledby', 'fb-title')
        document.body.append(box)
      }
      let settled = false
      let currentPath = ''
      let parentPath = null
      let allFolders = []
      let roots = []

      const done = value => {
        if (settled) return
        settled = true
        box.oncancel = null
        if (box.open) box.close()
        resolve(value || '')
      }
      const esc = s => String(s ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')

      box.innerHTML = `
        <div class="confirmHead fbHead">
          <span class="confirmIcon">${typeof icon === 'function' ? icon('folder') : ''}</span>
          <div class="confirmTitleWrap">
            <h2 id="fb-title">Browse ${esc(remoteHostInfo.label)} folders</h2>
            <span class="confirmBadge">Remote PC filesystem</span>
          </div>
          <button type="button" class="tool confirmDismiss" id="fbClose" title="Close" aria-label="Close">${typeof icon === 'function' ? icon('close') : '×'}</button>
        </div>
        <div id="fbRoots" class="fbRoots"></div>
        <form id="fbPathForm" class="fbPathForm">
          <button type="button" class="plain fbUpBtn" id="fbUp" disabled title="Parent folder">↑ Up</button>
          <input type="text" id="fbPathInput" spellcheck="false" autocomplete="off" placeholder="C:\\GitHub">
          <button type="submit" class="plain">Go</button>
        </form>
        <div class="fbFilterRow">
          <input type="search" id="fbFilter" placeholder="Filter folders in current directory…" aria-label="Filter folders">
          <span id="fbCount" class="muted"></span>
        </div>
        <p id="fbError" class="fbError" role="alert"></p>
        <div id="fbList" class="fbList"><p class="muted">Loading folders…</p></div>
        <div class="actions confirmActions fbActions">
          <button type="button" class="plain" id="fbCancel">Cancel</button>
          <button type="button" class="cta" id="fbSelectCurrent">Select this folder</button>
        </div>`

      const rootsEl = box.querySelector('#fbRoots')
      const pathInput = box.querySelector('#fbPathInput')
      const upBtn = box.querySelector('#fbUp')
      const filterInput = box.querySelector('#fbFilter')
      const countEl = box.querySelector('#fbCount')
      const errEl = box.querySelector('#fbError')
      const listEl = box.querySelector('#fbList')
      const selectCurBtn = box.querySelector('#fbSelectCurrent')

      function renderFolders() {
        const q = filterInput.value.trim().toLowerCase()
        const matches = q ? allFolders.filter(f => f.name.toLowerCase().includes(q)) : allFolders
        countEl.textContent = matches.length + ' folder' + (matches.length === 1 ? '' : 's')
        if (!matches.length) {
          listEl.innerHTML = `<p class="muted fbEmpty">${q ? 'No folders match that filter.' : 'No subfolders here — click Select this folder to choose the current path.'}</p>`
          return
        }
        listEl.innerHTML = matches.map((f, idx) => `
          <div class="fbRow">
            <button type="button" class="fbOpenBtn" data-fb-open="${idx}" title="${esc(f.path)}">
              <span class="fbIco">${typeof icon === 'function' ? icon('folder') : ''}</span>
              <span class="fbName">${esc(f.name)}</span>
              ${f.isGit ? '<span class="fbGitBadge">Git</span>' : ''}
            </button>
            <button type="button" class="plain fbPickBtn" data-fb-pick="${idx}">Select</button>
          </div>`).join('')
        listEl.querySelectorAll('[data-fb-open]').forEach(btn => {
          btn.onclick = () => loadDir(matches[Number(btn.dataset.fbOpen)].path)
        })
        listEl.querySelectorAll('[data-fb-pick]').forEach(btn => {
          btn.onclick = () => done(matches[Number(btn.dataset.fbPick)].path)
        })
      }

      function renderRoots() {
        rootsEl.innerHTML = roots.map((r, idx) => `
          <button type="button" class="fbRootChip${currentPath.toLowerCase() === r.path.toLowerCase() ? ' active' : ''}" data-fb-root="${idx}" title="${esc(r.path)}">${esc(r.label)}</button>`).join('')
        rootsEl.querySelectorAll('[data-fb-root]').forEach(btn => {
          btn.onclick = () => loadDir(roots[Number(btn.dataset.fbRoot)].path)
        })
      }

      async function loadDir(dir = '') {
        errEl.textContent = ''
        listEl.innerHTML = '<p class="muted fbEmpty">Loading folders…</p>'
        try {
          const data = await api('/api/fs/list', 'POST', { dir })
          currentPath = data.cwd
          parentPath = data.parent
          roots = Array.isArray(data.roots) ? data.roots : []
          allFolders = Array.isArray(data.folders) ? data.folders : []
          pathInput.value = currentPath
          upBtn.disabled = !parentPath
          filterInput.value = ''
          renderRoots()
          renderFolders()
          listEl.scrollTop = 0
        } catch (err) {
          errEl.textContent = err.message || 'Could not list folder.'
          listEl.innerHTML = '<p class="muted fbEmpty">Enter a valid folder path above or pick a drive/root chip.</p>'
        }
      }

      box.querySelector('#fbClose').onclick = () => done('')
      box.querySelector('#fbCancel').onclick = () => done('')
      upBtn.onclick = () => { if (parentPath) loadDir(parentPath) }
      filterInput.oninput = renderFolders
      box.querySelector('#fbPathForm').onsubmit = event => {
        event.preventDefault()
        event.stopPropagation()
        loadDir(pathInput.value.trim())
      }
      selectCurBtn.onclick = async () => {
        const typed = pathInput.value.trim()
        if (!typed) return
        if (typed.toLowerCase() === currentPath.toLowerCase()) return done(currentPath)
        try {
          const resolved = (await api('/api/resolveFolder', 'POST', { folder: typed })).cwd
          done(resolved)
        } catch (err) {
          errEl.textContent = err.message || 'Invalid folder path.'
        }
      }
      box.oncancel = event => { event.preventDefault(); done('') }
      if (!box.open) box.showModal()
      loadDir('')
    })
  }

  function setConnState(state) {
    connectionState = state
    window.dispatchEvent(new CustomEvent('kin:remote-connection', { detail: { state, clientId, device: deviceInfo } }))
  }

  async function api(route, method = 'GET', payload) {
    const res = await fetch(route, {
      method,
      credentials: 'same-origin',
      headers: payload !== undefined ? { 'Content-Type': 'application/json' } : undefined,
      body: payload !== undefined ? JSON.stringify(payload) : undefined
    })
    if (res.status === 401) {
      location.replace('/')
      throw Error('Session expired. Pair this device again.')
    }
    const body = await res.json().catch(() => null)
    if (!res.ok) throw Error(body?.error || `Request failed (${res.status})`)
    return body
  }

  function wsSend(obj) {
    if (ws && ws.readyState === WebSocket.OPEN) {
      try { ws.send(JSON.stringify(obj)); return true } catch {}
    }
    return false
  }

  function sendHealthPing(socket, timeoutMs = 6000) {
    if (!socket || socket !== ws || socket.readyState !== WebSocket.OPEN) return
    if (pongTimer) return
    if (!wsSend({ type: 'ping' })) return
    pongTimer = setTimeout(() => {
      pongTimer = null
      if (ws === socket) {
        try { socket.close() } catch {}
      }
    }, timeoutMs)
  }

  function connectWs() {
    clearTimeout(reconnectTimer)
    reconnectTimer = null
    if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) return
    setConnState(clientId ? 'reconnecting' : 'connecting')
    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:'
    const socket = new WebSocket(`${proto}//${location.host}/ws`)
    ws = socket

    socket.addEventListener('open', () => {
      reconnectDelay = 600
      setConnState('connected')
      clearInterval(pingTimer)
      clearTimeout(pongTimer)
      pongTimer = null
      pingTimer = setInterval(() => sendHealthPing(socket, 6000), 15000)
    })

    socket.addEventListener('message', event => {
      if (ws === socket && pongTimer) {
        clearTimeout(pongTimer)
        pongTimer = null
      }
      let msg
      try { msg = JSON.parse(event.data) } catch { return }
      if (!msg || typeof msg !== 'object') return
      switch (msg.type) {
        case 'pong':
          break
        case 'hello':
          clientId = msg.clientId || ''
          deviceInfo = msg.device || deviceInfo
          if (msg.remoteHost) applyRemoteTheme(msg.remoteHost)
          setConnState('connected')
          if (msg.store) emit('store:changed', msg.store)
          if (msg.workspaces) emit('workspace:state', { reason: 'hello', workspaces: msg.workspaces })
          window.dispatchEvent(new CustomEvent('kin:remote-reconnected'))
          break
        case 'remote:meta':
          if (msg.remoteHost) applyRemoteTheme(msg.remoteHost)
          break
        case 'pty:data':
          emit('pty:data', { workspace: msg.workspace, id: msg.id, data: msg.data })
          break
        case 'pty:snapshot':
          window.dispatchEvent(new CustomEvent('kin:pty-snapshot', { detail: msg }))
          break
        case 'pty:exit':
          emit('pty:exit', { workspace: msg.workspace, id: msg.id, exitCode: msg.exitCode })
          break
        case 'pty:resized':
          emit('pty:resized', msg)
          break
        case 'workspace:state':
          emit('workspace:state', msg)
          break
        case 'store:changed':
          emit('store:changed', msg.all)
          break
        case 'log:changed':
          emit('log:changed')
          break
        case 'usage:changed':
          emit('usage:changed')
          break
        case 'voice:changed':
          emit('voice:changed')
          break
        case 'toast':
          emit('app:toast', msg.message)
          break
        case 'agent:alert':
          emit('agent:alert', msg.alert)
          break
        case 'clipboard:copy':
          if (typeof msg.text === 'string' && msg.text.length) {
            receiveTerminalClipboard(msg.text)
          }
          break
      }
    })

    socket.addEventListener('close', event => {
      clearInterval(pingTimer)
      clearTimeout(pongTimer)
      pingTimer = null
      pongTimer = null
      if (ws === socket) ws = null
      if (event.code === 4001) {
        try { localStorage.removeItem('kin.remoteToken.v1') } catch {}
        location.replace('/')
        return
      }
      setConnState('offline')
      const wait = reconnectDelay
      reconnectDelay = Math.min(8000, Math.round(reconnectDelay * 1.6))
      reconnectTimer = setTimeout(connectWs, wait)
    })

    socket.addEventListener('error', () => {
      try { socket.close() } catch {}
    })
  }

  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) {
      if (!ws || ws.readyState !== WebSocket.OPEN) connectWs()
      else sendHealthPing(ws, 4000)
    }
  })
  window.addEventListener('online', () => {
    if (!ws || ws.readyState !== WebSocket.OPEN) connectWs()
    else sendHealthPing(ws, 4000)
  })

  async function remoteConfirm(options) {
    if (typeof window.confirmDialog === 'function') return window.confirmDialog(options)
    return window.confirm(options.title + (options.detail ? '\n\n' + options.detail : ''))
  }

  window.kinRemote = {
    get state() { return connectionState },
    get clientId() { return clientId },
    get device() { return deviceInfo },
    get host() { return remoteHostInfo },
    attach(workspace, id) { wsSend({ type: 'pty:attach', workspace, id }) },
    releaseResize() { wsSend({ type: 'pty:releaseResize' }) },
    reconnect() { connectWs() },
    async logout() {
      try { localStorage.removeItem('kin.remoteToken.v1') } catch {}
      try { await api('/api/remote/logout', 'POST', {}) } catch {}
      location.replace('/')
    }
  }

  window.kin = {
    origin: async folder => (await api('/api/issues/origin', 'POST', { folder })).slug,
    issues: (repo, state, page) => api('/api/issues/list', 'POST', { repo, state, page }),
    issueWeb: async (repo, number) => {
      const url = number === 'new'
        ? `https://github.com/${repo}/issues/new`
        : `https://github.com/${repo}/issues/${number}`
      if (await remoteConfirm({ title: 'Open GitHub in a new tab?', path: url, accept: 'Open GitHub', tone: 'cta', icon: 'arrow' })) {
        window.open(url, '_blank', 'noopener,noreferrer')
      }
    },
    openLink: async rawUrl => {
      let parsed
      try { parsed = new URL(rawUrl) } catch { throw Error('Invalid URL.') }
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') throw Error('Only http and https links can be opened.')
      if (await remoteConfirm({
        title: 'Open link in a new tab?',
        badge: parsed.host,
        path: parsed.href,
        detail: 'Links printed in terminal output can come from untrusted sources. Verify the destination before opening.',
        accept: 'Open link', tone: 'cta', icon: 'arrow'
      })) {
        window.open(parsed.href, '_blank', 'noopener,noreferrer')
      }
    },
    projectGithub: async folder => {
      const slug = (await api('/api/issues/origin', 'POST', { folder })).slug
      if (!slug) throw Error('No GitHub origin found for this project.')
      window.open('https://github.com/' + slug, '_blank', 'noopener,noreferrer')
    },
    background: async () => ({ runInTray: true, startWithWindows: false }),
    quit: async () => { throw Error('Quit Kintsugi from your PC desktop or tray icon.') },
    initial: async () => {
      const info = await api('/api/initial')
      deviceInfo = info.device || null
      if (info.remoteHost) applyRemoteTheme(info.remoteHost)
      connectWs()
      return info
    },
    list: () => api('/api/log/list'),
    change: (op, data) => api('/api/log/change', 'POST', { op, data }),
    storeSet: (key, value) => api('/api/store/set', 'POST', { key, value }),
    storeImport: async () => false,
    storeChanged: listen('store:changed'),
    workspaceList: async () => (await api('/api/workspaces')).workspaces,
    workspaceLayout: (workspace, patch) => api('/api/workspaces/layout', 'POST', { workspace, ...patch }),
    workspaceState: listen('workspace:state'),
    snapshot: (workspace, id) => api(`/api/workspaces/${workspace}/sessions/${id}/snapshot`),
    resync: (workspace, id) => api('/api/workspaces/session/resync', 'POST', { workspace, id }),
    claimResize: (workspace, id, cols, rows) => {
      wsSend({ type: 'pty:claimResize', workspace, id, cols, rows })
    },
    resized: listen('pty:resized'),
    promptInbox: (workspace, id, msgId) => api('/api/workspaces/inbox/prompt', 'POST', { workspace, id, msgId }),
    voiceStatus: () => api('/api/voice/status'),
    voiceTranscribe: async ({ blob, mimeType, prompt = '', language = '', preview = false }) => {
      const headers = { 'Content-Type': mimeType || 'audio/wav' }
      if (prompt) headers['X-Voice-Prompt'] = encodeURIComponent(prompt.slice(0, 800))
      if (language) headers['X-Voice-Lang'] = language
      if (preview) headers['X-Voice-Preview'] = '1'
      const res = await fetch('/api/voice/transcribe', {
        method: 'POST',
        credentials: 'same-origin',
        headers,
        body: blob
      })
      if (res.status === 401) {
        location.replace('/')
        throw Error('Session expired. Pair this device again.')
      }
      const body = await res.json().catch(() => null)
      if (!res.ok) throw Error(body?.error || `Whisper transcription failed (${res.status})`)
      return body
    },
    voiceChanged: listen('voice:changed'),
    gitStatus: workspace => api('/api/git/status', 'POST', { workspace }),
    gitDiff: (workspace, relPath, options = {}) => api('/api/git/diff', 'POST', { workspace, path: relPath, ...options }),
    uploadImage: async ({ blob, mimeType, filename = 'attachment' }) => {
      const resolvedMime = mimeType || blob?.type || 'image/png'
      const res = await fetch('/api/attachments/upload', {
        method: 'POST',
        credentials: 'same-origin',
        headers: {
          'Content-Type': resolvedMime,
          'X-File-Name': encodeURIComponent(filename)
        },
        body: blob
      })
      if (res.status === 401) {
        location.replace('/')
        throw Error('Session expired. Pair this device again.')
      }
      const body = await res.json().catch(() => null)
      if (!res.ok) throw Error(body?.error || `Attachment upload failed (${res.status})`)
      return body
    },
    uploadAttachment: async ({ blob, mimeType, filename = 'attachment' }) => {
      return window.kin.uploadImage({ blob, mimeType, filename })
    },
    onToast: listen('app:toast'),
    onAlert: listen('agent:alert'),
    onRequest: () => {},
    respond: () => {},
    onConfirm: () => {},
    confirmResult: () => {},
    usage: async workspace => (await api('/api/workspaces/usage', 'POST', { workspace })).usage,
    branches: async workspace => (await api('/api/workspaces/branches', 'POST', { workspace })).branches,
    directory: () => {},
    resolveFolder: async folder => (await api('/api/resolveFolder', 'POST', { folder })).cwd,
    folder: () => openRemoteFolderBrowser(),
    copy: async (text, opts = null) => {
      if (typeof text !== 'string') return false
      if (opts?.fromTerminal) return receiveTerminalClipboard(text)
      lastCopiedText = text
      lastCopiedAt = Date.now()
      return copyToLocalClipboard(text)
    },
    paste: async () => {
      try { return await navigator.clipboard.readText() } catch { return '' }
    },
    fullscreen: async value => {
      try {
        if (value && document.documentElement.requestFullscreen) await document.documentElement.requestFullscreen()
        else if (!value && document.fullscreenElement) await document.exitFullscreen()
      } catch {}
    },
    newSession: async (workspace, id, command, mode = 'park', resume = false, split = 'columns', slot = null) => {
      const addingPane = mode === 'pane'
      const ok = await remoteConfirm({
        title: addingPane ? 'Add pane to workspace?' : 'Start another session?',
        badge: command,
        detail: addingPane
          ? 'Opens a new pane in this workspace on your PC.'
          : 'Parks the current session and starts a new one on your PC.',
        accept: addingPane ? 'Add pane' : 'Start session',
        tone: 'cta', icon: 'terminal'
      })
      if (!ok) return false
      await api('/api/workspaces/session/new', 'POST', { workspace, id, command, mode, resume, split, slot, clientId })
      return true
    },
    endSession: async (workspace, id, closeSlot = false) => {
      const ok = await remoteConfirm({
        title: 'End session ' + (id + 1) + '?',
        detail: 'This will stop its shell and any running process on your PC.',
        accept: 'Stop session', tone: 'danger', icon: 'alert'
      })
      if (!ok) return false
      await api('/api/workspaces/session/stop', 'POST', { workspace, id, closeSlot })
      return true
    },
    start: (workspace, folder, team, connected = false, resume = false, layout = null) =>
      api('/api/workspaces/start', 'POST', { workspace: null, folder, team, connected, resume, layout, clientId }),
    quickTerminal: (workspace, shellName = 'PowerShell', folder = '') =>
      api('/api/workspaces/terminal', 'POST', { workspace: null, shellName, folder, clientId }),
    stop: async workspace => {
      const ok = await remoteConfirm({
        title: 'Stop this workspace on your PC?',
        detail: 'This stops its running shells and clears its workspace messages.',
        accept: 'Stop workspace', tone: 'danger', icon: 'alert'
      })
      if (!ok) return false
      await api('/api/workspaces/stop', 'POST', { workspace })
      return true
    },
    powershell: async () => { throw Error('Use Quick terminal to open a PowerShell session remotely.') },
    fullscreenChanged: listen('fullscreen:changed'),
    input: (workspace, id, data) => {
      if (!wsSend({ type: 'pty:input', workspace, id, data })) {
        api('/api/workspaces/input', 'POST', { workspace, id, data, clientId }).catch(() => {})
      }
    },
    ack: () => {},
    resize: (workspace, id, cols, rows) => { wsSend({ type: 'pty:resize', workspace, id, cols, rows }) },
    changed: listen('log:changed'),
    usageChanged: listen('usage:changed'),
    output: listen('pty:data'),
    exit: listen('pty:exit'),
    open: listen('open')
  }
})()
