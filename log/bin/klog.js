#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');
const { saveEntry } = require('../entries');

function printHelp() {
  console.log(`Kintsugi Log CLI (klog) — Universal logger for coding agents

Usage:
  klog --agent <name> --title "<short title>" --summary "<markdown summary>" [options]
  echo "<markdown>" | klog --agent claude --title "<title>" --stdin
  echo '{"agent":"gemini","title":"...","summary":"..."}' | klog --json

Options:
  --agent, -a      Agent name (claude, gemini, codex, chatgpt, antigravity, other)
  --model, -m      Model identifier (e.g. claude-opus-4-6, gemini-2.5-pro, gpt-5-codex)
  --title, -t      Short headline for the work completed
  --summary, -s    Detailed summary (supports Markdown bullets and inline code)
  --repo, -r       Repo name (auto-detected from git/cwd if omitted)
  --path, -p       Repo directory path (defaults to current working directory)
  --branch, -b     Git branch (auto-detected if omitted)
  --files, -f      Comma-separated list of changed files (auto-detected via git status if omitted)
  --commands, -c   Comma-separated list of key commands run
  --status         success | partial | error | info (default: success)
  --duration       Duration in seconds (optional)
  --stdin          Read summary text from stdin
  --json           Read full JSON payload from stdin
  --json-file      Read full JSON payload from a file path
  --no-git         Skip automatic git inspection
  --help, -h       Show this help
`);
}

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token === '--help' || token === '-h') { args.help = true; continue; }
    if (token === '--stdin') { args.stdin = true; continue; }
    if (token === '--json') { args.json = true; continue; }
    if (token === '--no-git') { args.noGit = true; continue; }

    const map = {
      '-a': 'agent', '--agent': 'agent',
      '-m': 'model', '--model': 'model',
      '-t': 'title', '--title': 'title',
      '-s': 'summary', '--summary': 'summary',
      '-r': 'repo', '--repo': 'repo',
      '-p': 'repoPath', '--path': 'repoPath',
      '-b': 'branch', '--branch': 'branch',
      '-f': 'files', '--files': 'files',
      '-c': 'commands', '--commands': 'commands',
      '--status': 'status',
      '--duration': 'durationSec',
      '--tags': 'tags',
      '--json-file': 'jsonFile',
      '--source': 'source'
    };

    if (map[token] && i + 1 < argv.length) {
      args[map[token]] = argv[++i];
    }
  }
  return args;
}

function runGit(cmd, cwd) {
  try {
    return execSync(`git ${cmd}`, {
      cwd,
      encoding: 'utf8',
      timeout: 2000,
      stdio: ['ignore', 'pipe', 'ignore']
    }).trimEnd();
  } catch (_) {
    return '';
  }
}

function detectGitContext(cwd) {
  const topLevel = runGit('rev-parse --show-toplevel', cwd);
  const rootPath = topLevel ? path.normalize(topLevel) : cwd;
  const repoName = path.basename(rootPath.replace(/[\\/]+$/, '')) || 'workspace';
  const branch = runGit('rev-parse --abbrev-ref HEAD', rootPath);

  let changedFiles = [];
  const statusOut = runGit('status --short', rootPath);
  if (statusOut) {
    changedFiles = statusOut
      .split(/\r?\n/)
      .map((line) => {
        if (line.length < 4) return '';
        let entry = line.slice(3).trim();
        const arrow = entry.indexOf(' -> ');
        if (arrow !== -1) entry = entry.slice(arrow + 4).trim();
        return entry.replace(/^"|"$/g, '');
      })
      .filter(Boolean)
      .slice(0, 20);
  }
  return { repoName, rootPath, branch, changedFiles };
}

function readStdin() {
  try {
    return fs.readFileSync(0, 'utf8');
  } catch (_) {
    return '';
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    printHelp();
    process.exit(0);
  }

  let payload = {};
  if (args.jsonFile) {
    payload = JSON.parse(fs.readFileSync(args.jsonFile, 'utf8'));
  } else if (args.json) {
    const raw = readStdin().trim();
    if (raw) payload = JSON.parse(raw);
  }

  // Merge CLI flags over JSON if provided
  if (args.agent) payload.agent = args.agent;
  if (args.model) payload.model = args.model;
  if (args.title) payload.title = args.title;
  if (args.summary) payload.summary = args.summary.replace(/((?:[A-Za-z]:\\|\\\\)[^\s"'`]+)|\\n/g, (m, winPath) => winPath || '\n');
  if (args.stdin) {
    const stdinText = readStdin().trim();
    if (stdinText) payload.summary = stdinText;
  }
  if (args.repo) payload.repo = args.repo;
  if (args.repoPath) payload.repoPath = args.repoPath;
  if (args.branch) payload.branch = args.branch;
  if (args.status) payload.status = args.status;
  if (args.durationSec) payload.durationSec = Number(args.durationSec);
  if (args.files) {
    payload.filesChanged = args.files.split(',').map((s) => s.trim()).filter(Boolean);
  }
  if (args.commands) {
    payload.commands = args.commands.split(',').map((s) => s.trim()).filter(Boolean);
  }
  if (args.tags) {
    payload.tags = args.tags.split(',').map((s) => s.trim()).filter(Boolean);
  }
  payload.source = args.source || payload.source || 'klog-cli';

  const workDir = payload.repoPath ? path.resolve(payload.repoPath) : process.cwd();
  if (!args.noGit) {
    const git = detectGitContext(workDir);
    if (!payload.repo) payload.repo = git.repoName;
    if (!payload.repoPath) payload.repoPath = git.rootPath;
    if (!payload.branch && git.branch) payload.branch = git.branch;
    if ((!payload.filesChanged || payload.filesChanged.length === 0) && git.changedFiles.length > 0) {
      payload.filesChanged = git.changedFiles;
    }
  } else {
    if (!payload.repoPath) payload.repoPath = workDir;
    if (!payload.repo) payload.repo = path.basename(workDir);
  }

  if (!payload.title && !payload.summary) {
    console.error('Error: Provide at least --title or --summary (or --help for usage).');
    process.exit(1);
  }
  if (!payload.title) {
    payload.title = payload.summary.split(/\r?\n/)[0].replace(/^[-*#\s]+/, '').slice(0, 120);
  }

  const outcome = await saveEntry(payload);
  console.log(`[klog] ${outcome}: [${payload.repo}] ${payload.title}`);
}

main().catch((err) => {
  console.error(`[klog] Failed: ${err.message}`);
  process.exit(1);
});
