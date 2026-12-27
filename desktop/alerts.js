'use strict'
;(function initAgentAlerts() {
  const PREFS_KEY = 'kin.agentAlerts.v1'
  let prefs = { enabled: true, sound: true, notify: true }
  try {
    const saved = JSON.parse(localStorage.getItem(PREFS_KEY) || '{}')
    if (typeof saved.enabled === 'boolean') prefs.enabled = saved.enabled
    if (typeof saved.sound === 'boolean') prefs.sound = saved.sound
    if (typeof saved.notify === 'boolean') prefs.notify = saved.notify
  } catch {}

  const history = []
  let unreadCount = 0
  let chimeCtx = null
  let alertAnchor = null

  const menu = document.createElement('div')
  menu.id = 'alertsMenu'
  menu.popover = 'manual'
  document.body.append(menu)

  function savePrefs() {
    try { localStorage.setItem(PREFS_KEY, JSON.stringify(prefs)) } catch {}
  }

  function unlockAudio() {
    const Ctor = window.AudioContext || window.webkitAudioContext
    if (!Ctor) return null
    try {
      if (!chimeCtx) chimeCtx = new Ctor()
      if (chimeCtx.state === 'suspended') chimeCtx.resume().catch(() => {})
      return chimeCtx
    } catch {
      return null
    }
  }
  // Unlock Web Audio quietly on first pointer tap so mobile/laptop chimes play reliably later.
  document.addEventListener('pointerdown', () => { if (prefs.enabled && prefs.sound) unlockAudio() }, { once: true, passive: true })

  function playChime(kind = 'idle') {
    const ctx = unlockAudio()
    if (!ctx) return
    try {
      const now = ctx.currentTime
      // Warm harmonic Kintsugi bell: E5 -> B5 for finished work, G5 -> D6 for inbox mail
      const notes = kind === 'inbox' ? [783.99, 1174.66] : [659.25, 987.77]
      notes.forEach((freq, idx) => {
        const osc = ctx.createOscillator()
        const gain = ctx.createGain()
        osc.type = 'sine'
        osc.frequency.setValueAtTime(freq, now + idx * 0.11)
        gain.gain.setValueAtTime(0.0001, now + idx * 0.11)
        gain.gain.exponentialRampToValueAtTime(0.065, now + idx * 0.11 + 0.02)
        gain.gain.exponentialRampToValueAtTime(0.0001, now + idx * 0.11 + 0.48)
        osc.connect(gain)
        gain.connect(ctx.destination)
        osc.start(now + idx * 0.11)
        osc.stop(now + idx * 0.11 + 0.52)
      })
    } catch {}
  }

  function formatDuration(sec) {
    if (!sec || sec < 60) return `${sec || 1}s`
    const m = Math.floor(sec / 60)
    const s = sec % 60
    return s ? `${m}m ${s}s` : `${m}m`
  }

  function jumpToAlert(alert) {
    closeMenu()
    const w = typeof teams !== 'undefined' ? teams.get(alert.workspace) : null
    if (!w) return
    if (typeof resume === 'function') resume(w)
    const slot = w.slots.indexOf(alert.id)
    if (slot !== -1 && typeof focusPane === 'function') focusPane(slot)
  }

  function updateBellButtons() {
    document.querySelectorAll('[data-action="alerts"]').forEach(btn => {
      btn.classList.toggle('alertsMuted', !prefs.enabled)
      btn.classList.toggle('hasAlerts', unreadCount > 0)
      btn.dataset.unread = unreadCount > 0 ? String(Math.min(9, unreadCount)) : ''
      btn.title = prefs.enabled
        ? (unreadCount ? `Agent alerts · ${unreadCount} unread` : 'Agent alerts · On')
        : 'Agent alerts · Muted'
      btn.setAttribute('aria-label', btn.title)
    })
  }

  function showOsNotification(alert, title, body) {
    if (!prefs.notify || typeof Notification === 'undefined') return
    if (Notification.permission !== 'granted') return
    // Avoid double-popping OS banner if user is already staring right at this exact pane
    const lookingAtSamePane = !document.hidden && typeof page !== 'undefined' && page === 'workspace' &&
      typeof team !== 'undefined' && team?.id === alert.workspace && team.slots[team.active] === alert.id
    if (lookingAtSamePane) return
    try {
      const iconUrl = window.__KIN_REMOTE__ ? '/remote/icon.svg' : undefined
      const n = new Notification(title, {
        body,
        tag: `kin-${alert.kind}-${alert.workspace}-${alert.id}`,
        icon: iconUrl
      })
      n.onclick = () => {
        try { window.focus() } catch {}
        jumpToAlert(alert)
        n.close()
      }
    } catch {}
  }

  function handleAlert(alert) {
    if (!alert || typeof alert !== 'object') return
    const isInbox = alert.kind === 'inbox'
    const title = isInbox
      ? `Kinbox · ${alert.session}`
      : `${alert.session} finished`
    const body = isInbox
      ? `${alert.sender} in ${alert.project}: ${alert.preview || 'New message'}`
      : `${alert.project} · worked ${formatDuration(alert.workedSec)} — ready for review`

    const record = { ...alert, title, body, read: false }
    history.unshift(record)
    if (history.length > 10) history.length = 10

    const lookingAtSamePane = !document.hidden && typeof page !== 'undefined' && page === 'workspace' &&
      typeof team !== 'undefined' && team?.id === alert.workspace && team.slots[team.active] === alert.id
    if (!lookingAtSamePane) unreadCount++
    updateBellButtons()
    if (menu.matches(':popover-open')) paintMenu()

    if (!prefs.enabled) return
    if (prefs.sound) playChime(alert.kind)
    if (!isInbox && typeof toast === 'function') {
      toast(`${alert.session} finished in ${alert.project} (${formatDuration(alert.workedSec)})`)
    }
    showOsNotification(alert, title, body)
  }

  function paintMenu() {
    const notifSupported = typeof Notification !== 'undefined'
    const notifPerm = notifSupported ? Notification.permission : 'unsupported'
    const notifStatus = !notifSupported ? 'Unavailable in this browser'
      : notifPerm === 'granted' ? 'Allowed'
      : notifPerm === 'denied' ? 'Blocked in browser settings'
      : 'Click Enable to allow popups'

    menu.innerHTML = `
      <div class="inboxHead">
        <strong>${icon('bell')}<span>Agent alerts</span></strong>
        <button type="button" class="link alertsTestBtn" id="alertsTestChime">Test chime</button>
      </div>
      <div class="alertsPrefs">
        <label><input type="checkbox" id="alertsEnabled" ${prefs.enabled ? 'checked' : ''}> Alert when an agent finishes or receives Kinbox mail</label>
        <label><input type="checkbox" id="alertsSound" ${prefs.sound ? 'checked' : ''} ${prefs.enabled ? '' : 'disabled'}> Play gentle chime</label>
        <div class="alertsNotifRow">
          <label><input type="checkbox" id="alertsNotify" ${prefs.notify ? 'checked' : ''} ${prefs.enabled && notifPerm === 'granted' ? '' : 'disabled'}> Browser notifications</label>
          ${notifSupported && notifPerm === 'default' ? '<button type="button" class="plain alertsEnableNotif" id="alertsAskPerm">Enable</button>' : `<span class="muted">${h(notifStatus)}</span>`}
        </div>
      </div>
      <div class="alertsList">
        ${history.length ? history.map((item, idx) => `
          <button type="button" class="alertRow" data-alert-idx="${idx}">
            <span><strong>${h(item.title)}</strong><small class="alertSub">${h(item.body)}</small></span>
            <time>${h(clock(item.at))}</time>
          </button>`).join('') : '<p class="muted inboxEmpty">No alerts yet. You will be pinged when an agent finishes a turn.</p>'}
      </div>`

    menu.querySelector('#alertsTestChime').onclick = () => {
      playChime('idle')
      toast('Chime played')
    }
    menu.querySelector('#alertsEnabled').onchange = e => {
      prefs.enabled = !!e.target.checked
      savePrefs()
      updateBellButtons()
      paintMenu()
    }
    menu.querySelector('#alertsSound').onchange = e => {
      prefs.sound = !!e.target.checked
      savePrefs()
      if (prefs.sound) playChime('idle')
    }
    menu.querySelector('#alertsNotify').onchange = e => {
      prefs.notify = !!e.target.checked
      savePrefs()
    }
    const askBtn = menu.querySelector('#alertsAskPerm')
    if (askBtn) {
      askBtn.onclick = async () => {
        try {
          const result = await Notification.requestPermission()
          if (result === 'granted') {
            prefs.notify = true
            savePrefs()
            toast('Browser notifications enabled')
          } else {
            toast('Browser notifications not granted')
          }
          paintMenu()
        } catch {}
      }
    }
    menu.querySelectorAll('[data-alert-idx]').forEach(btn => {
      btn.onclick = () => jumpToAlert(history[Number(btn.dataset.alertIdx)])
    })
  }

  function closeMenu() {
    if (menu.matches(':popover-open')) menu.hidePopover()
    alertAnchor?.setAttribute('aria-expanded', 'false')
    alertAnchor = null
  }

  function toggleMenu(anchor) {
    if (alertAnchor === anchor && menu.matches(':popover-open')) return closeMenu()
    closeMenu()
    unreadCount = 0
    updateBellButtons()
    paintMenu()
    alertAnchor = anchor
    anchor?.setAttribute('aria-expanded', 'true')
    const rect = anchor.getBoundingClientRect()
    const below = innerHeight - rect.bottom
    menu.style.maxHeight = Math.min(440, Math.max(below, rect.top) - 12) + 'px'
    menu.showPopover({ source: anchor })
    const left = Math.max(6, Math.min(rect.right - menu.offsetWidth, innerWidth - menu.offsetWidth - 6))
    const top = menu.offsetHeight + 6 <= below ? rect.bottom + 4 : Math.max(6, rect.top - menu.offsetHeight - 4)
    menu.style.left = left + 'px'
    menu.style.top = top + 'px'
  }

  document.addEventListener('pointerdown', event => {
    if (alertAnchor && !menu.contains(event.target) && !event.target.closest('[data-action="alerts"]')) {
      closeMenu()
    }
  }, true)
  menu.addEventListener('keydown', event => {
    if (event.key === 'Escape') {
      event.preventDefault()
      const a = alertAnchor
      closeMenu()
      a?.focus()
    }
  })
  window.addEventListener('resize', closeMenu)

  kin.onAlert?.(handleAlert)

  window.kinAlerts = {
    toggleMenu,
    closeMenu,
    playChime,
    syncButtons: updateBellButtons
  }
})()
