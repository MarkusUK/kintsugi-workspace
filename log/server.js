#!/usr/bin/env node
'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');

const HOST = '127.0.0.1';
const PORT = parseInt(process.env.KINTSUGI_PORT || '4789', 10);

const DATA_DIR = process.env.KINTSUGI_DATA_DIR || path.join(os.homedir(), '.kintsugi-log');
const ENTRIES_FILE = path.join(DATA_DIR, 'entries.jsonl');
const SETTINGS_FILE = path.join(DATA_DIR, 'settings.json');
const PID_FILE = path.join(DATA_DIR, 'server.pid');
const LOG_FILE = path.join(DATA_DIR, 'server.log');
const PUBLIC_DIR = path.join(__dirname, 'public');

const DEFAULT_SETTINGS = {
  scanDirs: ['C:\\GitHub'],
  autoScan: true,
  scanDepth: 2,
  onlyGitRepos: true
};

const IGNORED_DIRS = new Set([
  'node_modules',
  '.git',
  '.vs',
  '.vscode',
  '.idea',
  'bin',
  'obj',
  'dist',
  'build',
  'target',
  '.venv',
  'venv',
  '__pycache__',
  'packages',
  '.next',
  '.nuxt',
  'coverage'
]);

let repoCache = {
  ts: 0,
  result: { repos: [], dirStatus: [] }
};
const REPO_CACHE_TTL_MS = 15000;

function ensureDataDir() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  if (!fs.existsSync(ENTRIES_FILE)) {
    fs.writeFileSync(ENTRIES_FILE, '', 'utf8');
  }
}

function logInfo(msg) {
  const line = `[${new Date().toISOString()}] ${msg}\n`;
  try {
    fs.appendFileSync(LOG_FILE, line, 'utf8');
  } catch (_) {}
  if (process.stdout.isTTY) {
    process.stdout.write(line);
  }
}

function safeWriteFile(filePath, content) {
  // Never truncate the good file when the volume is full or the target is locked.
  const tmpFile = filePath + '.' + crypto.randomUUID() + '.tmp';
  try {
    fs.writeFileSync(tmpFile, content, { encoding: 'utf8', flag: 'wx', flush: true });
    fs.renameSync(tmpFile, filePath);
  } finally {
    try { fs.unlinkSync(tmpFile); } catch {}
  }
}

function normalizeSettings(raw) {
  const input = raw && typeof raw === 'object' ? raw : {};

  let scanDirs = DEFAULT_SETTINGS.scanDirs;
  if (Array.isArray(input.scanDirs)) {
    const seen = new Set();
    scanDirs = [];
    for (const item of input.scanDirs) {
      const cleaned = String(item || '').trim().replace(/^["']|["']$/g, '');
      if (!cleaned) continue;
      const key = cleaned.toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        scanDirs.push(cleaned);
      }
    }
  } else if (typeof input.scanDirs === 'string') {
    const seen = new Set();
    scanDirs = [];
    for (const line of input.scanDirs.split(/\r?\n/)) {
      const cleaned = line.trim().replace(/^["']|["']$/g, '');
      if (!cleaned) continue;
      const key = cleaned.toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        scanDirs.push(cleaned);
      }
    }
  }

  let scanDepth = parseInt(input.scanDepth, 10);
  if (isNaN(scanDepth)) scanDepth = DEFAULT_SETTINGS.scanDepth;
  scanDepth = Math.min(3, Math.max(1, scanDepth));

  return {
    scanDirs,
    autoScan: typeof input.autoScan === 'boolean' ? input.autoScan : DEFAULT_SETTINGS.autoScan,
    scanDepth,
    onlyGitRepos: typeof input.onlyGitRepos === 'boolean' ? input.onlyGitRepos : DEFAULT_SETTINGS.onlyGitRepos
  };
}

function readSettings() {
  ensureDataDir();
  if (!fs.existsSync(SETTINGS_FILE)) {
    const defaults = normalizeSettings(DEFAULT_SETTINGS);
    try {
      safeWriteFile(SETTINGS_FILE, JSON.stringify(defaults, null, 2) + '\n');
    } catch (_) {}
    return defaults;
  }
  try {
    const parsed = JSON.parse(fs.readFileSync(SETTINGS_FILE, 'utf8'));
    return normalizeSettings(parsed);
  } catch (_) {
    return normalizeSettings(DEFAULT_SETTINGS);
  }
}

function saveSettings(partial) {
  ensureDataDir();
  const current = readSettings();
  const merged = normalizeSettings({ ...current, ...partial });
  safeWriteFile(SETTINGS_FILE, JSON.stringify(merged, null, 2) + '\n');
  repoCache.ts = 0;
  return merged;
}

function readGitBranch(repoDir) {
  try {
    const dotGit = path.join(repoDir, '.git');
    const stat = fs.statSync(dotGit);
    let headPath = '';

    if (stat.isDirectory()) {
      headPath = path.join(dotGit, 'HEAD');
    } else if (stat.isFile()) {
      // Git worktree / submodule pointer file: "gitdir: ..."
      const pointer = fs.readFileSync(dotGit, 'utf8').trim();
      const match = pointer.match(/^gitdir:\s*(.+)$/i);
      if (match) {
        const resolved = path.resolve(repoDir, match[1].trim());
        headPath = path.join(resolved, 'HEAD');
      }
    }

    if (!headPath || !fs.existsSync(headPath)) return '';
    const head = fs.readFileSync(headPath, 'utf8').trim();
    if (head.startsWith('ref:')) {
      const ref = head.slice(4).trim();
      return ref.replace(/^refs\/heads\//, '');
    }
    return head.slice(0, 7);
  } catch (_) {
    return '';
  }
}

function discoverRepos(force = false) {
  const settings = readSettings();
  if (!settings.autoScan || settings.scanDirs.length === 0) {
    return { repos: [], dirStatus: [] };
  }

  const now = Date.now();
  if (!force && now - repoCache.ts < REPO_CACHE_TTL_MS) {
    return repoCache.result;
  }

  const repos = [];
  const seenPaths = new Set();
  const dirStatus = [];

  for (const rawDir of settings.scanDirs) {
    const rootDir = path.resolve(rawDir);
    let exists = false;
    try {
      exists = fs.existsSync(rootDir) && fs.statSync(rootDir).isDirectory();
    } catch (_) {
      exists = false;
    }

    if (!exists) {
      dirStatus.push({ path: rawDir, exists: false, foundCount: 0 });
      continue;
    }

    let foundInRoot = 0;

    function walk(currentDir, depth) {
      let entries;
      try {
        entries = fs.readdirSync(currentDir, { withFileTypes: true });
      } catch (_) {
        return;
      }

      for (const dirent of entries) {
        if (!dirent.isDirectory()) continue;
        const name = dirent.name;
        if (name.startsWith('.') || IGNORED_DIRS.has(name.toLowerCase())) continue;

        const fullPath = path.join(currentDir, name);
        const normKey = fullPath.toLowerCase();
        if (seenPaths.has(normKey)) continue;

        let hasGit = false;
        try {
          hasGit = fs.existsSync(path.join(fullPath, '.git'));
        } catch (_) {
          hasGit = false;
        }

        if (hasGit) {
          seenPaths.add(normKey);
          repos.push({
            name,
            repoPath: fullPath,
            branch: readGitBranch(fullPath),
            discovered: true
          });
          foundInRoot++;
          // Stop descending once a git repo root is found
          continue;
        }

        if (!settings.onlyGitRepos && depth === 1) {
          seenPaths.add(normKey);
          repos.push({
            name,
            repoPath: fullPath,
            branch: '',
            discovered: true
          });
          foundInRoot++;
          continue;
        }

        if (depth < settings.scanDepth) {
          walk(fullPath, depth + 1);
        }
      }
    }

    walk(rootDir, 1);
    dirStatus.push({ path: rawDir, exists: true, foundCount: foundInRoot });
  }

  repos.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
  const result = { repos, dirStatus };
  repoCache = { ts: now, result };
  return result;
}

function readEntries(strict = false) {
  ensureDataDir();
  try {
    const raw = fs.readFileSync(ENTRIES_FILE, 'utf8');
    if (!raw.trim()) return [];
    const lines = raw.split(/\r?\n/).filter(Boolean);
    const entries = [];
    for (const line of lines) {
      try {
        const parsed = JSON.parse(line);
        if (parsed && parsed.id && typeof parsed.repo === 'string' && (!parsed.repoPath || typeof parsed.repoPath === 'string')) entries.push(parsed);
        else if (strict) throw Error('Invalid entry');
      } catch (_) {
        if (strict) throw Error('Repair malformed history before changing entries.');
      }
    }
    entries.sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());
    return entries;
  } catch (err) {
    if (strict) throw err;
    logInfo(`Error reading entries: ${err.message}`);
    return [];
  }
}

function writeAllEntries(entries) {
  ensureDataDir();
  const ordered = [...entries].sort(
    (a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime()
  );
  const content = ordered.map((e) => JSON.stringify(e)).join('\n') + (ordered.length ? '\n' : '');
  safeWriteFile(ENTRIES_FILE, content);
}

function normalizeAgent(agent) {
  const raw = String(agent || 'other').trim();
  const lower = raw.toLowerCase();
  if (lower.includes('claude') || lower.includes('anthropic')) return 'claude';
  if (lower.includes('gemini') || lower.includes('google')) return 'gemini';
  if (lower.includes('codex') || lower.includes('chatgpt') || lower.includes('openai') || lower.includes('gpt')) return 'codex';
  if (lower.includes('antigravity') || lower === 'agy') return 'antigravity';
  return lower || 'other';
}

function sanitizeArray(val) {
  if (!val) return [];
  if (Array.isArray(val)) return val.map((v) => String(v).trim()).filter(Boolean);
  if (typeof val === 'string') {
    return val
      .split(/[\n,]/)
      .map((s) => s.trim())
      .filter(Boolean);
  }
  return [];
}

function createEntry(payload) {
  const now = new Date().toISOString();
  const repoPath = String(payload.repoPath || payload.cwd || '').trim();
  let repo = String(payload.repo || '').trim();
  if (!repo && repoPath) {
    repo = path.basename(repoPath.replace(/[\\/]+$/, ''));
  }
  if (!repo) repo = 'general';

  const statusRaw = String(payload.status || 'success').toLowerCase().trim();
  const status = ['success', 'partial', 'error', 'info'].includes(statusRaw) ? statusRaw : 'success';

  return {
    id: payload.id || crypto.randomUUID(),
    timestamp: payload.timestamp || now,
    repo,
    repoPath,
    branch: String(payload.branch || '').trim(),
    agent: normalizeAgent(payload.agent),
    agentLabel: String(payload.agentLabel || payload.agent || 'Agent').trim(),
    model: String(payload.model || '').trim(),
    title: String(payload.title || 'Agent session completed').trim().slice(0, 200),
    summary: String(payload.summary || '').trim(),
    filesChanged: sanitizeArray(payload.filesChanged || payload.files),
    commands: sanitizeArray(payload.commands),
    tags: sanitizeArray(payload.tags),
    status,
    durationSec: payload.durationSec != null && !isNaN(Number(payload.durationSec))
      ? Math.max(0, Math.round(Number(payload.durationSec)))
      : null,
    source: String(payload.source || 'api').trim(),
    pinned: Boolean(payload.pinned),
    note: String(payload.note || '').trim()
  };
}

function appendEntry(entry) {
  ensureDataDir();
  fs.appendFileSync(ENTRIES_FILE, JSON.stringify(entry) + '\n', 'utf8');
}

const sseClients = new Set();

function broadcast(eventName, data) {
  const payload = `event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const res of sseClients) {
    try {
      res.write(payload);
    } catch (_) {
      sseClients.delete(res);
    }
  }
}

let lastFileSize = 0;
function startFileWatcher() {
  ensureDataDir();
  try {
    lastFileSize = fs.statSync(ENTRIES_FILE).size;
  } catch (_) {
    lastFileSize = 0;
  }

  let debounceTimer = null;
  fs.watch(DATA_DIR, (eventType, filename) => {
    if (filename !== 'entries.jsonl') return;
    if (debounceTimer) clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => {
      try {
        const stat = fs.statSync(ENTRIES_FILE);
        if (stat.size !== lastFileSize) {
          lastFileSize = stat.size;
          broadcast('sync', { reason: 'file_changed', timestamp: new Date().toISOString() });
        }
      } catch (_) {}
    }, 150);
  });
}

function sendJson(res, statusCode, data) {
  const body = JSON.stringify(data);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store'
  });
  res.end(body);
}

function readRequestBody(req, maxBytes = 2 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let total = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(new Error('Payload too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        const raw = Buffer.concat(chunks).toString('utf8');
        resolve(raw ? JSON.parse(raw) : {});
      } catch (_) {
        reject(new Error('Invalid JSON payload'));
      }
    });
    req.on('error', reject);
  });
}

function buildSummaryPayload(entries, forceScan = false) {
  const repoMap = new Map();

  const agentCounts = Object.create(null);
  const todayStr = new Date().toISOString().slice(0, 10);
  let todayCount = 0;

  for (const e of entries) {
    if (String(e.timestamp || '').startsWith(todayStr)) todayCount++;
    agentCounts[e.agent] = (agentCounts[e.agent] || 0) + 1;

    const normPath = e.repoPath ? path.resolve(e.repoPath).toLowerCase() : '';
    const existingKey = normPath || 'repo:' + e.repo.toLowerCase();

    if (!repoMap.has(existingKey)) {
      repoMap.set(existingKey, {
        name: e.repo,
        repoPath: e.repoPath || '',
        branch: e.branch || '',
        count: 0,
        lastActive: e.timestamp,
        lastAgent: e.agent,
        discovered: false
      });
    }
    const r = repoMap.get(existingKey);
    r.count++;
    if (!r.repoPath && e.repoPath) r.repoPath = e.repoPath;
    if (!r.branch && e.branch) r.branch = e.branch;

  }

  const settings = readSettings();
  const discovered = discoverRepos(forceScan);

  for (const d of discovered.repos) {
    const normPath = path.resolve(d.repoPath).toLowerCase();
    const key = normPath;
    if (repoMap.has(key)) {
      const existing = repoMap.get(key);
      existing.discovered = true;
      if (!existing.repoPath) existing.repoPath = d.repoPath;
      if (d.branch) existing.branch = d.branch;
    } else {
      repoMap.set(key, {
        name: d.name,
        repoPath: d.repoPath,
        branch: d.branch || '',
        count: 0,
        lastActive: null,
        lastAgent: null,
        discovered: true
      });
    }
  }

  const repos = Array.from(repoMap.values()).sort((a, b) => {
    if (a.count > 0 && b.count === 0) return -1;
    if (a.count === 0 && b.count > 0) return 1;
    if (a.count > 0 && b.count > 0) {
      return new Date(b.lastActive).getTime() - new Date(a.lastActive).getTime();
    }
    return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
  });

  return {
    entries,
    repos,
    settings,
    scanStatus: {
      dirStatus: discovered.dirStatus,
      discoveredCount: discovered.repos.length
    },
    stats: {
      total: entries.length,
      repoCount: repos.length,
      activeRepoCount: repos.filter((r) => r.count > 0).length,
      discoveredRepoCount: discovered.repos.length,
      todayCount,
      agentCounts
    }
  };
}

const server = http.createServer(async (req, res) => {
  const host = req.headers.host;
  if (![HOST + ':' + PORT, 'localhost:' + PORT].includes(host) ||
      (req.headers.origin && req.headers.origin !== 'http://' + host) ||
      req.headers['sec-fetch-site'] === 'cross-site') {
    return sendJson(res, 403, { error: 'Local access only' });
  }
  let urlObj;
  try {
    urlObj = new URL(req.url, 'http://' + host);
    decodeURIComponent(urlObj.pathname);
  } catch {
    return sendJson(res, 400, { error: 'Invalid route' });
  }
  const pathname = urlObj.pathname;
  if (req.method === 'GET' && pathname === '/api/health') {
    return sendJson(res, 200, {
      ok: true,
      app: 'KintsugiLog',
      port: PORT,
      dataDir: DATA_DIR,
      settingsFile: SETTINGS_FILE,
      pid: process.pid,
      uptimeSec: Math.round(process.uptime())
    });
  }

  if (req.method === 'GET' && pathname === '/api/events') {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache',
      'Connection': 'keep-alive'
    });
    res.write(`event: connected\ndata: ${JSON.stringify({ ok: true, time: new Date().toISOString() })}\n\n`);
    sseClients.add(res);

    const keepAlive = setInterval(() => {
      try {
        res.write(': ping\n\n');
      } catch (_) {
        clearInterval(keepAlive);
        sseClients.delete(res);
      }
    }, 25000);

    req.on('close', () => {
      clearInterval(keepAlive);
      sseClients.delete(res);
    });
    return;
  }

  // Settings endpoints
  if (req.method === 'GET' && pathname === '/api/settings') {
    const settings = readSettings();
    const discovered = discoverRepos(false);
    return sendJson(res, 200, {
      ok: true,
      settings,
      settingsFile: SETTINGS_FILE,
      scanStatus: {
        dirStatus: discovered.dirStatus,
        discoveredCount: discovered.repos.length
      }
    });
  }

  if ((req.method === 'PUT' || req.method === 'POST') && pathname === '/api/settings') {
    try {
      const body = await readRequestBody(req);
      const settings = saveSettings(body);
      const discovered = discoverRepos(true);
      broadcast('sync', { reason: 'settings_updated', timestamp: new Date().toISOString() });
      logInfo(`Updated settings: scanDirs=${JSON.stringify(settings.scanDirs)}, autoScan=${settings.autoScan}`);
      return sendJson(res, 200, {
        ok: true,
        settings,
        settingsFile: SETTINGS_FILE,
        scanStatus: {
          dirStatus: discovered.dirStatus,
          discoveredCount: discovered.repos.length
        }
      });
    } catch (err) {
      return sendJson(res, 400, { ok: false, error: err.message });
    }
  }

  // Force rescan of local repo folders
  if (req.method === 'POST' && pathname === '/api/repos/rescan') {
    const entries = readEntries();
    const full = buildSummaryPayload(entries, true);
    broadcast('sync', { reason: 'rescan', timestamp: new Date().toISOString() });
    return sendJson(res, 200, {
      ok: true,
      repos: full.repos,
      scanStatus: full.scanStatus,
      stats: full.stats
    });
  }

  // GET all entries + merged discovered repos
  if (req.method === 'GET' && pathname === '/api/entries') {
    let entries = readEntries();
    const repoFilter = urlObj.searchParams.get('repo');
    const agentFilter = urlObj.searchParams.get('agent');
    const limitParam = parseInt(urlObj.searchParams.get('limit') || '0', 10);

    const fullPayload = buildSummaryPayload(entries, false);
    if (repoFilter && repoFilter !== 'all') {
      entries = entries.filter((e) => e.repo.toLowerCase() === repoFilter.toLowerCase());
    }
    if (agentFilter && agentFilter !== 'all') {
      entries = entries.filter((e) => e.agent === agentFilter.toLowerCase());
    }
    if (limitParam > 0) {
      entries = entries.slice(0, limitParam);
    }

    return sendJson(res, 200, {
      entries,
      repos: fullPayload.repos,
      settings: fullPayload.settings,
      scanStatus: fullPayload.scanStatus,
      stats: fullPayload.stats
    });
  }

  if (req.method === 'POST' && (pathname === '/api/log' || pathname === '/api/entries')) {
    try {
      const body = await readRequestBody(req);
      const entry = createEntry(body);
      appendEntry(entry);
      try {
        lastFileSize = fs.statSync(ENTRIES_FILE).size;
      } catch (_) {}
      broadcast('new_entry', entry);
      logInfo(`Logged [${entry.agent}] ${entry.repo}: ${entry.title}`);
      return sendJson(res, 201, { ok: true, entry });
    } catch (err) {
      return sendJson(res, 400, { ok: false, error: err.message });
    }
  }

  if (req.method === 'PATCH' && pathname.startsWith('/api/entries/')) {
    const id = decodeURIComponent(pathname.slice('/api/entries/'.length));
    try {
      const body = await readRequestBody(req);
      const entries = readEntries(true);
      const idx = entries.findIndex((e) => e.id === id);
      if (idx === -1) return sendJson(res, 404, { ok: false, error: 'Entry not found' });

      if (typeof body.pinned === 'boolean') entries[idx].pinned = body.pinned;
      if (typeof body.note === 'string') entries[idx].note = body.note.trim();

      writeAllEntries(entries);
      try {
        lastFileSize = fs.statSync(ENTRIES_FILE).size;
      } catch (_) {}
      broadcast('updated_entry', entries[idx]);
      return sendJson(res, 200, { ok: true, entry: entries[idx] });
    } catch (err) {
      return sendJson(res, 400, { ok: false, error: err.message });
    }
  }

  if (req.method === 'DELETE' && pathname.startsWith('/api/entries/')) {
    const id = decodeURIComponent(pathname.slice('/api/entries/'.length));
    try {
      const entries = readEntries(true);
      const filtered = entries.filter((e) => e.id !== id);
      if (filtered.length === entries.length) {
        return sendJson(res, 404, { ok: false, error: 'Entry not found' });
      }
      writeAllEntries(filtered);
      try {
        lastFileSize = fs.statSync(ENTRIES_FILE).size;
      } catch (_) {}
      broadcast('deleted_entry', { id });
      return sendJson(res, 200, { ok: true, id });
    } catch (err) {
      return sendJson(res, 400, { error: err.message });
    }
  }

  if (req.method === 'GET' && (pathname === '/' || pathname === '/index.html')) {
    const indexPath = path.join(PUBLIC_DIR, 'index.html');
    fs.readFile(indexPath, 'utf8', (err, html) => {
      if (err) {
        res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Dashboard UI not found.');
        return;
      }
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-cache'
      });
      res.end(html);
    });
    return;
  }

  res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify({ ok: false, error: 'Not found' }));
});

server.on('error', (err) => {
  if (err.code === 'EADDRINUSE') {
    logInfo(`Port ${PORT} already in use — KintsugiLog is likely already running. Exiting cleanly.`);
    process.exit(0);
  } else {
    logInfo(`Server error: ${err.message}`);
    process.exit(1);
  }
});

ensureDataDir();
readSettings();
server.listen(PORT, HOST, () => {
  try {
    fs.writeFileSync(PID_FILE, String(process.pid), 'utf8');
  } catch (_) {}
  startFileWatcher();
  const initialScan = discoverRepos(true);
  logInfo(`KintsugiLog listening on http://${HOST}:${PORT} (data: ${DATA_DIR}, discovered repos: ${initialScan.repos.length})`);
});

function cleanup() {
  try {
    if (fs.existsSync(PID_FILE) && fs.readFileSync(PID_FILE, 'utf8').trim() === String(process.pid)) {
      fs.unlinkSync(PID_FILE);
    }
  } catch (_) {}
  process.exit(0);
}

process.on('SIGINT', cleanup);
process.on('SIGTERM', cleanup);
if (process.send) process.on('disconnect', cleanup);
