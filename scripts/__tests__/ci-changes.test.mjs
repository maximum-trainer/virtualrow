import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import { browserOses, needsBrowserJobs, isBrowserNeutral } from '../ci-changes.mjs';

// #1764 FR0.5: the browser jobs (e2e shards, mobile parity, scaffold smoke)
// skip a push whose every changed file cannot reach the built app. The unit
// suite always runs, because unit tests read docs and the Worker's code.

describe('isBrowserNeutral (#1764 FR0.5)', () => {
  it.each([
    'docs/graphics-roadmap.md',
    'docs/screenshot-race-start.png',
    'README.md',
    'agents.md',
    'workers/api/src/worker.ts',
    'db/migrations/0024_x.sql',
    '.claude/skills/x/SKILL.md',
  ])('%s cannot reach the built app', (path) => {
    expect(isBrowserNeutral(path)).toBe(true);
  });

  it.each([
    // The marketing pages are built into the app from these two files.
    'docs/site/content.json',
    'docs/evolution/milestones.json',
    'docs/site/img/hero.webp',
    'src/lib/ui/Hud.svelte',
    'public/assets/scenery/manifest.json',
    'playwright/tests/row.spec.ts',
    'package.json',
    'package-lock.json',
    'vite.config.ts',
    '.github/workflows/next-branch-ci.yml',
    'scripts/e2e-shards.mjs',
    'src/lib/ui/README.md',
  ])('%s can reach the built app', (path) => {
    expect(isBrowserNeutral(path)).toBe(false);
  });
});

describe('needsBrowserJobs (#1764 FR0.5)', () => {
  it('runs them when nothing is known about the change (no diff, first push)', () => {
    expect(needsBrowserJobs([])).toBe(true);
  });

  it('skips them for a docs-and-Worker-only change', () => {
    expect(needsBrowserJobs(['docs/races.md', 'workers/api/src/race/raceRoom.ts'])).toBe(false);
  });

  it('runs them when any one file can reach the app', () => {
    expect(needsBrowserJobs(['docs/races.md', 'src/lib/domain/race.ts'])).toBe(true);
  });

  it('is true exactly when some changed file is not browser-neutral (property)', () => {
    const path = fc.constantFrom(
      'docs/a.md', 'workers/api/src/a.ts', 'db/migrations/1.sql', 'README.md',
      'src/a.ts', 'docs/site/content.json', 'package.json', '.github/workflows/a.yml',
    );
    fc.assert(
      fc.property(fc.array(path, { minLength: 1, maxLength: 8 }), (paths) => {
        expect(needsBrowserJobs(paths)).toBe(paths.some((p) => !isBrowserNeutral(p)));
      }),
    );
  });
});

describe('browserOses (#1764 D5-a)', () => {
  it('runs a pull request on Linux only', () => {
    expect(browserOses('pull_request')).toEqual(['ubuntu-24.04']);
  });

  it.each(['push', 'workflow_dispatch', undefined])('runs %s on Linux, Windows and macOS', (event) => {
    expect(browserOses(event)).toEqual(['ubuntu-24.04', 'windows-latest', 'macos-latest']);
  });

  it('always includes Linux, whatever the event', () => {
    fc.assert(fc.property(fc.option(fc.string(), { nil: undefined }), (event) => browserOses(event).includes('ubuntu-24.04')), { seed: 1764 });
  });
});
