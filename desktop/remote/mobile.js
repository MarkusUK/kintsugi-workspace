'use strict'
;(function initMobileCompanion() {
  if (!window.__KIN_REMOTE__) return

  const ESCAPE_KEY = '\x1b[27;1;27;1;0;1_\x1b[27;1;27;0;0;1_'
  const SHIFT_ENTER = '\x1b[13;28;13;1;16;1_\x1b[13;28;13;0;16;1_'
  const QUICK_KEYS = [
    { label: 'PgUp', action: 'scrollUp' },
    { label: 'PgDn', action: 'scrollDown' },
    { label: '⤓', action: 'scrollBottom', title: 'Jump to bottom' },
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

  function scrollActiveTerminal(lines) {
    const cur = activeSession()
    if (!cur) return
    const term = cur.w.terms[cur.id]
    if (!term) return
    const mouseActive = term.modes?.mouseTrackingMode && term.modes.mouseTrackingMode !== 'none'
    const altScreen = term.buffer?.active?.type === 'alternate'
    if (mouseActive || (altScreen && term.buffer.active.baseY === 0)) {
      // Send SGR mouse wheel events to TUI apps (agy, claude, codex) so their internal scroll view moves smoothly.
      const col = Math.max(2, Math.floor((term.cols || 60) / 2))
      const row = Math.max(2, Math.floor((term.rows || 24) / 2))
      const btnCode = lines < 0 ? 64 : 65
      const steps = Math.max(1, Math.min(12, Math.abs(Math.round(lines))))
      let seq = ''
      for (let i = 0; i < steps; i++) seq += `\x1b[<${btnCode};${col};${row}M`
      if (cur.w.alive[cur.id]) kin.input(cur.w.id, cur.id, seq)
    } else {
      term.scrollLines(lines)
    }
  }

  function scrollActiveToBottom() {
    const cur = activeSession()
    if (!cur) return
    const term = cur.w.terms[cur.id]
    if (!term) return
    const mouseActive = term.modes?.mouseTrackingMode && term.modes.mouseTrackingMode !== 'none'
    if (mouseActive) {
      scrollActiveTerminal(12)
    } else {
      term.scrollToBottom()
    }
  }

  // Smooth touch-drag vertical scrolling for xterm.js & mouse-tracking TUIs on iOS/Android
  const boundTouchBoxes = new WeakSet()
  function bindTouchScroll(box) {
    if (!box || boundTouchBoxes.has(box)) return
    boundTouchBoxes.add(box)
    let startY = 0
    let startX = 0
    let lastY = 0
    let accY = 0
    let tracking = false
    let horizontal = false

    box.addEventListener('touchstart', event => {
      if (!isPhone() || event.touches.length !== 1) {
        tracking = false
        return
      }
      const t = event.touches[0]
      startY = lastY = t.clientY
      startX = t.clientX
      accY = 0
      tracking = true
      horizontal = false
    }, { passive: true })

    box.addEventListener('touchmove', event => {
      if (!tracking || event.touches.length !== 1) return
      const t = event.touches[0]
      const totalDx = Math.abs(t.clientX - startX)
      const totalDy = Math.abs(t.clientY - startY)
      if (!horizontal && panMode && totalDx > 10 && totalDx > totalDy * 1.2) {
        horizontal = true
        return
      }
      if (horizontal) return
      if (totalDy < 4) return
      event.preventDefault()
      const dy = lastY - t.clientY // finger moving up => scroll down (+lines)
      lastY = t.clientY
      accY += dy
      const linePx = 18
      const steps = Math.trunc(accY / linePx)
      if (steps !== 0) {
        accY -= steps * linePx
        scrollActiveTerminal(steps)
      }
    }, { passive: false })

    const end = () => { tracking = false; horizontal = false; accY = 0 }
    box.addEventListener('touchend', end, { passive: true })
    box.addEventListener('touchcancel', end, { passive: true })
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
    const inWorkspace = !!(ws && team && !ws.hidden && isPhone())
    document.body.classList.toggle('inMobileWorkspace', inWorkspace)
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

    // Bind native touch-drag scroll to every mounted terminal box
    for (const box of team.boxes) {
      if (box) bindTouchScroll(box)
    }

    let dock = document.getElementById('mobileTerminalDock')
    if (!dock) {
      dock = document.createElement('div')
      dock.id = 'mobileTerminalDock'
      dock.innerHTML = `
        <div id="mobileVoiceStatus" class="mobileVoiceStatus" hidden></div>
        <div class="quickKeysRow"${showQuickKeys ? '' : ' hidden'}>
          ${QUICK_KEYS.map((k, idx) => `<button type="button" class="qkBtn ${k.cls || ''}" data-qk="${idx}"${k.title ? ` title="${h(k.title)}"` : ''}>${h(k.label)}</button>`).join('')}
        </div>
        <div class="composerRow">
          <button type="button" class="composerToggleKeys${showQuickKeys ? ' active' : ''}" id="toggleQuickKeys" title="Toggle terminal keys" aria-label="Toggle terminal keys">⌘</button>
          <button type="button" class="composerVoiceBtn" id="mobileVoiceBtn" title="Voice input" aria-label="Voice input" aria-pressed="false">${icon('mic')}</button>
          <button type="button" class="composerAttachBtn" id="mobileAttachBtn" title="Attach screenshot or photo" aria-label="Attach screenshot or photo">${icon('image')}</button>
          <input type="file" id="mobileImageInput" accept="image/png,image/jpeg,image/webp,image/gif" hidden>
          <textarea id="mobilePromptInput" rows="1" placeholder="Type or tap mic, then tap Send…" enterkeyhint="send"></textarea>
          <button type="button" class="cta composerSendBtn" id="mobilePromptSend">Send</button>
        </div>`
      ws.append(dock)

      dock.addEventListener('click', event => {
        const qk = event.target.closest('[data-qk]')
        if (qk) {
          const item = QUICK_KEYS[Number(qk.dataset.qk)]
          if (!item) return
          if (item.action === 'scrollUp') return scrollActiveTerminal(-8)
          if (item.action === 'scrollDown') return scrollActiveTerminal(8)
          if (item.action === 'scrollBottom') return scrollActiveToBottom()
          const cur = activeSession()
          if (cur && cur.w.alive[cur.id] && item.seq) {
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
        if (event.target.closest('#mobileAttachBtn')) {
          dock.querySelector('#mobileImageInput')?.click()
          return
        }
        if (event.target.closest('#mobilePromptSend')) {
          if (window.kinVoice?.listening && window.kinVoice.stopAndSend?.()) return
          sendMobilePrompt()
        }
      })

      const input = dock.querySelector('#mobilePromptInput')
      const mobileImg = dock.querySelector('#mobileImageInput')
      if (mobileImg) {
        mobileImg.onchange = () => {
          const file = mobileImg.files?.[0]
          mobileImg.value = ''
          if (file) window.kinVoice?.uploadImageFile?.(file, input)
        }
      }
      const autoSize = () => {
        input.style.height = 'auto'
        input.style.height = Math.min(110, Math.max(40, input.scrollHeight)) + 'px'
      }
      input.addEventListener('input', autoSize)
      input.addEventListener('focus', () => {
        setTimeout(syncVisualViewport, 80)
        setTimeout(syncVisualViewport, 280)
      })
      input.addEventListener('blur', () => {
        setTimeout(syncVisualViewport, 120)
      })
      input.addEventListener('keydown', event => {
        if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
          event.preventDefault()
          sendMobilePrompt()
        }
      })
    } else if (dock.parentElement !== ws) {
      ws.append(dock)
    }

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
    const lines = normalized.split('\n')
    const payload = lines.length > 1 ? lines.join(SHIFT_ENTER) : normalized
    kin.input(cur.w.id, cur.id, payload)
    setTimeout(() => {
      if (cur.w.alive[cur.id]) kin.input(cur.w.id, cur.id, '\r')
    }, 60)
    window.kinVoice?.clear?.()
    input.value = ''
    input.style.height = '40px'
    const label = typeof sessionName === 'function' ? sessionName(cur.w, cur.id) : ('Pane ' + (cur.slot + 1))
    toast('Sent to ' + label)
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

  function hostLabelText() {
    return window.kinRemote?.host?.label || 'Remote PC'
  }

  function injectRemoteHostChrome() {
    const label = hostLabelText()
    // 1. Sidebar host pill right under the Kintsugi logo
    const sidebarHead = document.querySelector('aside .sidebarHead')
    if (sidebarHead) {
      let tag = sidebarHead.parentElement.querySelector('.remoteSidebarBanner')
      if (!tag) {
        tag = document.createElement('div')
        tag.className = 'remoteSidebarBanner'
        sidebarHead.after(tag)
      }
      const next = `<i></i><span>${h(label)}</span><em>Remote</em>`
      if (tag.dataset.lastHtml !== next) {
        tag.dataset.lastHtml = next
        tag.innerHTML = next
      }
    }

    // 2. Workspace top bar host pill (visible even when sidebar is collapsed or fullscreen)
    const wsBar = document.querySelector('#workspace .bar')
    if (wsBar) {
      let pill = wsBar.querySelector('.remoteBarHostPill')
      if (!pill) {
        pill = document.createElement('span')
        pill.className = 'remoteBarHostPill'
        const tabs = wsBar.querySelector('.workspaceTabs')
        if (tabs) tabs.before(pill)
        else wsBar.prepend(pill)
      }
      const next = `<i></i><span>${h(label)}</span>`
      if (pill.dataset.lastHtml !== next) {
        pill.dataset.lastHtml = next
        pill.innerHTML = next
        pill.title = 'Connected to remote PC: ' + label
      }
    }
  }

  function injectRemoteFooter() {
    const foot = document.querySelector('aside .sidebarFoot')
    const aside = foot?.parentElement
    if (!foot || !aside) return
    const state = window.kinRemote?.state || 'connected'
    const label = hostLabelText()
    let strip = aside.querySelector('.remoteFooterStrip')
    if (!strip) {
      strip = document.createElement('div')
      strip.className = 'remoteFooterStrip'
      const pill = document.createElement('span')
      pill.className = 'remoteBadge ' + state
      pill.id = 'remoteConnBadge'
      const logoutBtn = document.createElement('button')
      logoutBtn.type = 'button'
      logoutBtn.className = 'link remoteLogoutBtn'
      logoutBtn.textContent = 'Sign out'
      logoutBtn.onclick = () => window.kinRemote?.logout()
      strip.append(pill, logoutBtn)
      foot.before(strip)
    }
    const badge = strip.querySelector('#remoteConnBadge')
    if (badge) {
      badge.className = 'remoteBadge ' + state
      const html = `<i></i><span>${h(state === 'connected' ? label : state)}</span>`
      if (badge.dataset.lastHtml !== html) {
        badge.dataset.lastHtml = html
        badge.innerHTML = html
      }
    }
  }

  // Keep mobile workspace pinned cleanly to the visible area above iOS/Android soft keyboards
  function syncVisualViewport() {
    if (!window.visualViewport) return
    const vv = window.visualViewport
    document.documentElement.style.setProperty('--vv-height', Math.round(vv.height) + 'px')
    document.documentElement.style.setProperty('--vv-top', Math.max(0, Math.round(vv.offsetTop)) + 'px')
    const kbOpen = isPhone() && (window.innerHeight - vv.height > 120)
    document.body.classList.toggle('kbOpen', kbOpen)
    if (kbOpen && document.body.classList.contains('inMobileWorkspace')) {
      window.scrollTo(0, 0)
    }
    const cur = activeSession()
    if (cur && !panMode && isPhone() && cur.w.boxes[cur.id]?.clientWidth) {
      cur.w.fits[cur.id]?.fit()
    }
  }
  if (window.visualViewport) {
    window.visualViewport.addEventListener('resize', syncVisualViewport)
    window.visualViewport.addEventListener('scroll', syncVisualViewport)
  }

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

  window.addEventListener('kin:remote-meta', () => {
    scheduleChromeSync()
    const t = window.kinRemote?.host?.theme
    if (t && typeof teams !== 'undefined') {
      for (const w of teams.values()) {
        for (const term of w.terms || []) {
          if (term?.options?.theme) {
            term.options.theme = {
              ...term.options.theme,
              cursor: t.cursor || t.accent || '#67d5c2',
              selectionBackground: t.selection || '#2b7a6d99'
            }
          }
        }
      }
    }
  })

  let chromeTimer = null
  const shellEl = document.getElementById('shell')
  const observerOpts = { childList: true, subtree: true, attributes: true, attributeFilter: ['hidden', 'class'] }
  function syncChromeNow() {
    chromeTimer = null
    observer.disconnect()
    try {
      renderMobileNav()
      injectRemoteHostChrome()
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
