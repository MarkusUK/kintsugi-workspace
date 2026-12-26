'use strict'
;(function initMobileCompanion() {
  if (!window.__KIN_REMOTE__) return

  const ESCAPE_KEY = '\x1b[27;1;27;1;0;1_\x1b[27;1;27;0;0;1_'
  const SHIFT_ENTER = '\x1b[13;28;13;1;16;1_\x1b[13;28;13;0;16;1_'
  const QUICK_KEYS = [
    { label: 'Esc', seq: ESCAPE_KEY },
    { label: 'Tab', seq: '\t' },
    { label: 'Ctrl+C', seq: '\x03', cls: 'qkDanger' },
    { label: '↑', seq: '\x1b[A' },
    { label: '↓', seq: '\x1b[B' },
    { label: 'Enter', seq: '\r' },
    { label: 'Shift+↵', seq: SHIFT_ENTER },
    { label: 'y', seq: 'y\r', cls: 'qkApprove' },
    { label: 'n', seq: 'n\r', cls: 'qkDanger' },
    { label: '1', seq: '1\r' },
    { label: '2', seq: '2\r' },
    { label: '3', seq: '3\r' }
  ]

  let panMode = localStorage.getItem('kin.mobilePanMode') === 'true'
  let showQuickKeys = localStorage.getItem('kin.mobileQuickKeys') !== 'false'
  window.__KIN_MOBILE_PAN__ = panMode
  document.body.classList.toggle('mobilePanMode', panMode)

  const mobileNav = document.getElementById('mobileNav')
  const disconnectBanner = document.createElement('div')
  disconnectBanner.className = 'remoteDisconnectBanner'
  disconnectBanner.hidden = true
  disconnectBanner.innerHTML = '<span id="remoteBannerText">Reconnecting to your PC…</span><button type="button" class="plain" id="remoteReconnectBtn">Retry now</button>'
  document.body.append(disconnectBanner)
  disconnectBanner.querySelector('#remoteReconnectBtn').onclick = () => window.kinRemote?.reconnect()

  const isPhone = () => window.innerWidth < 900

  function activeSession() {
    if (!team) return null
    const slot = Math.max(0, Math.min(team.active || 0, team.slots.length - 1))
    const id = team.slots[slot]
    return { w: team, slot, id }
  }

  function applyMobileViewportMode() {
    window.__KIN_MOBILE_PAN__ = panMode
    document.body.classList.toggle('mobilePanMode', panMode)
    const active = activeSession()
    if (!active || !isPhone()) return
    const { w, id } = active
    const term = w.terms[id]
    if (!term) return
    if (panMode) {
      window.kinRemote?.releaseResize()
      const dims = w.dims?.[id]
      if (dims?.cols && dims?.rows) {
        try { term.resize(dims.cols, dims.rows) } catch {}
      }
    } else if (w.boxes[id]?.clientWidth) {
      w.fits[id]?.fit()
      kin.claimResize?.(w.id, id, term.cols, term.rows)
    }
    renderMobilePaneBar()
  }

  function ensureMobileWorkspaceChrome() {
    const ws = document.getElementById('workspace')
    if (!ws || !team || ws.hidden) return

    let paneBar = team.root.querySelector('.mobilePaneBar')
    if (!paneBar) {
      paneBar = document.createElement('div')
      paneBar.className = 'mobilePaneBar'
      const bar = team.root.querySelector('.bar')
      if (bar) bar.after(paneBar)
      else team.root.prepend(paneBar)
    }
    renderMobilePaneBar()

    let dock = document.getElementById('mobileTerminalDock')
    if (!dock) {
      dock = document.createElement('div')
      dock.id = 'mobileTerminalDock'
      dock.innerHTML = `
        <div class="quickKeysRow"${showQuickKeys ? '' : ' hidden'}>
          ${QUICK_KEYS.map((k, idx) => `<button type="button" class="qkBtn ${k.cls || ''}" data-qk="${idx}">${h(k.label)}</button>`).join('')}
        </div>
        <div class="composerRow">
          <button type="button" class="composerToggleKeys${showQuickKeys ? ' active' : ''}" id="toggleQuickKeys" title="Toggle terminal keys" aria-label="Toggle terminal keys">⌘</button>
          <button type="button" class="composerVoiceBtn" id="mobileVoiceBtn" title="Voice input" aria-label="Voice input" aria-pressed="false">${icon('mic')}</button>
          <textarea id="mobilePromptInput" rows="1" placeholder="Type or tap mic to dictate…" enterkeyhint="send"></textarea>
          <button type="button" class="cta composerSendBtn" id="mobilePromptSend">Send</button>
        </div>`
      ws.append(dock)

      dock.addEventListener('click', event => {
        const qk = event.target.closest('[data-qk]')
        if (qk) {
          const item = QUICK_KEYS[Number(qk.dataset.qk)]
          const cur = activeSession()
          if (cur && cur.w.alive[cur.id] && item) {
            kin.input(cur.w.id, cur.id, item.seq)
          }
          return
        }
        if (event.target.closest('#toggleQuickKeys')) {
          showQuickKeys = !showQuickKeys
          try { localStorage.setItem('kin.mobileQuickKeys', String(showQuickKeys)) } catch {}
          dock.querySelector('.quickKeysRow').hidden = !showQuickKeys
          dock.querySelector('#toggleQuickKeys').classList.toggle('active', showQuickKeys)
          const cur = activeSession()
          if (cur && !panMode && isPhone()) {
            setTimeout(() => {
              cur.w.fits[cur.id]?.fit()
              const t = cur.w.terms[cur.id]
              if (t) kin.claimResize?.(cur.w.id, cur.id, t.cols, t.rows)
            }, 40)
          }
          return
        }
        if (event.target.closest('#mobileVoiceBtn')) {
          const inputEl = dock.querySelector('#mobilePromptInput')
          window.kinVoice?.toggleForTextarea?.(inputEl)
          return
        }
        if (event.target.closest('#mobilePromptSend')) {
          if (window.kinVoice?.listening) window.kinVoice.stop()
          sendMobilePrompt()
        }
      })

      const input = dock.querySelector('#mobilePromptInput')
      const autoSize = () => {
        input.style.height = 'auto'
        input.style.height = Math.min(120, Math.max(40, input.scrollHeight)) + 'px'
      }
      input.addEventListener('input', autoSize)
      input.addEventListener('keydown', event => {
        if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
          event.preventDefault()
          sendMobilePrompt()
        }
      })
    } else if (dock.parentElement !== ws) {
      ws.append(dock)
    }

    // Make sure active pane class is applied on mobile
    if (isPhone()) {
      const slot = Math.max(0, Math.min(team.active || 0, team.slots.length - 1))
      team.root.querySelectorAll('.grid article').forEach(a => {
        a.classList.toggle('active', Number(a.dataset.pane) === slot)
      })
    }
  }

  function sendMobilePrompt() {
    const input = document.getElementById('mobilePromptInput')
    if (!input) return
    const text = input.value
    const cur = activeSession()
    if (!cur || !cur.w.alive[cur.id]) {
      toast('No running terminal session selected.')
      return
    }
    if (!text) {
      kin.input(cur.w.id, cur.id, '\r')
      return
    }
    const normalized = text.replace(/\r\n/g, '\n')
    // For multiline prompts in agent CLIs, send Shift+Enter between lines so it submits as one message.
    const lines = normalized.split('\n')
    const payload = lines.length > 1 ? lines.join(SHIFT_ENTER) : normalized
    kin.input(cur.w.id, cur.id, payload)
    setTimeout(() => {
      if (cur.w.alive[cur.id]) kin.input(cur.w.id, cur.id, '\r')
    }, 60)
    input.value = ''
    input.style.height = '40px'
  }

  function renderMobilePaneBar() {
    if (!team) return
    const bar = team.root.querySelector('.mobilePaneBar')
    if (!bar) return
    const now = Date.now()
    const pills = team.slots.map((id, slot) => {
      const name = team.providers[id] || ('Pane ' + (slot + 1))
      const isActive = slot === (team.active || 0)
      const busy = team.alive[id] && (team.busyUntil?.[id] || 0) > now
      const unread = team.messages.filter(m => m.to === id && !m.agentRead).length
      return `<button type="button" class="mobilePanePill${isActive ? ' active' : ''}${busy ? ' working' : ''}" data-mobile-pane="${slot}">` +
        `<i class="pillDot${team.alive[id] ? ' live' : ''}"></i>` +
        `<span>${h((slot + 1) + ' · ' + name)}</span>` +
        `${unread ? `<span class="pillMail">${unread}</span>` : ''}</button>`
    }).join('')
    const fitLabel = panMode ? 'Desktop width · Pan' : 'Fit to phone'
    const nextHtml = pills + `<button type="button" class="mobileFitBtn${panMode ? ' panActive' : ''}" data-mobile-fit>${fitLabel}</button>`
    if (bar.dataset.lastHtml === nextHtml) return
    bar.dataset.lastHtml = nextHtml
    bar.innerHTML = nextHtml
    bar.querySelectorAll('[data-mobile-pane]').forEach(btn => {
      btn.onclick = () => {
        const slot = Number(btn.dataset.mobilePane)
        focusPane(slot)
        renderMobilePaneBar()
        if (isPhone()) applyMobileViewportMode()
      }
    })
    const fitBtn = bar.querySelector('[data-mobile-fit]')
    if (fitBtn) {
      fitBtn.onclick = () => {
        panMode = !panMode
        try { localStorage.setItem('kin.mobilePanMode', String(panMode)) } catch {}
        applyMobileViewportMode()
        toast(panMode ? 'Desktop width mode — pan horizontally without resizing PC' : 'Fit to phone — terminal resized to your phone')
      }
    }
  }

  function renderMobileNav() {
    if (!mobileNav) return
    const items = [
      ['workspace', 'desk', 'Work'],
      ['dashboard', 'grid', 'Home'],
      ['activity', 'log', 'Log'],
      ['board', 'board', 'Board'],
      ['memory', 'book', 'Memory']
    ]
    const liveWorkspaces = [...teams.values()].filter(w => w.alive.some(Boolean)).length
    const anyWorking = [...teams.values()].some(w => isWorkspaceWorking(w))
    mobileNav.hidden = false
    mobileNav.innerHTML = items.map(([id, sym, label]) => {
      const badgeHtml = id === 'workspace' && liveWorkspaces
        ? `<span class="navBadge${anyWorking ? ' working' : ''}">${liveWorkspaces}</span>`
        : ''
      return `<button type="button" class="${page === id ? 'current' : ''}" data-action="page:${id}">${icon(sym)}<span>${label}</span>${badgeHtml}</button>`
    }).join('')
  }

  function injectRemoteFooter() {
    const foot = document.querySelector('aside .sidebarFoot')
    const aside = foot?.parentElement
    if (!foot || !aside || aside.querySelector('.remoteFooterStrip')) return
    const state = window.kinRemote?.state || 'connected'
    const strip = document.createElement('div')
    strip.className = 'remoteFooterStrip'
    const pill = document.createElement('span')
    pill.className = 'remoteBadge ' + state
    pill.id = 'remoteConnBadge'
    pill.innerHTML = `<i></i><span>${state === 'connected' ? 'PC live' : state}</span>`
    const logoutBtn = document.createElement('button')
    logoutBtn.type = 'button'
    logoutBtn.className = 'link remoteLogoutBtn'
    logoutBtn.textContent = 'Sign out'
    logoutBtn.onclick = () => window.kinRemote?.logout()
    strip.append(pill, logoutBtn)
    foot.before(strip)
  }

  // Handle virtual keyboard height changes cleanly on iOS Safari & Android Chrome
  function syncVisualViewport() {
    if (!window.visualViewport) return
    const vv = window.visualViewport
    document.documentElement.style.setProperty('--vv-height', Math.round(vv.height) + 'px')
    const kbOpen = isPhone() && (window.innerHeight - vv.height > 140)
    document.body.classList.toggle('kbOpen', kbOpen)
    if (kbOpen) window.scrollTo(0, 0)
    const cur = activeSession()
    if (cur && !panMode && isPhone() && cur.w.boxes[cur.id]?.clientWidth) {
      cur.w.fits[cur.id]?.fit()
    }
  }
  if (window.visualViewport) {
    window.visualViewport.addEventListener('resize', syncVisualViewport)
    window.visualViewport.addEventListener('scroll', syncVisualViewport)
  }

  // Apply fresh PTY snapshots when waking phone or reconnecting WebSocket
  window.addEventListener('kin:pty-snapshot', event => {
    const snap = event.detail
    if (!snap) return
    const w = teams.get(snap.workspace)
    const term = w?.terms[snap.id]
    if (!term) return
    if (panMode && isPhone() && snap.cols && snap.rows) {
      try { term.resize(snap.cols, snap.rows) } catch {}
    }
    if (typeof snap.data === 'string' && snap.data.length) {
      term.reset()
      term.write(snap.data)
    }
  })

  window.addEventListener('kin:remote-reconnected', () => {
    for (const w of teams.values()) {
      for (const id of w.slots) {
        if (w.terms[id]) window.kinRemote?.attach(w.id, id)
      }
    }
    refresh?.()
  })

  window.addEventListener('kin:remote-connection', event => {
    const { state } = event.detail || {}
    disconnectBanner.hidden = state === 'connected'
    const text = disconnectBanner.querySelector('#remoteBannerText')
    if (text) {
      text.textContent = state === 'reconnecting'
        ? 'Reconnecting to your PC…'
        : 'Disconnected from your PC. Check Tailscale or PC power.'
    }
    const badge = document.getElementById('remoteConnBadge')
    if (badge) {
      badge.className = 'remoteBadge ' + state
      badge.innerHTML = `<i></i><span>${state === 'connected' ? 'PC live' : state}</span>`
    }
  })

  // Refresh mobile chrome safely without re-triggering the observer on our own DOM updates
  let chromeTimer = null
  const shellEl = document.getElementById('shell')
  const observerOpts = { childList: true, subtree: true, attributes: true, attributeFilter: ['hidden', 'class'] }
  function syncChromeNow() {
    chromeTimer = null
    observer.disconnect()
    try {
      renderMobileNav()
      injectRemoteFooter()
      ensureMobileWorkspaceChrome()
    } finally {
      observer.observe(shellEl, observerOpts)
    }
  }
  function scheduleChromeSync() {
    if (chromeTimer) return
    chromeTimer = requestAnimationFrame(syncChromeNow)
  }
  const observer = new MutationObserver(scheduleChromeSync)
  observer.observe(shellEl, observerOpts)
  window.addEventListener('kin:workspaces-synced', scheduleChromeSync)
  window.addEventListener('resize', () => {
    syncVisualViewport()
    scheduleChromeSync()
  })

  setTimeout(() => {
    syncChromeNow()
    syncVisualViewport()
  }, 150)
})()
