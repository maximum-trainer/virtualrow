#!/usr/bin/env node
// The small-functions ratchet (agents.md "Small functions"). Every function in
// production TypeScript longer than ratchet/function-length.json's `limit`
// must be listed there at no more than its recorded length. The list may only
// shrink: a new long function, or a listed one that grew, fails `npm run verify`.
// `--write` lowers and drops entries to match the code; it never adds one.
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { checkFunctionLengths, measureFunctions, tightened } from './functionLength.mjs';

const RATCHET = new URL('../ratchet/function-length.json', import.meta.url);
const SCOPE = ['src/lib', 'src/routes', 'workers'];

const isProduction = (file) =>
  file.endsWith('.ts') && !file.endsWith('.d.ts') && !/\.test\.ts$|\.spec\.ts$|__tests__\/|\/vendor\//.test(file);

const files = execFileSync('git', ['ls-files', ...SCOPE], { encoding: 'utf8' }).split('\n').filter(isProduction);
const measured = files.flatMap((file) => measureFunctions(readFileSync(file, 'utf8'), file));
const ratchet = JSON.parse(readFileSync(RATCHET, 'utf8'));

if (process.argv.includes('--write')) {
  const next = tightened(measured, ratchet);
  writeFileSync(RATCHET, `${JSON.stringify(next, null, 2)}\n`);
  console.log(`small-functions ratchet: ${Object.keys(next.functions).length} long functions recorded.`);
}

const problems = checkFunctionLengths(measured, JSON.parse(readFileSync(RATCHET, 'utf8')));
if (problems.length > 0) {
  console.error('small-functions ratchet (ratchet/function-length.json):');
  for (const p of problems) console.error(`  ${p}`);
  process.exit(1);
}
console.log(`small-functions ratchet: OK (${Object.keys(ratchet.functions).length} long functions still listed, limit ${ratchet.limit} lines).`);
