'use strict'
const fs = require('node:fs/promises')
const fsSync = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { execFile } = require('node:child_process')
const { promisify } = require('node:util')

const execFileAsync = promisify(execFile)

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

async function recentRollouts(root, cutoff, depth = 0, out = []) {
  if (depth > 4) return out
  const entries = await fs.readdir(root, { withFileTypes: true }).catch(() => [])
  for (const entry of entries) {
    const full = path.join(root, entry.name)
    if (entry.isDirectory()) {
      await recentRollouts(full, cutoff, depth + 1, out)
    } else if (entry.isFile() && /^rollout-.*\.jsonl$/.test(entry.name)) {
      const stat = await fs.stat(full).catch(() => null)
      if (stat && stat.mtimeMs >= cutoff) out.push({ name: full, stat })
    }
  }
  return out
}

async function usage(home, now = Date.now()) {
  const cutoff = now - 7 * 86400000
  const files = await recentRollouts(path.join(home, 'sessions'), cutoff)
  let fiveHour = null, weekly = null
  for (const { name, stat } of files.sort((a, b) => b.stat.mtimeMs - a.stat.mtimeMs).slice(0, 30)) {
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
function parseAgyBucket(bucket, now) {
  if (!bucket || typeof bucket.remaining_fraction !== 'number' || !Number.isFinite(bucket.remaining_fraction)) return null
  if (bucket.remaining_fraction < 0 || bucket.remaining_fraction > 1) return null
  const left = Math.max(0, Math.min(100, Math.floor(bucket.remaining_fraction * 100)))
  let reset = null
  if (bucket.reset_time) {
    const parsed = Date.parse(bucket.reset_time)
    if (Number.isFinite(parsed) && parsed > now) reset = parsed
  }
  return { left, reset, at: now }
}

function parseAgyUsage(text, now = Date.now()) {
  if (!text) return null
  let parsed = null
  for (const line of String(text).split(/\r?\n/).reverse()) {
    const trimmed = line.trim()
    if (!trimmed.startsWith('{')) continue
    try {
      const obj = JSON.parse(trimmed)
      if (obj?.command?.name === 'usage' && Array.isArray(obj.command.data?.groups)) {
        parsed = obj
        break
      }
    } catch {}
  }
  if (!parsed) return null
  const groups = []
  for (const group of parsed.command.data.groups) {
    if (!Array.isArray(group?.buckets)) continue
    const fiveHour = parseAgyBucket(group.buckets.find(b => b?.window === '5h'), now)
    const weekly = parseAgyBucket(group.buckets.find(b => b?.window === 'weekly'), now)
    if (!fiveHour && !weekly) continue
    const minLeft = Math.min(fiveHour?.left ?? 100, weekly?.left ?? 100)
    groups.push({ name: String(group.name || 'Antigravity'), fiveHour, weekly, minLeft })
  }
  if (!groups.length) return null
  // Prefer the group actively consuming quota (lowest remaining), falling back to the first group.
  const chosen = groups.reduce((best, g) => g.minLeft < best.minLeft ? g : best, groups[0])
  return {
    provider: 'Antigravity',
    group: chosen.name,
    fiveHour: chosen.fiveHour,
    weekly: chosen.weekly,
    groups: groups.map(({ name, fiveHour, weekly }) => ({ name, fiveHour, weekly }))
  }
}

function findAgy(parent = process.env) {
  const dirs = (parent.Path || parent.PATH || '').split(';').filter(p => path.isAbsolute(p))
  if (parent.LOCALAPPDATA) dirs.push(path.join(parent.LOCALAPPDATA, 'agy', 'bin'))
  for (const dir of dirs) {
    const exe = path.join(dir, 'agy.exe')
    if (fsSync.existsSync(exe)) return exe
  }
  return null
}

async function agyUsage(parent = process.env, exec = execFileAsync, now = Date.now()) {
  const exe = findAgy(parent)
  if (!exe) return null
  const env = { ...parent }
  for (const key of Object.keys(env)) {
    if (/^(ELECTRON_|NODE_OPTIONS|npm_|INIT_CWD$|KIN_SESSION$)/i.test(key)) delete env[key]
  }
  const { stdout } = await exec(exe, ['usage', '--json'], { timeout: 12000, windowsHide: true, env })
  return parseAgyUsage(stdout, now)
}

function parseClaudeWindow(w, at, now) {
  if (!w || typeof w.used_percentage !== 'number' || !Number.isFinite(w.used_percentage)) return null
  if (w.used_percentage < 0 || w.used_percentage > 100) return null
  let reset = null
  if (typeof w.resets_at === 'number' && Number.isFinite(w.resets_at)) {
    const ms = w.resets_at > 1e12 ? w.resets_at : w.resets_at * 1000
    if (ms <= now) return null
    reset = ms
  }
  return { left: Math.max(0, Math.min(100, Math.floor(100 - w.used_percentage))), reset, at }
}

function parseClaudeUsage(text, now = Date.now()) {
  if (!text) return null
  try {
    const data = JSON.parse(text)
    const at = Number(data?.at)
    if (!Number.isFinite(at) || at > now + 5000 || now - at > 7 * 86400000) return null
    const fiveHour = parseClaudeWindow(data.five_hour, at, now)
    const weekly = parseClaudeWindow(data.seven_day, at, now)
    if (!fiveHour && !weekly) return null
    return { provider: 'Claude', fiveHour, weekly }
  } catch {
    return null
  }
}

async function claudeUsage(file, now = Date.now()) {
  const target = file || process.env.KIN_CLAUDE_USAGE_FILE ||
    path.join(process.env.KINTSUGI_DATA_DIR || path.join(os.homedir(), '.kintsugi-log'), 'claude-usage.json')
  const text = await fs.readFile(target, 'utf8').catch(() => '')
  return parseClaudeUsage(text, now)
}

module.exports={latestLimit,usage,parseAgyUsage,agyUsage,parseClaudeUsage,claudeUsage}
