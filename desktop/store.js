'use strict'
const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')

const FIXED_KEYS = new Set([
  'kin.projects.v1',
  'kin.folders.v1',
  'kin.pinnedProjects.v1',
  'kin.lastSession.v1',
  'kin.agentAlerts.v1',
  'lastFolder'
])

function isSharedKey(key) {
  return typeof key === 'string' && key.length <= 512 && (FIXED_KEYS.has(key) || key.startsWith('providers:'))
}

function safeWrite(file, content) {
  const dir = path.dirname(file)
  fs.mkdirSync(dir, { recursive: true })
  const tmp = file + '.' + crypto.randomUUID() + '.tmp'
  try {
    fs.writeFileSync(tmp, content, { encoding: 'utf8', flag: 'wx', flush: true })
    for (let attempt = 0; attempt < 4; attempt++) {
      try {
        fs.renameSync(tmp, file)
        return
      } catch (err) {
        if ((err.code !== 'EPERM' && err.code !== 'EBUSY') || attempt === 3) throw err
      }
    }
  } finally {
    try { fs.unlinkSync(tmp) } catch {}
  }
}

function projectKey(p) {
  if (!p || !p.repoPath) return p?.name ? 'repo:' + String(p.name).toLowerCase() : 'inbox'
  return p.repoPath.replaceAll('/', '\\').replace(/\\+$/, '').toLowerCase()
}

function createStore(filePath, onChange = () => {}) {
  let state = Object.create(null)
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'))
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      for (const [k, v] of Object.entries(parsed)) {
        if (isSharedKey(k) && v !== undefined && v !== null) state[k] = v
      }
    }
  } catch {}

  function persist() {
    safeWrite(filePath, JSON.stringify(state, null, 2) + '\n')
  }

  function snapshot() {
    return JSON.parse(JSON.stringify(state))
  }

  function get(key) {
    return isSharedKey(key) && Object.hasOwn(state, key) ? state[key] : null
  }

  function set(key, value) {
    if (!isSharedKey(key)) throw Error('Invalid store key.')
    const hadKey = Object.hasOwn(state, key)
    const prevValue = hadKey ? state[key] : undefined
    if (value === null || value === undefined) {
      if (!hadKey) return false
      delete state[key]
    } else {
      state[key] = value
    }
    try {
      persist()
    } catch (err) {
      if (hadKey) state[key] = prevValue
      else delete state[key]
      throw err
    }
    onChange({ key, value: Object.hasOwn(state, key) ? state[key] : null, all: snapshot() })
    return true
  }

  function importMissing(entries) {
    if (!entries || typeof entries !== 'object') return false
    let changed = false
    for (const [key, value] of Object.entries(entries)) {
      if (!isSharedKey(key) || value === null || value === undefined) continue
      if (!Object.hasOwn(state, key)) {
        state[key] = value
        changed = true
      }
    }
    if (changed) {
      persist()
      onChange({ key: '*', value: null, all: snapshot() })
    }
    return changed
  }

  function records() {
    const raw = state['kin.projects.v1']
    if (Array.isArray(raw)) return raw
    if (typeof raw === 'string') {
      try {
        const parsed = JSON.parse(raw)
        return Array.isArray(parsed) ? parsed : []
      } catch {}
    }
    return []
  }

  function sharedNotes(target) {
    const scope = projectKey(target)
    return records()
      .filter(n => n && n.kind === 'memory' && n.scope === scope && n.shared === true)
      .sort((a, b) => Number(b.pinned) - Number(a.pinned) || (b.updated || 0) - (a.updated || 0))
      .map(({ title, body, type, author, updated, origin, pinned }) => ({
        title, body, type, author, updated, origin, pinned
      }))
  }

  function appendSharedNote(target, author, { title, body }) {
    const rows = records().slice()
    const now = Date.now()
    const note = {
      kind: 'memory',
      id: crypto.randomUUID(),
      project: target,
      scope: projectKey(target),
      title: String(title || '').trim(),
      body: String(body || ''),
      type: 'Working note',
      author,
      origin: 'Kin MCP',
      shared: true,
      pinned: false,
      created: now,
      updated: now
    }
    rows.push(note)
    set('kin.projects.v1', JSON.stringify(rows))
    return note
  }

  return {
    filePath,
    all: snapshot,
    get,
    set,
    importMissing,
    sharedNotes,
    appendSharedNote
  }
}

module.exports = { createStore, isSharedKey, projectKey }
