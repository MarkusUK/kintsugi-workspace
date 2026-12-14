'use strict'
const fs = require('node:fs/promises')
const path = require('node:path')

const WINDOWS = { fiveHour: 300, weekly: 10080 }

function parseWindow(window, minutes, at, now) {
  if (!window || window.window_minutes !== minutes) return null
  const used = window.used_percent, reset = window.resets_at * 1000
  if (!Number.isFinite(used) || used < 0 || used > 100 ||
      !Number.isFinite(reset) || reset <= now || reset - at > (minutes + 5) * 60000) return null
  return { left: Math.floor(100 - used), reset, at }
}

// Codex persists limit snapshots alongside turns. Only inspect bounded tails
// locally. Never send a file path, prompt, command or transcript to the UI.
function latestLimit(text, now) {
  let fiveHour = null, weekly = null
  for (const line of text.split('\n').reverse()) {
    if (!line.includes('"token_count"') || !line.includes('"rate_limits"')) continue
    try {
      const { type, payload, timestamp } = JSON.parse(line)
      const limits = payload?.rate_limits
      if (type !== 'event_msg' || payload.type !== 'token_count' || limits?.limit_id !== 'codex') continue
      const at = Date.parse(timestamp)
      if (!Number.isFinite(at) || at > now) continue
      const candidates = [limits.primary, limits.secondary]
      if (!fiveHour) {
        const w = candidates.find(entry => entry?.window_minutes === WINDOWS.fiveHour)
        fiveHour = parseWindow(w, WINDOWS.fiveHour, at, now)
      }
      if (!weekly) {
        const w = candidates.find(entry => entry?.window_minutes === WINDOWS.weekly)
        weekly = parseWindow(w, WINDOWS.weekly, at, now)
      }
      if (fiveHour && weekly) break
    } catch {}
  }
  return fiveHour || weekly ? { fiveHour, weekly } : null
}

async function usage(home, now = Date.now()) {
  const dates = new Set()
  for (let dayOffset = 0; dayOffset <= 7; dayOffset++) {
    const d = new Date(now - dayOffset * 86400000)
    dates.add(d.toISOString().slice(0, 10).replaceAll('-', '/'))
    dates.add([d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')].join('/'))
  }
  const files = []
  const cutoff = now - 7 * 86400000
  for (const date of dates) {
    const dir = path.join(home, 'sessions', date)
    for (const file of await fs.readdir(dir, { withFileTypes: true }).catch(() => [])) {
      if (!file.isFile() || !/^rollout-.*\.jsonl$/.test(file.name)) continue
      const name = path.join(dir, file.name)
      const stat = await fs.stat(name).catch(() => null)
      if (stat && stat.mtimeMs >= cutoff) files.push({ name, stat })
    }
  }
  let fiveHour = null, weekly = null
  for (const { name, stat } of files.sort((a, b) => b.stat.mtimeMs - a.stat.mtimeMs).slice(0, 8)) {
    if (fiveHour && weekly && stat.mtimeMs < Math.min(fiveHour.at, weekly.at)) break
    const fd = await fs.open(name, 'r').catch(() => null)
    if (!fd) continue
    try {
      const buf = Buffer.alloc(Math.min(stat.size, 512 * 1024))
      const { bytesRead } = await fd.read(buf, 0, buf.length, stat.size - buf.length)
      const result = latestLimit(buf.toString('utf8', 0, bytesRead), now)
      if (result?.fiveHour && (!fiveHour || result.fiveHour.at > fiveHour.at)) fiveHour = result.fiveHour
      if (result?.weekly && (!weekly || result.weekly.at > weekly.at)) weekly = result.weekly
    } finally { await fd.close() }
  }
  return fiveHour || weekly ? { fiveHour, weekly } : null
}
module.exports={latestLimit,usage}
