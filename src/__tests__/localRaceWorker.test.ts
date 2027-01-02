// `npm run race:local`: the local Worker runner and its regatta opponents.
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import {
  appBuildEnv,
  appUrl,
  apiBase,
  defaultOutDir,
  isWorkerCheckout,
  migrateArgs,
  parseArgs,
  specEnv,
  workerDepsMissing,
  workerDir,
  wranglerDevArgs,
} from '../../scripts/local-race-worker.mjs';
import { BOTS, botReading, localTestToken, needsReadyAgain, parseBotArgs } from '../../scripts/race-bots.mjs';

describe('local-race-worker runner', () => {
  it('stays local: no --remote, no --env, and test sign-ins on', () => {
    const dev = wranglerDevArgs(8787, 'k');
    expect(dev).toContain('--local');
    expect(dev).not.toContain('--remote');
    expect(dev).not.toContain('--env');
    expect(dev.join(' ')).toContain('--var LOCAL_TEST_AUTH:1');
    expect(dev.join(' ')).toContain('--ip 127.0.0.1 --port 8787');
    // #1707: /health/db (which the runner waits on) needs a token key.
    expect(wranglerDevArgs(8787, 'k', 'tk').join(' ')).toContain('--var TOKEN_ENCRYPTION_KEY:tk');
    expect(migrateArgs()).toEqual(['wrangler', 'd1', 'migrations', 'apply', 'virtualrow-dev', '--local']);
  });

  it('builds the app against the local Worker with a client id, keeping one that is set', () => {
    expect(appBuildEnv(8787, {})).toMatchObject({ VITE_API_BASE_URL: 'http://127.0.0.1:8787', VITE_INTERVALS_CLIENT_ID: 'local-race' });
    expect(appBuildEnv(9000, { VITE_INTERVALS_CLIENT_ID: 'mine' })).toMatchObject({ VITE_API_BASE_URL: 'http://127.0.0.1:9000', VITE_INTERVALS_CLIENT_ID: 'mine' });
  });

  it('parses its flags', () => {
    expect(parseArgs([])).toEqual({ spec: false, build: true, bots: 0, race: null, workerPort: 8787, appPort: 5173 });
    expect(parseArgs(['--spec', '--no-build', '--port', '9000', '--app-port', '4173'])).toMatchObject({ spec: true, build: false, workerPort: 9000, appPort: 4173 });
    expect(parseArgs(['--bots', '3', '--race', 'r1'])).toMatchObject({ bots: 3, race: 'r1' });
  });

  it('runs the spec gated, at the served app, writing outside test-results', () => {
    const env = specEnv(parseArgs([]), '/x/out', {});
    expect(env).toMatchObject({ RACE_LOCAL_WORKER: '1', BASE_URL: appUrl(5173), RR_API: apiBase(8787), RR_OUT: '/x/out' });
    expect(defaultOutDir(new Date('2026-12-15T07:30:00Z'))).toMatch(/tmp[\\/]rr-shots[\\/]2026-12-15T07-30-00$/);
  });
});

describe('#1461 Worker dependencies', () => {
  it('installs them when wrangler is missing, and not when it is there', () => {
    const seen: string[] = [];
    expect(workerDepsMissing('/w', (p) => (seen.push(p.replace(/\\/g, '/')), false))).toBe(true);
    expect(seen).toEqual(['/w/node_modules/wrangler/package.json']);
    expect(workerDepsMissing('/w', () => true)).toBe(false);
  });
});

describe('#1764 Phase 2 Worker checkout', () => {
  it('is a sibling clone of virtualrow-api unless VIRTUALROW_API_DIR names one', () => {
    expect(workerDir({}, '/code/virtualrow').replace(/\\/g, '/')).toMatch(/\/code\/virtualrow-api$/);
    expect(workerDir({ VIRTUALROW_API_DIR: '/elsewhere/api' }, '/code/virtualrow').replace(/\\/g, '/')).toMatch(/\/elsewhere\/api$/);
  });

  it('is recognised by its wrangler.toml', () => {
    const seen: string[] = [];
    expect(isWorkerCheckout('/w', (p) => (seen.push(p.replace(/\\/g, '/')), true))).toBe(true);
    expect(seen).toEqual(['/w/wrangler.toml']);
    expect(isWorkerCheckout('/w', () => false)).toBe(false);
  });
});

describe('race bots', () => {
  it('sign in with the token the local Worker accepts', () => {
    expect(localTestToken('bot1', 'Ada Lovelace')).toBe('local-test.bot1.Ada%20Lovelace');
    expect(BOTS.map((b) => b.name)).toEqual(['Ada', 'Bea', 'Cal', 'Dee', 'Eli']);
  });

  it('never row backwards, and stop 20 m past the line (the room rejects backwards readings)', () => {
    fc.assert(
      fc.property(fc.constantFrom(...BOTS), fc.array(fc.double({ min: 0, max: 400, noNaN: true }), { minLength: 1, maxLength: 40 }), fc.integer({ min: 100, max: 5000 }), (bot, times, distanceM) => {
        let rowed = 0;
        for (const t of [...times].sort((a, b) => a - b)) {
          const r = botReading(bot, t, rowed, distanceM);
          expect(r.metres).toBeGreaterThanOrEqual(rowed);
          expect(r.metres).toBeLessThanOrEqual(distanceM + 20);
          expect(r.strokePhase).toBeGreaterThanOrEqual(0);
          expect(r.strokePhase).toBeLessThan(1);
          rowed = r.metres;
        }
      }),
    );
  });

  it('say ready again only while the room has them not ready and the start has not begun', () => {
    const crews = [{ name: 'Ada', ready: false }];
    expect(needsReadyAgain({ crews }, 'Ada')).toBe(true);
    expect(needsReadyAgain({ crews: [{ name: 'Ada', ready: true }] }, 'Ada')).toBe(false);
    expect(needsReadyAgain({ crews, attentionAtMs: 1 }, 'Ada')).toBe(false);
    expect(needsReadyAgain({ crews, goAtMs: 1 }, 'Ada')).toBe(false);
    expect(needsReadyAgain({ crews }, 'Bea')).toBe(false);
  });

  it('parse their flags, capped at the five opponents', () => {
    expect(parseBotArgs(['--race', 'r9', '--bots', '9'])).toEqual({ race: 'r9', bots: 5, api: 'http://127.0.0.1:8787' });
    expect(parseBotArgs(['--race', 'r9', '--bots', '2', '--api', 'http://localhost:9000'])).toMatchObject({ bots: 2, api: 'http://localhost:9000' });
  });
});
