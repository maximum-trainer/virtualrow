#!/usr/bin/env node
// #1764 FR1.4: check the module dependency rule (scripts/dependencyRule.mjs)
// against ratchet/dependency-rule.json, which may only shrink. `--write`
// drops entries the code no longer needs; it never adds one.
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { checkDependencies, scanRepo, tightened } from './dependencyRule.mjs';

const RATCHET = new URL('../ratchet/dependency-rule.json', import.meta.url);

const files = execFileSync('git', ['ls-files', 'src', 'workers', 'scripts'], { encoding: 'utf8' }).split('\n');
const found = scanRepo(files, (file) => readFileSync(file, 'utf8'));

if (process.argv.includes('--write')) {
  const next = tightened(found, JSON.parse(readFileSync(RATCHET, 'utf8')));
  writeFileSync(RATCHET, `${JSON.stringify(next, null, 2)}\n`);
}

const ratchet = JSON.parse(readFileSync(RATCHET, 'utf8'));
const problems = checkDependencies(found, ratchet);
if (problems.length > 0) {
  console.error('dependency rule (ratchet/dependency-rule.json):');
  for (const p of problems) console.error(`  ${p}`);
  process.exit(1);
}
console.log(`dependency rule: OK (${Object.keys(ratchet.allowlist).length} files still listed).`);
