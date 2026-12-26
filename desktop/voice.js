'use strict'
;(function initVoiceToTerminal() {
  const getSpeechRec = () => window.SpeechRecognition || window.webkitSpeechRecognition || null
  const SHIFT_ENTER = '\x1b[13;28;13;1;16;1_\x1b[13;28;13;0;16;1_'
  const isElectronDesktop = !window.__KIN_REMOTE__
  const isIOS = /iPad|iPhone|iPod/i.test(navigator.userAgent || '')

  let recognition = null
  let listening = false
  let wantListening = false
  let targetTextarea = null
  let baseText = ''
  let finalTranscript = ''
  let interimTranscript = ''
  let autoSend = localStorage.getItem('kin.voiceAutoSend') === 'true'
  let dock = null

  function activeTarget() {
    if (!team) return null
    const slot = Math.max(0, Math.min(team.active || 0, team.slots.length - 1))
    const id = team.slots[slot]
    return {
      w: team,
      slot,
      id,
      alive: !!team.alive[id],
      label: typeof sessionName === 'function' ? sessionName(team, id) : (team.providers[id] || ('Pane ' + (slot + 1)))
    }
  }

  function joinText(a, b) {
    if (!a) return b
    if (!b) return a
    return /[\s\n]$/.test(a) ? a + b : a + ' ' + b
  }

  function syncTextareaFromTranscript() {
    if (!targetTextarea) return
    const spoken = joinText(finalTranscript.trim(), interimTranscript.trim())
    const combined = joinText(baseText, spoken)
    targetTextarea.value = combined
    targetTextarea.dispatchEvent(new Event('input', { bubbles: true }))
    targetTextarea.scrollTop = targetTextarea.scrollHeight
  }

  function sendTextToActivePane(text, submit = true) {
    const cur = activeTarget()
    if (!cur || !cur.alive) {
      toast('No running terminal session selected.')
      return false
    }
    const clean = String(text || '').replace(/\r\n/g, '\n')
    if (!clean) {
      if (submit) kin.input(cur.w.id, cur.id, '\r')
      return true
    }
    const lines = clean.split('\n')
    const payload = lines.length > 1 ? lines.join(SHIFT_ENTER) : clean
    kin.input(cur.w.id, cur.id, payload)
    if (submit) {
      setTimeout(() => {
        if (cur.w.alive[cur.id]) kin.input(cur.w.id, cur.id, '\r')
      }, 60)
    }
    return true
  }

  function setStatus(message, tone = '') {
    const el = dock?.querySelector('#voiceStatus')
    if (!el) return
    el.textContent = message
    el.dataset.tone = tone
  }

  function updateUiState() {
    document.querySelectorAll('[data-action="voice"], #mobileVoiceBtn, #voiceToggleMic').forEach(btn => {
      btn.classList.toggle('voiceListening', listening)
      btn.setAttribute('aria-pressed', String(listening))
    })
    if (dock) {
      const micBtn = dock.querySelector('#voiceToggleMic')
      if (micBtn) micBtn.innerHTML = icon('mic') + `<span>${listening ? 'Stop mic' : 'Start mic'}</span>`
      const cur = activeTarget()
      const badge = dock.querySelector('#voiceTargetBadge')
      if (badge) badge.textContent = cur ? cur.label + (cur.alive ? '' : ' · exited') : 'No workspace'
    }
    window.dispatchEvent(new CustomEvent('kin:voice-state', { detail: { listening } }))
  }

  function stopRecognition(shouldAutoSend = false) {
    wantListening = false
    const hadSpoken = !!(finalTranscript.trim() || interimTranscript.trim())
    if (recognition) {
      try { recognition.stop() } catch {}
    }
    listening = false
    updateUiState()
    if (shouldAutoSend && autoSend && hadSpoken && targetTextarea && targetTextarea.value.trim()) {
      if (sendTextToActivePane(targetTextarea.value.trim(), true)) {
        targetTextarea.value = ''
        targetTextarea.dispatchEvent(new Event('input', { bubbles: true }))
        baseText = ''
        finalTranscript = ''
        interimTranscript = ''
        setStatus('Sent to terminal', 'ok')
      }
    }
  }

  function startRecognition(textarea) {
    targetTextarea = textarea
    baseText = textarea ? textarea.value : ''
    finalTranscript = ''
    interimTranscript = ''

    const SpeechRec = getSpeechRec()
    if (!SpeechRec || isElectronDesktop) {
      setStatus(isElectronDesktop
        ? 'Tip: Press Win + H on Windows to voice-type directly into this box, then press Enter to send.'
        : 'Browser speech recognition is unavailable here — use your device keyboard dictation or type below.', 'info')
      textarea?.focus()
      updateUiState()
      return false
    }

    if (recognition) {
      try { recognition.abort() } catch {}
      recognition = null
    }

    const rec = new SpeechRec()
    rec.lang = navigator.language || 'en-US'
    rec.continuous = !isIOS
    rec.interimResults = true
    rec.maxAlternatives = 1

    rec.onstart = () => {
      listening = true
      setStatus('Listening… speak naturally', 'live')
      updateUiState()
    }

    rec.onresult = event => {
      let nextFinal = ''
      let nextInterim = ''
      for (let i = 0; i < event.results.length; i++) {
        const res = event.results[i]
        const text = res[0]?.transcript || ''
        if (res.isFinal) nextFinal += text + ' '
        else nextInterim += text
      }
      finalTranscript = nextFinal
      interimTranscript = nextInterim
      syncTextareaFromTranscript()
    }

    rec.onerror = event => {
      const code = event?.error || 'unknown'
      if (code === 'aborted') return
      if (code === 'not-allowed' || code === 'service-not-allowed') {
        wantListening = false
        setStatus('Microphone permission blocked — allow mic access in your browser.', 'warn')
        toast('Allow microphone access in your browser to use voice input.')
      } else if (code === 'no-speech') {
        setStatus('No speech detected — tap mic to try again.', 'info')
      } else if (code === 'network') {
        wantListening = false
        setStatus('Browser speech service unavailable — press Win + H (Windows) or keyboard dictation.', 'warn')
      } else {
        wantListening = false
        setStatus('Voice error: ' + code, 'warn')
      }
    }

    rec.onend = () => {
      if (recognition !== rec) return
      // Commit any trailing interim text
      if (interimTranscript.trim()) {
        finalTranscript = joinText(finalTranscript.trim(), interimTranscript.trim())
        interimTranscript = ''
        syncTextareaFromTranscript()
      }
      listening = false
      recognition = null
      if (wantListening && !isIOS) {
        // Keep continuous dictation going seamlessly across browser silence cuts
        baseText = targetTextarea ? targetTextarea.value : baseText
        finalTranscript = ''
        interimTranscript = ''
        try {
          startRecognition(targetTextarea)
          return
        } catch {}
      }
      wantListening = false
      if (autoSend && targetTextarea && targetTextarea.value.trim() && isIOS) {
        if (sendTextToActivePane(targetTextarea.value.trim(), true)) {
          targetTextarea.value = ''
          targetTextarea.dispatchEvent(new Event('input', { bubbles: true }))
        }
      }
      setStatus('Paused — press Enter to send or click Start mic', '')
      updateUiState()
    }

    recognition = rec
    wantListening = true
    try {
      rec.start()
      return true
    } catch (err) {
      wantListening = false
      listening = false
      recognition = null
      setStatus('Could not start microphone: ' + (err.message || err), 'warn')
      updateUiState()
      return false
    }
  }

  function ensureDock() {
    if (dock && dock.isConnected) return dock
    dock = document.createElement('section')
    dock.id = 'voiceDock'
    dock.setAttribute('aria-label', 'Voice to terminal')
    dock.hidden = true
    dock.innerHTML = `
      <div class="voiceHead">
        <div class="voiceTitle">
          <span class="voicePulse" aria-hidden="true"></span>
          <strong>Voice to terminal</strong>
          <span id="voiceTargetBadge" class="voiceTarget"></span>
        </div>
        <span id="voiceStatus" class="voiceStatus">Ready</span>
        <button type="button" class="tool voiceClose" id="voiceCloseBtn" title="Close (Esc)" aria-label="Close voice bar">${icon('close')}</button>
      </div>
      <textarea id="voiceInput" rows="2" placeholder="Speak or type your prompt for the focused terminal… (Enter sends, Shift+Enter adds a newline)"></textarea>
      <div class="voiceFooter">
        <button type="button" class="plain voiceMicBtn" id="voiceToggleMic">${icon('mic')}<span>Start mic</span></button>
        <label class="voiceAutoLabel"><input type="checkbox" id="voiceAutoSend" ${autoSend ? 'checked' : ''}> Auto-send on stop</label>
        <div class="row voiceActions">
          <button type="button" class="plain" id="voiceClearBtn">Clear</button>
          <button type="button" class="plain" id="voiceTypeOnlyBtn" title="Insert text without pressing Enter">Type only</button>
          <button type="button" class="cta" id="voiceSendBtn">${icon('send')}Send</button>
        </div>
      </div>`
    document.body.append(dock)

    const input = dock.querySelector('#voiceInput')
    const autoSize = () => {
      input.style.height = 'auto'
      input.style.height = Math.min(160, Math.max(54, input.scrollHeight)) + 'px'
    }
    input.addEventListener('input', () => {
      autoSize()
      if (!listening) baseText = input.value
    })
    input.addEventListener('keydown', event => {
      if (event.key === 'Escape') {
        event.preventDefault()
        closeDock()
        return
      }
      if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
        event.preventDefault()
        submitDock(true)
      }
    })
    dock.querySelector('#voiceToggleMic').onclick = () => {
      if (listening) stopRecognition(true)
      else startRecognition(input)
    }
    dock.querySelector('#voiceAutoSend').onchange = event => {
      autoSend = !!event.target.checked
      try { localStorage.setItem('kin.voiceAutoSend', String(autoSend)) } catch {}
    }
    dock.querySelector('#voiceClearBtn').onclick = () => {
      input.value = ''
      baseText = ''
      finalTranscript = ''
      interimTranscript = ''
      autoSize()
      input.focus()
    }
    dock.querySelector('#voiceTypeOnlyBtn').onclick = () => submitDock(false)
    dock.querySelector('#voiceSendBtn').onclick = () => submitDock(true)
    dock.querySelector('#voiceCloseBtn').onclick = () => closeDock()
    return dock
  }

  function submitDock(submit = true) {
    const input = dock?.querySelector('#voiceInput')
    if (!input) return
    if (listening) stopRecognition(false)
    const text = input.value
    if (!text.trim() && !submit) return
    if (sendTextToActivePane(text, submit)) {
      input.value = ''
      baseText = ''
      finalTranscript = ''
      interimTranscript = ''
      input.style.height = '54px'
      setStatus(submit ? 'Sent to terminal' : 'Inserted into terminal', 'ok')
      if (!submit) closeDock()
    }
  }

  function openDock(autoStartMic = true) {
    // On mobile phones (< 900px), dictate straight into the built-in mobile Prompt Composer!
    if (window.__KIN_REMOTE__ && window.innerWidth < 900) {
      const mobileInput = document.getElementById('mobilePromptInput')
      if (mobileInput) {
        toggleForTextarea(mobileInput)
        return
      }
    }
    const el = ensureDock()
    el.hidden = false
    const input = el.querySelector('#voiceInput')
    updateUiState()
    input.focus()
    if (autoStartMic && !listening) startRecognition(input)
  }

  function closeDock() {
    if (listening) stopRecognition(false)
    if (dock) dock.hidden = true
    if (team && page === 'workspace') focusPane(team.active)
  }

  function toggleDock() {
    if (window.__KIN_REMOTE__ && window.innerWidth < 900) {
      const mobileInput = document.getElementById('mobilePromptInput')
      if (mobileInput) {
        toggleForTextarea(mobileInput)
        return
      }
    }
    if (dock && !dock.hidden) {
      if (listening) stopRecognition(true)
      else closeDock()
    } else {
      openDock(true)
    }
  }

  function toggleForTextarea(textarea) {
    if (!textarea) return
    if (listening && targetTextarea === textarea) {
      stopRecognition(false)
      return
    }
    if (listening) stopRecognition(false)
    startRecognition(textarea)
  }

  window.kinVoice = {
    get supported() { return !!getSpeechRec() },
    get listening() { return listening },
    toggle: toggleDock,
    open: openDock,
    close: closeDock,
    toggleForTextarea,
    stop: () => stopRecognition(false),
    onFocusChange: () => updateUiState(),
    onLeaveWorkspace: () => {
      if (listening) stopRecognition(false)
      if (dock) dock.hidden = true
    }
  }
})()
