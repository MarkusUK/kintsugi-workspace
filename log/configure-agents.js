#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');

const logMarker = '## Local Activity Dashboard (Kintsugi Log)';
const coordMarker = '## Workspace Coordination (Kin MCP)';
const ruleFile = path.join(__dirname, 'agent-configs', 'GLOBAL_INSTRUCTIONS.md');
const ruleBlock = fs.readFileSync(ruleFile, 'utf8').trim();
const splitIdx = ruleBlock.indexOf(coordMarker);
const logBlock = splitIdx === -1 ? ruleBlock : ruleBlock.slice(0, splitIdx).trim();
const coordBlock = splitIdx === -1 ? '' : ruleBlock.slice(splitIdx).trim();
const preview = process.argv.includes('--preview');

function backupFile(target) {
  let backup = target + '.bak';
  for (let i = 1; fs.existsSync(backup); i++) backup = target + '.bak.' + i;
  fs.copyFileSync(target, backup, fs.constants.COPYFILE_EXCL);
  return backup;
}

const home = os.homedir();
const codexHomes = new Set([path.join(home, '.codex')]);
try {
  for (const entry of fs.readdirSync(home, { withFileTypes: true })) {
    if (entry.isDirectory() && /^\.codex(?:[-_.][\w.-]+)?$/i.test(entry.name)) {
      codexHomes.add(path.join(home, entry.name));
    }
  }
} catch {}

const targets = [
  path.join(home, '.claude', 'CLAUDE.md'),
  path.join(home, '.gemini', 'GEMINI.md'),
  path.join(home, '.gemini', 'config', 'GEMINI.md'),
  ...[...codexHomes].sort().map(dir => path.join(dir, 'AGENTS.md'))
];

for (const target of targets) {
  const existing = fs.existsSync(target) ? fs.readFileSync(target, 'utf8') : null;
  const missing = [];
  if (!existing || !existing.includes(logMarker)) missing.push(logBlock);
  if (coordBlock && (!existing || !existing.includes(coordMarker))) missing.push(coordBlock);
  if (preview) {
    console.log(missing.length ? '[ADD LOG RULE]' : '[KEEP]', target);
    continue;
  }
  const dir = path.dirname(target);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });

  if (existing !== null) {
    if (!missing.length) {
      console.log(`[SKIP] Already configured: ${target}`);
      continue;
    }
    const backup = backupFile(target);
    fs.appendFileSync(target, `\n\n${missing.join('\n\n')}\n`, 'utf8');
    console.log(`[OK] Appended rule (backup at ${backup}): ${target}`);
  } else {
    fs.writeFileSync(target, `${ruleBlock}\n`, 'utf8');
    console.log(`[OK] Created: ${target}`);
  }
}

// Configure Antigravity's global MCP config (~/.gemini/config/mcp_config.json)
// so agy has both kintsugi-log (always) and kin (when running inside a connected Kintsugi pane).
const mcpArgIndex = process.argv.indexOf('--mcp-script');
const mcpScript = (mcpArgIndex !== -1 && process.argv[mcpArgIndex + 1]
  ? path.resolve(process.argv[mcpArgIndex + 1])
  : path.join(__dirname, 'mcp-server.js')).replaceAll('\\', '/');
const agyMcpConfig = path.join(os.homedir(), '.gemini', 'config', 'mcp_config.json');

function configureAgyMcp() {
  const exists = fs.existsSync(agyMcpConfig);
  const raw = exists ? fs.readFileSync(agyMcpConfig, 'utf8').trim() : '';
  let config = {};
  if (raw) {
    try {
      config = JSON.parse(raw);
      if (!config || typeof config !== 'object' || Array.isArray(config)) {
        throw Error('Expected a JSON object');
      }
    } catch (error) {
      console.warn(`[SKIP] Could not parse ${agyMcpConfig}: ${error.message}`);
      return;
    }
  }
  const servers = config.mcpServers && typeof config.mcpServers === 'object' && !Array.isArray(config.mcpServers)
    ? config.mcpServers : {};
  const missing = {};
  if (!Object.hasOwn(servers, 'kintsugi-log')) {
    missing['kintsugi-log'] = { command: 'node', args: [mcpScript] };
  }
  if (!Object.hasOwn(servers, 'kin')) {
    missing.kin = { command: 'node', args: [mcpScript, '--workspace-optional'] };
  }
  const addedNames = Object.keys(missing);
  if (!addedNames.length) {
    console.log(preview ? `[KEEP] ${agyMcpConfig}` : `[SKIP] Already configured: ${agyMcpConfig}`);
    return;
  }
  if (preview) {
    console.log('[ADD MCP SERVER]', agyMcpConfig);
    return;
  }
  fs.mkdirSync(path.dirname(agyMcpConfig), { recursive: true });
  const backup = raw ? backupFile(agyMcpConfig) : null;
  config.mcpServers = { ...servers, ...missing };
  fs.writeFileSync(agyMcpConfig, JSON.stringify(config, null, 2) + '\n', 'utf8');
  console.log(backup
    ? `[OK] Added ${addedNames.join(', ')} MCP server (backup at ${backup}): ${agyMcpConfig}`
    : `[OK] Configured ${addedNames.join(', ')} MCP server: ${agyMcpConfig}`);
}

configureAgyMcp();
