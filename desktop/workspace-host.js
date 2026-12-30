'use strict'
const path = require('node:path')
const fs = require('node:fs')
const os = require('node:os')
const { EventEmitter } = require('node:events')
const { Terminal: HeadlessTerminal } = require('@xterm/headless')
const { SerializeAddon } = require('@xterm/addon-serialize')
const { providers, shellOptions, quickShells, quickShellOptions } = require('./providers')
const { connectSession } = require('../log/workspace')
const { branch, local } = require('./branch')

const PTY_HIGH_WATER = 256 * 1024
const PTY_LOW_WATER = 64 * 1024
const PTY_PAUSE_TIMEOUT_MS = 2500
const HEADLESS_SCROLLBACK = 2500
const TRACKED_DEC_MODES = new Set([1000, 1002, 1003, 1004, 1006, 1007])
const INBOX_PREVIEW_LIMIT = 400
const LAYOUT_PANES = {
  single: ['Terminal'],
  columns: ['Left', 'Right'],
  stacked: ['Top', 'Bottom'],
  trio: ['Top', 'Bottom left', 'Bottom right'],
  quad: ['Top left', 'Top right', 'Bottom left', 'Bottom right']
}

const projectName = dir => String(dir || '').split(/[\\/]/).filter(Boolean).pop() || String(dir || '')
const sessionLabel = (w, id) => (w.providers[id] || 'Session') + ' · ' + (id + 1)
const isAgentProvider = name => !/^(PowerShell|Command Prompt|PowerShell 7)$/i.test(name || '')
const hasTools = (w, id) => !!(w.connected && /^(codex(?: · .*)?|claude|agy)$/.test(w.providers[id] || ''))
const BOX_DRAWING_RE = /[│┃╭╮╰╯─━┌┐└┘├┤┬┴┼═║╔╗╚╝╠╣╦╩╬]/g
const NUMBERED_OPTION_RE = /^\s*(?:[❯›▸*]\s*)?(\d+)[\.\)]\s+\S/
const SELECTED_NUMBERED_OPTION_RE = /^\s*[❯›▸]\s*\d+[\.\)]\s+\S/
const CHECKBOX_OPTION_RE = /^\s*(?:[❯›▸]\s*)?\[[ xX✓]\]\s+\S/

function getScreenTailLines(headless, maxLines = 16) {
  const buf = headless?.buffer?.active
  if (!buf) return []
  const lines = []
  const rows = headless.rows || 24
  const startRow = Math.min(buf.length - 1, Math.max(0, buf.baseY + rows - 1))
  const minRow = Math.max(0, buf.baseY)
  for (let y = startRow; y >= minRow && lines.length < maxLines; y--) {
    const line = buf.getLine(y)?.translateToString(true)?.trim()
    if (line) lines.push(line)
  }
  lines.reverse()
  return lines
}

function cleanPromptLine(line) {
  return String(line || '').replace(BOX_DRAWING_RE, ' ').replace(/\s+/g, ' ').trim()
}

function summarizePromptLine(lines, fallback) {
  const isFooter = s => /^(?:press\s+)?enter to\b|^esc(?:ape)? to\b|^↑\/?↓/i.test(s)
  const isOption = s => NUMBERED_OPTION_RE.test(s) || SELECTED_NUMBERED_OPTION_RE.test(s) || CHECKBOX_OPTION_RE.test(s)
  for (let i = lines.length - 1; i >= 0; i--) {
    const cleaned = cleanPromptLine(lines[i])
    if (!cleaned || cleaned.length < 6 || isFooter(cleaned) || isOption(cleaned)) continue
    if (/\?\s*$/.test(cleaned)) return cleaned.slice(0, 120)
  }
  for (let i = lines.length - 1; i >= 0; i--) {
    const cleaned = cleanPromptLine(lines[i])
    if (!cleaned || cleaned.length < 6 || isFooter(cleaned) || isOption(cleaned)) continue
    if (/\b(?:permission|approval|proceed|allow|approve|confirm|select|choose|waiting for|needs your)\b/i.test(cleaned)) {
      return cleaned.slice(0, 120)
    }
  }
  return fallback
}

function detectInputRequest(rawLines) {
  if (!Array.isArray(rawLines) || !rawLines.length) return null
  const lines = rawLines.map(cleanPromptLine).filter(Boolean)
  if (!lines.length) return null
  const text = lines.join('\n')
  const tailLines = lines.slice(-6)
  const tailText = tailLines.join('\n')
  const bottomLine = lines[lines.length - 1] || ''

  // Strict modal footers: deliberately exclude "Enter to submit/send" and "Esc to interrupt"
  // which appear on normal idle chat input bars (e.g. agy, claude, codex).
  const hasEnterConfirm = /\b(?:press\s+)?enter to (?:confirm|select|choose|approve)\b/i.test(text)
  const hasEscCancel = /\besc(?:ape)? to (?:cancel|deny|reject|dismiss|abort)\b/i.test(text)
  const hasNavHint = /\b(?:↑\/?↓|up\/down|arrow keys)\s+to\s+(?:navigate|select|move|choose)\b/i.test(text)
  const hasSpaceSelect = /\bspace to (?:select|toggle)\b/i.test(text)
  const hasChoiceFooter = hasEnterConfirm || hasNavHint || hasSpaceSelect
  const hasModalFooter = hasChoiceFooter || hasEscCancel

  const numberedNums = new Set()
  let hasSelectedNumbered = false
  let hasCheckbox = false
  for (const l of lines) {
    const numMatch = l.match(NUMBERED_OPTION_RE)
    if (numMatch) numberedNums.add(Number(numMatch[1]))
    if (SELECTED_NUMBERED_OPTION_RE.test(l)) hasSelectedNumbered = true
    if (CHECKBOX_OPTION_RE.test(l)) hasCheckbox = true
  }
  const hasNumberedMenu = numberedNums.has(1) && numberedNums.has(2)
  const hasSelectableList = hasSelectedNumbered || hasCheckbox || (hasNumberedMenu && hasModalFooter)

  // 1. Permission / execution approval modals (Claude Code, Codex, Antigravity, Gemini CLI)
  const hasAgentApprovalOptionLine =
    /^\s*(?:[❯›▸]\s*)?(?:\d+[\.\)]\s+)?yes,\s*(?:allow|proceed|and don['’]t ask again|and bypass permissions|manually approve|clear context|always allow)\b/im.test(text) ||
    /^\s*(?:[❯›▸]\s*)?(?:\d+[\.\)]\s+)?no,\s*and tell (?:codex|claude|gemini|antigravity|agy) what to do differently\b/im.test(text) ||
    (/^\s*(?:[❯›▸]\s*)?(?:\d+[\.\)]\s+)?(?:allow (?:once|for this session|always)|always allow|approve (?:once|for session))\b/im.test(text) &&
      /\b(?:deny|reject|cancel|don['’]t allow|esc(?:ape)? to (?:cancel|deny|reject)|^\s*(?:\d+[\.\)]\s+)?no\b)/im.test(text))

  const hasExplicitApprovalQ =
    /\bdo you want to (?:proceed|make this edit|create|run|overwrite|delete|allow|continue)\b/i.test(text) ||
    /\bdo you trust the files in this folder\?/i.test(text) ||
    /\bwould you like to (?:run the following|make the following|proceed|allow|approve|continue|apply)\b/i.test(text) ||
    /\b(?:run this command|apply this change|allow execution|allow network access|run outside (?:the )?sandbox)\s*\?/i.test(text) ||
    /\b(?:permission|approval)\s+required\b/i.test(tailText) ||
    /\bneeds your (?:permission|approval)\b/i.test(tailText)

  if (hasAgentApprovalOptionLine || (hasExplicitApprovalQ && hasSelectableList)) {
    return {
      reason: 'permission',
      summary: summarizePromptLine(lines, 'Permission or approval requested')
    }
  }

  // 2. Interactive choice / multiple-choice modals (never bare Markdown lists or idle prompts)
  const hasModalPromptChrome =
    hasChoiceFooter ||
    (hasEscCancel && (hasSelectedNumbered || hasCheckbox)) ||
    /\b(?:type your own answer|submit answers?|ready to code\?)\b/i.test(text)
  if (hasModalPromptChrome && (hasSelectedNumbered || hasCheckbox || (hasNumberedMenu && hasChoiceFooter))) {
    return {
      reason: 'choice',
      summary: summarizePromptLine(lines, 'Waiting for you to choose an option')
    }
  }

  // 3. Direct CLI yes/no confirmation on the bottom-most non-empty line
  if (/(?:^|\s)(?:\[y\/n\]|\(y\/n\)|\[yes\/no\]|\(yes\/no\))\s*[:?]?\s*$/i.test(bottomLine)) {
    return {
      reason: 'input',
      summary: summarizePromptLine([bottomLine], 'Waiting for your confirmation')
    }
  }

  return null
}

function classifyOscAttention(message) {
  const clean = String(message || '').replace(/\s+/g, ' ').trim()
  if (!clean) return null
  if (/\b(?:permission|approval|approve|confirmation|authorize|sandbox)\b/i.test(clean)) {
    return { reason: 'permission', summary: clean.slice(0, 120) }
  }
  if (/\b(?:choose an option|select an option|multiple choice|needs your choice|answer a question)\b/i.test(clean)) {
    return { reason: 'choice', summary: clean.slice(0, 120) }
  }
  if (/\b(?:waiting for (?:user|you|your|input|approval|confirmation|response)|action required|input required|needs your (?:input|attention|response))\b/i.test(clean)) {
    return { reason: 'input', summary: clean.slice(0, 120) }
  }
  return null
}

function workspaceDirectory(folder) {
  if (typeof folder !== 'string' || !path.isAbsolute(folder)) throw Error('Choose a directory.')
  const cwd = fs.realpathSync(folder)
  if (!fs.statSync(cwd).isDirectory()) throw Error('Choose a directory.')
  return cwd
}

function isWorkOutput(w, id, chunk) {
  if (!w || !w.alive[id] || !chunk) return false
  const now = Date.now()
  if (now - (w.paneStartedAt[id] || w.startedAt || 0) < 2500) return false
  const visible = chunk
    .replace(/\x1b\]9;9;[^\x07\x1b]*(?:\x07|\x1b\\)/g, '')
    .replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, '')
    .replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, '')
  if (!visible.trim()) return false
  const sinceInput = now - (w.lastInputAt[id] || 0)
  if (sinceInput < 180 && !w.lastInputEnter[id] && visible.length <= 8 && !/[\r\n]/.test(visible)) return false
  return true
}

function defaultLayoutForCount(count, preferredTwo = 'columns') {
  if (count <= 1) return 'single'
  if (count === 2) return preferredTwo === 'stacked' ? 'stacked' : 'columns'
  if (count === 3) return 'trio'
  return 'quad'
}

function createWorkspaceHost({
  store,
  onClaudeStart = () => {},
  spawnPty = null,
  commandMap = null,
  quickShellMap = null,
  idleQuietMs = 4500,
  minWorkMs = 6000,
  minWorkBytes = 320,
  attentionQuietMs = 1100,
  ptyPauseTimeoutMs = PTY_PAUSE_TIMEOUT_MS
} = {}) {
  const emitter = new EventEmitter()
  const commands = commandMap || providers()
  const shells = quickShellMap || quickShells()
  const workspaces = new Map()
  const shellExe = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32/WindowsPowerShell/v1.0/powershell.exe')
  let serial = 0
  let desktopAttached = true
  let agyLimitCache = { at: 0, value: null, inflight: null }
  let idleSweepTimer = null

  function checkIdleAlerts(now = Date.now()) {
    let anyPending = false
    for (const w of workspaces.values()) {
      for (const [id, rec] of w.terminals) {
        if (!rec.workStartAt) continue
        const quietFor = now - (rec.workLastAt || rec.workStartAt)
        if (quietFor < idleQuietMs) {
          anyPending = true
          continue
        }
        const workedMs = (rec.workLastAt || now) - rec.workStartAt
        const bytes = rec.workBytes || 0
        rec.workStartAt = 0
        rec.workLastAt = 0
        rec.workBytes = 0
        // Only fire when a session did meaningful work (either >= minWorkMs or >= 3s + substantial output)
        if (workedMs >= minWorkMs || (workedMs >= 3000 && bytes >= minWorkBytes)) {
          emitter.emit('agent:alert', {
            kind: 'idle',
            workspace: w.workspace,
            id,
            project: w.kind === 'terminal' ? (w.shellName || 'Terminal') : projectName(w.cwd),
            session: sessionLabel(w, id),
            provider: w.providers[id] || '',
            workedSec: Math.max(1, Math.round(workedMs / 1000)),
            at: now
          })
        }
      }
    }
    if (!anyPending && idleSweepTimer) {
      clearInterval(idleSweepTimer)
      idleSweepTimer = null
    }
  }

  function ensureIdleSweep() {
    if (idleSweepTimer) return
    idleSweepTimer = setInterval(() => checkIdleAlerts(), Math.min(1000, Math.max(100, Math.floor(idleQuietMs / 4))))
    idleSweepTimer.unref?.()
  }

  function getPtySpawn() {
    if (spawnPty) return spawnPty
    return require('node-pty').spawn
  }

  function nextWorkspaceId() {
    return ++serial
  }

  function runningCount() {
    let count = 0
    for (const w of workspaces.values()) count += w.terminals.size
    return count
  }

  function serializeWorkspace(w) {
    const dims = {}
    const controllers = {}
    for (const [id, rec] of w.terminals) {
      dims[id] = { cols: rec.cols, rows: rec.rows }
      controllers[id] = rec.controllerId || 'desktop'
    }
    return {
      id: w.workspace,
      cwd: w.cwd,
      kind: w.kind,
      shellName: w.shellName || null,
      connected: w.connected,
      resume: !!w.resume,
      layout: w.layout,
      twoPaneLayout: w.twoPaneLayout || 'columns',
      slots: w.slots.slice(),
      providers: w.providers.slice(),
      alive: w.alive.slice(),
      exitCodes: w.exitCodes.slice(),
      messages: w.messages.map(m => ({ ...m })),
      startedAt: w.startedAt,
      paneStartedAt: w.paneStartedAt.slice(),
      busyUntil: w.busyUntil.slice(),
      attention: w.attention.map(a => a ? { reason: a.reason, summary: a.summary, at: a.at } : null),
      branches: w.branches.slice(),
      limits: w.limits.slice(),
      dims,
      controllers
    }
  }

  function listWorkspaces() {
    return [...workspaces.values()].map(serializeWorkspace)
  }

  function persistLastSessionSnapshot() {
    if (!store) return
    const openRepos = [...workspaces.values()]
      .filter(w => w.kind !== 'terminal' && w.cwd && w.slots.length > 0)
      .map(w => ({
        cwd: w.cwd,
        layout: w.layout,
        providers: w.slots.map(id => w.providers[id]).filter(Boolean),
        connected: !!w.connected
      }))
      .filter(item => item.providers.length > 0)
    if (!openRepos.length) return
    try { store.set('kin.lastSession.v1', JSON.stringify(openRepos)) } catch {}
  }

  function emitState(reason = 'update', workspaceId = null) {
    if (reason === 'start' || reason === 'layout' || reason === 'session:new' || reason === 'session:stop') {
      persistLastSessionSnapshot()
    }
    emitter.emit('state', { reason, workspace: workspaceId, workspaces: listWorkspaces() })
  }

  function readAgyLimit() {
    const now = Date.now()
    if (now - agyLimitCache.at < 60000) return Promise.resolve(agyLimitCache.value)
    if (!agyLimitCache.inflight) {
      agyLimitCache.inflight = require('./usage').agyUsage().catch(() => null).then(value => {
        agyLimitCache = { at: Date.now(), value, inflight: null }
        return value
      })
    }
    return agyLimitCache.inflight
  }

  function postMessageToSession(w, from, to, body, replyTo) {
    if (!w.alive[from] || !w.alive[to] || from === to) throw Error('Choose another running session.')
    if (replyTo && !w.messages.some(m => m.id === replyTo && m.to === from && m.from === to)) {
      throw Error('Invalid reply recipient.')
    }
    const message = {
      id: w.messages.length + 1,
      from,
      to,
      sender: sessionLabel(w, from),
      recipient: sessionLabel(w, to),
      body,
      replyTo,
      time: Date.now(),
      read: false,
      agentRead: false,
      prompted: false
    }
    w.messages.push(message)
    emitState('message', w.workspace)
    return message
  }

  async function handleMcpRequest(w, id, name, args) {
    if (!w || workspaces.get(w.workspace) !== w || !w.alive[id] || !hasTools(w, id)) {
      throw Error('Kin connection unavailable.')
    }
    markWorking(w, id, 4000)
    switch (name) {
      case 'list_sessions': {
        const paneNames = LAYOUT_PANES[w.layout] || LAYOUT_PANES.single
        return {
          self: id + 1,
          sessions: w.alive.flatMap((live, i) => live ? [{
            id: i + 1,
            label: sessionLabel(w, i),
            pane: paneNames[w.slots.indexOf(i)] || 'Parked',
            branch: w.branches[i]?.branch || null,
            inbox: hasTools(w, i) ? 'MCP' : 'manual'
          }] : [])
        }
      }
      case 'get_messages': {
        const deadline = Date.now() + 1000 * (args.waitSeconds || 0)
        const inbox = () => w.messages.filter(m => m.to === id && (args.includeRead || !m.agentRead))
        while (Date.now() < deadline && !inbox().length) {
          await new Promise(resolve => setTimeout(resolve, 200))
          if (workspaces.get(w.workspace) !== w || !w.alive[id]) throw Error('Session closed.')
        }
        const messages = inbox()
        for (const m of messages) m.agentRead = true
        if (messages.length) emitState('messages-read', w.workspace)
        return messages.map(m => ({
          id: m.id,
          from: m.from + 1,
          sender: m.sender,
          message: m.body,
          replyTo: m.replyTo,
          time: m.time
        }))
      }
      case 'send_message': {
        const to = args.to - 1
        const m = postMessageToSession(w, id, to, args.message, args.replyTo)
        emitter.emit('toast', m.sender + ' → ' + m.recipient + ' · Kinbox')
        emitter.emit('agent:alert', {
          kind: 'inbox',
          workspace: w.workspace,
          id: to,
          project: projectName(w.cwd),
          session: m.recipient,
          sender: m.sender,
          messageId: m.id,
          preview: String(m.body || '').slice(0, 120),
          at: m.time
        })
        return {
          id: m.id,
          to: m.recipient,
          delivery: hasTools(w, to)
            ? 'In inbox. Recipient must call get_messages.'
            : 'Manual inbox only. Requires user handoff.'
        }
      }
      case 'get_project_memory': {
        if (!store) return []
        return store.sharedNotes({ name: projectName(w.cwd), repoPath: w.cwd })
      }
      case 'save_project_memory': {
        if (!store) throw Error('Project memory unavailable.')
        const target = { name: projectName(w.cwd), repoPath: w.cwd }
        const note = store.appendSharedNote(target, sessionLabel(w, id), args)
        emitter.emit('toast', note.author + ' added a shared note to ' + target.name)
        return { saved: true, title: note.title }
      }
      default:
        throw Error('Unknown Kin operation.')
    }
  }

  function setPaneAttention(w, id, match, source = 'screen') {
    if (!w || !w.alive[id] || !match) return false
    const rec = w.terminals.get(id)
    if (!rec) return false
    const now = Date.now()
    const signature = `${match.reason}:${match.summary}`
    if (rec.acknowledgedSig && rec.acknowledgedSig === signature && (now - (rec.acknowledgedAt || 0) < 15000) && !w.lastInputEnter[id]) {
      return false
    }
    const prev = w.attention[id]
    if (prev && prev.signature === signature) return false
    w.attention[id] = { reason: match.reason, summary: match.summary, at: now, signature, source }
    w.busyUntil[id] = 0
    rec.workStartAt = 0
    rec.workLastAt = 0
    rec.workBytes = 0
    emitState('attention', w.workspace)
    emitter.emit('agent:alert', {
      kind: 'attention',
      reason: match.reason,
      summary: match.summary,
      workspace: w.workspace,
      id,
      project: w.kind === 'terminal' ? (w.shellName || 'Terminal') : projectName(w.cwd),
      session: sessionLabel(w, id),
      provider: w.providers[id] || '',
      at: now
    })
    return true
  }

  function clearPaneAttention(w, id, { acknowledged = false } = {}) {
    if (!w) return false
    const prev = w.attention[id]
    const rec = w.terminals.get(id)
    if (acknowledged && prev && rec) {
      rec.acknowledgedSig = prev.signature
      rec.acknowledgedAt = Date.now()
    } else if (!acknowledged && rec) {
      rec.acknowledgedSig = ''
      rec.acknowledgedAt = 0
    }
    if (!prev) return false
    w.attention[id] = null
    emitState('attention-cleared', w.workspace)
    return true
  }

  function evaluatePaneAttention(w, id) {
    if (!w || !w.alive[id] || !isAgentProvider(w.providers[id])) return
    const rec = w.terminals.get(id)
    if (!rec) return
    const now = Date.now()
    if (now - (w.paneStartedAt[id] || w.startedAt || 0) < 2500) return
    const lines = getScreenTailLines(rec.headless, 16)
    const match = detectInputRequest(lines)
    if (match) {
      setPaneAttention(w, id, match, 'screen')
    } else if (w.attention[id]) {
      // Keep an OSC-triggered attention briefly if screen hasn't settled yet, otherwise clear stale prompt state
      const prev = w.attention[id]
      if (prev.source !== 'osc' || now - prev.at > 2000) {
        clearPaneAttention(w, id)
      }
    } else if (rec.acknowledgedSig) {
      rec.acknowledgedSig = ''
      rec.acknowledgedAt = 0
    }
  }

  function markWorking(w, id, duration = 2600, bytes = 0) {
    if (!w || !w.alive[id]) return
    const now = Date.now()
    const until = now + duration
    const wasWorking = (w.busyUntil[id] || 0) > now
    if ((w.busyUntil[id] || 0) < until) w.busyUntil[id] = until
    const rec = w.terminals.get(id)
    if (rec) {
      if (!rec.workStartAt) rec.workStartAt = now
      rec.workLastAt = now
      rec.workBytes = (rec.workBytes || 0) + bytes
      ensureIdleSweep()
    }
    if (!wasWorking) emitState('working', w.workspace)
  }

  function spawnConpty(exe, args, options) {
    const spawnFn = getPtySpawn()
    if (process.platform === 'win32' && !spawnPty) {
      try {
        return spawnFn(exe, args, { ...options, useConpty: true, useConptyDll: true })
      } catch {}
    }
    return spawnFn(exe, args, { ...options, useConpty: true })
  }

  function createHeadlessMirror(cols = 100, rows = 24) {
    const headless = new HeadlessTerminal({
      cols,
      rows,
      scrollback: HEADLESS_SCROLLBACK,
      allowProposedApi: true,
      windowsPty: process.platform === 'win32' ? { backend: 'conpty', buildNumber: 22621 } : undefined
    })
    const serializer = new SerializeAddon()
    headless.loadAddon(serializer)
    return { headless, serializer }
  }

  function attachPtyHandlers(w, id, ptyTerm, cwd, meta = {}) {
    const { headless, serializer } = createHeadlessMirror(100, 24)
    const rec = {
      pty: ptyTerm,
      headless,
      serializer,
      cols: 100,
      rows: 24,
      directory: cwd,
      provider: meta.provider || '',
      home: meta.home || null,
      connection: meta.connection || null,
      controllerId: meta.controllerId || 'desktop',
      desktopUnacked: 0,
      paused: false,
      pauseTimer: null,
      queue: '',
      timer: null,
      attentionTimer: null,
      oscBuffer: '',
      oscNotifyBuffer: '',
      modeBuffer: '',
      decModes: new Set(),
      acknowledgedSig: '',
      acknowledgedAt: 0
    }
    w.terminals.set(id, rec)
    w.alive[id] = true
    w.exitCodes[id] = null
    w.paneStartedAt[id] = Date.now()
    w.lastInputAt[id] = 0
    w.lastInputEnter[id] = false
    w.busyUntil[id] = 0
    w.attention[id] = null

    function pausePtyWithWatchdog() {
      if (rec.paused) return
      try { rec.pty.pause(); rec.paused = true } catch { return }
      clearTimeout(rec.pauseTimer)
      rec.pauseTimer = setTimeout(() => {
        rec.pauseTimer = null
        if (w.terminals.get(id) !== rec || !rec.paused) return
        // Safety valve: never let a throttled, detached, or screen-locked desktop renderer freeze ConPTY.
        rec.desktopUnacked = 0
        rec.paused = false
        try { rec.pty.resume() } catch {}
      }, ptyPauseTimeoutMs)
      rec.pauseTimer.unref?.()
    }

    function trackDecPrivateModes(chunk) {
      if (!chunk.includes('\x1b') && !rec.modeBuffer) return
      const combined = rec.modeBuffer + chunk
      rec.modeBuffer = ''
      const regex = /\x1b(?:\[\?([0-9;]+)([hl])|c|\[!p)/g
      let match
      let lastEnd = 0
      while ((match = regex.exec(combined))) {
        lastEnd = regex.lastIndex
        if (!match[1]) {
          rec.decModes.clear()
          continue
        }
        const enable = match[2] === 'h'
        for (const raw of match[1].split(';')) {
          const code = Number(raw)
          if (!TRACKED_DEC_MODES.has(code)) continue
          if (enable) rec.decModes.add(code)
          else rec.decModes.delete(code)
        }
      }
      const tail = combined.slice(lastEnd)
      const partialIdx = tail.lastIndexOf('\x1b')
      if (partialIdx !== -1 && tail.length - partialIdx < 64) {
        rec.modeBuffer = tail.slice(partialIdx)
      }
    }

    function extractOsc9Directory(chunk) {
      // Track OSC 9;9;<cwd> emitted by our PowerShell prompt even when no renderer is open.
      if (!chunk.includes('\x1b]9;9;') && !rec.oscBuffer) return
      const combined = rec.oscBuffer + chunk
      rec.oscBuffer = ''
      const regex = /\x1b\]9;9;([^\x07\x1b]*)(?:\x07|\x1b\\)/g
      let match
      let lastEnd = 0
      while ((match = regex.exec(combined))) {
        lastEnd = regex.lastIndex
        const dir = match[1].replace(/^"|"$/g, '')
        if (local(dir)) rec.directory = path.normalize(dir)
      }
      const tail = combined.slice(lastEnd)
      const partialIdx = tail.lastIndexOf('\x1b]9;9;')
      if (partialIdx !== -1 && tail.length - partialIdx < 512) {
        rec.oscBuffer = tail.slice(partialIdx)
      }
    }

    function extractOscAttention(chunk) {
      if (!isAgentProvider(w.providers[id])) return
      if (!chunk.includes('\x1b]') && !rec.oscNotifyBuffer) return
      const combined = rec.oscNotifyBuffer + chunk
      rec.oscNotifyBuffer = ''
      const regex = /\x1b\](?:(777);notify;([^\x07\x1b]*)|(9);(?![49];)([^\x07\x1b]*)|(99);[^\x07\x1b;]*;([^\x07\x1b]*))(?:\x07|\x1b\\)/g
      let match
      let lastEnd = 0
      while ((match = regex.exec(combined))) {
        lastEnd = regex.lastIndex
        const payload = (match[2] || match[4] || match[6] || '').replace(/;/g, ' ')
        const detected = classifyOscAttention(payload)
        if (detected) setPaneAttention(w, id, detected, 'osc')
      }
      const tail = combined.slice(lastEnd)
      const partialIdx = tail.lastIndexOf('\x1b]')
      if (partialIdx !== -1 && tail.length - partialIdx < 512) {
        rec.oscNotifyBuffer = tail.slice(partialIdx)
      }
    }

    function scheduleAttentionCheck() {
      if (!isAgentProvider(w.providers[id])) return
      clearTimeout(rec.attentionTimer)
      rec.attentionTimer = setTimeout(() => {
        rec.attentionTimer = null
        if (w.terminals.get(id) === rec) evaluatePaneAttention(w, id)
      }, attentionQuietMs)
      rec.attentionTimer.unref?.()
    }

    function flush() {
      rec.timer = null
      if (w.terminals.get(id) === rec && rec.queue) {
        const data = rec.queue
        rec.queue = ''
        if (desktopAttached) {
          rec.desktopUnacked += data.length
          if (!rec.paused && rec.desktopUnacked >= PTY_HIGH_WATER) {
            pausePtyWithWatchdog()
          }
        }
        try { rec.headless.write(data) } catch {}
        trackDecPrivateModes(data)
        extractOsc9Directory(data)
        extractOscAttention(data)
        if (isWorkOutput(w, id, data)) {
          markWorking(w, id, 2600, data.length)
          scheduleAttentionCheck()
        } else if (w.attention[id] && data.trim()) {
          scheduleAttentionCheck()
        }
        emitter.emit('pty:data', { workspace: w.workspace, id, data })
      } else {
        rec.queue = ''
      }
    }

    ptyTerm.onData(chunk => {
      if (w.terminals.get(id) !== rec) return
      rec.queue += chunk
      if (desktopAttached && rec.queue.length >= PTY_HIGH_WATER && !rec.paused) {
        pausePtyWithWatchdog()
      }
      if (!rec.timer) rec.timer = setTimeout(flush, 12)
    })

    ptyTerm.onExit(({ exitCode }) => {
      clearTimeout(rec.timer)
      clearTimeout(rec.attentionTimer)
      clearTimeout(rec.pauseTimer)
      if (w.terminals.get(id) !== rec) return
      flush()
      try { rec.connection?.close() } catch {}
      rec.connection = null
      try { rec.serializer?.dispose?.() } catch {}
      try { rec.headless?.dispose?.() } catch {}
      w.terminals.delete(id)
      w.alive[id] = false
      w.exitCodes[id] = exitCode
      w.busyUntil[id] = 0
      w.attention[id] = null
      emitter.emit('pty:exit', { workspace: w.workspace, id, exitCode })
      emitState('exit', w.workspace)
    })
  }

  function spawnPane(w, id, command, resume = false, controllerId = 'desktop') {
    const provider = commands.get(command)
    if (!provider) throw Error('Invalid launch configuration')
    let ptyTerm
    const connection = w.connected && ['codex', 'claude', 'agy'].includes(provider.command)
      ? connectSession((name, args) => handleMcpRequest(w, id, name, args))
      : null
    let home = null
    try {
      const { args, env } = shellOptions(provider, process.env, connection?.key, resume)
      ptyTerm = spawnConpty(shellExe, args, {
        cwd: w.cwd, env, name: 'xterm-256color', cols: 100, rows: 24
      })
      if (provider.command === 'claude') onClaudeStart()
      if (provider.command === 'codex') {
        home = env.CODEX_HOME || path.join(os.homedir(), '.codex')
      }
    } catch (error) {
      try { connection?.close() } catch {}
      throw error
    }
    w.providers[id] = command
    attachPtyHandlers(w, id, ptyTerm, w.cwd, { provider: provider.command, home, connection, controllerId })
  }

  function spawnQuickTerminal(w, id, shellDef, controllerId = 'desktop') {
    const { exe, args, env } = quickShellOptions(shellDef, process.env)
    const ptyTerm = spawnConpty(exe, args, {
      cwd: w.cwd, env, name: 'xterm-256color', cols: 100, rows: 24
    })
    w.providers[id] = w.shellName
    attachPtyHandlers(w, id, ptyTerm, w.cwd, { provider: shellDef.kind, controllerId })
  }

  function disposeTermRecord(rec) {
    clearTimeout(rec.timer)
    clearTimeout(rec.attentionTimer)
    clearTimeout(rec.pauseTimer)
    try { rec.connection?.close() } catch {}
    rec.connection = null
    try { rec.pty.kill() } catch {}
    try { rec.headless.dispose() } catch {}
  }

  function stopWorkspaceInternal(w) {
    workspaces.delete(w.workspace)
    for (const [id, rec] of w.terminals) {
      w.terminals.delete(id)
      disposeTermRecord(rec)
    }
    emitState('stop', w.workspace)
  }

  function startWorkspace({ workspace, folder, team, connected = false, resume = false, layout = null, controllerId = 'desktop' }) {
    const id = workspace == null ? nextWorkspaceId() : workspace
    if (!Number.isSafeInteger(id) || id < 1 || workspaces.has(id)) throw Error('Invalid workspace')
    if (id > serial) serial = id
    if (!Array.isArray(team) || team.length < 1 || team.length > 4 || !team.every(c => commands.has(c))) {
      throw Error('Invalid launch configuration')
    }
    const cwd = workspaceDirectory(folder)
    const existing = [...workspaces.values()].find(w => w.kind !== 'terminal' && w.cwd.toLowerCase() === cwd.toLowerCase())
    if (existing) return { existing: existing.workspace, workspace: existing.workspace, cwd: existing.cwd }

    const resolvedLayout = layout && Object.hasOwn(LAYOUT_PANES, layout) && LAYOUT_PANES[layout].length === team.length
      ? layout
      : defaultLayoutForCount(team.length)
    const now = Date.now()
    const w = {
      workspace: id,
      cwd,
      kind: 'workspace',
      shellName: null,
      connected: connected === true,
      resume: resume === true,
      layout: resolvedLayout,
      twoPaneLayout: resolvedLayout === 'stacked' ? 'stacked' : 'columns',
      slots: team.map((_, i) => i),
      providers: [],
      alive: [],
      exitCodes: [],
      messages: [],
      startedAt: now,
      paneStartedAt: [],
      lastInputAt: [],
      lastInputEnter: [],
      busyUntil: [],
      attention: [],
      branches: [],
      limits: [],
      terminals: new Map()
    }
    const seen = new Set()
    try {
      team.forEach((command, idx) => {
        const mode = resume === true ? (seen.has(command) ? 'picker' : 'last') : false
        seen.add(command)
        spawnPane(w, idx, command, mode, controllerId)
      })
    } catch (error) {
      stopWorkspaceInternal(w)
      throw error
    }
    workspaces.set(id, w)
    emitState('start', id)
    return { workspace: id, cwd }
  }

  function startQuickTerminal({ workspace, shellName = 'PowerShell', folder = '', controllerId = 'desktop' }) {
    const id = workspace == null ? nextWorkspaceId() : workspace
    if (!Number.isSafeInteger(id) || id < 1 || workspaces.has(id)) throw Error('Invalid workspace')
    if (id > serial) serial = id
    const shellDef = shells.get(shellName)
    if (!shellDef) throw Error('Invalid terminal shell')
    const cwd = workspaceDirectory(folder || os.homedir())
    const now = Date.now()
    const w = {
      workspace: id,
      cwd,
      kind: 'terminal',
      shellName,
      connected: false,
      resume: false,
      layout: 'single',
      twoPaneLayout: 'columns',
      slots: [0],
      providers: [shellName],
      alive: [],
      exitCodes: [],
      messages: [],
      startedAt: now,
      paneStartedAt: [],
      lastInputAt: [],
      lastInputEnter: [],
      busyUntil: [],
      attention: [],
      branches: [],
      limits: [],
      terminals: new Map()
    }
    try {
      spawnQuickTerminal(w, 0, shellDef, controllerId)
    } catch (error) {
      stopWorkspaceInternal(w)
      throw error
    }
    workspaces.set(id, w)
    emitState('start', id)
    return { workspace: id, cwd, shell: shellName }
  }

  function addSession(workspaceId, sessionId, command, { mode = 'park', resume = false, split = 'columns', slot = null, controllerId = 'desktop' } = {}) {
    const w = workspaces.get(workspaceId)
    if (!w || w.kind === 'terminal') throw Error('Invalid session')
    const id = sessionId == null ? w.providers.length : sessionId
    if (!Number.isSafeInteger(id) || id < 0 || w.terminals.has(id) || !commands.has(command)) {
      throw Error('Invalid session')
    }
    if (w.terminals.size >= 9) throw Error('Stop a parked session first. Up to nine shells can run per workspace.')
    const resumeMode = resume === true ? 'last' : resume === 'picker' ? 'picker' : false
    spawnPane(w, id, command, resumeMode, controllerId)
    if (mode === 'pane' && w.slots.length < 4 && !w.slots.includes(id)) {
      if (w.slots.length === 1) w.twoPaneLayout = split === 'stacked' ? 'stacked' : 'columns'
      w.slots.push(id)
      w.layout = defaultLayoutForCount(w.slots.length, w.twoPaneLayout)
    } else if (mode === 'park' && Number.isInteger(slot) && slot >= 0 && slot < w.slots.length) {
      w.slots[slot] = id
    }
    emitState('session:new', workspaceId)
    return { workspace: workspaceId, id }
  }

  function stopSession(workspaceId, sessionId, { closeSlot = false } = {}) {
    const w = workspaces.get(workspaceId)
    if (!w) throw Error('Unknown workspace')
    const rec = w.terminals.get(sessionId)
    if (rec) {
      w.terminals.delete(sessionId)
      disposeTermRecord(rec)
    }
    w.alive[sessionId] = false
    w.busyUntil[sessionId] = 0
    w.attention[sessionId] = null
    if (closeSlot) {
      const slotIdx = w.slots.indexOf(sessionId)
      let removed = false
      if (slotIdx !== -1 && w.slots.length > 1) {
        w.slots.splice(slotIdx, 1)
        w.layout = defaultLayoutForCount(w.slots.length, w.twoPaneLayout)
        removed = true
      }
      if (removed || !w.slots.includes(sessionId)) {
        delete w.providers[sessionId]
      }
    }
    emitState('session:stop', workspaceId)
    return true
  }

  function updateLayout(workspaceId, patch = {}) {
    const w = workspaces.get(workspaceId)
    if (!w) return false
    if (patch.layout && Object.hasOwn(LAYOUT_PANES, patch.layout)) w.layout = patch.layout
    if (patch.twoPaneLayout === 'columns' || patch.twoPaneLayout === 'stacked') w.twoPaneLayout = patch.twoPaneLayout
    if (Array.isArray(patch.slots)) {
      const cleaned = [...new Set(patch.slots.filter(n => Number.isInteger(n) && n >= 0 && n < w.providers.length && w.providers[n]))]
      if (cleaned.length >= 1 && cleaned.length <= 4) w.slots = cleaned
    }
    emitState('layout', workspaceId)
    return true
  }

  function stopWorkspace(workspaceId) {
    const w = workspaces.get(workspaceId)
    if (!w) throw Error('Unknown workspace')
    stopWorkspaceInternal(w)
    if (workspaces.size > 0) persistLastSessionSnapshot()
    return true
  }

  function stopAll() {
    // Preserve last open workspaces snapshot before tearing down on app quit / reboot.
    persistLastSessionSnapshot()
    clearInterval(idleSweepTimer)
    idleSweepTimer = null
    for (const w of [...workspaces.values()]) stopWorkspaceInternal(w)
  }

  function writeInput(workspaceId, sessionId, data, clientId = 'desktop') {
    if (typeof data !== 'string') return false
    const w = workspaces.get(workspaceId)
    const rec = w?.terminals.get(sessionId)
    if (!rec) return false
    w.lastInputAt[sessionId] = Date.now()
    w.lastInputEnter[sessionId] = /[\r\n]/.test(data)
    if (w.attention[sessionId]) clearPaneAttention(w, sessionId, { acknowledged: true })
    if (clientId && !rec.controllerId) rec.controllerId = clientId
    try {
      rec.pty.write(data)
      return true
    } catch {
      return false
    }
  }

  function ackOutput(workspaceId, sessionId, bytes, clientId = 'desktop') {
    if (!Number.isInteger(bytes) || bytes <= 0) return
    const rec = workspaces.get(workspaceId)?.terminals.get(sessionId)
    if (!rec) return
    if (clientId === 'desktop') {
      rec.desktopUnacked = Math.max(0, (rec.desktopUnacked || 0) - bytes)
      if (rec.paused && rec.desktopUnacked <= PTY_LOW_WATER) {
        clearTimeout(rec.pauseTimer)
        rec.pauseTimer = null
        rec.paused = false
        try { rec.pty.resume() } catch {}
      }
    }
  }

  function setDesktopAttached(attached) {
    desktopAttached = !!attached
    if (!desktopAttached) resetDesktopBackpressure()
  }

  function resetDesktopBackpressure() {
    for (const w of workspaces.values()) {
      for (const rec of w.terminals.values()) {
        rec.desktopUnacked = 0
        clearTimeout(rec.pauseTimer)
        rec.pauseTimer = null
        if (rec.paused) {
          rec.paused = false
          try { rec.pty.resume() } catch {}
        }
      }
    }
  }

  function resyncSession(workspaceId, sessionId) {
    const w = workspaces.get(workspaceId)
    const rec = w?.terminals.get(sessionId)
    if (!rec) return null
    rec.desktopUnacked = 0
    clearTimeout(rec.pauseTimer)
    rec.pauseTimer = null
    if (rec.paused) {
      rec.paused = false
      try { rec.pty.resume() } catch {}
    }
    // Nudge ConPTY with a 1-col bounce so full-screen TUIs (Codex, Claude) redraw cleanly.
    const cols = rec.cols
    const rows = rec.rows
    if (cols > 2) {
      try { rec.pty.resize(cols - 1, rows) } catch {}
      setTimeout(() => {
        if (w.terminals.get(sessionId) === rec && rec.cols === cols && rec.rows === rows) {
          try { rec.pty.resize(cols, rows) } catch {}
        }
      }, 45)
    }
    return getSnapshot(workspaceId, sessionId)
  }

  function resize(workspaceId, sessionId, cols, rows, clientId = 'desktop', force = false) {
    if (!Number.isInteger(cols) || !Number.isInteger(rows) || cols < 2 || rows < 1 || cols > 1000 || rows > 500) {
      return false
    }
    const rec = workspaces.get(workspaceId)?.terminals.get(sessionId)
    if (!rec) return false
    if (!force && rec.controllerId && rec.controllerId !== clientId) {
      return false
    }
    if (force) rec.controllerId = clientId
    if (rec.cols === cols && rec.rows === rows) return true
    rec.cols = cols
    rec.rows = rows
    try { rec.pty.resize(cols, rows) } catch {}
    try { rec.headless.resize(cols, rows) } catch {}
    emitter.emit('pty:resized', { workspace: workspaceId, id: sessionId, cols, rows, controllerId: rec.controllerId })
    return true
  }

  function claimResize(workspaceId, sessionId, clientId, cols = null, rows = null) {
    const rec = workspaces.get(workspaceId)?.terminals.get(sessionId)
    if (!rec) return null
    rec.controllerId = clientId
    if (Number.isInteger(cols) && Number.isInteger(rows)) {
      resize(workspaceId, sessionId, cols, rows, clientId, true)
    } else {
      emitter.emit('pty:resized', { workspace: workspaceId, id: sessionId, cols: rec.cols, rows: rec.rows, controllerId: rec.controllerId })
    }
    return { cols: rec.cols, rows: rec.rows, controllerId: rec.controllerId }
  }

  function releaseClient(clientId) {
    if (!clientId || clientId === 'desktop') return
    for (const w of workspaces.values()) {
      for (const [id, rec] of w.terminals) {
        if (rec.controllerId === clientId) {
          rec.controllerId = 'desktop'
          emitter.emit('pty:resized', { workspace: w.workspace, id, cols: rec.cols, rows: rec.rows, controllerId: 'desktop' })
        }
      }
    }
  }

  function getSnapshot(workspaceId, sessionId) {
    const w = workspaces.get(workspaceId)
    if (!w) return null
    const rec = w.terminals.get(sessionId)
    if (!rec) {
      return { workspace: workspaceId, id: sessionId, cols: 100, rows: 24, alive: !!w.alive[sessionId], data: '', controllerId: 'desktop' }
    }
    let serialized = ''
    try {
      serialized = rec.serializer.serialize()
    } catch {}
    // SerializeAddon restores ?1000h/?1002h/?1003h mouse tracking but drops ?1006h (SGR encoding)
    // and ?1007h (alternate scroll), which breaks mouse-wheel scrolling in Codex/Ratatui over Remote.
    if (rec.decModes?.has(1006)) serialized += '\x1b[?1006h'
    if (rec.decModes?.has(1007)) serialized += '\x1b[?1007h'
    return {
      workspace: workspaceId,
      id: sessionId,
      cols: rec.cols,
      rows: rec.rows,
      alive: !!w.alive[sessionId],
      controllerId: rec.controllerId || 'desktop',
      data: serialized
    }
  }

  function setDirectory(workspaceId, sessionId, directory) {
    if (!local(directory)) return
    const rec = workspaces.get(workspaceId)?.terminals.get(sessionId)
    if (rec) rec.directory = path.normalize(directory)
  }

  function promptInboxMessage(workspaceId, sessionId, msgId) {
    const w = workspaces.get(workspaceId)
    if (!w) throw Error('Unknown workspace')
    const m = w.messages.find(item => item.id === msgId && item.to === sessionId)
    if (!m || !w.alive[sessionId] || !isAgentProvider(w.providers[sessionId])) {
      throw Error('Message or agent session unavailable.')
    }
    const stamp = new Date(m.time).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false })
    const preview = m.body.slice(0, INBOX_PREVIEW_LIMIT).replace(/\s+/g, ' ').trim()
    const prompt = hasTools(w, sessionId)
      ? `Check your Kinbox using get_messages and review message #${m.id} from ${m.sender} (${stamp}).`
      : `Message #${m.id} from ${m.sender} (${stamp}): ${preview}`
    m.prompted = true
    m.read = true
    emitState('message-prompted', workspaceId)
    writeInput(workspaceId, sessionId, prompt)
    setTimeout(() => {
      if (workspaces.get(workspaceId) === w && w.alive[sessionId]) {
        writeInput(workspaceId, sessionId, '\r')
      }
    }, 60)
    return { prompted: true, session: sessionLabel(w, sessionId), messageId: m.id }
  }

  async function getUsage(workspaceId) {
    const w = workspaces.get(workspaceId)
    if (!w) return []
    const accounts = new Map()
    let claudePromise = null
    const results = await Promise.all([...w.terminals].map(async ([id, rec]) => {
      if (rec.provider === 'agy') return { id, limit: await readAgyLimit() }
      if (rec.provider === 'claude') {
        claudePromise ??= require('./usage').claudeUsage().catch(() => null)
        return { id, limit: await claudePromise }
      }
      const home = rec.home
      if (!home) return { id }
      if (!accounts.has(home)) accounts.set(home, require('./usage').usage(home).catch(() => null))
      return { id, limit: await accounts.get(home) }
    }))
    for (const item of results) w.limits[item.id] = item.limit
    return results
  }

  async function getBranches(workspaceId) {
    const w = workspaces.get(workspaceId)
    if (!w) return []
    const lookups = new Map()
    const results = await Promise.all([...w.terminals].map(async ([id, rec]) => {
      const dir = rec.directory
      if (!lookups.has(dir)) lookups.set(dir, branch(dir))
      return { id, dir, branch: await lookups.get(dir) }
    }))
    for (const item of results) w.branches[item.id] = item
    return results
  }

  return {
    on: emitter.on.bind(emitter),
    off: emitter.off.bind(emitter),
    commands,
    shells,
    workspaces,
    workspaceDirectory,
    runningCount,
    listWorkspaces,
    getWorkspace: id => workspaces.get(id),
    serializeWorkspace: id => {
      const w = workspaces.get(id)
      return w ? serializeWorkspace(w) : null
    },
    startWorkspace,
    startQuickTerminal,
    addSession,
    stopSession,
    updateLayout,
    stopWorkspace,
    stopAll,
    writeInput,
    ackOutput,
    resetDesktopBackpressure,
    setDesktopAttached,
    resyncSession,
    resize,
    claimResize,
    releaseClient,
    getSnapshot,
    setDirectory,
    promptInboxMessage,
    getUsage,
    getBranches
  }
}

module.exports = { createWorkspaceHost, workspaceDirectory, LAYOUT_PANES, detectInputRequest, classifyOscAttention }
