'use strict'
// Claude Code statusLine receiver for Kintsugi.
// Reads only rate_limits (five_hour / seven_day) from stdin and persists them locally.
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

const target = process.env.KIN_CLAUDE_USAGE_FILE ||
  path.join(process.env.KINTSUGI_DATA_DIR || path.join(os.homedir(), '.kintsugi-log'), 'claude-usage.json')

function parseReset(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string' && value.trim()) {
    const parsed = Date.parse(value)
    if (Number.isFinite(parsed)) return Math.floor(parsed / 1000)
  }
  return null
}

function pickWindow(w) {
  if (!w || typeof w !== 'object') return null
  const used = typeof w.used_percentage === 'number' ? w.used_percentage
    : typeof w.utilization_precise === 'number' ? w.utilization_precise
    : typeof w.utilization === 'number' ? w.utilization
    : null
  if (used === null || !Number.isFinite(used) || used < 0 || used > 100) return null
  return { used_percentage: used, resets_at: parseReset(w.resets_at) }
}

function sameWindow(a, b) {
  return (a?.used_percentage ?? null) === (b?.used_percentage ?? null) &&
    (a?.resets_at ?? null) === (b?.resets_at ?? null)
}

function validExisting(w, now) {
  if (!w || typeof w.used_percentage !== 'number' || !Number.isFinite(w.used_percentage)) return null
  if (typeof w.resets_at === 'number' && Number.isFinite(w.resets_at)) {
    const ms = w.resets_at > 1e12 ? w.resets_at : w.resets_at * 1000
    if (ms <= now) return null
  }
  return w
}

function writeSnapshot(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const tmp = file + '.' + process.pid + '.tmp'
  try {
    fs.writeFileSync(tmp, text, 'utf8')
    try {
      fs.renameSync(tmp, file)
    } catch {
      fs.writeFileSync(file, text, 'utf8')
    }
  } finally {
    try { fs.unlinkSync(tmp) } catch {}
  }
}

let raw = ''
process.stdin.setEncoding('utf8')
process.stdin.on('data', chunk => {
  if (raw.length < 256 * 1024) raw += chunk
})
process.stdin.on('end', () => {
  try {
    const data = JSON.parse(raw)
    const rl = data?.rate_limits
    if (!rl || (!rl.five_hour && !rl.seven_day)) return
    const now = Date.now()
    let prev = null
    try { prev = JSON.parse(fs.readFileSync(target, 'utf8')) } catch {}
    const five_hour = pickWindow(rl.five_hour) || validExisting(prev?.five_hour, now)
    const seven_day = pickWindow(rl.seven_day) || validExisting(prev?.seven_day, now)
    if (!five_hour && !seven_day) return
    if (prev && typeof prev.at === 'number' && now - prev.at < 60000 &&
        sameWindow(prev.five_hour, five_hour) && sameWindow(prev.seven_day, seven_day)) {
      return
    }
    const snapshot = { at: now, five_hour, seven_day }
    writeSnapshot(target, JSON.stringify(snapshot))
  } catch {}
})
