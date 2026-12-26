'use strict'
const fs = require('node:fs')
const path = require('node:path')
const { execFile } = require('node:child_process')

function findTailscaleExe(env = process.env) {
  const candidates = []
  const pathDirs = (env.Path || env.PATH || '').split(path.delimiter).filter(Boolean)
  for (const dir of pathDirs) {
    candidates.push(path.join(dir.replace(/^"|"$/g, ''), process.platform === 'win32' ? 'tailscale.exe' : 'tailscale'))
  }
  if (process.platform === 'win32') {
    if (env.ProgramFiles) candidates.push(path.join(env.ProgramFiles, 'Tailscale', 'tailscale.exe'))
    candidates.push('C:\\Program Files\\Tailscale\\tailscale.exe')
  }
  return candidates.find(p => {
    try { return fs.existsSync(p) && fs.statSync(p).isFile() } catch { return false }
  }) || null
}

function runCli(exe, args, timeout = 4000) {
  return new Promise((resolve, reject) => {
    execFile(exe, args, { windowsHide: true, timeout, encoding: 'utf8', maxBuffer: 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) {
        const msg = (stderr || stdout || err.message || '').trim()
        const wrapped = Error(msg || 'Tailscale command failed.')
        wrapped.stdout = stdout
        wrapped.stderr = stderr
        return reject(wrapped)
      }
      resolve({ stdout: stdout || '', stderr: stderr || '' })
    })
  })
}

function proxyMatchesPort(proxyRaw, port) {
  const proxy = String(proxyRaw || '').trim().replace(/\/+$/, '').toLowerCase()
  return proxy === `http://127.0.0.1:${port}` ||
    proxy === `http://localhost:${port}` ||
    proxy === `http://[::1]:${port}` ||
    proxy === `127.0.0.1:${port}` ||
    proxy === `localhost:${port}`
}

function scanWebMap(web, port) {
  if (!web || typeof web !== 'object') return null
  for (const [hostPort, cfg] of Object.entries(web)) {
    const handlers = cfg?.Handlers
    if (!handlers || typeof handlers !== 'object') continue
    for (const [mount, handler] of Object.entries(handlers)) {
      if (proxyMatchesPort(handler?.Proxy, port)) {
        const host = hostPort.replace(/:443$/, '')
        const suffix = mount && mount !== '/' ? mount : ''
        return { configured: true, url: `https://${host}${suffix}` }
      }
    }
  }
  return null
}

function detectServeForPort(serveJson, port) {
  if (!serveJson || typeof serveJson !== 'object') return { configured: false, url: '' }
  const direct = scanWebMap(serveJson.Web, port)
  if (direct) return direct
  if (serveJson.Services && typeof serveJson.Services === 'object') {
    for (const svc of Object.values(serveJson.Services)) {
      const nested = scanWebMap(svc?.Web, port)
      if (nested) return nested
    }
  }
  return { configured: false, url: '' }
}

async function getTailscaleStatus(port = 4790, env = process.env, runner = runCli) {
  const exe = findTailscaleExe(env)
  const serveCommand = `tailscale serve --bg ${port}`
  const disableServeCommand = 'tailscale serve --https=443 off'
  if (!exe) {
    return {
      installed: false,
      running: false,
      backendState: 'NotInstalled',
      dnsName: '',
      ips: [],
      httpsUrl: '',
      serveConfigured: false,
      serveUrl: '',
      serveCommand,
      disableServeCommand
    }
  }
  try {
    const { stdout } = await runner(exe, ['status', '--json'])
    const parsed = JSON.parse(stdout)
    const backendState = parsed.BackendState || 'Unknown'
    const running = backendState === 'Running'
    const dnsName = String(parsed.Self?.DNSName || '').replace(/\.$/, '')
    const ips = Array.isArray(parsed.TailscaleIPs) ? parsed.TailscaleIPs : (parsed.Self?.TailscaleIPs || [])
    const httpsUrl = dnsName ? `https://${dnsName}` : ''
    let serveConfigured = false
    let serveUrl = ''
    if (running) {
      try {
        const serveOut = await runner(exe, ['serve', 'status', '--json'])
        const serveParsed = JSON.parse(serveOut.stdout || '{}')
        const found = detectServeForPort(serveParsed, port)
        serveConfigured = found.configured
        serveUrl = found.url
      } catch {}
    }
    return {
      installed: true,
      running,
      backendState,
      dnsName,
      ips,
      httpsUrl,
      serveConfigured,
      serveUrl,
      serveCommand,
      disableServeCommand
    }
  } catch (err) {
    return {
      installed: true,
      running: false,
      backendState: 'Error',
      error: err.message,
      dnsName: '',
      ips: [],
      httpsUrl: '',
      serveConfigured: false,
      serveUrl: '',
      serveCommand,
      disableServeCommand
    }
  }
}

async function configureTailscaleServe(port = 4790, env = process.env, runner = runCli) {
  const exe = findTailscaleExe(env)
  if (!exe) throw Error('Tailscale is not installed on this PC yet.')
  await runner(exe, ['serve', '--bg', String(port)], 12000)
  return getTailscaleStatus(port, env, runner)
}

async function disableTailscaleServe(port = 4790, env = process.env, runner = runCli) {
  const exe = findTailscaleExe(env)
  if (!exe) throw Error('Tailscale is not installed on this PC.')
  await runner(exe, ['serve', '--https=443', 'off'], 12000)
  return getTailscaleStatus(port, env, runner)
}

module.exports = {
  findTailscaleExe,
  detectServeForPort,
  getTailscaleStatus,
  configureTailscaleServe,
  disableTailscaleServe
}
