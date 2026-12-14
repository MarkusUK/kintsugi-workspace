'use strict';
const fs = require('node:fs');
const crypto = require('node:crypto');
const path = require('node:path');
const http = require('node:http');
const os = require('node:os');

const PORT = parseInt(process.env.KINTSUGI_PORT || '4789', 10);
const DATA_DIR = process.env.KINTSUGI_DATA_DIR || path.join(os.homedir(), '.kintsugi-log');
const ENTRIES_FILE = path.join(DATA_DIR, 'entries.jsonl');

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
    id: crypto.randomUUID(),
    timestamp: now,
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
    durationSec: payload.durationSec != null && Number.isFinite(Number(payload.durationSec))
      ? Math.max(0, Math.round(Number(payload.durationSec)))
      : null,
    source: String(payload.source || 'api').trim(),
    pinned: Boolean(payload.pinned),
    note: String(payload.note || '').trim()
  };
}

const LOCK_STALE_MS = 10000;
const LOCK_RETRY_MS = 2000;
const LOCK_SLEEP_BUF = new Int32Array(new SharedArrayBuffer(4));

function sleepSync(ms) {
  Atomics.wait(LOCK_SLEEP_BUF, 0, 0, ms);
}

function isProcessDead(pid) {
  if (!Number.isInteger(pid) || pid <= 0 || pid === process.pid) return false;
  try {
    process.kill(pid, 0);
    return false;
  } catch (err) {
    return err.code === 'ESRCH';
  }
}

function tryBreakStaleLock(lock, now) {
  let stat;
  try {
    stat = fs.statSync(lock);
  } catch (err) {
    return err.code === 'ENOENT';
  }
  const ageMs = now - stat.mtimeMs;
  let pid = NaN;
  try {
    pid = parseInt(fs.readFileSync(lock, 'utf8').trim(), 10);
  } catch {}
  if (ageMs > LOCK_STALE_MS || isProcessDead(pid)) {
    try { fs.unlinkSync(lock); } catch (err) { if (err.code !== 'ENOENT') return false; }
    return true;
  }
  return false;
}

// Cover the entire read/modify/rename, including a daemon starting during an offline append.
function withHistoryLock(change) {
  fs.mkdirSync(DATA_DIR, {recursive:true});
  const lock = ENTRIES_FILE + '.lock';
  const deadline = Date.now() + LOCK_RETRY_MS;
  let acquired = false;
  while (true) {
    try {
      fs.writeFileSync(lock, String(process.pid), {flag:'wx'});
      acquired = true;
      break;
    } catch (err) {
      if (err.code !== 'EEXIST') throw err;
      const now = Date.now();
      if (tryBreakStaleLock(lock, now)) continue;
      if (now >= deadline) {
        throw Error('History is busy. Retry shortly. If all writers stopped, check ' + lock);
      }
      sleepSync(Math.min(40, Math.max(10, deadline - now)));
    }
  }
  try { return change(); }
  finally {
    if (acquired) {
      try { fs.unlinkSync(lock); } catch {}
    }
  }
}

function appendEntry(entry) {
  withHistoryLock(() => fs.appendFileSync(ENTRIES_FILE, JSON.stringify(entry) + '\n', 'utf8'));
}

function postToServer(payload) {
  return new Promise((resolve, reject) => {
    const body = JSON.stringify(payload);
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port: PORT,
        path: '/api/log',
        method: 'POST',
        timeout: 2500,
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(body)
        }
      },
      (res) => {
        res.on('error', reject);
        res.setEncoding('utf8');
        let data = '';
        res.on('data', (c) => (data += c));
        res.on('end', () => {
          if (res.statusCode >= 200 && res.statusCode < 300) {
            try {
              if (!JSON.parse(data).ok) throw Error('Unexpected Log response');
              resolve();
            } catch (error) { reject(error); }
          } else {
            reject(new Error(`HTTP ${res.statusCode}: ${data}`));
          }
        });
      }
    );
    req.on('timeout', () => {
      req.destroy();
      reject(new Error('Request timed out'));
    });
    req.on('error', reject);
    req.write(body);
    req.end();
  });
}


async function saveEntry(payload) {
  try {
    await postToServer(payload);
    return 'Logged to Kintsugi dashboard';
  } catch (error) {
    // A timeout or lost response can mean the server already committed the entry.
    if (error.code !== 'ECONNREFUSED') throw error;
    appendEntry(createEntry(payload));
    return 'Dashboard offline — saved directly to local log';
  }
}

module.exports = {createEntry, appendEntry, withHistoryLock, saveEntry, ENTRIES_FILE};
