#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');

const marker = '## Local Activity Dashboard (Kintsugi Log)';
const ruleFile = path.join(__dirname, 'agent-configs', 'GLOBAL_INSTRUCTIONS.md');
const ruleBlock = fs.readFileSync(ruleFile, 'utf8').trim();

const targets = [
  path.join(os.homedir(), '.claude', 'CLAUDE.md'),
  path.join(os.homedir(), '.gemini', 'GEMINI.md'),
  path.join(os.homedir(), '.codex', 'AGENTS.md')
];

for (const target of targets) {
  if (process.argv.includes('--preview')) {
    const skip = fs.existsSync(target) && fs.readFileSync(target, 'utf8').includes(marker);
    console.log(skip ? '[KEEP]' : '[ADD LOG RULE]', target);
    continue;
  }
  const dir = path.dirname(target);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });

  if (fs.existsSync(target)) {
    const existing = fs.readFileSync(target, 'utf8');
    if (existing.includes(marker)) {
      console.log(`[SKIP] Already configured: ${target}`);
      continue;
    }
    let backup = target + '.bak';
    for (let i=1; fs.existsSync(backup); i++) backup = target + '.bak.' + i;
    fs.copyFileSync(target, backup, fs.constants.COPYFILE_EXCL);
    fs.appendFileSync(target, `\n\n${ruleBlock}\n`, 'utf8');
    console.log(`[OK] Appended rule (backup at ${backup}): ${target}`);
  } else {
    fs.writeFileSync(target, `${ruleBlock}\n`, 'utf8');
    console.log(`[OK] Created: ${target}`);
  }
}
