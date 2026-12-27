'use strict'
;(function initRemoteSettings() {
  if (window.__KIN_REMOTE__ || !kin.remoteStatus) return

  let remoteState = null
  let whisperState = null
  let loading = false
  let loadingWhisper = false
  let pairTimer = null
  let whisperPollTimer = null

  function syncWhisperPolling() {
    clearInterval(whisperPollTimer)
    whisperPollTimer = null
    if (page === 'settings' && whisperState && (whisperState.installing || whisperState.loading)) {
      whisperPollTimer = setInterval(() => {
        if (page !== 'settings' || !document.getElementById('whisperAccessPanel')) {
          clearInterval(whisperPollTimer)
          whisperPollTimer = null
          return
        }
        refreshWhisperState()
      }, 2500)
    }
  }

  async function refreshWhisperState() {
    if (loadingWhisper || !kin.voiceStatus) return
    loadingWhisper = true
    try {
      whisperState = await kin.voiceStatus()
      paintWhisperPanel()
      syncWhisperPolling()
    } catch (err) {
      const box = document.getElementById('whisperAccessPanel')
      if (box) box.innerHTML = `<h2>Voice to Terminal (Local GPU Whisper)</h2><p class="muted">${h(err.message || err)}</p>`
    } finally {
      loadingWhisper = false
    }
  }

  function paintWhisperPanel() {
    const box = document.getElementById('whisperAccessPanel')
    if (!box) return
    if (!whisperState) {
      box.innerHTML = '<h2>Voice to Terminal (Local GPU Whisper)</h2><p class="muted">Checking local Whisper status…</p>'
      refreshWhisperState()
      return
    }
    const w = whisperState
    const statusPill = w.installing
      ? '<span class="remoteStatusPill info">Installing Whisper…</span>'
      : w.enabled && w.running && w.loaded
        ? `<span class="remoteStatusPill ok">Whisper ready · ${h(w.activeDevice || 'gpu')}${w.computeType ? ' / ' + h(w.computeType) : ''}</span>`
        : w.enabled && w.running && w.loading
          ? '<span class="remoteStatusPill info">Loading model into GPU VRAM…</span>'
          : w.enabled && w.running
            ? '<span class="remoteStatusPill ok">Server running (loads on first mic tap)</span>'
            : w.installed
              ? '<span class="remoteStatusPill">Installed · disabled</span>'
              : '<span class="remoteStatusPill warn">Not installed yet</span>'

    const models = Array.isArray(w.models) ? w.models : ['large-v3-turbo', 'distil-large-v3', 'large-v3', 'medium.en', 'small.en', 'base.en']
    const installCmd = `python -m venv "${w.venvDir}" ; & "${w.venvDir}\\Scripts\\pip.exe" install --upgrade faster-whisper nvidia-cublas-cu12 nvidia-cudnn-cu12`

    box.innerHTML = `
      <div class="remoteHead">
        <div>
          <h2>Voice to Terminal (Local GPU Whisper)</h2>
          <p class="muted">Run offline <code>faster-whisper</code> on your PC's GPU so PC desktop, laptop, and phone all transcribe coding jargon in ~0.3s with zero cloud APIs.</p>
        </div>
        <div class="remoteHeadBadges">${statusPill}</div>
      </div>

      ${w.error ? `<p class="warning">${h(w.error)}</p>` : ''}

      <div class="remoteControlsRow">
        <label class="remoteToggleLabel">
          <input type="checkbox" id="whisperEnabledToggle" ${w.enabled ? 'checked' : ''} ${w.installing ? 'disabled' : ''}>
          <span>Enable Local GPU Whisper</span>
        </label>
        <div class="row">
          <label class="whisperInlineField">Model
            <select id="whisperModelSelect" ${w.installing ? 'disabled' : ''}>
              ${models.map(m => option(m, m === 'large-v3-turbo' ? m + ' (Recommended)' : m, w.model)).join('')}
            </select>
          </label>
          <label class="whisperInlineField">Device
            <select id="whisperDeviceSelect" ${w.installing ? 'disabled' : ''}>
              ${option('auto', 'Auto (CUDA GPU → CPU)', w.device)}
              ${option('cuda', 'NVIDIA CUDA GPU', w.device)}
              ${option('cpu', 'CPU only', w.device)}
            </select>
          </label>
        </div>
        <div class="row">
          ${!w.installed
            ? `<button type="button" class="cta" data-whisper-action="install" ${w.installing ? 'disabled' : ''}>${w.installing ? 'Installing…' : 'Install Local Whisper'}</button>`
            : `<button type="button" class="plain" data-whisper-action="install" ${w.installing ? 'disabled' : ''}>Reinstall / update</button>`}
          <button type="button" class="plain" data-whisper-action="refresh">Refresh</button>
        </div>
      </div>

      ${w.installing || w.installLog ? `<pre class="whisperLog">${h(w.installLog || 'Installing…')}</pre>` : ''}

      <details class="logDetails remoteGuide"${!w.installed ? ' open' : ''}>
        <summary>Local GPU Whisper Setup Notes</summary>
        <ul class="remoteGuideSteps">
          <li><strong>One-click install:</strong> Requires Python 3.10+ on your PC (from <code>python.org</code> with <em>Add python.exe to PATH</em> ticked). Clicking <strong>Install Local Whisper</strong> creates an isolated venv in <code>${h(w.venvDir)}</code> and installs <code>faster-whisper</code> + NVIDIA CUDA 12 libraries (no separate CUDA Toolkit install needed).</li>
          <li><strong>First transcription:</strong> Downloads <code>${h(w.model)}</code> (~1.6 GB for <code>large-v3-turbo</code>) once to your local Hugging Face cache; after that, every dictation runs locally in ~0.3s.</li>
          <li><strong>Manual PowerShell command:</strong> <code>${h(installCmd)}</code> <button type="button" class="link" data-remote-action="copyCmd" data-cmd="${h(installCmd)}">Copy</button></li>
        </ul>
      </details>`
  }

  async function refreshRemoteState() {
    if (loading) return
    loading = true
    try {
      remoteState = await kin.remoteStatus()
      paintRemotePanel()
    } catch (err) {
      const box = document.getElementById('remoteAccessPanel')
      if (box) box.innerHTML = `<h2>Remote Access (Phone &amp; Laptop)</h2><p class="muted">${h(err.message || err)}</p>`
    } finally {
      loading = false
    }
  }

  function formatAgo(ts) {
    if (!ts) return 'Never'
    const diff = Math.max(0, Date.now() - ts)
    if (diff < 60000) return 'Just now'
    if (diff < 3600000) return Math.floor(diff / 60000) + 'm ago'
    if (diff < 86400000) return Math.floor(diff / 3600000) + 'h ago'
    return day(ts)
  }

  function paintRemotePanel() {
    const box = document.getElementById('remoteAccessPanel')
    if (!box) return
    if (!remoteState) {
      box.innerHTML = '<h2>Remote Access (Phone &amp; Laptop)</h2><p class="muted">Checking Remote Access and Tailscale status…</p>'
      refreshRemoteState()
      return
    }
    const s = remoteState
    const ts = s.tailscale || {}
    const activeIds = new Set((s.activeDevices || []).map(d => d.id))
    const tsBadge = !ts.installed
      ? '<span class="remoteStatusPill warn">Tailscale not installed</span>'
      : !ts.running
        ? `<span class="remoteStatusPill warn">Tailscale ${h(ts.backendState || 'stopped')}</span>`
        : ts.serveConfigured
          ? '<span class="remoteStatusPill ok">Tailscale Serve ready</span>'
          : '<span class="remoteStatusPill info">Tailscale connected · Serve not configured</span>'

    const liveUrl = ts.serveUrl || ts.httpsUrl || ''
    const devicesHtml = s.devices.length
      ? `<div class="remoteDeviceList">${s.devices.map(d => {
          const live = activeIds.has(d.id)
          return `<div class="remoteDeviceRow">
            <div>
              <strong>${h(d.name)}${live ? ' <span class="remoteStatusPill ok">Live now</span>' : ''}</strong>
              <div class="muted">Paired ${h(day(d.createdAt))} · Last seen ${h(formatAgo(d.lastSeenAt))}</div>
            </div>
            <button type="button" class="plain" data-remote-action="revoke" data-device-id="${h(d.id)}">Revoke</button>
          </div>`
        }).join('')}</div>`
      : '<p class="muted">No devices paired yet. Enable Remote Access and click <strong>Pair new device</strong> to scan a QR code on your phone or enter a code on your laptop.</p>'

    box.innerHTML = `
      <div class="remoteHead">
        <div>
          <h2>Remote Access (Phone &amp; Laptop)</h2>
          <p class="muted">Control your PC's live Kintsugi workspaces and AI agents from bed over Tailscale.</p>
        </div>
        <div class="remoteHeadBadges">
          <span class="remoteStatusPill ${s.running ? 'ok' : ''}">${s.running ? `Listening on 127.0.0.1:${s.port}` : 'Disabled'}</span>
          ${s.running && s.connectedClients ? `<span class="remoteStatusPill ok">${s.connectedClients} live connection${s.connectedClients === 1 ? '' : 's'}</span>` : ''}
        </div>
      </div>

      <div class="remoteControlsRow">
        <label class="remoteToggleLabel">
          <input type="checkbox" id="remoteEnabledToggle" ${s.enabled ? 'checked' : ''}>
          <span>Enable local Remote Access server</span>
        </label>
        <form id="remotePortForm" class="remotePortForm">
          <label>Port <input type="number" name="port" min="1024" max="65535" value="${h(s.port)}"></label>
          <button type="submit" class="plain">Update port</button>
        </form>
        <div class="row">
          <button type="button" class="cta" data-remote-action="pair">Pair new device</button>
          <button type="button" class="plain" data-remote-action="refresh">Refresh status</button>
        </div>
      </div>

      <form id="remoteAppearanceForm" class="remoteAppearanceRow">
        <label class="whisperInlineField">PC display name
          <input type="text" name="hostLabel" maxlength="32" value="${h(s.hostLabel || '')}" placeholder="e.g. 4090 PC">
        </label>
        <div class="remoteAccentPicker" role="radiogroup" aria-label="Remote accent theme">
          <span>Remote theme</span>
          ${(s.accents || [
            { id: 'jade', name: 'Jade / Cyan', accent: '#67d5c2' },
            { id: 'indigo', name: 'Indigo', accent: '#90a8ff' },
            { id: 'vermilion', name: 'Vermilion / Shu', accent: '#f08c6c' }
          ]).map(a => `<label class="accentSwatch${s.accent === a.id ? ' active' : ''}">
            <input type="radio" name="accent" value="${h(a.id)}" ${s.accent === a.id ? 'checked' : ''}>
            <i style="background:${h(a.accent)}"></i>
            <span>${h(a.name)}</span>
          </label>`).join('')}
        </div>
        <button type="submit" class="plain">Save appearance</button>
      </form>

      <div class="remoteTailscaleBox">
        <div class="scope">
          <div>
            <strong>Tailscale Private Tunnel</strong> ${tsBadge}
            <div class="muted">${liveUrl
              ? `Your PC's private HTTPS URL: <code>${h(liveUrl)}</code>`
              : ts.installed
                ? 'Sign in to Tailscale on your PC to get a private HTTPS address for your phone and laptop.'
                : 'Install Tailscale (free personal plan) on your PC, phone, and laptop — no router port forwarding needed.'}</div>
          </div>
          <div class="row">
            ${liveUrl ? `<button type="button" class="plain" data-remote-action="copyUrl" data-url="${h(liveUrl)}">Copy URL</button>` : ''}
            ${ts.installed && ts.running && !ts.serveConfigured ? '<button type="button" class="cta" data-remote-action="tsServe">Configure Tailscale Serve</button>' : ''}
            ${ts.installed && ts.serveConfigured ? '<button type="button" class="plain" data-remote-action="tsOff">Turn off Serve</button>' : ''}
          </div>
        </div>
        <div class="remoteCmdRow">
          <span>Serve command:</span>
          <code>${h(ts.serveCommand || `tailscale serve --bg http://127.0.0.1:${s.port}`)}</code>
          <button type="button" class="link" data-remote-action="copyCmd" data-cmd="${h(ts.serveCommand || `tailscale serve --bg http://127.0.0.1:${s.port}`)}">Copy</button>
        </div>
      </div>

      <details class="logDetails remoteGuide"${!ts.serveConfigured || !s.devices.length ? ' open' : ''}>
        <summary>Kintsugi + Tailscale Setup Guide (Phone &amp; Laptop)</summary>
        <ol class="remoteGuideSteps">
          <li><strong>Install Tailscale on all devices:</strong> Install Tailscale on this Windows PC, your phone (iOS/Android), and your laptop, and sign in with the <strong>same account</strong>.</li>
          <li><strong>Keep Kintsugi running in the tray:</strong> Turn on <strong>Enable local Remote Access server</strong> above and keep <strong>Run in system tray</strong> enabled so closing the PC window keeps your agents reachable.</li>
          <li><strong>Enable HTTPS via Tailscale Serve:</strong> Click <strong>Configure Tailscale Serve</strong> above (or run <code>${h(ts.serveCommand || `tailscale serve --bg http://127.0.0.1:${s.port}`)}</code> once in PowerShell). If Tailscale prompts you to enable MagicDNS or Serve in your Tailscale admin page, open the link it provides and click Enable once.</li>
          <li><strong>Pair your device:</strong> Click <strong>Pair new device</strong> above. Scan the QR code with your phone camera, or open <code>${h(liveUrl || 'https://<your-pc>.tailnet.ts.net')}</code> on your laptop and enter the 6-character code.</li>
          <li><strong>Add Kintsugi to your Phone Home Screen (PWA):</strong>
            <ul>
              <li><strong>iPhone (Safari):</strong> Tap the <strong>Share</strong> icon → <strong>Add to Home Screen</strong>.</li>
              <li><strong>Android (Chrome):</strong> Tap <strong>Menu (⋮)</strong> → <strong>Install app</strong> or <strong>Add to Home screen</strong>.</li>
            </ul>
          </li>
          <li><strong>Bed-mode PC tip:</strong> In Windows <em>Settings → System → Power &amp; battery</em>, set <strong>Put my device to sleep when plugged in</strong> to <em>Never</em> so your 4090 PC stays awake while agents work.</li>
        </ol>
      </details>

      <div class="remoteDevicesSection">
        <div class="scope">
          <h3>Paired devices (${s.devices.length})</h3>
          ${s.devices.length ? '<button type="button" class="danger" data-remote-action="revokeAll">Revoke all</button>' : ''}
        </div>
        ${devicesHtml}
      </div>`
  }

  async function openPairModal() {
    clearInterval(pairTimer)
    const data = await kin.remotePair()
    await refreshRemoteState()
    const renderBody = () => {
      const leftSec = Math.max(0, Math.ceil((data.expiresAt - Date.now()) / 1000))
      const min = Math.floor(leftSec / 60)
      const sec = String(leftSec % 60).padStart(2, '0')
      const countdown = document.getElementById('pairCountdown')
      if (countdown) countdown.textContent = leftSec > 0 ? `Expires in ${min}:${sec}` : 'Code expired — generate a new code'
      if (leftSec <= 0) clearInterval(pairTimer)
    }
    show('Pair phone or laptop', `
      <div class="pairModalWrap">
        ${!data.hasTailscaleUrl ? '<p class="warning">Tailscale HTTPS URL not detected yet — QR currently points to <code>' + h(data.baseUrl) + '</code>. Configure Tailscale Serve first for phone access over Wi-Fi/5G.</p>' : ''}
        <div class="pairQrBox">${data.qrSvg}</div>
        <p class="muted" style="text-align:center">Scan with your phone camera, or open <code>${h(data.baseUrl)}</code> on your laptop and enter:</p>
        <div class="pairCodeDisplay">${h(data.code)}</div>
        <p id="pairCountdown" class="muted" style="text-align:center"></p>
        <div class="row" style="justify-content:center">
          <button type="button" class="plain" id="copyPairCode">Copy code</button>
          <button type="button" class="plain" id="copyPairUrl">Copy link</button>
          <button type="button" class="cta" id="regenPairCode">New code</button>
        </div>
      </div>`)
    renderBody()
    pairTimer = setInterval(renderBody, 1000)
    document.getElementById('copyPairCode').onclick = async () => { await kin.copy(data.code); toast('Pairing code copied') }
    document.getElementById('copyPairUrl').onclick = async () => { await kin.copy(data.pairUrl); toast('Pairing link copied') }
    document.getElementById('regenPairCode').onclick = () => openPairModal().catch(report)
    modal.addEventListener('close', () => clearInterval(pairTimer), { once: true })
  }

  document.addEventListener('change', event => {
    if (event.target.id === 'whisperEnabledToggle') {
      const input = event.target
      input.disabled = true
      kin.voiceConfig({ enabled: input.checked }).then(next => {
        whisperState = next
        paintWhisperPanel()
        window.kinVoice?.refreshStatus?.()
        toast(next.enabled ? 'Local GPU Whisper enabled' : 'Local GPU Whisper disabled')
      }).catch(err => {
        report(err)
        refreshWhisperState()
      })
      return
    }
    if (event.target.id === 'whisperModelSelect' || event.target.id === 'whisperDeviceSelect') {
      const patch = event.target.id === 'whisperModelSelect'
        ? { model: event.target.value }
        : { device: event.target.value }
      kin.voiceConfig(patch).then(next => {
        whisperState = next
        paintWhisperPanel()
        window.kinVoice?.refreshStatus?.()
        toast('Whisper settings updated')
      }).catch(err => {
        report(err)
        refreshWhisperState()
      })
      return
    }
    if (event.target.name === 'accent' && event.target.closest('#remoteAppearanceForm')) {
      const form = event.target.closest('#remoteAppearanceForm')
      const hostLabel = form.elements.hostLabel.value
      const accent = event.target.value
      kin.remoteAppearance({ hostLabel, accent }).then(next => {
        remoteState = next
        paintRemotePanel()
        toast(`Remote theme switched to ${next.theme?.name || next.accent}`)
      }).catch(report)
      return
    }
    if (event.target.id === 'remoteEnabledToggle') {
      const input = event.target
      input.disabled = true
      kin.remoteToggle(input.checked).then(next => {
        remoteState = next
        paintRemotePanel()
        toast(next.enabled ? 'Remote Access enabled on 127.0.0.1:' + next.port : 'Remote Access disabled')
      }).catch(err => {
        report(err)
        refreshRemoteState()
      })
    }
  })

  document.addEventListener('submit', event => {
    if (event.target.id === 'remoteAppearanceForm') {
      event.preventDefault()
      event.stopPropagation()
      const hostLabel = event.target.elements.hostLabel.value
      const accent = event.target.elements.accent.value
      kin.remoteAppearance({ hostLabel, accent }).then(next => {
        remoteState = next
        paintRemotePanel()
        toast(`Remote appearance updated (${next.hostLabel} · ${next.theme?.name || next.accent})`)
      }).catch(report)
      return
    }
    if (event.target.id !== 'remotePortForm') return
    event.preventDefault()
    event.stopPropagation()
    const port = Number(event.target.elements.port.value)
    kin.remotePort(port).then(next => {
      remoteState = next
      paintRemotePanel()
      toast('Remote Access port updated to ' + next.port)
    }).catch(report)
  }, true)

  document.addEventListener('click', event => {
    const wBtn = event.target.closest('[data-whisper-action]')
    if (wBtn) {
      const act = wBtn.dataset.whisperAction
      if (act === 'refresh') {
        refreshWhisperState().then(() => toast('Whisper status refreshed')).catch(report)
      } else if (act === 'install') {
        wBtn.disabled = true
        wBtn.textContent = 'Installing…'
        toast('Installing isolated Local Whisper environment… this takes 1–2 minutes.')
        kin.voiceInstall().then(next => {
          whisperState = next
          paintWhisperPanel()
          window.kinVoice?.refreshStatus?.()
          toast('Local GPU Whisper installed and ready!')
        }).catch(err => {
          report(err)
          refreshWhisperState()
        })
      }
      return
    }
    const btn = event.target.closest('[data-remote-action]')
    if (!btn) return
    const act = btn.dataset.remoteAction
    if (act === 'refresh') {
      refreshRemoteState().then(() => toast('Remote Access status refreshed')).catch(report)
    } else if (act === 'pair') {
      openPairModal().catch(report)
    } else if (act === 'copyUrl') {
      kin.copy(btn.dataset.url).then(() => toast('Tailscale URL copied')).catch(report)
    } else if (act === 'copyCmd') {
      kin.copy(btn.dataset.cmd).then(() => toast('Command copied')).catch(report)
    } else if (act === 'tsServe') {
      btn.disabled = true
      btn.textContent = 'Configuring…'
      kin.remoteTailscaleServe().then(next => {
        remoteState = next
        paintRemotePanel()
        toast('Tailscale Serve configured for Kintsugi Remote!')
      }).catch(err => {
        report(err)
        refreshRemoteState()
      })
    } else if (act === 'tsOff') {
      btn.disabled = true
      kin.remoteTailscaleOff().then(next => {
        remoteState = next
        paintRemotePanel()
        toast('Tailscale Serve turned off')
      }).catch(err => {
        report(err)
        refreshRemoteState()
      })
    } else if (act === 'revoke') {
      kin.remoteRevoke(btn.dataset.deviceId).then(next => {
        remoteState = next
        paintRemotePanel()
        toast('Device access revoked')
      }).catch(report)
    } else if (act === 'revokeAll') {
      confirmDialog({
        title: 'Revoke all paired devices?',
        detail: 'Every phone and laptop currently signed in to Kintsugi Remote will be disconnected immediately.',
        accept: 'Revoke all',
        tone: 'danger',
        icon: 'alert'
      }).then(ok => {
        if (!ok) return
        return kin.remoteRevokeAll().then(next => {
          remoteState = next
          paintRemotePanel()
          toast('All paired devices revoked')
        })
      }).catch(report)
    }
  })

  kin.remoteChanged?.(() => {
    if (page === 'settings') refreshRemoteState()
  })
  kin.voiceChanged?.(() => {
    if (page === 'settings') refreshWhisperState()
  })

  window.renderRemoteAccessPanel = function () {
    setTimeout(() => {
      if (document.getElementById('remoteAccessPanel')) {
        if (remoteState) paintRemotePanel()
        refreshRemoteState()
      }
    }, 0)
    return '<section class="panel settingsCard remotePanel" id="remoteAccessPanel"><h2>Remote Access (Phone &amp; Laptop)</h2><p class="muted">Loading Remote Access status…</p></section>'
  }

  window.renderWhisperPanel = function () {
    setTimeout(() => {
      if (document.getElementById('whisperAccessPanel')) {
        if (whisperState) paintWhisperPanel()
        refreshWhisperState()
      }
    }, 0)
    return '<section class="panel settingsCard remotePanel" id="whisperAccessPanel"><h2>Voice to Terminal (Local GPU Whisper)</h2><p class="muted">Loading local Whisper status…</p></section>'
  }

  window.renderRemoteSettingsSection = function () {
    return window.renderRemoteAccessPanel() + window.renderWhisperPanel()
  }
})()
