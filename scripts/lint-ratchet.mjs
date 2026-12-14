#!/usr/bin/env node
// #892 AC2/AC9: the lint allow-list in ratchet/lint-allowlist.json may only
// shrink. ESLint itself fails any file NOT listed that breaks a ban; this
// script fails when a listed file no longer breaks it, so the entry is dropped
// in the same PR that cleans the file.
import { readFileSync } from 'node:fs';
import { ESLint } from 'eslint';

const RULES = {
  asCasts: { '@typescript-eslint/consistent-type-assertions': ['error', { assertionStyle: 'never' }] },
  await: {
    'no-restricted-syntax': [
      'error',
      { selector: 'AwaitExpression', message: 'await' },
      { selector: 'ForOfStatement[await=true]', message: 'await' },
    ],
  },
};

const list = JSON.parse(readFileSync(new URL('../ratchet/lint-allowlist.json', import.meta.url), 'utf8'));
let failed = false;
for (const [key, rules] of Object.entries(RULES)) {
  const files = list[key] ?? [];
  if (files.length === 0) continue;
  const eslint = new ESLint({ overrideConfig: [{ files: ['**/*.ts'], rules }] });
  const results = await eslint.lintFiles(files);
  const ruleIds = new Set(Object.keys(rules));
  const stale = results
    .filter((r) => !r.messages.some((m) => m.ruleId && ruleIds.has(m.ruleId)))
    .map((r) => r.filePath.slice(process.cwd().length + 1));
  if (stale.length > 0) {
    failed = true;
    console.error(`#892 lint ratchet (${key}): these files are clean now, drop them from ratchet/lint-allowlist.json:`);
    for (const f of stale) console.error(`  ${f}`);
  } else {
    console.log(`#892 lint ratchet (${key}): OK (${files.length} files still exempt).`);
  }
}
process.exit(failed ? 1 : 0);
