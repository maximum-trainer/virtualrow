#!/usr/bin/env node
// Verify a regatta on the laptop against a local Worker (`npm run race:local`).
//
//   npm run race:local                    Worker + app up; Ctrl+C stops both
//   npm run race:local -- --spec          ...then row the regatta spec on two
//                                         courses and stop (exit code = spec's)
//   npm run race:local -- --bots 5 --race <id>
//                                         only the opponents, into a race on a
//                                         Worker that is already up
//   --no-build    reuse the last build in dist/
//
// What it starts, all on this machine:
//   1. D1 migrations on the local SQLite DB (<worker>/.wrangler/), never --remote.
//   2. `wrangler dev --local` for the Worker on 127.0.0.1:8787 (local D1 and
//      Durable Objects) with LOCAL_TEST_AUTH=1, which lets `local-test.*`
//      bearers sign in as test athletes on localhost only (auth.ts).
//   3. The app built against it (VITE_API_BASE_URL) and served by `vite preview`
//      at http://localhost:5173/virtualrow/app/.
// The Worker lives in maximum-trainer/virtualrow-api (#1764 Phase 2): clone it
// next to this repository (../virtualrow-api), or point VIRTUALROW_API_DIR at a
// checkout. No dev or production Worker or database is touched. docs/races.md
// has more.
import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const SPEC = 'playwright/tests/visual/rr-regatta-routes.spec.ts';
const IS_WINDOWS = process.platform === 'win32';

export function parseArgs(argv) {
  const opts = { spec: false, build: true, bots: 0, race: null, workerPort: 8787, appPort: 5173 };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--spec') opts.spec = true;
    else if (a === '--no-build') opts.build = false;
    else if (a === '--bots') opts.bots = Math.max(1, Number(argv[++i]) || 5);
    else if (a === '--race') opts.race = argv[++i] ?? null;
    else if (a === '--port') opts.workerPort = Number(argv[++i]) || 8787;
    else if (a === '--app-port') opts.appPort = Number(argv[++i]) || 5173;
  }
  return opts;
}

export const apiBase = (port) => `http://127.0.0.1:${port}`;
export const appUrl = (port) => `http://localhost:${port}/virtualrow/app/`;

/**
 * #1764 Phase 2 — the Worker checkout: VIRTUALROW_API_DIR, else a sibling
 * clone of maximum-trainer/virtualrow-api next to this repository.
 */
export const workerDir = (env = process.env, root = ROOT) =>
  env.VIRTUALROW_API_DIR ? path.resolve(env.VIRTUALROW_API_DIR) : path.join(root, '..', 'virtualrow-api');

/** True when `dir` holds the Worker (its wrangler.toml). */
export const isWorkerCheckout = (dir, exists) => exists(path.join(dir, 'wrangler.toml'));

/**
 * #1461 — the Worker installs its own dependencies (its node_modules is not
 * in git). True when wrangler is not there yet, so the runner installs first.
 */
export const workerDepsMissing = (workerDir, exists) =>
  !exists(path.join(workerDir, 'node_modules', 'wrangler', 'package.json'));

/** Local-only migrations: the top-level (non-env) config, `--local`. */
export const migrateArgs = () => ['wrangler', 'd1', 'migrations', 'apply', 'virtualrow-dev', '--local'];

/** `wrangler dev` on the top-level config only: never `--env dev`/`production`, never `--remote`. */
export function wranglerDevArgs(port, presenceKey, tokenKey = randomBytes(32).toString('base64')) {
  return [
    'wrangler', 'dev', '--local', '--ip', '127.0.0.1', '--port', String(port),
    '--var', 'LOCAL_TEST_AUTH:1',
    '--var', `PRESENCE_ID_KEY:${presenceKey}`,
    // #1707: partner links are stored encrypted; /health/db fails without a key.
    '--var', `TOKEN_ENCRYPTION_KEY:${tokenKey}`,
  ];
}

/** The build env: racing on (API base) and a client id, so token refresh can run. */
export function appBuildEnv(workerPort, env = process.env) {
  return { ...env, VITE_API_BASE_URL: apiBase(workerPort), VITE_INTERVALS_CLIENT_ID: env.VITE_INTERVALS_CLIENT_ID ?? 'local-race' };
}

export function specEnv(opts, outDir, env = process.env) {
  return { ...env, RACE_LOCAL_WORKER: '1', BASE_URL: appUrl(opts.appPort), RR_API: apiBase(opts.workerPort), RR_OUT: outDir };
}

export function defaultOutDir(now = new Date()) {
  const stamp = now.toISOString().replace(/[:.]/g, '-').slice(0, 19);
  return path.join(ROOT, 'tmp', 'rr-shots', stamp);
}

function run(args, { cwd = ROOT, env = process.env } = {}) {
  const r = spawnSync('npx', args, { cwd, env, stdio: 'inherit', shell: IS_WINDOWS });
  if (r.status !== 0) throw new Error(`npx ${args.join(' ')} exited ${r.status}`);
}

function start(label, args, { cwd = ROOT, env = process.env } = {}) {
  const child = spawn('npx', args, { cwd, env, stdio: ['ignore', 'pipe', 'pipe'], shell: IS_WINDOWS, detached: !IS_WINDOWS });
  const prefix = (chunk) => String(chunk).split(/\r?\n/).filter(Boolean).map((l) => `[${label}] ${l}`).join('\n');
  child.stdout.on('data', (c) => console.log(prefix(c)));
  child.stderr.on('data', (c) => console.error(prefix(c)));
  return child;
}

function stop(child) {
  if (!child || child.exitCode !== null || child.pid === undefined) return;
  if (IS_WINDOWS) spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
  else {
    try {
      process.kill(-child.pid, 'SIGTERM');
    } catch {
      /* already gone */
    }
  }
}

async function waitFor(url, what, timeoutMs = 120_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const r = await fetch(url);
      if (r.ok) return;
    } catch {
      /* not up yet */
    }
    await new Promise((resolve) => setTimeout(resolve, 1_000));
  }
  throw new Error(`${what} did not come up at ${url} within ${timeoutMs / 1000} s`);
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.bots > 0) {
    const bots = path.join(ROOT, 'scripts', 'race-bots.mjs');
    if (!opts.race) throw new Error('--bots needs --race <id> (create the race in the app first)');
    const r = spawnSync(process.execPath, [bots, '--race', opts.race, '--bots', String(opts.bots), '--api', apiBase(opts.workerPort)], { stdio: 'inherit' });
    process.exit(r.status ?? 1);
  }

  const children = [];
  const shutdown = () => children.forEach(stop);
  process.on('SIGINT', () => {
    shutdown();
    process.exit(130);
  });
  try {
    const WORKER_DIR = workerDir();
    if (!isWorkerCheckout(WORKER_DIR, existsSync)) {
      throw new Error(`No Worker checkout at ${WORKER_DIR}: clone maximum-trainer/virtualrow-api there or set VIRTUALROW_API_DIR`);
    }
    if (workerDepsMissing(WORKER_DIR, existsSync)) {
      console.log('── 0/3 npm ci in the Worker checkout (its dependencies are not installed yet)');
      const r = spawnSync('npm', ['ci'], { cwd: WORKER_DIR, stdio: 'inherit', shell: IS_WINDOWS });
      if (r.status !== 0) throw new Error(`npm ci in ${WORKER_DIR} exited ${r.status}`);
    }
    console.log(`── 1/3 local D1 migrations (${WORKER_DIR}/.wrangler, --local)`);
    run(migrateArgs(), { cwd: WORKER_DIR });

    console.log(`── 2/3 local Worker on ${apiBase(opts.workerPort)}`);
    children.push(start('worker', wranglerDevArgs(opts.workerPort, randomBytes(32).toString('hex')), { cwd: WORKER_DIR }));
    await waitFor(`${apiBase(opts.workerPort)}/health/db`, 'The local Worker');

    console.log(`── 3/3 app against it at ${appUrl(opts.appPort)}`);
    if (opts.build) run(['vite', 'build'], { env: appBuildEnv(opts.workerPort) });
    children.push(start('app', ['vite', 'preview', '--base=/virtualrow/app/', '--port', String(opts.appPort), '--strictPort']));
    await waitFor(appUrl(opts.appPort), 'The app');

    if (opts.spec) {
      const out = process.env.RR_OUT ?? defaultOutDir();
      console.log(`── regatta spec on two courses; shots in ${out}`);
      const r = spawnSync('npx', ['playwright', 'test', '--config=playwright/playwright.config.visual.ts', SPEC, '--workers=1', '--retries=0', '--trace', 'off'], {
        cwd: ROOT, env: specEnv(opts, out), stdio: 'inherit', shell: IS_WINDOWS,
      });
      console.log(`Shots: ${out}`);
      shutdown();
      process.exit(r.status ?? 1);
    }
    console.log(`\nReady. App: ${appUrl(opts.appPort)}  Worker: ${apiBase(opts.workerPort)}`);
    console.log('Opponents into a race you created: npm run race:local -- --bots 5 --race <id>');
    console.log('Ctrl+C stops the Worker and the app.');
  } catch (err) {
    console.error(String(err instanceof Error ? err.message : err));
    shutdown();
    process.exit(1);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main();
}
