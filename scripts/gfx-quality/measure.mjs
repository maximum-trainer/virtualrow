#!/usr/bin/env node
/**
 * `npm run gfx:measure [-- <report args>]`: capture a run on this machine's
 * GPU, then report on it (docs/graphics-quality-lab.md). The capture's env
 * (GFX_VARIANTS, GFX_SHOTS, BASE_URL, ...) passes straight through; any
 * arguments go to the report (`--against reports/gfx/<earlier>`).
 */
import { spawnSync } from 'node:child_process';
import path from 'node:path';

const out = path.resolve(
  process.env.GFX_OUT ?? path.join('reports', 'gfx', new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')),
);
const env = { ...process.env, GFX_OUT: out };
const run = (cmd, args) => spawnSync(cmd, args, { stdio: 'inherit', env, shell: process.platform === 'win32' });

const capture = run('npx', ['playwright', 'test', '--config=playwright/playwright.config.gfx.ts']);
// Report even after a failed shot: the report says which, and why.
const report = run('node', ['scripts/gfx-quality/report.mjs', out, ...process.argv.slice(2)]);
process.exit(capture.status || report.status || 0);
