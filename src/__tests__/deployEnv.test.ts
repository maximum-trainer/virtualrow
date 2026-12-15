import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
// @ts-expect-error -- plain .mjs build script, no type declarations
import { findDebugMarkers } from '../../scripts/check-prod-bundle.mjs';

type DeployEnvModule = typeof import('../lib/deployEnv');

const loadWith = async (value: string | undefined): Promise<DeployEnvModule> => {
  vi.resetModules();
  vi.stubEnv('VITE_DEPLOY_ENV', value as string);
  return import('../lib/deployEnv');
};

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
  delete (window as { __PLAYWRIGHT_TESTING?: boolean }).__PLAYWRIGHT_TESTING;
  window.history.replaceState(null, '', '/');
});

describe('#1047 deploy environment', () => {
  it('parses the three environments, defaulting to local', async () => {
    const { parseDeployEnv } = await loadWith(undefined);
    expect(parseDeployEnv('production')).toBe('production');
    expect(parseDeployEnv('dev')).toBe('dev');
    expect(parseDeployEnv(undefined)).toBe('local');
    expect(parseDeployEnv('staging')).toBe('local');
  });

  it.each([undefined, 'dev'])('keeps debug tools and test seams when VITE_DEPLOY_ENV=%s', async (value) => {
    const env = await loadWith(value);
    expect(env.DEBUG_TOOLS).toBe(true);
    expect(env.testSeamsEnabled({})).toBe(false);
    expect(env.testSeamsEnabled({ __PLAYWRIGHT_TESTING: true })).toBe(true);
    (window as { __PLAYWRIGHT_TESTING?: boolean }).__PLAYWRIGHT_TESTING = true;
    expect(env.testSeamsEnabled()).toBe(true);
  });

  it('drops debug tools and makes test seams inert in production', async () => {
    const env = await loadWith('production');
    expect(env.DEPLOY_ENV).toBe('production');
    expect(env.DEBUG_TOOLS).toBe(false);
    (window as { __PLAYWRIGHT_TESTING?: boolean }).__PLAYWRIGHT_TESTING = true;
    expect(env.testSeamsEnabled()).toBe(false);
    expect(env.testSeamsEnabled({ __PLAYWRIGHT_TESTING: true })).toBe(false);
  });

  it('ignores ?review=1 in production and honours it elsewhere', async () => {
    window.history.replaceState(null, '', '/?review=1');
    await loadWith('production');
    const prod = await import('../lib/renderer/engine/device');
    expect(prod.softwareAttachRequested(window)).toBe(false);

    await loadWith(undefined);
    const local = await import('../lib/renderer/engine/device');
    expect(local.softwareAttachRequested(window)).toBe(true);
  });

  it('answers 404 for /smoke/* in production only', async () => {
    await loadWith('production');
    const prod = await import('../routes/(app)/smoke/+layout');
    expect(prod.prerender).toBe(false);
    expect(() => prod.load()).toThrow(expect.objectContaining({ status: 404 }));

    await loadWith('dev');
    const dev = await import('../routes/(app)/smoke/+layout');
    expect(dev.prerender).toBe(true);
    expect(() => dev.load()).not.toThrow();
  });
});

describe('#1047 production bundle check', () => {
  it('flags debug markers in scripts and pages, and any smoke route', () => {
    const hits = findDebugMarkers([
      { path: '_app/immutable/chunks/a.js', text: 'x="Toggle Debug Mode"' },
      { path: 'index.html', text: 'window.__PLAYWRIGHT_TESTING' },
      { path: 'smoke/engine.html', text: '' },
      { path: '_app/immutable/assets/0.css', text: '.btn-debug-toggle{}' },
      { path: '_app/immutable/chunks/b.js', text: 'clean' },
    ]);
    expect(hits).toEqual([
      { path: '_app/immutable/chunks/a.js', marker: 'Toggle Debug Mode' },
      { path: 'index.html', marker: '__PLAYWRIGHT_TESTING' },
      { path: 'smoke/engine.html', marker: 'smoke route' },
    ]);
  });

  it('flags the local race simulator (#1414 RR-17 FR4)', () => {
    expect(findDebugMarkers([{ path: '_app/immutable/chunks/c.js', text: 'const y="local:you"' }])).toEqual([
      { path: '_app/immutable/chunks/c.js', marker: 'local:you' },
    ]);
  });

  it('flags the local presence room and its seam (#1424 RR-26 FR6)', () => {
    const text = 'new BroadcastChannel("virtualrow-presence-local");w.__TEST_LOCAL_PRESENCE';
    expect(findDebugMarkers([{ path: 'd.js', text }]).map((h: { marker: string }) => h.marker)).toEqual([
      '__TEST_LOCAL_PRESENCE',
      'virtualrow-presence-local',
    ]);
  });

  it('passes a clean bundle', () => {
    expect(findDebugMarkers([{ path: 'index.html', text: '<div id="app"></div>' }])).toEqual([]);
  });
});

describe('#1047 test-seam reads go through testSeamsEnabled()', () => {
  const sourceFiles = (dir: string, out: string[] = []): string[] => {
    for (const name of readdirSync(dir)) {
      const full = join(dir, name);
      if (statSync(full).isDirectory()) {
        if (name !== '__tests__') sourceFiles(full, out);
      } else if (/\.(ts|svelte)$/.test(name) && !/\.test\.ts$/.test(name)) {
        out.push(full);
      }
    }
    return out;
  };

  it('has no direct window.__PLAYWRIGHT_TESTING read outside src/lib/deployEnv.ts', () => {
    const offenders = sourceFiles('src')
      .filter((file) => !file.endsWith(join('lib', 'deployEnv.ts')))
      .flatMap((file) =>
        readFileSync(file, 'utf8')
          .split('\n')
          .map((line, i) => ({ line, at: `${file}:${i + 1}` }))
          .filter(({ line }) => /\.__PLAYWRIGHT_TESTING\b(?!\?:)/.test(line) || /\[\s*['"]__PLAYWRIGHT_TESTING['"]\s*\]/.test(line))
          .map(({ at }) => at),
      );
    expect(offenders).toEqual([]);
  });
});
