'use strict'
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('/sw.js').catch(() => {})
}

const TOKEN_KEY = 'kin.remoteToken.v1'
const form = document.getElementById('pairForm')
const errorEl = document.getElementById('pairError')
const autoEl = document.getElementById('pairAuto')
const submitBtn = form.querySelector('button[type=submit]')

function saveToken(token) {
  if (!token) return
  try { localStorage.setItem(TOKEN_KEY, token) } catch {}
}

function clearToken() {
  try { localStorage.removeItem(TOKEN_KEY) } catch {}
}

async function redeem(payload) {
  errorEl.textContent = ''
  submitBtn.disabled = true
  try {
    const res = await fetch('/api/remote/pair', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    })
    const body = await res.json().catch(() => ({}))
    if (!res.ok || !body.ok) throw Error(body.error || 'Pairing failed.')
    saveToken(body.token)
    location.replace('/')
  } catch (err) {
    autoEl.hidden = true
    errorEl.textContent = err.message || 'Pairing failed.'
    submitBtn.disabled = false
  }
}

async function tryRestoreSavedDevice() {
  let saved = ''
  try { saved = localStorage.getItem(TOKEN_KEY) || '' } catch {}
  if (!saved) return
  autoEl.textContent = 'Reconnecting paired device…'
  autoEl.hidden = false
  try {
    const res = await fetch('/api/remote/restore', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { Authorization: 'Bearer ' + saved }
    })
    const body = await res.json().catch(() => ({}))
    if (res.ok && body.ok) {
      location.replace('/')
      return
    }
    clearToken()
  } catch {}
  autoEl.hidden = true
}

form.addEventListener('submit', event => {
  event.preventDefault()
  const code = form.elements.code.value.trim()
  const name = form.elements.name.value.trim()
  if (!code) return
  redeem({ code, name })
})

const params = new URLSearchParams(location.search)
const qrToken = params.get('pair')
if (qrToken) {
  // Strip one-time token from address bar right away so it doesn't sit in browser history.
  try { history.replaceState({}, '', '/') } catch {}
  autoEl.hidden = false
  redeem({ token: qrToken })
} else {
  tryRestoreSavedDevice()
}
