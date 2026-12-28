#!/usr/bin/env node
// #1674 FR1a — validate every training plan in training-plans/*.plan:
//   npm run plans:check
// Prints each problem as <file>:<line>: <message> and exits 1 if any.
// Uses the app's own parser (src/lib/domain/trainingPlanFormat.ts) through
// Node's TypeScript type stripping, so the check and the app can't disagree.

import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = resolve(fileURLToPath(new URL('.', import.meta.url)), '..');
const dir = join(root, 'training-plans');
const { parsePlan } = await import(pathToFileURL(join(root, 'src/lib/domain/trainingPlanFormat.ts')).href);

const files = readdirSync(dir).filter((f) => f.endsWith('.plan')).sort();
const ids = new Map();
let bad = 0;
for (const f of files) {
  const result = parsePlan(readFileSync(join(dir, f), 'utf8'));
  if (!result.ok) {
    bad++;
    for (const p of result.problems) console.error(`training-plans/${f}:${p.line}: ${p.message}`);
    continue;
  }
  if (`${result.plan.id}.plan` !== f) {
    bad++;
    console.error(`training-plans/${f}:0: the file name must be the plan id: ${result.plan.id}.plan`);
  }
  if (ids.has(result.plan.id)) {
    bad++;
    console.error(`training-plans/${f}:0: id "${result.plan.id}" is already used by ${ids.get(result.plan.id)}`);
  }
  ids.set(result.plan.id, f);
}
if (bad > 0) {
  console.error(`\n${bad} of ${files.length} training plans have problems.`);
  process.exit(1);
}
console.log(`${files.length} training plans OK.`);
