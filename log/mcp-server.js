#!/usr/bin/env node
'use strict';

/**
 * Kintsugi Log MCP Server (Zero Dependencies)
 * Exposes two tools to Claude Code, Gemini CLI, Codex CLI, Antigravity, Cursor, etc.:
 *   1. log_agent_work  — Log a summary of completed work to the local Kintsugi dashboard
 *   2. get_recent_work — Read recent logged entries (great for multi-agent handovers)
 */

const fs = require('fs');
const path = require('path');
const os = require('os');
const http = require('http');
const crypto = require('crypto');
const readline = require('readline');
const { execSync } = require('child_process');

const PORT = parseInt(process.env.KINTSUGI_PORT || '4789', 10);
const DATA_DIR = process.env.KINTSUGI_DATA_DIR || path.join(os.homedir(), '.kintsugi-log');
const ENTRIES_FILE = path.join(DATA_DIR, 'entries.jsonl');

function runGit(cmd, cwd) {
  try {
    return execSync(`git ${cmd}`, {
      cwd,
      encoding: 'utf8',
      timeout: 2000,
      stdio: ['ignore', 'pipe', 'ignore']
    }).trim();
  } catch (_) {
    return '';
  }
}

function sendRpc(obj) {
  process.stdout.write(JSON.stringify(obj) + '\n');
}

function postLog(payload) {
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
        let data = '';
        res.on('data', (c) => (data += c));
        res.on('end', () => {
          if (res.statusCode >= 200 && res.statusCode < 300) resolve(data);
          else reject(new Error(`HTTP ${res.statusCode}`));
        });
      }
    );
    req.on('timeout', () => { req.destroy(); reject(new Error('timeout')); });
    req.on('error', reject);
    req.write(body);
    req.end();
  });
}

function readLocalEntries(repo, limit = 10) {
  if (!fs.existsSync(ENTRIES_FILE)) return [];
  const lines = fs.readFileSync(ENTRIES_FILE, 'utf8').split(/\r?\n/).filter(Boolean);
  let entries = [];
  for (const l of lines) {
    try { entries.push(JSON.parse(l)); } catch (_) {}
  }
  entries.sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());
  if (repo) {
    const rLower = repo.toLowerCase();
    entries = entries.filter((e) => String(e.repo || '').toLowerCase() === rLower);
  }
  return entries.slice(0, Math.min(Math.max(1, limit), 50));
}

const TOOLS = [
  {
    name: 'log_agent_work',
    description:
      'Log a concise, structured summary of completed coding/engineering work to the user\'s local Kintsugi Dashboard (http://127.0.0.1:4789). Call this after finishing a meaningful task, feature, bugfix, or refactor.',
    inputSchema: {
      type: 'object',
      properties: {
        agent: {
          type: 'string',
          description: 'Your agent name: claude, gemini, codex, antigravity, or other'
        },
        model: {
          type: 'string',
          description: 'Model name/version if known (e.g. claude-opus-4-6, gemini-2.5-pro, gpt-5-codex)'
        },
        repo: {
          type: 'string',
          description: 'Repository/project name (auto-detected from repoPath/cwd if omitted)'
        },
        repoPath: {
          type: 'string',
          description: 'Absolute path to the repository working directory'
        },
        branch: {
          type: 'string',
          description: 'Git branch name (auto-detected if omitted)'
        },
        title: {
          type: 'string',
          description: 'Short, scannable headline summarizing the completed task (max 120 chars)'
        },
        summary: {
          type: 'string',
          description: 'Clear Markdown bullet-point summary of what changed, why, and any follow-ups'
        },
        filesChanged: {
          type: 'array',
          items: { type: 'string' },
          description: 'List of relative file paths created, modified, or deleted'
        },
        commands: {
          type: 'array',
          items: { type: 'string' },
          description: 'Key build/test commands executed'
        },
        status: {
          type: 'string',
          enum: ['success', 'partial', 'error', 'info'],
          description: 'Outcome status (default: success)'
        }
      },
      required: ['agent', 'title', 'summary']
    }
  },
  {
    name: 'get_recent_work',
    description:
      'Retrieve recent work summaries logged by any coding agent in the local Kintsugi Dashboard. Useful for checking what another agent recently changed in a repo.',
    inputSchema: {
      type: 'object',
      properties: {
        repo: {
          type: 'string',
          description: 'Optional repo name to filter by'
        },
        limit: {
          type: 'number',
          description: 'Maximum number of recent entries to return (default: 5, max: 25)'
        }
      }
    }
  }
];

async function handleToolCall(id, name, args = {}) {
  if (name === 'log_agent_work') {
    const cwd = args.repoPath && fs.existsSync(args.repoPath) ? args.repoPath : process.cwd();
    const gitRoot = runGit('rev-parse --show-toplevel', cwd);
    const rootPath = gitRoot ? path.normalize(gitRoot) : cwd;

    const payload = {
      agent: args.agent || 'other',
      model: args.model || '',
      repo: args.repo || path.basename(rootPath.replace(/[\\/]+$/, '')) || 'general',
      repoPath: args.repoPath || rootPath,
      branch: args.branch || runGit('rev-parse --abbrev-ref HEAD', rootPath),
      title: args.title || 'Work completed',
      summary: args.summary || '',
      filesChanged: Array.isArray(args.filesChanged) ? args.filesChanged : [],
      commands: Array.isArray(args.commands) ? args.commands : [],
      status: args.status || 'success',
      source: 'mcp'
    };

    try {
      await postLog(payload);
      sendRpc({
        jsonrpc: '2.0',
        id,
        result: {
          content: [
            {
              type: 'text',
              text: `Logged to Kintsugi Dashboard: [${payload.repo}] ${payload.title}`
            }
          ]
        }
      });
    } catch (_) {
      if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
      const fallback = {
        id: crypto.randomUUID(),
        timestamp: new Date().toISOString(),
        ...payload,
        agentLabel: payload.agent,
        tags: [],
        durationSec: null,
        pinned: false,
        note: ''
      };
      fs.appendFileSync(ENTRIES_FILE, JSON.stringify(fallback) + '\n', 'utf8');
      sendRpc({
        jsonrpc: '2.0',
        id,
        result: {
          content: [
            {
              type: 'text',
              text: `Dashboard daemon offline; saved directly to local Kintsugi log: [${payload.repo}] ${payload.title}`
            }
          ]
        }
      });
    }
    return;
  }

  if (name === 'get_recent_work') {
    const items = readLocalEntries(args.repo, Number(args.limit || 5));
    const formatted = items.length
      ? items
          .map(
            (e) =>
              `[${e.timestamp}] (${e.repo} / ${e.agent}${e.model ? ' ' + e.model : ''}) ${e.title}\n${e.summary}`
          )
          .join('\n\n---\n\n')
      : 'No logged entries found.';
    sendRpc({
      jsonrpc: '2.0',
      id,
      result: {
        content: [{ type: 'text', text: formatted }]
      }
    });
    return;
  }

  sendRpc({
    jsonrpc: '2.0',
    id,
    error: { code: -32601, message: `Unknown tool: ${name}` }
  });
}

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });

rl.on('line', async (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;
  let msg;
  try {
    msg = JSON.parse(trimmed);
  } catch (_) {
    return;
  }

  const { id, method, params } = msg;

  // Notifications have no id
  if (id === undefined || id === null) return;

  if (method === 'initialize') {
    sendRpc({
      jsonrpc: '2.0',
      id,
      result: {
        protocolVersion: (params && params.protocolVersion) || '2024-11-05',
        capabilities: { tools: {} },
        serverInfo: { name: 'kintsugi-log', version: '1.0.0' }
      }
    });
    return;
  }

  if (method === 'ping') {
    sendRpc({ jsonrpc: '2.0', id, result: {} });
    return;
  }

  if (method === 'tools/list') {
    sendRpc({ jsonrpc: '2.0', id, result: { tools: TOOLS } });
    return;
  }

  if (method === 'tools/call') {
    await handleToolCall(id, params && params.name, (params && params.arguments) || {});
    return;
  }

  sendRpc({
    jsonrpc: '2.0',
    id,
    error: { code: -32601, message: `Method not found: ${method}` }
  });
});
