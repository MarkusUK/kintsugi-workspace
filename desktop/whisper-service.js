'use strict'
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const crypto = require('node:crypto')
const { spawn, execFile } = require('node:child_process')
const { setTimeout: delay } = require('node:timers/promises')

const ALLOWED_MODELS = [
  'large-v3-turbo',
  'distil-large-v3',
  'large-v3',
  'medium.en',
  'small.en',
  'base.en'
]
const ALLOWED_DEVICES = ['auto', 'cuda', 'cpu']
const DEFAULT_CONFIG = {
  enabled: false,
  mode: 'managed', // 'managed' | 'external'
  model: 'large-v3-turbo',
  device: 'auto',
  port: 4791,
  externalUrl: ''
}

function safeWrite(file, content) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const tmp = file + '.' + crypto.randomUUID() + '.tmp'
  try {
    fs.writeFileSync(tmp, content, { encoding: 'utf8', flag: 'wx', flush: true })
    fs.renameSync(tmp, file)
  } finally {
    try { fs.unlinkSync(tmp) } catch {}
  }
}

function defaultVenvDir() {
  const base = process.env.KINTSUGI_DATA_DIR || path.join(os.homedir(), '.kintsugi-log')
  return path.join(base, 'whisper-venv')
}

function venvPythonPath(venvDir = defaultVenvDir()) {
  return process.platform === 'win32'
    ? path.join(venvDir, 'Scripts', 'python.exe')
    : path.join(venvDir, 'bin', 'python')
}

function findSystemPython(env = process.env) {
  const dirs = (env.Path || env.PATH || '').split(path.delimiter).filter(Boolean)
  const names = process.platform === 'win32' ? ['python.exe', 'py.exe'] : ['python3', 'python']
  for (const name of names) {
    for (const dir of dirs) {
      const clean = dir.replace(/^"|"$/g, '')
      // Skip Windows Store alias stubs that don't actually launch Python
      if (process.platform === 'win32' && /\\WindowsApps$/i.test(clean)) continue
      const candidate = path.join(clean, name)
      try {
        if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
          return name === 'py.exe' ? { exe: candidate, prefixArgs: ['-3'] } : { exe: candidate, prefixArgs: [] }
        }
      } catch {}
    }
  }
  if (process.platform === 'win32') {
    const winPy = path.join(env.SystemRoot || 'C:\\Windows', 'py.exe')
    if (fs.existsSync(winPy)) return { exe: winPy, prefixArgs: ['-3'] }
    const searchRoots = [
      env.LOCALAPPDATA ? path.join(env.LOCALAPPDATA, 'Programs', 'Python') : '',
      env.ProgramFiles || 'C:\\Program Files',
      'C:\\'
    ].filter(Boolean)
    for (const root of searchRoots) {
      let entries = []
      try { entries = fs.readdirSync(root, { withFileTypes: true }) } catch { continue }
      const pyDirs = entries
        .filter(e => e.isDirectory() && /^Python3\d+$/i.test(e.name))
        .sort((a, b) => b.name.localeCompare(a.name, undefined, { numeric: true }))
      for (const entry of pyDirs) {
        const candidate = path.join(root, entry.name, 'python.exe')
        if (fs.existsSync(candidate)) return { exe: candidate, prefixArgs: [] }
      }
    }
  }
  return null
}

function runProcess(exe, args, options = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(exe, args, { windowsHide: true, ...options })
    let out = '', err = ''
    child.stdout?.on('data', d => {
      const s = String(d)
      out += s
      options.onOutput?.(s)
    })
    child.stderr?.on('data', d => {
      const s = String(d)
      err += s
      options.onOutput?.(s)
    })
    child.once('error', reject)
    child.once('exit', code => {
      if (code === 0) resolve({ stdout: out, stderr: err })
      else reject(Error((err || out || `Process exited with code ${code}`).trim().slice(-600)))
    })
  })
}

function checkFasterWhisper(pythonExe, prefixArgs = []) {
  return new Promise(resolve => {
    execFile(pythonExe, [...prefixArgs, '-c', 'import faster_whisper; print("OK")'], { windowsHide: true, timeout: 5000 }, (err, stdout) => {
      resolve(!err && String(stdout).includes('OK'))
    })
  })
}

function createWhisperService({ configFile, venvDir = defaultVenvDir(), serverScript = path.join(__dirname, 'whisper', 'server.py'), onChange = () => {} } = {}) {
  let config = { ...DEFAULT_CONFIG }
  try {
    const parsed = JSON.parse(fs.readFileSync(configFile, 'utf8'))
    if (parsed && typeof parsed === 'object') {
      config.enabled = parsed.enabled === true
      if (parsed.mode === 'managed' || parsed.mode === 'external') config.mode = parsed.mode
      if (ALLOWED_MODELS.includes(parsed.model)) config.model = parsed.model
      if (ALLOWED_DEVICES.includes(parsed.device)) config.device = parsed.device
      const p = Number(parsed.port)
      if (Number.isInteger(p) && p >= 1024 && p <= 65535) config.port = p
      if (typeof parsed.externalUrl === 'string') config.externalUrl = parsed.externalUrl.trim()
    }
  } catch {}

  let child = null
  let childPort = null
  let starting = null
  let installing = false
  let installLog = ''
  let lastError = ''
  let closed = false
  const whisperToken = crypto.randomBytes(24).toString('hex')
  let pythonCache = { at: 0, py: undefined, sysPy: undefined }
  let statusInflight = null

  function invalidatePythonCache() {
    pythonCache = { at: 0, py: undefined, sysPy: undefined }
  }

  function persist() {
    if (configFile) safeWrite(configFile, JSON.stringify(config, null, 2) + '\n')
  }

  function managedUrl() {
    return `http://127.0.0.1:${config.port}`
  }

  function getCachedSystemPython() {
    const now = Date.now()
    if (pythonCache.sysPy !== undefined && now - pythonCache.at < 30000) return pythonCache.sysPy
    pythonCache.sysPy = findSystemPython()
    pythonCache.at = now
    return pythonCache.sysPy
  }

  async function resolvePython(force = false) {
    const now = Date.now()
    if (!force && pythonCache.py !== undefined && now - pythonCache.at < 30000) return pythonCache.py
    const vpy = venvPythonPath(venvDir)
    let found = null
    if (fs.existsSync(vpy) && await checkFasterWhisper(vpy)) {
      found = { exe: vpy, prefixArgs: [], inVenv: true }
    } else {
      const sysPy = getCachedSystemPython()
      if (sysPy && await checkFasterWhisper(sysPy.exe, sysPy.prefixArgs)) {
        found = { ...sysPy, inVenv: false }
      }
    }
    pythonCache.py = found
    pythonCache.at = Date.now()
    return found
  }

  async function health(port = config.port) {
    const res = await fetch(`http://127.0.0.1:${port}/health`, {
      method: 'GET',
      signal: AbortSignal.timeout(2500)
    })
    if (!res.ok) throw Error(`Whisper health check returned ${res.status}`)
    const data = await res.json()
    if (!data.ok || data.app !== 'KintsugiWhisper') throw Error('Unexpected service on Whisper port')
    return data
  }

  async function startServer() {
    if (config.mode !== 'managed') return null
    try {
      const h = await health(config.port)
      if (h.model === config.model && (config.device === 'auto' || h.device === config.device)) {
        lastError = ''
        return h
      }
      await stopServer()
    } catch {}
    if (closed) throw Error('Kintsugi is closing.')
    if (starting) return starting

    starting = (async () => {
      const py = await resolvePython()
      if (closed) throw Error('Kintsugi is closing.')
      if (!py) {
        lastError = 'Local Whisper is not installed yet. Click "Install Local Whisper" in Settings.'
        throw Error(lastError)
      }
      if (child) await stopServer()
      const args = [
        ...py.prefixArgs,
        serverScript,
        '--port', String(config.port),
        '--model', config.model,
        '--device', config.device,
        '--preload'
      ]
      const proc = spawn(py.exe, args, {
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
        env: { ...process.env, KIN_WHISPER_TOKEN: whisperToken }
      })
      child = proc
      childPort = config.port
      lastError = ''
      let stderrTail = ''
      let spawnError = null
      proc.stdout?.resume()
      proc.stderr?.on('data', d => {
        stderrTail = (stderrTail + String(d)).slice(-1200)
      })
      proc.on('error', err => {
        spawnError = err
        if (child === proc) {
          child = null
          childPort = null
          lastError = err.message || 'Failed to launch Whisper Python process.'
          onChange()
        }
      })
      proc.once('exit', code => {
        if (child === proc) {
          child = null
          childPort = null
          if (!closed && code !== 0 && code !== null) {
            lastError = stderrTail.trim() || `Whisper server exited (code ${code})`
          }
          onChange()
        }
      })

      for (let i = 0; i < 120; i++) {
        if (spawnError) throw Error(spawnError.message || 'Failed to launch Whisper.')
        if (closed || child !== proc) {
          throw Error(lastError || stderrTail.trim() || 'Whisper server exited during startup.')
        }
        await delay(250)
        try {
          const h = await health(config.port)
          onChange()
          return h
        } catch {}
      }
      await stopServer()
      throw Error(stderrTail.trim() || `Whisper server did not respond on port ${config.port}.`)
    })().finally(() => {
      starting = null
    })
    return starting
  }

  async function stopServer() {
    const proc = child
    const portToStop = childPort || config.port
    child = null
    childPort = null
    try {
      await fetch(`http://127.0.0.1:${portToStop}/shutdown`, {
        method: 'POST',
        headers: { 'X-Whisper-Token': whisperToken },
        signal: AbortSignal.timeout(1200)
      })
    } catch {}
    if (!proc) return
    await new Promise(resolve => {
      let done = false
      const finish = () => {
        if (done) return
        done = true
        clearTimeout(timer)
        resolve()
      }
      const timer = setTimeout(() => {
        if (process.platform === 'win32' && proc.pid) {
          execFile('taskkill', ['/PID', String(proc.pid), '/T', '/F'], { windowsHide: true }, () => finish())
        } else {
          try { proc.kill('SIGKILL') } catch {}
          finish()
        }
      }, 1500)
      timer.unref?.()
      proc.once('exit', finish)
      if (process.platform === 'win32' && proc.pid) {
        execFile('taskkill', ['/PID', String(proc.pid), '/T', '/F'], { windowsHide: true }, () => {})
      } else {
        try { proc.kill() } catch { finish() }
      }
    })
    onChange()
  }

  async function install() {
    if (installing) throw Error('Whisper installation is already running.')
    const sysPy = findSystemPython()
    if (!sysPy) {
      throw Error('Python 3 was not found on PATH. Install Python 3.10+ from python.org (tick "Add python.exe to PATH"), then try again.')
    }
    installing = true
    installLog = 'Creating isolated Python environment…\n'
    lastError = ''
    onChange()
    let lastLogEmit = 0
    const appendInstallLog = s => {
      installLog = (installLog + s).slice(-3500)
      const now = Date.now()
      if (now - lastLogEmit > 500) {
        lastLogEmit = now
        onChange()
      }
    }
    try {
      fs.mkdirSync(path.dirname(venvDir), { recursive: true })
      const vpy = venvPythonPath(venvDir)
      if (!fs.existsSync(vpy)) {
        await runProcess(sysPy.exe, [...sysPy.prefixArgs, '-m', 'venv', venvDir], {
          onOutput: appendInstallLog
        })
      }
      installLog += '\nInstalling faster-whisper + CUDA 12 GPU libraries…\n'
      onChange()
      const pkgs = process.platform === 'win32'
        ? ['faster-whisper', 'nvidia-cublas-cu12', 'nvidia-cudnn-cu12']
        : ['faster-whisper']
      await runProcess(vpy, ['-m', 'pip', 'install', '--upgrade', ...pkgs], {
        onOutput: appendInstallLog
      })
      const ok = await checkFasterWhisper(vpy)
      if (!ok) throw Error('Installation finished, but faster-whisper could not be imported.')
      invalidatePythonCache()
      installLog += '\nLocal Whisper installed successfully!'
      config.enabled = true
      config.mode = 'managed'
      persist()
      await startServer()
      return await status()
    } catch (err) {
      lastError = err.message || String(err)
      throw err
    } finally {
      installing = false
      onChange()
    }
  }

  async function updateConfig(patch = {}) {
    const prev = { ...config }
    const next = { ...config }
    if (typeof patch.enabled === 'boolean') next.enabled = patch.enabled
    if (patch.mode === 'managed' || patch.mode === 'external') next.mode = patch.mode
    if (patch.model && ALLOWED_MODELS.includes(patch.model)) next.model = patch.model
    if (patch.device && ALLOWED_DEVICES.includes(patch.device)) next.device = patch.device
    if (patch.port !== undefined) {
      const p = Number(patch.port)
      if (!Number.isInteger(p) || p < 1024 || p > 65535) throw Error('Choose a port between 1024 and 65535.')
      next.port = p
    }
    if (typeof patch.externalUrl === 'string') {
      const trimmed = patch.externalUrl.trim()
      if (trimmed) {
        let parsed
        try { parsed = new URL(trimmed) } catch { throw Error('Enter a valid http:// or https:// Whisper URL.') }
        if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') throw Error('Enter an http:// or https:// URL.')
        next.externalUrl = parsed.href
      } else {
        next.externalUrl = ''
      }
    }
    Object.assign(config, next)
    persist()

    const restartNeeded = prev.model !== config.model || prev.device !== config.device || prev.port !== config.port || prev.mode !== config.mode
    if (!config.enabled || config.mode !== 'managed') {
      await stopServer()
    } else if (restartNeeded) {
      await stopServer()
      await startServer().catch(() => {})
    } else if (!child) {
      await startServer().catch(() => {})
    }
    onChange()
    return status()
  }

  async function transcribe(audioBuffer, { mimeType = 'audio/wav', prompt = '', language = '', preview = false } = {}) {
    if (!config.enabled) throw Error('Local Whisper is disabled in Settings.')
    if (!Buffer.isBuffer(audioBuffer) || audioBuffer.length === 0) throw Error('Empty audio recording.')
    if (audioBuffer.length > 20 * 1024 * 1024) throw Error('Audio recording is too large (max 20 MB).')

    if (config.mode === 'external') {
      if (!config.externalUrl) throw Error('Set your external Whisper server URL in Settings.')
      const ext = mimeType.includes('mp4') ? 'm4a' : mimeType.includes('ogg') ? 'ogg' : mimeType.includes('wav') ? 'wav' : 'webm'
      const form = new FormData()
      form.append('file', new Blob([audioBuffer], { type: mimeType }), 'voice.' + ext)
      form.append('model', config.model)
      if (prompt) form.append('prompt', prompt.slice(0, 800))
      if (language && language !== 'auto') form.append('language', language.split('-')[0].toLowerCase())
      const t0 = Date.now()
      const res = await fetch(config.externalUrl, {
        method: 'POST',
        body: form,
        signal: AbortSignal.timeout(60000)
      })
      const body = await res.json().catch(() => null)
      if (!res.ok) throw Error(body?.error?.message || body?.error || `External Whisper returned ${res.status}`)
      return {
        ok: true,
        text: String(body?.text || '').trim(),
        durationMs: Date.now() - t0,
        device: 'external',
        model: config.model
      }
    }

    await startServer()
    const params = new URLSearchParams()
    if (prompt) params.set('prompt', prompt.slice(0, 800))
    if (language) params.set('language', language)
    if (preview) params.set('preview', '1')
    const url = `${managedUrl()}/transcribe${params.toString() ? '?' + params.toString() : ''}`
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': mimeType || 'audio/wav',
        'X-Whisper-Token': whisperToken
      },
      body: audioBuffer,
      signal: AbortSignal.timeout(300000)
    })
    const body = await res.json().catch(() => null)
    if (!res.ok || !body?.ok) {
      throw Error(body?.error || `Whisper transcription failed (${res.status})`)
    }
    return body
  }

  function status() {
    if (statusInflight) return statusInflight
    statusInflight = (async () => {
      const py = await resolvePython()
      const sysPy = getCachedSystemPython()
      let live = null
      if (config.mode === 'managed') {
        try { live = await health(config.port) } catch {}
      }
      return {
        enabled: config.enabled,
        mode: config.mode,
        model: config.model,
        device: config.device,
        port: config.port,
        externalUrl: config.externalUrl,
        models: ALLOWED_MODELS,
        installed: !!py,
        pythonAvailable: !!sysPy || !!py,
        venvDir,
        installing,
        installLog,
        running: !!live || (config.mode === 'external' && !!config.externalUrl),
        loaded: !!live?.loaded,
        loading: !!live?.loading,
        activeDevice: live?.device || (config.mode === 'external' ? 'external' : ''),
        computeType: live?.computeType || '',
        error: live?.error || lastError || '',
        ready: config.enabled && (config.mode === 'external' ? !!config.externalUrl : !!py)
      }
    })().finally(() => { statusInflight = null })
    return statusInflight
  }

  async function close() {
    closed = true
    await stopServer()
  }

  if (config.enabled && config.mode === 'managed') {
    startServer().catch(() => {})
  }

  return {
    status,
    updateConfig,
    install,
    startServer,
    stopServer,
    transcribe,
    close
  }
}

module.exports = {
  createWhisperService,
  ALLOWED_MODELS,
  ALLOWED_DEVICES,
  venvPythonPath,
  defaultVenvDir
}
