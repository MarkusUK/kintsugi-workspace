'use strict'
;(function initVoiceToTerminal() {
  const getSpeechRec = () => window.SpeechRecognition || window.webkitSpeechRecognition || null
  const SHIFT_ENTER = '\x1b[13;28;13;1;16;1_\x1b[13;28;13;0;16;1_'
  const isElectronDesktop = !window.__KIN_REMOTE__
  const isIOS = /iPad|iPhone|iPod/i.test(navigator.userAgent || '')
  const TARGET_RATE = 16000

  let recognition = null
  let mediaStream = null
  let audioCtx = null
  let audioSource = null
  let audioProcessor = null
  let audioMute = null
  let pcmChunks = []
  let pcmTotalSamples = 0
  let lastPreviewSamples = 0
  let previewTimer = null
  let previewInflight = false
  let recTimer = null
  let recStartedAt = 0
  let whisperSessionId = 0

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

  function downsampleTo16k(input, inputRate) {
    if (inputRate === TARGET_RATE) return new Float32Array(input)
    const ratio = inputRate / TARGET_RATE
    const outLen = Math.max(1, Math.round(input.length / ratio))
    const out = new Float32Array(outLen)
    for (let i = 0; i < outLen; i++) {
      const start = Math.floor(i * ratio)
      const end = Math.min(input.length, Math.floor((i + 1) * ratio))
      let sum = 0
      let count = 0
      for (let j = start; j < end; j++) {
        sum += input[j]
        count++
      }
      out[i] = count ? sum / count : input[Math.min(start, input.length - 1)]
    }
    return out
  }

  function encodeWav16k(chunks, totalSamples) {
    const dataBytes = totalSamples * 2
    const buf = new ArrayBuffer(44 + dataBytes)
    const view = new DataView(buf)
    const writeStr = (offset, s) => { for (let i = 0; i < s.length; i++) view.setUint8(offset + i, s.charCodeAt(i)) }
    writeStr(0, 'RIFF')
    view.setUint32(4, 36 + dataBytes, true)
    writeStr(8, 'WAVE')
    writeStr(12, 'fmt ')
    view.setUint32(16, 16, true) // PCM header size
    view.setUint16(20, 1, true)  // PCM format
    view.setUint16(22, 1, true)  // mono
    view.setUint32(24, TARGET_RATE, true)
    view.setUint32(28, TARGET_RATE * 2, true)
    view.setUint16(32, 2, true)
    view.setUint16(34, 16, true) // 16-bit
    writeStr(36, 'data')
    view.setUint32(40, dataBytes, true)
    let offset = 44
    for (const chunk of chunks) {
      for (let i = 0; i < chunk.length; i++) {
        const s = Math.max(-1, Math.min(1, chunk[i]))
        view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true)
        offset += 2
      }
    }
    return new Uint8Array(buf)
  }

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

  function cleanupAudioGraph() {
    clearInterval(recTimer)
    clearInterval(previewTimer)
    recTimer = null
    previewTimer = null
    try { audioProcessor?.disconnect() } catch {}
    try { audioSource?.disconnect() } catch {}
    try { audioMute?.disconnect() } catch {}
    audioProcessor = null
    audioSource = null
    audioMute = null
    if (audioCtx) {
      try { audioCtx.close() } catch {}
      audioCtx = null
    }
    if (mediaStream) {
      for (const track of mediaStream.getTracks()) {
        try { track.stop() } catch {}
      }
      mediaStream = null
    }
  }

  async function sendWavToWhisper(wavBytes, preview = false) {
    if (window.__KIN_REMOTE__) {
      const blob = new Blob([wavBytes], { type: 'audio/wav' })
      return kin.voiceTranscribe({
        blob,
        mimeType: 'audio/wav',
        prompt: buildCodingPrompt(),
        language: navigator.language || '',
        preview
      })
    }
    return kin.voiceTranscribe({
      bytes: wavBytes,
      mimeType: 'audio/wav',
      prompt: buildCodingPrompt(),
      language: navigator.language || '',
      preview
    })
  }

  async function runWhisperLivePreview(sessionId) {
    if (!listening || activeMode !== 'whisper' || previewInflight || sessionId !== whisperSessionId) return
    // Wait until at least ~0.5s of new audio has arrived since the previous preview
    if (pcmTotalSamples < TARGET_RATE * 0.6 || pcmTotalSamples - lastPreviewSamples < TARGET_RATE * 0.5) return
    const snapshotChunks = pcmChunks.slice()
    const snapshotSamples = pcmTotalSamples
    lastPreviewSamples = snapshotSamples
    previewInflight = true
    try {
      const wav = encodeWav16k(snapshotChunks, snapshotSamples)
      const result = await sendWavToWhisper(wav, true)
      if (!listening || sessionId !== whisperSessionId) return
      const text = String(result?.text || '').trim()
      if (text && targetTextarea) {
        finalTranscript = text
        interimTranscript = ''
        syncTextareaFromTranscript()
      }
    } catch {
      // Non-fatal during live preview; final pass will report any persistent error
    } finally {
      previewInflight = false
    }
  }

  const MAX_CAPTURE_SAMPLES = TARGET_RATE * 300 // 5 min cap
  let startingMic = false

  async function startWhisperRecording(textarea) {
    if (startingMic || listening) return false
    startingMic = true
    targetTextarea = textarea
    baseText = textarea ? textarea.value : ''
    finalTranscript = ''
    interimTranscript = ''
    activeMode = 'whisper'
    const sessionId = ++whisperSessionId
    const AudioContextCtor = window.AudioContext || window.webkitAudioContext
    if (!navigator.mediaDevices?.getUserMedia || !AudioContextCtor) {
      startingMic = false
      setStatus('Microphone recording is unavailable in this browser.', 'warn')
      return false
    }
    let stream = null
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 }
      })
    } catch {
      startingMic = false
      setStatus('Microphone access blocked — allow mic permission to record.', 'warn')
      toast('Allow microphone access to use Local Whisper.')
      return false
    }
    if (sessionId !== whisperSessionId) {
      stream.getTracks().forEach(t => { try { t.stop() } catch {} })
      startingMic = false
      return false
    }
    mediaStream = stream
    pcmChunks = []
    pcmTotalSamples = 0
    lastPreviewSamples = 0
    previewInflight = false

    try {
      audioCtx = new AudioContextCtor()
      if (audioCtx.state === 'suspended') await audioCtx.resume()
      if (sessionId !== whisperSessionId) {
        cleanupAudioGraph()
        startingMic = false
        return false
      }
      audioSource = audioCtx.createMediaStreamSource(mediaStream)
      audioProcessor = audioCtx.createScriptProcessor(4096, 1, 1)
      audioMute = audioCtx.createGain()
      audioMute.gain.value = 0
      const inputRate = audioCtx.sampleRate || 48000
      audioProcessor.onaudioprocess = event => {
        if (!listening || sessionId !== whisperSessionId) return
        if (pcmTotalSamples >= MAX_CAPTURE_SAMPLES) {
          stopWhisperRecording(false, false)
          toast('Voice recording reached the 5-minute limit.')
          return
        }
        const input = event.inputBuffer.getChannelData(0)
        const down = downsampleTo16k(input, inputRate)
        pcmChunks.push(down)
        pcmTotalSamples += down.length
      }
      audioSource.connect(audioProcessor)
      audioProcessor.connect(audioMute)
      audioMute.connect(audioCtx.destination)
    } catch (err) {
      cleanupAudioGraph()
      startingMic = false
      setStatus('Could not start audio capture: ' + (err.message || err), 'warn')
      updateUiState()
      return false
    }

    startingMic = false
    listening = true
    recStartedAt = Date.now()
    const tick = () => {
      const sec = Math.floor((Date.now() - recStartedAt) / 1000)
      const mm = Math.floor(sec / 60)
      const ss = String(sec % 60).padStart(2, '0')
      setStatus(`Listening (Local Whisper) · ${mm}:${ss}`, 'live')
    }
    tick()
    recTimer = setInterval(tick, 500)
    // Stream live GPU transcription previews every 1.6s as you talk!
    previewTimer = setInterval(() => { runWhisperLivePreview(sessionId) }, 1600)
    updateUiState()
    return true
  }

  async function stopWhisperRecording(shouldAutoSend = false, cancel = false, forceSubmit = false, submitEnter = true) {
    const capturedChunks = pcmChunks.slice()
    const capturedSamples = pcmTotalSamples
    whisperSessionId++
    cleanupAudioGraph()
    pcmChunks = []
    pcmTotalSamples = 0
    lastPreviewSamples = 0
    listening = false

    if (cancel || capturedSamples < TARGET_RATE * 0.15) {
      if (!cancel && targetTextarea && targetTextarea.value.trim() && (forceSubmit || (shouldAutoSend && autoSend))) {
        if (sendTextToActivePane(targetTextarea.value.trim(), submitEnter)) {
          clearInputState()
          setStatus(submitEnter ? 'Sent to terminal' : 'Inserted into terminal', 'ok')
        }
      }
      updateUiState()
      return
    }

    transcribing = true
    setStatus('Finalizing on local GPU Whisper…', 'info')
    updateUiState()
    try {
      const wav = encodeWav16k(capturedChunks, capturedSamples)
      const result = await sendWavToWhisper(wav, false)
      const text = String(result?.text || '').trim()
      if (!text && !finalTranscript.trim()) {
        setStatus('No speech detected — try speaking again.', 'info')
      } else if (targetTextarea) {
        const finalText = text || finalTranscript.trim()
        targetTextarea.value = joinText(baseText, finalText)
        baseText = targetTextarea.value
        finalTranscript = ''
        interimTranscript = ''
        targetTextarea.dispatchEvent(new Event('input', { bubbles: true }))
        targetTextarea.scrollTop = targetTextarea.scrollHeight
        const ms = result?.durationMs ? ` (${(result.durationMs / 1000).toFixed(1)}s${result.device ? ' · ' + result.device : ''})` : ''
        setStatus('Transcribed' + ms, 'ok')
        if ((forceSubmit || (shouldAutoSend && autoSend)) && targetTextarea.value.trim()) {
          if (sendTextToActivePane(targetTextarea.value.trim(), submitEnter)) {
            clearInputState()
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
    if (activeMode === 'whisper' && audioCtx) {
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
    // Reset both continuous Browser Speech offset AND live Whisper PCM buffer + invalidate any in-flight preview!
    resultStartIndex = lastResultCount
    pcmChunks = []
    pcmTotalSamples = 0
    lastPreviewSamples = 0
    if (listening && activeMode === 'whisper') {
      const nextSession = ++whisperSessionId
      clearInterval(previewTimer)
      previewTimer = setInterval(() => { runWhisperLivePreview(nextSession) }, 1600)
    }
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

  const MAX_IMAGE_BYTES = 15 * 1024 * 1024
  const MAX_VIDEO_BYTES = 50 * 1024 * 1024
  const MEDIA_ACCEPT = 'image/png,image/jpeg,image/webp,image/gif,video/mp4,video/quicktime,video/webm,.mp4,.mov,.webm,.m4v'
  const EXT_TO_MIME = {
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.webp': 'image/webp',
    '.gif': 'image/gif',
    '.mp4': 'video/mp4',
    '.m4v': 'video/mp4',
    '.mov': 'video/quicktime',
    '.webm': 'video/webm'
  }

  function resolveMediaFile(file) {
    if (!file) return null
    let mime = String(file.type || '').split(';')[0].trim().toLowerCase()
    if (!mime || mime === 'application/octet-stream') {
      const m = String(file.name || '').toLowerCase().match(/(\.[a-z0-9]+)$/)
      if (m && EXT_TO_MIME[m[1]]) mime = EXT_TO_MIME[m[1]]
    }
    if (/^image\/(png|jpeg|jpg|webp|gif)$/i.test(mime)) {
      return { kind: 'image', mimeType: mime, maxBytes: MAX_IMAGE_BYTES, maxMb: 15, defaultName: 'screenshot.png' }
    }
    if (/^video\/(mp4|quicktime|webm|x-m4v)$/i.test(mime)) {
      return { kind: 'video', mimeType: mime, maxBytes: MAX_VIDEO_BYTES, maxMb: 50, defaultName: 'clip.mp4' }
    }
    return null
  }

  function findClipboardMediaFile(clipboardData) {
    const items = [...(clipboardData?.items || [])]
    const mediaItem = items.find(it => it.type && (it.type.startsWith('image/') || it.type.startsWith('video/')))
    if (mediaItem) {
      const file = mediaItem.getAsFile()
      if (file) return file
    }
    const files = [...(clipboardData?.files || [])]
    return files.find(f => !!resolveMediaFile(f) || /^(image|video)\//i.test(f.type || '')) || null
  }

  async function uploadMediaBytes(file) {
    const uploader = kin.uploadAttachment || kin.uploadImage
    if (!file || !uploader) return null
    const info = resolveMediaFile(file)
    if (!info) {
      toast('Choose a PNG, JPEG, WebP, GIF image or MP4, MOV, WebM video.')
      return null
    }
    if (file.size > info.maxBytes) {
      toast(`${info.kind === 'video' ? 'Video' : 'Image'} is too large (max ${info.maxMb} MB).`)
      return null
    }
    let result
    if (window.__KIN_REMOTE__) {
      result = await uploader({ blob: file, mimeType: info.mimeType, filename: file.name || info.defaultName })
    } else {
      const bytes = new Uint8Array(await file.arrayBuffer())
      result = await uploader({ bytes, mimeType: info.mimeType, filename: file.name || info.defaultName })
    }
    return result?.path ? { path: result.path, kind: result.kind || info.kind } : null
  }

  async function uploadMediaFile(file, textarea) {
    if (!file || !(kin.uploadAttachment || kin.uploadImage)) return
    const info = resolveMediaFile(file)
    if (!info) {
      toast('Choose a PNG, JPEG, WebP, GIF image or MP4, MOV, WebM video.')
      return
    }
    if (file.size > info.maxBytes) {
      toast(`${info.kind === 'video' ? 'Video' : 'Image'} is too large (max ${info.maxMb} MB).`)
      return
    }
    const label = info.kind === 'video' ? 'video' : 'image'
    const capLabel = info.kind === 'video' ? 'Video' : 'Image'
    setStatus(`Uploading ${label} to PC…`, 'info')
    try {
      const saved = await uploadMediaBytes(file)
      if (!saved?.path) return
      if (textarea) {
        const token = /\s/.test(saved.path) ? `"${saved.path}"` : saved.path
        textarea.value = joinText(textarea.value, token)
        if (textarea === targetTextarea) baseText = textarea.value
        textarea.dispatchEvent(new Event('input', { bubbles: true }))
        textarea.focus()
        setStatus(`${capLabel} attached`, 'ok')
        toast(`${capLabel} saved on PC and path inserted`)
      }
    } catch (err) {
      setStatus('Upload error: ' + (err.message || err), 'warn')
      toast(err.message || `${capLabel} upload failed.`)
    }
  }

  async function uploadMediaToTerminal(file, workspaceObj = null, paneId = null) {
    const w = workspaceObj || (typeof team !== 'undefined' ? team : null)
    const id = Number.isInteger(paneId) ? paneId : w?.slots?.[w.active]
    if (!w || id == null || !w.alive?.[id]) {
      toast('Open a running terminal pane first.')
      return false
    }
    const info = resolveMediaFile(file)
    if (!info) {
      toast('Choose a PNG, JPEG, WebP, GIF image or MP4, MOV, WebM video.')
      return false
    }
    if (file.size > info.maxBytes) {
      toast(`${info.kind === 'video' ? 'Video' : 'Image'} is too large (max ${info.maxMb} MB).`)
      return false
    }
    const label = info.kind === 'video' ? 'video' : 'image'
    const capLabel = info.kind === 'video' ? 'Video' : 'Image'
    toast(`Uploading ${label} to PC…`)
    try {
      const saved = await uploadMediaBytes(file)
      if (!saved?.path) return false
      const token = (/\s/.test(saved.path) ? `"${saved.path}"` : saved.path) + ' '
      const sent = kin.input(w.id, id, token)
      if (sent && typeof sent.catch === 'function') sent.catch(err => toast(err.message || `Could not send ${label} path.`))
      const slot = w.slots.indexOf(id)
      if (slot !== -1 && typeof focusPane === 'function') focusPane(slot)
      toast(`Attached ${label} to ${sessionName(w, id)}`)
      return true
    } catch (err) {
      toast(err.message || `${capLabel} upload failed.`)
      return false
    }
  }

  let globalFileInput = null
  function pickMediaForActivePane() {
    if (!team || team.slots[team.active] == null) {
      toast('Open a running terminal pane first.')
      return
    }
    if (!globalFileInput) {
      globalFileInput = document.createElement('input')
      globalFileInput.type = 'file'
      globalFileInput.id = 'globalImageInput'
      globalFileInput.accept = MEDIA_ACCEPT
      globalFileInput.hidden = true
      document.body.append(globalFileInput)
      globalFileInput.onchange = () => {
        const file = globalFileInput.files?.[0]
        globalFileInput.value = ''
        if (file) uploadMediaToTerminal(file)
      }
    }
    globalFileInput.click()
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
        <button type="button" class="plain voiceAttachBtn" id="voiceAttachBtn" title="Attach image or small video for agent">${icon('image')}</button>
        <input type="file" id="voiceFileInput" accept="${MEDIA_ACCEPT}" hidden>
        <select id="voiceEngineSelect" class="voiceEngineSelect" aria-label="Voice engine" title="Voice recognition engine">
          <option value="auto">Auto engine</option>
          <option value="whisper">Local Whisper</option>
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
    const fileInput = dock.querySelector('#voiceFileInput')
    dock.querySelector('#voiceAttachBtn').onclick = () => fileInput.click()
    fileInput.onchange = () => {
      const file = fileInput.files?.[0]
      fileInput.value = ''
      if (file) uploadMediaFile(file, input)
    }
    input.addEventListener('paste', event => {
      const file = findClipboardMediaFile(event.clipboardData)
      if (!file) return
      event.preventDefault()
      uploadMediaFile(file, input)
    })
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
    if (listening && activeMode === 'whisper' && audioCtx) {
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
    whisperSessionId++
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
      if (listening && activeMode === 'whisper' && audioCtx) {
        stopWhisperRecording(false, false, true, true)
        return true
      }
      if (listening) stopListening(false)
      return false
    },
    refreshStatus: refreshWhisperStatus,
    MEDIA_ACCEPT,
    isSupportedMediaFile: file => !!resolveMediaFile(file),
    findClipboardMediaFile,
    uploadMediaFile,
    uploadMediaToTerminal,
    pickMediaForActivePane,
    uploadImageFile: uploadMediaFile,
    uploadImageToTerminal: uploadMediaToTerminal,
    pickImageForActivePane: pickMediaForActivePane,
    onFocusChange: () => updateUiState(),
    onLeaveWorkspace: () => {
      whisperSessionId++
      if (listening) stopListening(false, true)
      if (dock) dock.hidden = true
    }
  }
})()
