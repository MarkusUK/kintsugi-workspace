'use strict'
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const crypto = require('node:crypto')

const COOKIE_NAME = 'kin_remote_session'
const PAIR_TTL_MS = 2 * 60 * 1000
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'

const REMOTE_ACCENTS = {
  jade: {
    id: 'jade', name: 'Jade / Cyan',
    accent: '#67d5c2', chip: '#17302c', line: '#2d5750',
    bg: '#101517', surface: '#151c1f', on: '#0a1816',
    cursor: '#67d5c2', selection: '#2b7a6d99'
  },
  indigo: {
    id: 'indigo', name: 'Indigo',
    accent: '#90a8ff', chip: '#1c243b', line: '#38466e',
    bg: '#111319', surface: '#171a23', on: '#0d1120',
    cursor: '#90a8ff', selection: '#4458a899'
  },
  vermilion: {
    id: 'vermilion', name: 'Vermilion / Shu',
    accent: '#f08c6c', chip: '#341f19', line: '#683b2e',
    bg: '#161110', surface: '#1e1614', on: '#21100b',
    cursor: '#f08c6c', selection: '#9e472f99'
  }
}

function sha256(value) {
  return crypto.createHash('sha256').update(String(value)).digest('hex')
}

function safeEqualHex(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false
  try {
    return crypto.timingSafeEqual(Buffer.from(a, 'hex'), Buffer.from(b, 'hex'))
  } catch {
    return false
  }
}

function randomCode(len = 6) {
  const bytes = crypto.randomBytes(len)
  let out = ''
  for (let i = 0; i < len; i++) out += CODE_ALPHABET[bytes[i] % CODE_ALPHABET.length]
  return out
}

function parseCookies(header) {
  const map = Object.create(null)
  if (!header || typeof header !== 'string') return map
  for (const part of header.split(';')) {
    const idx = part.indexOf('=')
    if (idx === -1) continue
    const k = part.slice(0, idx).trim()
    const v = part.slice(idx + 1).trim()
    if (k) {
      try { map[k] = decodeURIComponent(v) } catch { map[k] = v }
    }
  }
  return map
}

function safeWrite(file, content) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const tmp = file + '.' + crypto.randomUUID() + '.tmp'
  try {
    fs.writeFileSync(tmp, content, { encoding: 'utf8', flag: 'wx', flush: true })
    fs.renameSync(tmp, file)
  } finally {
    try { fs.unlinkSync(tmp) } catch {}
  }
}

function labelFromUserAgent(ua = '') {
  const s = String(ua || '')
  if (/iPhone/i.test(s)) return 'iPhone'
  if (/iPad/i.test(s)) return 'iPad'
  if (/Android/i.test(s)) return 'Android'
  if (/Macintosh|Mac OS X/i.test(s)) return 'Mac browser'
  if (/Windows/i.test(s)) return 'Windows browser'
  if (/Linux/i.test(s)) return 'Linux browser'
  return 'Remote device'
}

function defaultHostLabel() {
  return String(os.hostname() || 'Remote PC').trim().slice(0, 32) || 'Remote PC'
}

function createRemoteAuth(filePath) {
  let config = { enabled: false, port: 4790, hostLabel: defaultHostLabel(), accent: 'jade', devices: [] }
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'))
    if (parsed && typeof parsed === 'object') {
      config.enabled = parsed.enabled === true
      const p = Number(parsed.port)
      if (Number.isInteger(p) && p >= 1024 && p <= 65535) config.port = p
      if (typeof parsed.hostLabel === 'string' && parsed.hostLabel.trim()) {
        config.hostLabel = parsed.hostLabel.trim().slice(0, 32)
      }
      if (typeof parsed.accent === 'string' && Object.hasOwn(REMOTE_ACCENTS, parsed.accent)) {
        config.accent = parsed.accent
      }
      if (Array.isArray(parsed.devices)) {
        config.devices = parsed.devices.filter(d =>
          d && typeof d.id === 'string' && typeof d.tokenHash === 'string'
        )
      }
    }
  } catch {}

  const pairings = new Map()
  let failedAttempts = []

  function persist() {
    safeWrite(filePath, JSON.stringify(config, null, 2) + '\n')
  }

  function prunePairings(now = Date.now()) {
    for (const [id, entry] of pairings) {
      if (entry.expiresAt <= now) pairings.delete(id)
    }
  }

  function isRateLimited(now = Date.now()) {
    failedAttempts = failedAttempts.filter(ts => now - ts < 5 * 60 * 1000)
    return failedAttempts.length >= 12
  }

  function setEnabled(enabled) {
    config.enabled = enabled === true
    persist()
    return settings()
  }

  function setPort(port) {
    const n = Number(port)
    if (!Number.isInteger(n) || n < 1024 || n > 65535) throw Error('Choose a port between 1024 and 65535.')
    config.port = n
    persist()
    return settings()
  }

  function setAppearance({ hostLabel, accent } = {}) {
    if (typeof hostLabel === 'string') {
      const cleaned = hostLabel.trim().slice(0, 32)
      config.hostLabel = cleaned || defaultHostLabel()
    }
    if (typeof accent === 'string') {
      if (!Object.hasOwn(REMOTE_ACCENTS, accent)) throw Error('Choose a valid Remote accent theme.')
      config.accent = accent
    }
    persist()
    return settings()
  }

  function createPairing(now = Date.now()) {
    prunePairings(now)
    while (pairings.size >= 5) {
      const oldest = pairings.keys().next().value
      pairings.delete(oldest)
    }
    const id = crypto.randomUUID()
    const token = crypto.randomBytes(24).toString('base64url')
    const code = randomCode(6)
    const entry = {
      id,
      token,
      code,
      createdAt: now,
      expiresAt: now + PAIR_TTL_MS
    }
    pairings.set(id, entry)
    return {
      id,
      token,
      code: code.slice(0, 3) + '-' + code.slice(3),
      createdAt: entry.createdAt,
      expiresAt: entry.expiresAt
    }
  }

  function safeEqualUtf8(a, b) {
    const ba = Buffer.from(String(a), 'utf8')
    const bb = Buffer.from(String(b), 'utf8')
    return ba.length === bb.length && crypto.timingSafeEqual(ba, bb)
  }

  let persistTimer = null
  function schedulePersist() {
    if (persistTimer) return
    persistTimer = setTimeout(() => {
      persistTimer = null
      try { persist() } catch {}
    }, 5000)
    persistTimer.unref?.()
  }

  function redeemPairing(input, meta = {}, now = Date.now()) {
    prunePairings(now)
    if (isRateLimited(now)) throw Error('Too many failed pairing attempts. Try again in a few minutes.')
    const raw = String(input || '').trim()
    if (!raw) {
      failedAttempts.push(now)
      throw Error('Enter a valid pairing code.')
    }
    const normalizedCode = raw.replace(/[\s-]+/g, '').toUpperCase()
    let matchedKey = null
    for (const [key, entry] of pairings) {
      if (entry.expiresAt <= now) continue
      const tokenMatch = safeEqualUtf8(entry.token, raw)
      const codeMatch = safeEqualUtf8(entry.code, normalizedCode)
      if (tokenMatch || codeMatch) {
        matchedKey = key
        break
      }
    }
    if (!matchedKey) {
      failedAttempts.push(now)
      throw Error('Pairing code is invalid or expired. Generate a new code on your PC.')
    }
    pairings.delete(matchedKey)
    const deviceId = crypto.randomBytes(12).toString('hex')
    const secret = crypto.randomBytes(32).toString('base64url')
    const fullToken = deviceId + '.' + secret
    const device = {
      id: deviceId,
      name: String(meta.name || '').trim().slice(0, 60) || labelFromUserAgent(meta.userAgent),
      tokenHash: sha256(fullToken),
      createdAt: now,
      lastSeenAt: now,
      userAgent: String(meta.userAgent || '').slice(0, 200)
    }
    config.devices.push(device)
    persist()
    return {
      token: fullToken,
      device: publicDevice(device)
    }
  }

  function verifyToken(rawToken, now = Date.now()) {
    if (typeof rawToken !== 'string' || !rawToken.includes('.')) return null
    const idx = rawToken.indexOf('.')
    const id = rawToken.slice(0, idx)
    const device = config.devices.find(d => d.id === id)
    if (!device) return null
    if (!safeEqualHex(device.tokenHash, sha256(rawToken))) return null
    if (now - (device.lastSeenAt || 0) > 60000) {
      device.lastSeenAt = now
      schedulePersist()
    }
    return publicDevice(device)
  }

  function extractToken(req) {
    const auth = req?.headers?.authorization
    if (typeof auth === 'string' && auth.startsWith('Bearer ')) {
      return auth.slice(7).trim()
    }
    const cookies = parseCookies(req?.headers?.cookie)
    if (cookies[COOKIE_NAME]) return cookies[COOKIE_NAME]
    return null
  }

  function verifyRequest(req, now = Date.now()) {
    const token = extractToken(req)
    return token ? verifyToken(token, now) : null
  }

  function publicDevice(d) {
    return { id: d.id, name: d.name, createdAt: d.createdAt, lastSeenAt: d.lastSeenAt }
  }

  function listDevices() {
    return config.devices.map(publicDevice).sort((a, b) => (b.lastSeenAt || 0) - (a.lastSeenAt || 0))
  }

  function revokeDevice(id) {
    const before = config.devices.length
    config.devices = config.devices.filter(d => d.id !== id)
    if (config.devices.length !== before) persist()
    return config.devices.length !== before
  }

  function revokeAll() {
    const count = config.devices.length
    config.devices = []
    pairings.clear()
    persist()
    return count
  }

  function settings() {
    const theme = REMOTE_ACCENTS[config.accent] || REMOTE_ACCENTS.jade
    return {
      enabled: config.enabled,
      port: config.port,
      hostLabel: config.hostLabel || defaultHostLabel(),
      accent: theme.id,
      theme,
      accents: Object.values(REMOTE_ACCENTS).map(({ id, name, accent }) => ({ id, name, accent })),
      devices: listDevices()
    }
  }

  function sessionCookie(token, secure = false) {
    const maxAgeSec = 60 * 60 * 24 * 180
    const expires = new Date(Date.now() + maxAgeSec * 1000).toUTCString()
    const parts = [
      `${COOKIE_NAME}=${encodeURIComponent(token)}`,
      'Path=/',
      'HttpOnly',
      'SameSite=Lax',
      `Max-Age=${maxAgeSec}`,
      `Expires=${expires}`
    ]
    if (secure) parts.push('Secure')
    return parts.join('; ')
  }

  function clearCookie(secure = false) {
    const parts = [`${COOKIE_NAME}=`, 'Path=/', 'HttpOnly', 'SameSite=Lax', 'Max-Age=0', 'Expires=Thu, 01 Jan 1970 00:00:00 GMT']
    if (secure) parts.push('Secure')
    return parts.join('; ')
  }

  return {
    COOKIE_NAME,
    settings,
    setEnabled,
    setPort,
    setAppearance,
    createPairing,
    redeemPairing,
    verifyToken,
    verifyRequest,
    listDevices,
    revokeDevice,
    revokeAll,
    sessionCookie,
    clearCookie
  }
}

module.exports = { createRemoteAuth, parseCookies, labelFromUserAgent, REMOTE_ACCENTS }
