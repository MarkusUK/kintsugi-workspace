'use strict'
const fs = require('node:fs')
const path = require('node:path')
const { execFile } = require('node:child_process')

const MAX_DIFF_CHARS = 120 * 1024
const MAX_UNTRACKED_BYTES = 40 * 1024

function runGit(cwd, args, timeout = 6000) {
  return new Promise((resolve, reject) => {
    execFile('git', args, {
      cwd,
      windowsHide: true,
      timeout,
      encoding: 'utf8',
      maxBuffer: 4 * 1024 * 1024
    }, (err, stdout, stderr) => {
      if (err) {
        const msg = (stderr || stdout || err.message || 'Git command failed.').trim()
        return reject(Error(msg))
      }
      resolve(stdout || '')
    })
  })
}

function parsePorcelain(output) {
  const lines = String(output || '').split(/\r?\n/).filter(Boolean)
  let branch = ''
  let tracking = ''
  const files = []

  for (const line of lines) {
    if (line.startsWith('## ')) {
      const header = line.slice(3).trim()
      const trackMatch = header.match(/^([^\s.]+)(?:\.\.\.([^\s\[]+))?(?:\s+\[(.+)\])?/)
      if (trackMatch) {
        branch = trackMatch[1] === 'HEAD' ? 'Detached HEAD' : trackMatch[1]
        tracking = trackMatch[3] || ''
      } else {
        branch = header
      }
      continue
    }
    if (line.length < 4) continue
    const x = line[0]
    const y = line[1]
    let filePath = line.slice(3)
    if (filePath.includes(' -> ')) {
      filePath = filePath.split(' -> ').pop()
    }
    filePath = filePath.replace(/^"|"$/g, '')
    const untracked = x === '?' && y === '?'
    const staged = !untracked && x !== ' '
    const unstaged = !untracked && y !== ' '
    const code = untracked ? '?' : (y !== ' ' ? y : x)
    files.push({ path: filePath, x, y, code, staged, unstaged, untracked })
  }
  return { branch, tracking, files }
}

function parseNumstat(output) {
  const map = new Map()
  for (const line of String(output || '').split(/\r?\n/)) {
    if (!line) continue
    const parts = line.split('\t')
    if (parts.length < 3) continue
    const added = parts[0] === '-' ? null : Number(parts[0])
    const removed = parts[1] === '-' ? null : Number(parts[1])
    const file = parts.slice(2).join('\t')
    const cur = map.get(file) || { added: 0, removed: 0, binary: false }
    if (added === null || removed === null) cur.binary = true
    else {
      cur.added += added
      cur.removed += removed
    }
    map.set(file, cur)
  }
  return map
}

async function getGitStatus(cwd) {
  const [porcelain, unstagedStat, stagedStat] = await Promise.all([
    runGit(cwd, ['-c', 'core.quotepath=false', 'status', '--porcelain=v1', '-b', '-uall']),
    runGit(cwd, ['-c', 'core.quotepath=false', 'diff', '--numstat']).catch(() => ''),
    runGit(cwd, ['-c', 'core.quotepath=false', 'diff', '--cached', '--numstat']).catch(() => '')
  ])
  const parsed = parsePorcelain(porcelain)
  const uStats = parseNumstat(unstagedStat)
  const sStats = parseNumstat(stagedStat)

  let totalAdded = 0
  let totalRemoved = 0
  const files = parsed.files.map(f => {
    const u = uStats.get(f.path)
    const s = sStats.get(f.path)
    const binary = !!(u?.binary || s?.binary)
    const added = (u?.added || 0) + (s?.added || 0)
    const removed = (u?.removed || 0) + (s?.removed || 0)
    totalAdded += added
    totalRemoved += removed
    return { ...f, added, removed, binary }
  })

  return {
    cwd,
    branch: parsed.branch,
    tracking: parsed.tracking,
    totalAdded,
    totalRemoved,
    files,
    at: Date.now()
  }
}

function isInsideRoot(root, candidate) {
  const rel = path.relative(
    process.platform === 'win32' ? root.toLowerCase() : root,
    process.platform === 'win32' ? candidate.toLowerCase() : candidate
  )
  return !!rel && rel !== '..' && !rel.startsWith('..' + path.sep) && !path.isAbsolute(rel)
}

function safeResolveInRepo(cwd, relPath) {
  if (typeof relPath !== 'string' || !relPath.trim() || relPath.includes('\0')) {
    throw Error('Invalid file path.')
  }
  const root = fs.realpathSync(cwd)
  const full = path.resolve(root, relPath)
  if (!isInsideRoot(root, full)) {
    throw Error('Path must stay inside the workspace repository.')
  }
  const rel = path.relative(root, full)
  return { root, full, rel: rel.replaceAll('\\', '/') }
}

async function getGitFileDiff(cwd, relPath, { staged = false, untracked = false } = {}) {
  const { root, full, rel } = safeResolveInRepo(cwd, relPath)
  if (untracked) {
    let lstat
    try { lstat = await fs.promises.lstat(full) } catch { throw Error('File not found.') }
    if (lstat.isSymbolicLink()) {
      const target = await fs.promises.readlink(full).catch(() => '')
      return {
        path: rel,
        diff: `--- /dev/null\n+++ b/${rel}\n@@ -0,0 +1,1 @@\n+symlink -> ${target}`,
        truncated: false,
        binary: false
      }
    }
    const realFull = await fs.promises.realpath(full)
    if (!isInsideRoot(root, realFull)) {
      throw Error('Path must stay inside the workspace repository.')
    }
    if (!lstat.isFile()) return { path: rel, diff: '', truncated: false, binary: false }
    const handle = await fs.promises.open(realFull, 'r')
    try {
      const readSize = Math.min(lstat.size, MAX_UNTRACKED_BYTES)
      const buf = Buffer.alloc(readSize)
      await handle.read(buf, 0, readSize, 0)
      if (buf.includes(0)) return { path: rel, diff: '', truncated: false, binary: true }
      const text = buf.toString('utf8')
      const lines = text.split(/\r?\n/).map(l => '+' + l).join('\n')
      return {
        path: rel,
        diff: `--- /dev/null\n+++ b/${rel}\n@@ -0,0 +1,${text.split(/\r?\n/).length} @@\n${lines}`,
        truncated: lstat.size > MAX_UNTRACKED_BYTES,
        binary: false
      }
    } finally {
      await handle.close()
    }
  }

  let diff = ''
  if (staged) {
    diff = await runGit(cwd, ['diff', '--no-color', '--cached', '--', rel])
  } else {
    diff = await runGit(cwd, ['diff', '--no-color', '--', rel])
    if (!diff.trim()) {
      diff = await runGit(cwd, ['diff', '--no-color', '--cached', '--', rel])
    }
  }
  const truncated = diff.length > MAX_DIFF_CHARS
  return {
    path: rel,
    diff: truncated ? diff.slice(0, MAX_DIFF_CHARS) + '\n… (diff truncated)' : diff,
    truncated,
    binary: /Binary files .* differ/.test(diff)
  }
}

module.exports = { getGitStatus, getGitFileDiff, parsePorcelain, parseNumstat }
