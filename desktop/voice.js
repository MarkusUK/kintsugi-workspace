'use strict'
;(function initVoiceToTerminal() {
  const getSpeechRec = () => window.SpeechRecognition || window.webkitSpeechRecognition || null
  const SHIFT_ENTER = '\x1b[13;28;13;1;16;1_\x1b[13;28;13;0;16;1_'
  const isElectronDesktop = !window.__KIN_REMOTE__
  const isIOS = /iPad|iPhone|iPod/i.test(navigator.userAgent || '')

  let recognition = null
  let mediaRecorder = null
  let mediaStream = null
  let audioChunks = []
  let recTimer = null
  let recStartedAt = 0

  let listening = false
  let transcribing = false
  let wantListening = false
  let activeMode = 'browser' // 'whisper' | 'browser'
  let preferredEngine = localStorage.getItem('kin.voiceEngine') || 'auto' // 'auto' | 'whisper' | 'browser'
  let whisperState = { enabled: false, ready: false, running: false, model: 'large-v3-turbo', activeDevice: '' }

  let targetTextarea = null
  let baseText = ''
  let finalTranscript = ''
  let interimTranscript = ''
  let resultStartIndex = 0
  let lastResultCount = 0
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

  function buildCodingPrompt() {
    const parts = ['Kintsugi', 'Git', 'PowerShell', 'TypeScript', 'JavaScript', 'Claude', 'Codex', 'Antigravity', 'Tailscale']
    if (team?.cwd) {
      const name = String(team.cwd).split(/[\\/]/).filter(Boolean).pop()
      if (name) parts.unshift(name)
    }
    const cur = activeTarget()
    const br = cur && team?.branches?.[cur.id]?.branch
    if (br) parts.push(br)
    return parts.join(', ')
  }

  async function refreshWhisperStatus() {
    if (!kin.voiceStatus) return whisperState
    try {
      const s = await kin.voiceStatus()
      if (s && typeof s === 'object') whisperState = s
    } catch {}
    updateUiState()
    return whisperState
  }
  kin.voiceChanged?.(() => { refreshWhisperStatus() })

  function shouldUseWhisper() {
    if (preferredEngine === 'browser') return false
    if (preferredEngine === 'whisper') return !!whisperState.ready
    return !!(whisperState.enabled && whisperState.ready)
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
    if (el) {
      el.textContent = message
      el.dataset.tone = tone
    }
    const mobileHint = document.getElementById('mobileVoiceStatus')
    if (mobileHint) {
      mobileHint.textContent = message
      mobileHint.hidden = !listening && !transcribing && tone !== 'warn'
    }
  }

  function engineLabel() {
    if (shouldUseWhisper()) {
      const dev = whisperState.activeDevice ? ` · ${whisperState.activeDevice}` : ''
      return `Local Whisper (${whisperState.model || 'GPU'}${dev})`
    }
    return isElectronDesktop ? 'Desktop prompt (Win+H)' : 'Browser speech'
  }

  function updateUiState() {
    document.querySelectorAll('[data-action="voice"], #mobileVoiceBtn, #voiceToggleMic').forEach(btn => {
      btn.classList.toggle('voiceListening', listening)
      btn.classList.toggle('voiceBusy', transcribing)
      btn.setAttribute('aria-pressed', String(listening))
    })
    if (dock) {
      const micBtn = dock.querySelector('#voiceToggleMic')
      if (micBtn) {
        micBtn.disabled = transcribing
        micBtn.innerHTML = icon('mic') + `<span>${transcribing ? 'Transcribing…' : listening ? 'Stop mic' : 'Start mic'}</span>`
      }
      const cur = activeTarget()
      const badge = dock.querySelector('#voiceTargetBadge')
      if (badge) badge.textContent = cur ? cur.label + (cur.alive ? '' : ' · exited') : 'No workspace'
      const engineEl = dock.querySelector('#voiceEngineBadge')
      if (engineEl) engineEl.textContent = engineLabel()
      const engineSelect = dock.querySelector('#voiceEngineSelect')
      if (engineSelect) {
        engineSelect.value = preferredEngine
        const whisperOpt = engineSelect.querySelector('option[value="whisper"]')
        if (whisperOpt) whisperOpt.disabled = !whisperState.ready
      }
    }
    window.dispatchEvent(new CustomEvent('kin:voice-state', { detail: { listening, transcribing, mode: activeMode } }))
  }

  function pickRecorderMime() {
    if (typeof MediaRecorder === 'undefined') return ''
    const candidates = [
      'audio/webm;codecs=opus',
      'audio/webm',
      'audio/mp4',
      'audio/ogg;codecs=opus'
    ]
    return candidates.find(m => MediaRecorder.isTypeSupported?.(m)) || ''
  }

  function cleanupMediaStream() {
    clearInterval(recTimer)
    recTimer = null
    if (mediaStream) {
      for (const track of mediaStream.getTracks()) {
        try { track.stop() } catch {}
      }
      mediaStream = null
    }
  }

  async function startWhisperRecording(textarea) {
    targetTextarea = textarea
    baseText = textarea ? textarea.value : ''
    activeMode = 'whisper'
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setStatus('Microphone recording is unavailable in this browser.', 'warn')
      return false
    }
    try {
      mediaStream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true }
      })
    } catch (err) {
      setStatus('Microphone access blocked — allow mic permission to record.', 'warn')
      toast('Allow microphone access to use Local Whisper.')
      return false
    }

    const mimeType = pickRecorderMime()
    audioChunks = []
    try {
      mediaRecorder = mimeType ? new MediaRecorder(mediaStream, { mimeType }) : new MediaRecorder(mediaStream)
    } catch {
      mediaRecorder = new MediaRecorder(mediaStream)
    }
    const chosenMime = mediaRecorder.mimeType || mimeType || 'audio/webm'

    const rec = mediaRecorder
    rec.ondataavailable = event => {
      if (event.data && event.data.size > 0) audioChunks.push(event.data)
    }

    rec.onstop = async () => {
      const shouldSendAfter = rec._submitAfter === true
      const forceSubmit = rec._forceSubmit === true
      const submitEnter = rec._submitEnter !== false
      const canceled = rec._canceled === true
      cleanupMediaStream()
      listening = false
      if (mediaRecorder === rec) mediaRecorder = null
      if (canceled || !audioChunks.length) {
        updateUiState()
        return
      }
      const blob = new Blob(audioChunks, { type: chosenMime })
      audioChunks = []
      if (blob.size < 400) {
        setStatus('Recording too short — hold or speak a bit longer.', 'info')
        updateUiState()
        return
      }
      transcribing = true
      setStatus('Transcribing on local GPU Whisper…', 'info')
      updateUiState()
      try {
        let result
        if (window.__KIN_REMOTE__) {
          result = await kin.voiceTranscribe({
            blob,
            mimeType: chosenMime,
            prompt: buildCodingPrompt(),
            language: navigator.language || ''
          })
        } else {
          const buf = new Uint8Array(await blob.arrayBuffer())
          result = await kin.voiceTranscribe({
            bytes: buf,
            mimeType: chosenMime,
            prompt: buildCodingPrompt(),
            language: navigator.language || ''
          })
        }
        const text = String(result?.text || '').trim()
        if (!text) {
          setStatus('No speech detected — try speaking again.', 'info')
        } else if (targetTextarea) {
          targetTextarea.value = joinText(baseText, text)
          baseText = targetTextarea.value
          targetTextarea.dispatchEvent(new Event('input', { bubbles: true }))
          targetTextarea.scrollTop = targetTextarea.scrollHeight
          const ms = result.durationMs ? ` (${(result.durationMs / 1000).toFixed(1)}s${result.device ? ' · ' + result.device : ''})` : ''
          setStatus('Transcribed' + ms, 'ok')
          if ((forceSubmit || shouldSendAfter || autoSend) && targetTextarea.value.trim()) {
            if (sendTextToActivePane(targetTextarea.value.trim(), submitEnter)) {
              targetTextarea.value = ''
              baseText = ''
              targetTextarea.dispatchEvent(new Event('input', { bubbles: true }))
              setStatus((submitEnter ? 'Sent to terminal' : 'Inserted into terminal') + ms, 'ok')
              if (forceSubmit && !submitEnter) closeDock()
            }
          }
        }
      } catch (err) {
        setStatus('Whisper error: ' + (err.message || err), 'warn')
        toast(err.message || 'Whisper transcription failed.')
      } finally {
        transcribing = false
        updateUiState()
      }
    }

    listening = true
    recStartedAt = Date.now()
    mediaRecorder.start(250)
    const tick = () => {
      const sec = Math.floor((Date.now() - recStartedAt) / 1000)
      const mm = Math.floor(sec / 60)
      const ss = String(sec % 60).padStart(2, '0')
      setStatus(`Recording (Whisper) · ${mm}:${ss} — tap Stop to transcribe`, 'live')
    }
    tick()
    recTimer = setInterval(tick, 500)
    updateUiState()
    return true
  }

  function stopWhisperRecording(shouldAutoSend = false, cancel = false, forceSubmit = false, submitEnter = true) {
    if (!mediaRecorder) {
      cleanupMediaStream()
      listening = false
      updateUiState()
      return
    }
    mediaRecorder._submitAfter = shouldAutoSend && autoSend
    mediaRecorder._forceSubmit = forceSubmit
    mediaRecorder._submitEnter = submitEnter
    mediaRecorder._canceled = cancel
    try {
      if (mediaRecorder.state !== 'inactive') mediaRecorder.stop()
    } catch {
      cleanupMediaStream()
      listening = false
      mediaRecorder = null
      updateUiState()
    }
  }

  function stopBrowserRecognition(shouldAutoSend = false) {
    wantListening = false
    const hadSpoken = !!(finalTranscript.trim() || interimTranscript.trim())
    if (recognition) {
      try { recognition.stop() } catch {}
    }
    listening = false
    updateUiState()
    if (shouldAutoSend && autoSend && hadSpoken && targetTextarea && targetTextarea.value.trim()) {
      if (sendTextToActivePane(targetTextarea.value.trim(), true)) {
        clearInputState()
        setStatus('Sent to terminal', 'ok')
      }
    }
  }

  function stopListening(shouldAutoSend = false, cancel = false) {
    if (activeMode === 'whisper' && mediaRecorder) {
      stopWhisperRecording(shouldAutoSend, cancel)
    } else {
      stopBrowserRecognition(shouldAutoSend)
    }
  }

  function clearInputState() {
    if (targetTextarea) {
      targetTextarea.value = ''
      targetTextarea.dispatchEvent(new Event('input', { bubbles: true }))
    }
    baseText = ''
    finalTranscript = ''
    interimTranscript = ''
    // Skip any earlier continuous Web Speech API results so cleared text NEVER comes back!
    resultStartIndex = lastResultCount
  }

  function startBrowserRecognition(textarea) {
    targetTextarea = textarea
    baseText = textarea ? textarea.value : ''
    finalTranscript = ''
    interimTranscript = ''
    resultStartIndex = 0
    lastResultCount = 0
    activeMode = 'browser'

    const SpeechRec = getSpeechRec()
    if (!SpeechRec || isElectronDesktop) {
      setStatus(isElectronDesktop
        ? 'Enable Local GPU Whisper in Settings for 1-click mic, or press Win + H to voice-type here.'
        : 'Browser speech recognition is unavailable here — enable Local Whisper in Settings or use keyboard dictation.', 'info')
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
      setStatus('Listening (Browser)… speak naturally', 'live')
      updateUiState()
    }

    rec.onresult = event => {
      lastResultCount = event.results.length
      let nextFinal = ''
      let nextInterim = ''
      for (let i = resultStartIndex; i < event.results.length; i++) {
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
        setStatus('Browser speech service unavailable — enable Local Whisper in Settings or press Win + H.', 'warn')
      } else {
        wantListening = false
        setStatus('Voice error: ' + code, 'warn')
      }
    }

    rec.onend = () => {
      if (recognition !== rec) return
      if (interimTranscript.trim()) {
        finalTranscript = joinText(finalTranscript.trim(), interimTranscript.trim())
        interimTranscript = ''
        syncTextareaFromTranscript()
      }
      listening = false
      recognition = null
      if (wantListening && !isIOS) {
        baseText = targetTextarea ? targetTextarea.value : baseText
        finalTranscript = ''
        interimTranscript = ''
        resultStartIndex = 0
        lastResultCount = 0
        try {
          startBrowserRecognition(targetTextarea)
          return
        } catch {}
      }
      wantListening = false
      if (autoSend && targetTextarea && targetTextarea.value.trim() && isIOS) {
        if (sendTextToActivePane(targetTextarea.value.trim(), true)) {
          clearInputState()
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

  async function startListening(textarea) {
    if (transcribing) return false
    await refreshWhisperStatus()
    if (shouldUseWhisper()) return startWhisperRecording(textarea)
    return startBrowserRecognition(textarea)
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
          <span id="voiceEngineBadge" class="voiceEngineBadge"></span>
        </div>
        <span id="voiceStatus" class="voiceStatus">Ready</span>
        <button type="button" class="tool voiceClose" id="voiceCloseBtn" title="Close (Esc)" aria-label="Close voice bar">${icon('close')}</button>
      </div>
      <textarea id="voiceInput" rows="2" placeholder="Speak or type your prompt for the focused terminal… (Enter sends, Shift+Enter adds a newline)"></textarea>
      <div class="voiceFooter">
        <button type="button" class="plain voiceMicBtn" id="voiceToggleMic">${icon('mic')}<span>Start mic</span></button>
        <select id="voiceEngineSelect" class="voiceEngineSelect" aria-label="Voice engine" title="Voice recognition engine">
          <option value="auto">Auto engine</option>
          <option value="whisper">4090 Whisper</option>
          <option value="browser">Browser speech</option>
        </select>
        <label class="voiceAutoLabel"><input type="checkbox" id="voiceAutoSend" ${autoSend ? 'checked' : ''}> Auto-send</label>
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
      if (!listening) {
        baseText = input.value
        finalTranscript = ''
        interimTranscript = ''
      }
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
      if (listening) stopListening(true)
      else startListening(input)
    }
    dock.querySelector('#voiceEngineSelect').onchange = event => {
      preferredEngine = event.target.value
      try { localStorage.setItem('kin.voiceEngine', preferredEngine) } catch {}
      if (listening) stopListening(false, true)
      updateUiState()
    }
    dock.querySelector('#voiceAutoSend').onchange = event => {
      autoSend = !!event.target.checked
      try { localStorage.setItem('kin.voiceAutoSend', String(autoSend)) } catch {}
    }
    dock.querySelector('#voiceClearBtn').onclick = () => {
      targetTextarea = input
      clearInputState()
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
    targetTextarea = input
    if (listening && activeMode === 'whisper' && mediaRecorder) {
      // Stop recording, transcribe on 4090, and immediately send (or type) the resulting text!
      stopWhisperRecording(false, false, true, submit)
      return
    }
    if (listening) stopListening(false, false)
    const text = input.value
    if (!text.trim() && !submit) return
    if (sendTextToActivePane(text, submit)) {
      clearInputState()
      input.style.height = '54px'
      setStatus(submit ? 'Sent to terminal' : 'Inserted into terminal', 'ok')
      if (!submit) closeDock()
    }
  }

  function openDock(autoStartMic = true) {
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
    targetTextarea = input
    updateUiState()
    input.focus()
    if (autoStartMic && !listening && !transcribing) startListening(input)
  }

  function closeDock() {
    if (listening) stopListening(false, true)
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
      if (listening) stopListening(true)
      else closeDock()
    } else {
      openDock(true)
    }
  }

  function toggleForTextarea(textarea) {
    if (!textarea || transcribing) return
    if (listening && targetTextarea === textarea) {
      stopListening(false)
      return
    }
    if (listening) stopListening(false, true)
    startListening(textarea)
  }

  setTimeout(() => { refreshWhisperStatus() }, 400)

  window.kinVoice = {
    get supported() { return !!getSpeechRec() || !!whisperState.ready },
    get listening() { return listening },
    get transcribing() { return transcribing },
    toggle: toggleDock,
    open: openDock,
    close: closeDock,
    toggleForTextarea,
    clear: clearInputState,
    stop: () => stopListening(false),
    stopAndSend: () => {
      if (listening && activeMode === 'whisper' && mediaRecorder) {
        stopWhisperRecording(false, false, true, true)
        return true
      }
      if (listening) stopListening(false)
      return false
    },
    refreshStatus: refreshWhisperStatus,
    onFocusChange: () => updateUiState(),
    onLeaveWorkspace: () => {
      if (listening) stopListening(false, true)
      if (dock) dock.hidden = true
    }
  }
})()
