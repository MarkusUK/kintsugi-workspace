'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { EventEmitter } = require('node:events')
const http = require('node:http')
const { execFileSync } = require('node:child_process')
const WebSocket = require('ws')

const { createStore } = require('../desktop/store')
const { createRemoteAuth } = require('../desktop/remote-auth')
const { createWorkspaceHost, detectInputRequest, classifyOscAttention } = require('../desktop/workspace-host')
const { createRemoteServer } = require('../desktop/remote-server')
const { createWhisperService } = require('../desktop/whisper-service')
const { getGitStatus, getGitFileDiff } = require('../desktop/git-diff')
const { saveAttachment, saveImageAttachment, MAX_IMAGE_BYTES, MAX_VIDEO_BYTES } = require('../desktop/attachments')
const { detectServeForPort, getTailscaleStatus, configureTailscaleServe } = require('../desktop/tailscale')
const { call: mcpCall } = require('../log/workspace')

function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kin-remote-test-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }))
  return dir
}

function createFakePtyFactory() {
  const spawned = []
  function spawn(_exe, _args, options) {
    const emitter = new EventEmitter()
    const proc = {
      options,
      cols: options.cols || 100,
      rows: options.rows || 24,
      writes: [],
      resizes: [],
      paused: false,
      killed: false,
      onData: fn => emitter.on('data', fn),
      onExit: fn => emitter.on('exit', fn),
      write: data => { proc.writes.push(data) },
      resize: (cols, rows) => { proc.cols = cols; proc.rows = rows; proc.resizes.push({ cols, rows }) },
      pause: () => { proc.paused = true },
      resume: () => { proc.paused = false },
      kill: () => {
        if (proc.killed) return
        proc.killed = true
        emitter.emit('exit', { exitCode: 0 })
      },
      emitData: chunk => emitter.emit('data', chunk)
    }
    spawned.push(proc)
    return proc
  }
  return { spawn, spawned }
}

test('store persists shared keys, migrates missing entries, and serves Kin MCP shared notes', t => {
  const dir = tempDir(t)
  const file = path.join(dir, 'kin-store.json')
  const events = []
  const store = createStore(file, evt => events.push(evt))

  assert.equal(store.importMissing({
    lastFolder: 'C:\\GitHub\\demo',
    'kin.pinnedProjects.v1': JSON.stringify(['c:\\github\\demo']),
    ignoredLocalOnly: 'nope'
  }), true)
  assert.equal(store.get('lastFolder'), 'C:\\GitHub\\demo')
  assert.equal(store.get('ignoredLocalOnly'), null)
  // Does not overwrite existing keys during migration
  assert.equal(store.importMissing({ lastFolder: 'C:\\Other' }), false)
  assert.equal(store.get('lastFolder'), 'C:\\GitHub\\demo')

  const target = { name: 'demo', repoPath: 'C:\\GitHub\\demo' }
  const note = store.appendSharedNote(target, 'codex · 1', { title: 'Decision', body: 'Use Tailscale' })
  assert.equal(note.shared, true)
  assert.equal(store.sharedNotes(target).length, 1)
  assert.equal(store.sharedNotes(target)[0].body, 'Use Tailscale')

  // Reload from disk
  const reloaded = createStore(file)
  assert.equal(reloaded.get('lastFolder'), 'C:\\GitHub\\demo')
  assert.equal(reloaded.sharedNotes(target)[0].title, 'Decision')
  assert.ok(events.length >= 2)
})

test('remote auth enforces single-use pairing TTL, cookie/bearer verification, and revocation', t => {
  const dir = tempDir(t)
  const file = path.join(dir, 'remote-auth.json')
  const auth = createRemoteAuth(file)

  const now = 1_700_000_000_000
  const pairing = auth.createPairing(now)
  assert.match(pairing.code, /^[A-Z2-9]{3}-[A-Z2-9]{3}$/)

  // Expired pairing fails
  assert.throws(() => auth.redeemPairing(pairing.code, {}, now + 3 * 60 * 1000), /invalid or expired/i)

  // Fresh pairing succeeds once and cannot be reused
  const fresh = auth.createPairing(now)
  const redeemed = auth.redeemPairing(fresh.code.toLowerCase().replace('-', ' '), { name: 'Bed iPhone' }, now + 5000)
  assert.equal(redeemed.device.name, 'Bed iPhone')
  assert.throws(() => auth.redeemPairing(fresh.code, {}, now + 6000), /invalid or expired/i)

  // Cookie and Bearer verification both pass
  assert.equal(auth.verifyRequest({ headers: { authorization: 'Bearer ' + redeemed.token } })?.id, redeemed.device.id)
  assert.equal(auth.verifyRequest({ headers: { cookie: `${auth.COOKIE_NAME}=${encodeURIComponent(redeemed.token)}` } })?.id, redeemed.device.id)
  assert.equal(auth.verifyRequest({ headers: { authorization: 'Bearer invalid.token' } }), null)

  // Persistence across reload and revocation
  const reloaded = createRemoteAuth(file)
  assert.equal(reloaded.listDevices().length, 1)
  assert.equal(reloaded.revokeDevice(redeemed.device.id), true)
  assert.equal(reloaded.verifyToken(redeemed.token), null)
})

test('tailscale helper detects serve configuration and invokes serve CLI', async () => {
  const serveSample = {
    Web: {
      'beast-pc.tail1234.ts.net:443': {
        Handlers: { '/': { Proxy: 'http://127.0.0.1:4790' } }
      }
    }
  }
  assert.deepEqual(detectServeForPort(serveSample, 4790), {
    configured: true,
    url: 'https://beast-pc.tail1234.ts.net'
  })
  assert.deepEqual(detectServeForPort({ Services: { 'beast-pc.tail1234.ts.net:443': serveSample } }, 4790), {
    configured: true,
    url: 'https://beast-pc.tail1234.ts.net'
  })
  assert.deepEqual(detectServeForPort(serveSample, 4791), { configured: false, url: '' })

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kin-ts-'))
  try {
    const fakeExe = path.join(dir, process.platform === 'win32' ? 'tailscale.exe' : 'tailscale')
    fs.writeFileSync(fakeExe, '')
    const calls = []
    const runner = async (_exe, args) => {
      calls.push(args)
      if (args[0] === 'status') {
        return { stdout: JSON.stringify({ BackendState: 'Running', Self: { DNSName: 'beast-pc.tail1234.ts.net.' }, TailscaleIPs: ['100.64.0.1'] }) }
      }
      if (args[0] === 'serve' && args[1] === 'status') {
        return { stdout: JSON.stringify(calls.some(c => c[1] === '--bg') ? serveSample : {}) }
      }
      return { stdout: '' }
    }
    const before = await getTailscaleStatus(4790, { Path: dir, PATH: dir }, runner)
    assert.equal(before.installed, true)
    assert.equal(before.running, true)
    assert.equal(before.httpsUrl, 'https://beast-pc.tail1234.ts.net')
    assert.equal(before.serveConfigured, false)

    const after = await configureTailscaleServe(4790, { Path: dir, PATH: dir }, runner)
    assert.equal(after.serveConfigured, true)
    assert.equal(after.serveUrl, 'https://beast-pc.tail1234.ts.net')
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('remote server enforces auth, replays headless terminal snapshots, leases resize, and syncs Kin MCP', async t => {
  const dir = tempDir(t)
  const repoDir = path.join(dir, 'project')
  fs.mkdirSync(repoDir)

  const fakePty = createFakePtyFactory()
  const store = createStore(path.join(dir, 'kin-store.json'))
  const auth = createRemoteAuth(path.join(dir, 'remote-auth.json'))
  const host = createWorkspaceHost({ store, spawnPty: fakePty.spawn })
  const fakeLog = {
    snapshot: async () => ({ entries: [], repos: [{ name: 'project', repoPath: repoDir, count: 0 }], settings: { scanDirs: [dir] }, scanStatus: { dirStatus: [], discoveredCount: 1 } }),
    change: async () => ({ ok: true })
  }
  const fakeGithub = { projectOrigin: async () => null, publicIssues: async () => ({ issues: [] }) }
  const fakeWhisper = {
    status: async () => ({ enabled: true, ready: true, running: true, loaded: true, loading: false, model: 'large-v3-turbo', activeDevice: 'cuda', computeType: 'float16', error: '' }),
    transcribe: async (buf, opts) => ({ ok: true, text: `transcribed ${buf.length}B (${opts.prompt})`, durationMs: 180, device: 'cuda', model: 'large-v3-turbo' })
  }
  const remote = createRemoteServer({
    host,
    store,
    auth,
    log: fakeLog,
    github: fakeGithub,
    whisper: fakeWhisper,
    appVersion: '0.2.0-test'
  })

  const status = await remote.start(0)
  t.after(async () => {
    host.stopAll()
    await remote.stop()
  })
  const baseUrl = status.address

  // Unauthenticated requests are blocked from API & WS, while / serves pairing page
  const unauthHtml = await fetch(baseUrl + '/').then(r => r.text())
  assert.match(unauthHtml, /Kintsugi Remote/)
  assert.equal((await fetch(baseUrl + '/api/initial')).status, 401)
  await assert.rejects(new Promise((resolve, reject) => {
    const ws = new WebSocket(baseUrl.replace('http:', 'ws:') + '/ws')
    ws.once('open', () => { ws.close(); resolve() })
    ws.once('error', reject)
  }))

  // Pair a device via one-time QR token
  const pairing = auth.createPairing()
  const pairRes = await fetch(baseUrl + '/api/remote/pair', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token: pairing.token, name: 'Test Phone' })
  })
  assert.equal(pairRes.status, 200)
  const setCookie = pairRes.headers.get('set-cookie')
  assert.ok(setCookie && setCookie.includes(auth.COOKIE_NAME + '='))
  assert.match(setCookie, /SameSite=Lax/)
  assert.match(setCookie, /Expires=/)
  const cookieHeader = setCookie.split(';')[0]
  const pairBody = await pairRes.json()
  assert.equal(pairBody.device.name, 'Test Phone')
  assert.ok(pairBody.token)

  // Mobile PWA cold-launch restore re-issues session cookie from saved bearer token
  const restoreRes = await fetch(baseUrl + '/api/remote/restore', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + pairBody.token }
  })
  assert.equal(restoreRes.status, 200)
  assert.match(restoreRes.headers.get('set-cookie') || '', /SameSite=Lax/)

  // Start a connected 2-pane workspace on the PC host and emit output BEFORE remote connects
  const started = host.startWorkspace({
    folder: repoDir,
    team: ['codex', 'claude'],
    connected: true,
    layout: 'columns',
    controllerId: 'desktop'
  })
  assert.equal(fakePty.spawned.length, 2)
  fakePty.spawned[0].emitData('Agent ready on 4090 PC\r\n')
  await new Promise(r => setTimeout(r, 40))

  // Remote connects via WebSocket with paired cookie
  const wsEvents = []
  const ws = new WebSocket(baseUrl.replace('http:', 'ws:') + '/ws', { headers: { Cookie: cookieHeader } })
  t.after(() => { try { ws.close() } catch {} })
  ws.on('message', raw => wsEvents.push(JSON.parse(String(raw))))
  await new Promise((resolve, reject) => {
    ws.once('open', resolve)
    ws.once('error', reject)
  })
  const waitForEvent = predicate => new Promise((resolve, reject) => {
    const existing = wsEvents.find(predicate)
    if (existing) return resolve(existing)
    const timer = setTimeout(() => reject(Error('Timed out waiting for WS event')), 4000)
    const onMsg = raw => {
      const msg = JSON.parse(String(raw))
      if (predicate(msg)) {
        clearTimeout(timer)
        ws.off('message', onMsg)
        resolve(msg)
      }
    }
    ws.on('message', onMsg)
  })

  const hello = await waitForEvent(m => m.type === 'hello')
  assert.equal(hello.workspaces.length, 1)

  // Attach mid-session and verify headless terminal snapshot contains prior output
  ws.send(JSON.stringify({ type: 'pty:attach', workspace: started.workspace, id: 0 }))
  const snap = await waitForEvent(m => m.type === 'pty:snapshot' && m.id === 0)
  assert.match(snap.data, /Agent ready on 4090 PC/)

  // Resize lease: desktop owns resize initially, so unforced remote resize is ignored
  ws.send(JSON.stringify({ type: 'pty:resize', workspace: started.workspace, id: 0, cols: 48, rows: 22 }))
  await new Promise(r => setTimeout(r, 40))
  assert.equal(fakePty.spawned[0].cols, 100)

  // Claim resize from phone -> PTY resizes cleanly to 48x22
  ws.send(JSON.stringify({ type: 'pty:claimResize', workspace: started.workspace, id: 0, cols: 48, rows: 22 }))
  await waitForEvent(m => m.type === 'pty:resized' && m.cols === 48)
  assert.equal(fakePty.spawned[0].cols, 48)

  // Input from phone reaches PTY on PC (both WebSocket and HTTP fallback)
  ws.send(JSON.stringify({ type: 'pty:input', workspace: started.workspace, id: 0, data: 'hello from bed\r' }))
  await new Promise(r => setTimeout(r, 40))
  assert.ok(fakePty.spawned[0].writes.includes('hello from bed\r'))
  const httpInputRes = await fetch(baseUrl + '/api/workspaces/input', {
    method: 'POST',
    headers: { Cookie: cookieHeader, 'Content-Type': 'application/json' },
    body: JSON.stringify({ workspace: started.workspace, id: 0, data: 'http fallback input\r' })
  })
  assert.equal(httpInputRes.status, 200)
  assert.ok(fakePty.spawned[0].writes.includes('http fallback input\r'))

  // Remote appearance (hostLabel + accent theme) tints /remote/icon.svg and /api/fs/list browses PC folders
  auth.setAppearance({ hostLabel: '4090 PC', accent: 'jade' })
  const iconSvg = await fetch(baseUrl + '/remote/icon.svg').then(r => r.text())
  assert.match(iconSvg, /#67d5c2/)
  assert.equal((await fetch(baseUrl + '/api/fs/list', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })).status, 401)
  fs.mkdirSync(path.join(repoDir, '.git'))
  const fsRes = await fetch(baseUrl + '/api/fs/list', {
    method: 'POST',
    headers: { Cookie: cookieHeader, 'Content-Type': 'application/json' },
    body: JSON.stringify({ dir })
  })
  assert.equal(fsRes.status, 200)
  const fsBody = await fsRes.json()
  assert.ok(fsBody.folders.some(f => f.name === 'project' && f.isGit === true))

  // Local Whisper voice endpoints require auth and pass prompt + audio bytes cleanly
  assert.equal((await fetch(baseUrl + '/api/voice/status')).status, 401)
  const vStatus = await fetch(baseUrl + '/api/voice/status', { headers: { Cookie: cookieHeader } }).then(r => r.json())
  assert.equal(vStatus.ready, true)
  assert.equal(vStatus.activeDevice, 'cuda')
  const vRes = await fetch(baseUrl + '/api/voice/transcribe', {
    method: 'POST',
    headers: { Cookie: cookieHeader, 'Content-Type': 'audio/webm', 'X-Voice-Prompt': encodeURIComponent('hanami-labs') },
    body: Buffer.from('FAKE_AUDIO_PAYLOAD')
  })
  assert.equal(vRes.status, 200)
  const vBody = await vRes.json()
  assert.match(vBody.text, /transcribed 18B \(hanami-labs\)/)

  // Host-side Kin MCP works without desktop renderer and syncs inbox + memory to remote WS
  const key0 = fakePty.spawned[0].options.env.KIN_SESSION
  const key1 = fakePty.spawned[1].options.env.KIN_SESSION
  assert.ok(key0 && key1)
  const sent = await mcpCall(key0, 'send_message', { to: 2, message: 'Check mobile sync' })
  assert.equal(sent.id, 1)
  const stateMsg = await waitForEvent(m => m.type === 'workspace:state' && m.workspaces[0]?.messages?.length === 1)
  assert.equal(stateMsg.workspaces[0].messages[0].body, 'Check mobile sync')

  await mcpCall(key1, 'save_project_memory', { title: 'GPU Note', body: '4090 ready' })
  const notes = await mcpCall(key0, 'get_project_memory', {})
  assert.ok(notes.some(n => n.title === 'GPU Note'))

  // Revoking device disconnects live WebSocket with code 4001, releases resize lease back to desktop, and blocks future requests
  const releasedPromise = new Promise(resolve => {
    const onResized = evt => {
      if (evt.controllerId === 'desktop' && evt.id === 0) {
        host.off('pty:resized', onResized)
        resolve(evt)
      }
    }
    host.on('pty:resized', onResized)
  })
  const closedPromise = new Promise(resolve => ws.once('close', code => resolve(code)))
  auth.revokeDevice(pairBody.device.id)
  remote.revokeDeviceConnections(pairBody.device.id)
  assert.equal(await closedPromise, 4001)
  assert.equal((await releasedPromise).controllerId, 'desktop')
  assert.equal((await fetch(baseUrl + '/api/initial', { headers: { Cookie: cookieHeader } })).status, 401)
  assert.equal((await fetch(baseUrl + '/api/remote/restore', { method: 'POST', headers: { Authorization: 'Bearer ' + pairBody.token } })).status, 401)
})

test('whisper service persists settings and transcribes against a local server', async t => {
  const dir = tempDir(t)
  const received = []
  const mockServer = http.createServer((req, res) => {
    const chunks = []
    req.on('data', c => chunks.push(c))
    req.on('end', () => {
      received.push({ url: req.url, bytes: Buffer.concat(chunks).length })
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ text: 'refactor the auth middleware' }))
    })
  })
  await new Promise(resolve => mockServer.listen(0, '127.0.0.1', resolve))
  t.after(() => new Promise(resolve => mockServer.close(resolve)))
  const mockUrl = `http://127.0.0.1:${mockServer.address().port}/v1/audio/transcriptions`

  const cfgFile = path.join(dir, 'whisper.json')
  const svc = createWhisperService({ configFile: cfgFile, venvDir: path.join(dir, 'missing-venv') })
  t.after(() => svc.close())

  const updated = await svc.updateConfig({ enabled: true, mode: 'external', model: 'large-v3-turbo', externalUrl: mockUrl })
  assert.equal(updated.enabled, true)
  assert.equal(updated.ready, true)

  const out = await svc.transcribe(Buffer.from('WEBM_TEST_BYTES'), { mimeType: 'audio/webm', prompt: 'hanami-labs' })
  assert.equal(out.text, 'refactor the auth middleware')
  assert.equal(received.length, 1)

  const reloaded = createWhisperService({ configFile: cfgFile, venvDir: path.join(dir, 'missing-venv') })
  t.after(() => reloaded.close())
  assert.equal((await reloaded.status()).externalUrl, mockUrl)
})

test('workspace host emits agent:alert once when sustained work transitions to idle', async t => {
  const dir = tempDir(t)
  const repoDir = path.join(dir, 'project')
  fs.mkdirSync(repoDir)
  const fakePty = createFakePtyFactory()
  const store = createStore(path.join(dir, 'store.json'))
  const host = createWorkspaceHost({
    store,
    spawnPty: fakePty.spawn,
    idleQuietMs: 180,
    minWorkMs: 120,
    minWorkBytes: 10
  })
  t.after(() => host.stopAll())

  const alerts = []
  host.on('agent:alert', a => alerts.push(a))

  const started = host.startWorkspace({ folder: repoDir, team: ['claude'], connected: true, layout: 'single' })
  // Backdate pane start so isWorkOutput treats incoming output as active agent work immediately
  host.getWorkspace(started.workspace).paneStartedAt[0] = Date.now() - 5000
  fakePty.spawned[0].emitData('Working on refactor step 1...\r\n')
  await new Promise(r => setTimeout(r, 140))
  fakePty.spawned[0].emitData('Completed refactor and verified tests.\r\n')

  await new Promise(r => setTimeout(r, 420))
  assert.equal(alerts.length, 1)
  assert.equal(alerts[0].kind, 'idle')
  assert.equal(alerts[0].project, 'project')
  assert.equal(alerts[0].session, 'claude · 1')
})

test('detectInputRequest identifies Claude, Codex, and choice prompts without false positives', () => {
  const claudePerm = detectInputRequest([
    'Bash command',
    '  git push origin main',
    'Do you want to proceed?',
    '❯ 1. Yes',
    '  2. Yes, and don\'t ask again for git push',
    '  3. No',
    'Esc to cancel'
  ])
  assert.equal(claudePerm?.reason, 'permission')
  assert.match(claudePerm.summary, /Do you want to proceed/i)

  const codexPerm = detectInputRequest([
    'Would you like to run the following command?',
    '  $ npm test',
    '› 1. Yes, proceed',
    '  2. Yes, and don\'t ask again for commands that start with npm',
    '  3. No, and tell Codex what to do differently',
    'Press enter to confirm or esc to cancel'
  ])
  assert.equal(codexPerm?.reason, 'permission')

  const choicePrompt = detectInputRequest([
    'Which database driver should we configure?',
    '❯ 1. PostgreSQL (Recommended)',
    '  2. SQLite',
    '  3. Other',
    '↑/↓ to navigate · Enter to select · Esc to cancel'
  ])
  assert.equal(choicePrompt?.reason, 'choice')

  const ynPrompt = detectInputRequest([
    'About to delete 3 stale branches.',
    'Continue? [y/N]'
  ])
  assert.equal(ynPrompt?.reason, 'input')

  const agyPerm = detectInputRequest([
    'Allow execution of: npm test',
    '❯ 1. Allow once',
    '  2. Always allow',
    '  3. Deny',
    'Enter to confirm · Esc to cancel'
  ])
  assert.equal(agyPerm?.reason, 'permission')

  // Normal status bars, AGY idle input box, and resumed transcripts with numbered lists/bullets/questions must NOT false-positive
  assert.equal(detectInputRequest([
    'I updated the middleware to allow CORS requests and proceed cleanly.',
    '❯ ',
    '? for shortcuts · esc to interrupt · 64% context left'
  ]), null)

  assert.equal(detectInputRequest([
    'Done — here are the next steps:',
    '1. Quit Kintsugi from the tray',
    '2. Relaunch and refresh Remote',
    '• Branch is clean on main',
    'Would you like to proceed with bumping to 0.3.4?',
    '╭────────────────────────────────────────╮',
    '│ ❯ Ask Antigravity anything...          │',
    '╰────────────────────────────────────────╯',
    'Gemini Neon • High • Enter to submit • ? for shortcuts'
  ]), null)

  assert.equal(classifyOscAttention('Claude needs your permission to run Bash')?.reason, 'permission')
  assert.equal(classifyOscAttention('Waiting for user input')?.reason, 'input')
  assert.equal(classifyOscAttention('Build completed successfully'), null)
})

test('workspace host raises attention on permission prompts, clears on user input, and avoids arrow-key spam', async t => {
  const dir = tempDir(t)
  const repoDir = path.join(dir, 'project')
  fs.mkdirSync(repoDir)
  const fakePty = createFakePtyFactory()
  const store = createStore(path.join(dir, 'store.json'))
  const host = createWorkspaceHost({
    store,
    spawnPty: fakePty.spawn,
    idleQuietMs: 220,
    minWorkMs: 120,
    minWorkBytes: 10,
    attentionQuietMs: 80
  })
  t.after(() => host.stopAll())

  const alerts = []
  const states = []
  host.on('agent:alert', a => alerts.push(a))
  host.on('state', s => states.push(s))

  const started = host.startWorkspace({ folder: repoDir, team: ['codex'], connected: true, layout: 'single' })
  host.getWorkspace(started.workspace).paneStartedAt[0] = Date.now() - 5000

  // Agent shows a Codex execution approval prompt
  fakePty.spawned[0].emitData(
    'Would you like to run the following command?\r\n' +
    '  $ git status\r\n' +
    '› 1. Yes, proceed\r\n' +
    '  2. No, and tell Codex what to do differently\r\n' +
    'Press enter to confirm or esc to cancel\r\n'
  )
  await new Promise(r => setTimeout(r, 180))

  const snap1 = host.serializeWorkspace(started.workspace)
  assert.equal(snap1.attention[0]?.reason, 'permission')
  assert.equal(alerts.length, 1)
  assert.equal(alerts[0].kind, 'attention')
  assert.equal(alerts[0].reason, 'permission')

  // User presses Down arrow to navigate menu: clears attention and does NOT re-spam alert on redraw
  host.writeInput(started.workspace, 0, '\x1b[B')
  assert.equal(host.serializeWorkspace(started.workspace).attention[0], null)
  fakePty.spawned[0].emitData(
    '\x1b[2J\x1b[H' +
    'Would you like to run the following command?\r\n' +
    '  $ git status\r\n' +
    '  1. Yes, proceed\r\n' +
    '› 2. No, and tell Codex what to do differently\r\n' +
    'Press enter to confirm or esc to cancel\r\n'
  )
  await new Promise(r => setTimeout(r, 180))
  assert.equal(alerts.length, 1)

  // User confirms and agent moves on to normal output, then receives an OSC 777 permission alert
  host.writeInput(started.workspace, 0, '\r')
  fakePty.spawned[0].emitData('\x1b[2J\x1b[HRunning tests now...\r\nAll green.\r\n')
  await new Promise(r => setTimeout(r, 180))
  assert.equal(host.serializeWorkspace(started.workspace).attention[0], null)

  fakePty.spawned[0].emitData('\x1b]777;notify;Codex;Approval required to write file\x07')
  await new Promise(r => setTimeout(r, 40))
  assert.equal(host.serializeWorkspace(started.workspace).attention[0]?.reason, 'permission')
  assert.equal(alerts.filter(a => a.kind === 'attention').length, 2)
  assert.ok(states.some(s => s.reason === 'attention'))
  assert.ok(states.some(s => s.reason === 'attention-cleared'))
})

test('workspace host auto-resumes paused PTY backpressure, preserves SGR mouse mode in snapshots, and resyncs sessions', async t => {
  const dir = tempDir(t)
  const repoDir = path.join(dir, 'project')
  fs.mkdirSync(repoDir)
  const fakePty = createFakePtyFactory()
  const store = createStore(path.join(dir, 'store.json'))
  const host = createWorkspaceHost({
    store,
    spawnPty: fakePty.spawn,
    ptyPauseTimeoutMs: 80
  })
  t.after(() => host.stopAll())

  const started = host.startWorkspace({ folder: repoDir, team: ['codex'], connected: false, layout: 'single' })
  const proc = fakePty.spawned[0]

  // 1. SGR mouse encoding (?1006h) & alternate scroll (?1007h) survive getSnapshot()
  proc.emitData('\x1b[?1049h\x1b[?1000h\x1b[?1006h\x1b[?1007hCodex TUI frame\r\n')
  await new Promise(r => setTimeout(r, 40))
  const snapWithSgr = host.getSnapshot(started.workspace, 0)
  assert.match(snapWithSgr.data, /\x1b\[\?1006h/)
  assert.match(snapWithSgr.data, /\x1b\[\?1007h/)

  // Disabling ?1006l/?1007l stops appending them on future snapshots
  proc.emitData('\x1b[?1006l\x1b[?1007l')
  await new Promise(r => setTimeout(r, 40))
  const snapWithoutSgr = host.getSnapshot(started.workspace, 0)
  assert.doesNotMatch(snapWithoutSgr.data, /\x1b\[\?1006h/)
  assert.doesNotMatch(snapWithoutSgr.data, /\x1b\[\?1007h/)

  // 2. Backpressure pause auto-resumes via watchdog if Desktop never acks (prevents frozen panes)
  proc.emitData('x'.repeat(270 * 1024))
  await new Promise(r => setTimeout(r, 25))
  assert.equal(proc.paused, true)
  await new Promise(r => setTimeout(r, 110))
  assert.equal(proc.paused, false)

  // 3. resyncSession immediately unpauses PTY and triggers a 1-col redraw bounce
  proc.emitData('y'.repeat(270 * 1024))
  await new Promise(r => setTimeout(r, 25))
  assert.equal(proc.paused, true)
  const resizesBefore = proc.resizes.length
  const resyncSnap = host.resyncSession(started.workspace, 0)
  assert.equal(proc.paused, false)
  assert.ok(resyncSnap && typeof resyncSnap.data === 'string')
  await new Promise(r => setTimeout(r, 80))
  const newResizes = proc.resizes.slice(resizesBefore)
  assert.equal(newResizes.length, 2)
  assert.equal(newResizes[0].cols, 99)
  assert.equal(newResizes[1].cols, 100)
})

function initTempGitRepo(repoDir) {
  fs.mkdirSync(repoDir, { recursive: true })
  const git = args => execFileSync('git', args, { cwd: repoDir, stdio: 'pipe', windowsHide: true })
  git(['init', '-b', 'main'])
  git(['config', 'user.email', 'test@kintsugi.local'])
  git(['config', 'user.name', 'Kintsugi Test'])
  fs.writeFileSync(path.join(repoDir, 'app.js'), 'const mode = "old"\nconsole.log(mode)\n')
  git(['add', 'app.js'])
  git(['commit', '-m', 'init'])
  fs.writeFileSync(path.join(repoDir, 'app.js'), 'const mode = "new"\nconsole.log(mode)\nconsole.log("extra")\n')
  fs.writeFileSync(path.join(repoDir, 'notes.txt'), 'untracked note\nline 2\n')
}

test('git-diff reads status, diffs tracked and untracked files, and blocks traversal', async t => {
  const dir = tempDir(t)
  const repoDir = path.join(dir, 'repo')
  initTempGitRepo(repoDir)

  const status = await getGitStatus(repoDir)
  assert.equal(status.branch, 'main')
  assert.equal(status.files.length, 2)
  const tracked = status.files.find(f => f.path === 'app.js')
  const untracked = status.files.find(f => f.path === 'notes.txt')
  assert.ok(tracked && tracked.added === 2 && tracked.removed === 1)
  assert.ok(untracked && untracked.untracked === true)

  const diffTracked = await getGitFileDiff(repoDir, 'app.js')
  assert.match(diffTracked.diff, /-const mode = "old"/)
  assert.match(diffTracked.diff, /\+const mode = "new"/)

  const diffUntracked = await getGitFileDiff(repoDir, 'notes.txt', { untracked: true })
  assert.match(diffUntracked.diff, /\+untracked note/)

  await assert.rejects(() => getGitFileDiff(repoDir, '../outside.txt'), /inside the workspace repository/)
})

test('attachments saves valid images and small videos and validates MIME type, magic bytes, and size', t => {
  const dir = tempDir(t)
  const pngHeader = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4])
  const saved = saveAttachment(pngHeader, { mimeType: 'image/png', filename: 'Bug Shot!.png', dataDir: dir })
  assert.equal(saved.ok, true)
  assert.equal(saved.kind, 'image')
  assert.ok(fs.existsSync(saved.path))
  assert.equal(saved.size, pngHeader.length)
  assert.match(saved.name, /Bug-Shot.*\.png$/)

  const mp4Header = Buffer.from([0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d, 0x00, 0x00, 0x02, 0x00])
  const savedMp4 = saveAttachment(mp4Header, { mimeType: 'video/mp4; codecs="avc1.42E01E"', filename: 'Repro Clip!.mp4', dataDir: dir })
  assert.equal(savedMp4.ok, true)
  assert.equal(savedMp4.kind, 'video')
  assert.ok(fs.existsSync(savedMp4.path))
  assert.match(savedMp4.name, /Repro-Clip.*\.mp4$/)

  const movHeader = Buffer.from([0x00, 0x00, 0x00, 0x14, 0x66, 0x74, 0x79, 0x70, 0x71, 0x74, 0x20, 0x20, 0x00, 0x00, 0x00, 0x00])
  const savedMov = saveAttachment(movHeader, { mimeType: 'video/quicktime', filename: 'iphone-screen.mov', dataDir: dir })
  assert.equal(savedMov.kind, 'video')
  assert.match(savedMov.name, /iphone-screen.*\.mov$/)

  const legacyMov = Buffer.from([0x00, 0x00, 0x00, 0x10, 0x6d, 0x6f, 0x6f, 0x76, 0, 0, 0, 0])
  const savedLegacyMov = saveAttachment(legacyMov, { mimeType: 'video/quicktime', dataDir: dir })
  assert.match(savedLegacyMov.name, /clip-.*\.mov$/)

  const webmHeader = Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x86, 0x81, 0x01])
  const savedWebm = saveAttachment(webmHeader, { mimeType: 'video/webm', filename: 'demo.webm', dataDir: dir })
  assert.equal(savedWebm.kind, 'video')
  assert.match(savedWebm.name, /demo-.*\.webm$/)

  assert.throws(() => saveImageAttachment(Buffer.alloc(0), { mimeType: 'image/png', dataDir: dir }), /Empty image/)
  assert.throws(() => saveAttachment(Buffer.alloc(0), { mimeType: 'video/mp4', dataDir: dir }), /Empty video/)
  assert.throws(() => saveImageAttachment(pngHeader, { mimeType: 'application/pdf', dataDir: dir }), /Unsupported file type/)
  assert.throws(() => saveImageAttachment(Buffer.from('NOT_A_PNG_AT_ALL'), { mimeType: 'image/png', dataDir: dir }), /Invalid image file content/)
  assert.throws(() => saveAttachment(Buffer.from('NOT_A_VIDEO_AT_ALL'), { mimeType: 'video/mp4', dataDir: dir }), /Invalid video file content/)
  // Cross-kind spoofing is rejected
  assert.throws(() => saveAttachment(pngHeader, { mimeType: 'video/mp4', dataDir: dir }), /Invalid video file content/)
  assert.throws(() => saveAttachment(mp4Header, { mimeType: 'image/png', dataDir: dir }), /Invalid image file content/)
  assert.throws(() => saveImageAttachment(Buffer.alloc(MAX_IMAGE_BYTES + 1), { mimeType: 'image/png', dataDir: dir }), /Image is too large/)
  assert.throws(() => saveAttachment(Buffer.alloc(MAX_VIDEO_BYTES + 1), { mimeType: 'video/mp4', dataDir: dir }), /Video is too large/)
})

test('remote git endpoints, image upload, and last-session snapshot persist cleanly', async t => {
  const dir = tempDir(t)
  const repoDir = path.join(dir, 'repo')
  initTempGitRepo(repoDir)

  const prevDataDir = process.env.KINTSUGI_DATA_DIR
  process.env.KINTSUGI_DATA_DIR = path.join(dir, 'data')
  t.after(() => {
    if (prevDataDir === undefined) delete process.env.KINTSUGI_DATA_DIR
    else process.env.KINTSUGI_DATA_DIR = prevDataDir
  })

  const fakePty = createFakePtyFactory()
  const store = createStore(path.join(dir, 'store.json'))
  const auth = createRemoteAuth(path.join(dir, 'auth.json'))
  const host = createWorkspaceHost({ store, spawnPty: fakePty.spawn })
  const remote = createRemoteServer({
    host,
    store,
    auth,
    log: { snapshot: async () => ({ entries: [], repos: [], settings: {} }), change: async () => ({ ok: true }) },
    github: { projectOrigin: async () => null, publicIssues: async () => ({ issues: [] }) },
    appVersion: '0.2.0-test'
  })
  const { address: baseUrl } = await remote.start(0)
  t.after(async () => {
    host.stopAll()
    await remote.stop()
  })

  const started = host.startWorkspace({ folder: repoDir, team: ['claude', 'codex'], connected: true, layout: 'columns' })
  const snapBeforeStop = JSON.parse(store.get('kin.lastSession.v1') || '[]')
  assert.equal(snapBeforeStop.length, 1)
  assert.equal(snapBeforeStop[0].cwd, repoDir)
  assert.deepEqual(snapBeforeStop[0].providers, ['claude', 'codex'])

  // Unauthenticated requests are rejected with 401
  assert.equal((await fetch(baseUrl + '/api/git/status', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })).status, 401)
  assert.equal((await fetch(baseUrl + '/api/git/diff', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })).status, 401)
  assert.equal((await fetch(baseUrl + '/api/attachments/upload', { method: 'POST', headers: { 'Content-Type': 'image/png' }, body: Buffer.from('x') })).status, 401)

  const pairing = auth.createPairing()
  const pairRes = await fetch(baseUrl + '/api/remote/pair', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token: pairing.token, name: 'Test Phone' })
  })
  const cookieHeader = pairRes.headers.get('set-cookie').split(';')[0]

  const statusRes = await fetch(baseUrl + '/api/git/status', {
    method: 'POST',
    headers: { Cookie: cookieHeader, 'Content-Type': 'application/json' },
    body: JSON.stringify({ workspace: started.workspace })
  })
  assert.equal(statusRes.status, 200)
  const statusBody = await statusRes.json()
  assert.equal(statusBody.branch, 'main')
  assert.ok(statusBody.files.some(f => f.path === 'app.js'))

  const diffRes = await fetch(baseUrl + '/api/git/diff', {
    method: 'POST',
    headers: { Cookie: cookieHeader, 'Content-Type': 'application/json' },
    body: JSON.stringify({ workspace: started.workspace, path: 'app.js' })
  })
  assert.equal(diffRes.status, 200)
  const diffBody = await diffRes.json()
  assert.match(diffBody.diff, /\+const mode = "new"/)

  const resyncRes = await fetch(baseUrl + '/api/workspaces/session/resync', {
    method: 'POST',
    headers: { Cookie: cookieHeader, 'Content-Type': 'application/json' },
    body: JSON.stringify({ workspace: started.workspace, id: 0 })
  })
  assert.equal(resyncRes.status, 200)
  const resyncBody = await resyncRes.json()
  assert.equal(resyncBody.workspace, started.workspace)
  assert.equal(resyncBody.id, 0)

  const uploadRes = await fetch(baseUrl + '/api/attachments/upload', {
    method: 'POST',
    headers: { Cookie: cookieHeader, 'Content-Type': 'image/png', 'X-File-Name': encodeURIComponent('mobile-shot.png') },
    body: Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3])
  })
  assert.equal(uploadRes.status, 200)
  const uploadBody = await uploadRes.json()
  assert.equal(uploadBody.ok, true)
  assert.equal(uploadBody.kind, 'image')
  assert.ok(fs.existsSync(uploadBody.path))

  const videoUploadRes = await fetch(baseUrl + '/api/attachments/upload', {
    method: 'POST',
    headers: { Cookie: cookieHeader, 'Content-Type': 'video/mp4', 'X-File-Name': encodeURIComponent('bug-repro.mp4') },
    body: Buffer.from([0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d, 0, 0, 0, 0])
  })
  assert.equal(videoUploadRes.status, 200)
  const videoUploadBody = await videoUploadRes.json()
  assert.equal(videoUploadBody.ok, true)
  assert.equal(videoUploadBody.kind, 'video')
  assert.match(videoUploadBody.name, /\.mp4$/)
  assert.ok(fs.existsSync(videoUploadBody.path))

  const movUploadRes = await fetch(baseUrl + '/api/attachments/upload', {
    method: 'POST',
    headers: { Cookie: cookieHeader, 'Content-Type': 'video/quicktime', 'X-File-Name': encodeURIComponent('screen.mov') },
    body: Buffer.from([0x00, 0x00, 0x00, 0x14, 0x66, 0x74, 0x79, 0x70, 0x71, 0x74, 0x20, 0x20, 0, 0, 0, 0])
  })
  assert.equal(movUploadRes.status, 200)
  const movUploadBody = await movUploadRes.json()
  assert.equal(movUploadBody.kind, 'video')
  assert.match(movUploadBody.name, /\.mov$/)
  assert.ok(fs.existsSync(movUploadBody.path))

  // Oversize image rejected cleanly with 413
  const tooBigImgRes = await fetch(baseUrl + '/api/attachments/upload', {
    method: 'POST',
    headers: { Cookie: cookieHeader, 'Content-Type': 'image/png', 'X-File-Name': 'huge.png' },
    body: Buffer.alloc(MAX_IMAGE_BYTES + 16)
  })
  assert.equal(tooBigImgRes.status, 413)
  const tooBigImgBody = await tooBigImgRes.json()
  assert.match(tooBigImgBody.error, /Image is too large/)

  // Last session snapshot survives stopping all workspaces (simulating PC reboot)
  host.stopAll()
  const snapAfterStop = JSON.parse(store.get('kin.lastSession.v1') || '[]')
  assert.equal(snapAfterStop.length, 1)
  assert.equal(snapAfterStop[0].layout, 'columns')

  // Multi-byte UTF-8 pairing code fails cleanly without throwing RangeError
  const p2 = auth.createPairing()
  assert.throws(() => auth.redeemPairing('🔥🎉🚀✨💯🎯'), /invalid or expired/i)
  const redeemed = auth.redeemPairing(p2.code)
  assert.ok(auth.verifyToken(redeemed.token))

  // POST /api/remote/logout revokes the device token server-side
  const logoutRes = await fetch(baseUrl + '/api/remote/logout', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + redeemed.token }
  })
  assert.equal(logoutRes.status, 200)
  assert.equal(auth.verifyToken(redeemed.token), null)
})

test('remote server syncs host clipboard changes only to the active remote client during input window', async t => {
  const dir = tempDir(t)
  const repoDir = path.join(dir, 'repo')
  fs.mkdirSync(repoDir)
  let hostClip = 'initial-pc-secret'
  const fakePty = createFakePtyFactory()
  const store = createStore(path.join(dir, 'store.json'))
  const auth = createRemoteAuth(path.join(dir, 'auth.json'))
  const host = createWorkspaceHost({ store, spawnPty: fakePty.spawn })
  const remote = createRemoteServer({
    host,
    store,
    auth,
    log: { snapshot: async () => ({ entries: [], repos: [], settings: {} }), change: async () => ({ ok: true }) },
    github: { projectOrigin: async () => null, publicIssues: async () => ({ issues: [] }) },
    readHostClipboard: () => hostClip,
    clipboardPollMs: 50,
    clipboardWindowMs: 220,
    appVersion: '0.3.5-test'
  })
  const { address: baseUrl } = await remote.start(0)
  t.after(async () => {
    host.stopAll()
    await remote.stop()
  })

  const started = host.startWorkspace({ folder: repoDir, team: ['codex'], connected: false, layout: 'single' })

  async function openClient(name) {
    const p = auth.createPairing()
    const pairRes = await fetch(baseUrl + '/api/remote/pair', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: p.token, name })
    })
    const cookie = pairRes.headers.get('set-cookie').split(';')[0]
    const ws = new WebSocket(baseUrl.replace('http:', 'ws:') + '/ws', { headers: { Cookie: cookie } })
    const msgs = []
    ws.on('message', raw => { try { msgs.push(JSON.parse(String(raw))) } catch {} })
    await new Promise((resolve, reject) => {
      ws.once('open', resolve)
      ws.once('error', reject)
    })
    await new Promise(r => setTimeout(r, 40))
    t.after(() => { try { ws.close() } catch {} })
    return { ws, msgs }
  }

  const laptop = await openClient('Laptop')
  const phone = await openClient('Phone')

  // Unrelated host clipboard change before any remote input is NOT synced
  hostClip = 'private-pc-password'
  await new Promise(r => setTimeout(r, 90))
  assert.equal(laptop.msgs.some(m => m.type === 'clipboard:copy'), false)

  // Focus-only sequence does NOT arm clipboard sync
  laptop.ws.send(JSON.stringify({ type: 'pty:input', workspace: started.workspace, id: 0, data: '\x1b[I' }))
  await new Promise(r => setTimeout(r, 30))
  hostClip = 'still-private'
  await new Promise(r => setTimeout(r, 90))
  assert.equal(laptop.msgs.some(m => m.type === 'clipboard:copy'), false)

  // Real remote input arms the scoped watch and pushes new clipboard text ONLY to laptop
  laptop.ws.send(JSON.stringify({ type: 'pty:input', workspace: started.workspace, id: 0, data: '/copy\r' }))
  await new Promise(r => setTimeout(r, 30))
  hostClip = 'copied from codex tui'
  await new Promise(r => setTimeout(r, 120))

  const laptopClips = laptop.msgs.filter(m => m.type === 'clipboard:copy')
  const phoneClips = phone.msgs.filter(m => m.type === 'clipboard:copy')
  assert.equal(laptopClips.length, 1)
  assert.equal(laptopClips[0].text, 'copied from codex tui')
  assert.equal(phoneClips.length, 0)

  // After the window expires, further PC clipboard changes are NOT pushed
  await new Promise(r => setTimeout(r, 260))
  hostClip = 'after-window-secret'
  await new Promise(r => setTimeout(r, 90))
  assert.equal(laptop.msgs.filter(m => m.type === 'clipboard:copy').length, 1)
})
