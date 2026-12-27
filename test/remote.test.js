'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { EventEmitter } = require('node:events')
const http = require('node:http')
const WebSocket = require('ws')

const { createStore } = require('../desktop/store')
const { createRemoteAuth } = require('../desktop/remote-auth')
const { createWorkspaceHost } = require('../desktop/workspace-host')
const { createRemoteServer } = require('../desktop/remote-server')
const { createWhisperService } = require('../desktop/whisper-service')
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
    appVersion: '0.1.2-test'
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
