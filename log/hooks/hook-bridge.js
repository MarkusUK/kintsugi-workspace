#!/usr/bin/env node
'use strict';

/**
 * Optional Native Hook Bridge for Claude Code (Stop), Gemini CLI (AfterAgent), and Codex CLI (notify/Stop).
 * Always outputs clean JSON `{}` to stdout so Gemini CLI / Claude Code hook parsers never fail.
 *
 * Usage:
 *   node hook-bridge.js --source claude
 *   node hook-bridge.js --source gemini
 *   node hook-bridge.js --source codex [jsonArg]
 */

const fs = require('fs');
const path = require('path');
const http = require('http');
const { execSync } = require('child_process');

const PORT = parseInt(process.env.KINTSUGI_PORT || '4789', 10);

function getArg(flag) {
  const idx = process.argv.indexOf(flag);
  return idx !== -1 && idx + 1 < process.argv.length ? process.argv[idx + 1] : '';
}

function runGit(cmd, cwd) {
  try {
    return execSync(`git ${cmd}`, { cwd, encoding: 'utf8', timeout: 1500, stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch (_) {
    return '';
  }
}

function post(payload) {
  return new Promise((resolve) => {
    const body = JSON.stringify(payload);
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port: PORT,
        path: '/api/log',
        method: 'POST',
        timeout: 1500,
        headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) }
      },
      (res) => { res.resume(); resolve(); }
    );
    req.on('error', () => resolve());
    req.on('timeout', () => { req.destroy(); resolve(); });
    req.write(body);
    req.end();
  });
}

async function main() {
  const source = (getArg('--source') || 'other').toLowerCase();
  let input = {};

  try {
    // Codex notify passes JSON as last argv; Claude & Gemini pass JSON on stdin
    const lastArg = process.argv[process.argv.length - 1];
    if (lastArg && lastArg.startsWith('{')) {
      input = JSON.parse(lastArg);
    } else if (!process.stdin.isTTY) {
      const raw = fs.readFileSync(0, 'utf8').trim();
      if (raw) input = JSON.parse(raw);
    }
  } catch (_) {}

  const cwd =
    input.cwd ||
    process.env.GEMINI_PROJECT_DIR ||
    process.env.CLAUDE_PROJECT_DIR ||
    process.cwd();

  const gitRoot = runGit('rev-parse --show-toplevel', cwd);
  const rootPath = gitRoot ? path.normalize(gitRoot) : cwd;
  const repo = path.basename(rootPath.replace(/[\\/]+$/, '')) || 'workspace';
  const branch = runGit('rev-parse --abbrev-ref HEAD', rootPath);

  // Extract assistant text depending on agent hook schema
  const rawSummary =
    input.last_assistant_message ||
    input['last-assistant-message'] ||
    input.prompt_response ||
    input.summary ||
    '';

  const cleaned = String(rawSummary).trim();
  // Skip tiny conversational turns (< 40 chars) to avoid cluttering the chronicle
  if (cleaned.length >= 40) {
    const firstLine = cleaned.split(/\r?\n/).find((l) => l.trim().length > 0) || 'Agent turn completed';
    const title = firstLine.replace(/^[#*>\-\s`]+/, '').slice(0, 110);

    await post({
      agent: source,
      model: input.model || '',
      repo,
      repoPath: rootPath,
      branch,
      title,
      summary: cleaned.slice(0, 4000),
      status: 'success',
      source: `${source}-hook`
    });
  }

  // Strictly emit valid JSON on stdout (required by Gemini CLI & Claude Code hooks)
  process.stdout.write('{}\n');
}

main().catch(() => {
  process.stdout.write('{}\n');
  process.exit(0);
});
