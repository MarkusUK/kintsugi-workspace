'use strict'
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('/sw.js').catch(() => {})
}

const form = document.getElementById('pairForm')
const errorEl = document.getElementById('pairError')
const autoEl = document.getElementById('pairAuto')
const submitBtn = form.querySelector('button[type=submit]')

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
    location.replace('/')
  } catch (err) {
    autoEl.hidden = true
    errorEl.textContent = err.message || 'Pairing failed.'
    submitBtn.disabled = false
  }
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
}
