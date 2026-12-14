'use strict'
// Claude Code statusLine receiver for Kintsugi.
// Reads only rate_limits (five_hour / seven_day) from stdin and persists them locally.
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

const target = process.env.KIN_CLAUDE_USAGE_FILE ||
  path.join(process.env.KINTSUGI_DATA_DIR || path.join(os.homedir(), '.kintsugi-log'), 'claude-usage.json')

let raw = ''
process.stdin.setEncoding('utf8')
process.stdin.on('data', chunk => {
  if (raw.length < 256 * 1024) raw += chunk
})
process.stdin.on('end', () => {
  try {
    const data = JSON.parse(raw)
    const rl = data?.rate_limits
    if (rl && (rl.five_hour || rl.seven_day)) {
      const pick = w => w && typeof w.used_percentage === 'number' && Number.isFinite(w.used_percentage)
        ? { used_percentage: w.used_percentage, resets_at: typeof w.resets_at === 'number' ? w.resets_at : null }
        : null
      const snapshot = { at: Date.now(), five_hour: pick(rl.five_hour), seven_day: pick(rl.seven_day) }
      if (snapshot.five_hour || snapshot.seven_day) {
        fs.mkdirSync(path.dirname(target), { recursive: true })
        const tmp = target + '.' + process.pid + '.tmp'
        fs.writeFileSync(tmp, JSON.stringify(snapshot), 'utf8')
        fs.renameSync(tmp, target)
      }
    }
  } catch {}
})
