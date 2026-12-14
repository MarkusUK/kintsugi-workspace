'use strict'
const path = require('node:path')
const http = require('node:http')
const { fork } = require('node:child_process')
const { setTimeout: delay } = require('node:timers/promises')

const port = Number(process.env.KINTSUGI_PORT || 4789)
if (!Number.isInteger(port) || port < 1 || port > 65535) throw Error('Invalid KINTSUGI_PORT')
const address = `http://127.0.0.1:${port}`

async function request(route, method = 'GET', payload) {
  const response = await fetch(address + route, {
    method, redirect: 'error', signal: AbortSignal.timeout(8000),
    headers: { 'Content-Type': 'application/json' },
    body: payload ? JSON.stringify(payload) : undefined
  })
  if (!response.ok) {
    const body = await response.json().catch(() => null)
    throw Error(body?.error || `Kintsugi Log returned ${response.status}. Refresh before trying again.`)
  }
  return response.json()
}

async function health() {
  const status = await request('/api/health')
  if (!status.ok || status.app !== 'KintsugiLog') throw Error(`Unexpected service on port ${port}`)
  return status
}

class LogClient {
  constructor(notify) {
    this.notify = notify
  }

  async ensure() {
    try {
      return await health()
    } catch (error) {
      if (error.cause?.code !== 'ECONNREFUSED') throw error
    }
    if (this.closed) throw Error('Kin has closed')
    if (!this.child) {
      const child = fork(path.join(__dirname, '../log/server.js'), [], {
        windowsHide: true, stdio: ['ignore', 'ignore', 'inherit', 'ipc'],
        env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }
      })
      this.child = child
      child.on('error', err => console.error('Log service:', err.message))
      child.on('exit', () => { if (this.child === child) this.child = null })
    }
    for (let i = 0; i < 40; ++i) {
      await delay(125)
      try { return await health() }
      catch (err) { if (err.cause?.code !== 'ECONNREFUSED') throw err }
    }
    throw Error(`Cannot start Kintsugi Log at ${address}`)
  }

  // The service sends a hint. Fetch a new snapshot instead of appending
  // events, since the file watcher may also announce the same operation.
  subscribe() {
    if (this.stream || this.closed) return
    const stream = http.get(address + '/api/events', res => {
      if (res.statusCode !== 200) return stream.destroy()
      res.setEncoding('utf8')
      let buffer = ''
      res.on('data', chunk => {
        buffer += chunk
        const events = buffer.split('\n\n')
        buffer = events.pop()
        if (events.some(event => event.startsWith('event:'))) this.notify()
      })
      res.on('error', () => stream.destroy())
    })
    this.stream = stream
    stream.on('error', () => {})
    stream.setTimeout(55000, () => stream.destroy())
    stream.on('close', () => {
      this.stream = null
      if (!this.closed) setTimeout(() => { if (!this.closed) this.notify() }, 2000).unref()
    })
  }

  async snapshot() {
    this.starting ??= this.ensure().finally(() => { this.starting = null })
    const status = await this.starting
    const headers = this.lastEtag ? { 'If-None-Match': this.lastEtag } : {}
    const response = await fetch(address + '/api/entries', {
      method: 'GET', redirect: 'error', signal: AbortSignal.timeout(8000), headers
    })
    if (response.status === 304 && this.lastSnapshot) {
      this.subscribe()
      return { ...this.lastSnapshot, address, dataDir: status.dataDir, managed: status.pid === this.child?.pid, etag: this.lastEtag }
    }
    if (!response.ok) {
      const body = await response.json().catch(() => null)
      throw Error(body?.error || `Kintsugi Log returned ${response.status}. Refresh before trying again.`)
    }
    const data = await response.json()
    if (!Array.isArray(data.entries) || !Array.isArray(data.repos)) throw Error('Invalid Log response')
    await require('./branch').groupProjects(data)
    const etag = response.headers.get('etag') || ''
    if (etag) {
      this.lastEtag = etag
      this.lastSnapshot = data
    }
    this.subscribe()
    return { ...data, address, dataDir: status.dataDir, managed: status.pid === this.child?.pid, etag }
  }

  async change(action, data) {
    await health()
    switch (action) {
      case 'add':
        if (!data.title?.trim() || !data.summary?.trim()) throw Error('Enter a title and summary.')
        return request('/api/log', 'POST', { ...data, source: 'kin-desktop' })
      case 'settings':
        return request('/api/settings', 'PUT', data)
      case 'scan':
        return request('/api/repos/rescan', 'POST', {})
      case 'update':
      case 'delete': {
        if (!/^[\w-]+$/.test(data.id)) throw Error('Invalid log entry ID')
        const route = '/api/entries/' + data.id
        return action === 'delete' ? request(route, 'DELETE') :
          request(route, 'PATCH', { pinned: data.pinned, note: data.note })
      }
      default: throw Error('Unknown Log operation')
    }
  }

  close() {
    this.closed = true
    this.stream?.destroy()
    const child = this.child
    if (!child) return Promise.resolve()
    const done = new Promise(resolve => {
      if (child.exitCode !== null || child.signalCode !== null) return resolve()
      const timer = setTimeout(resolve, 1500)
      timer.unref?.()
      child.once('exit', () => { clearTimeout(timer); resolve() })
    })
    if (child.connected) child.disconnect()
    else child.kill()
    return done
  }
}
module.exports = { LogClient }
