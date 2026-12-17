// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

/**
 * #1363 — the repository holds only what the build, verification, docs or the
 * website need. Local and generated cruft is gitignored, and this pins the
 * clean tree: it fails the moment cruft is committed again, or a retired
 * directory comes back.
 */
const ROOT = resolve(__dirname, '../..');

const git = (...args: string[]): string[] =>
  execFileSync('git', args, { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
    .split('\0')
    .filter((p) => p.length > 0);

/** A tracked path matching any of these is cruft. */
const CRUFT_PATTERNS: readonly RegExp[] = [
  /(^|\/)__pycache__\//,
  /\.py[cod]$/,
  /(^|\/)\.DS_Store$/,
  /(^|\/)Thumbs\.db$/,
  /(^|\/)desktop\.ini$/,
  /\.(orig|rej)$/,
  /\.zip$/,
  /\.patch$/,
  // Installed dependencies, a directory or a symlink to one (#1461: a symlink
  // committed under workers/api broke `npm ci` there on Windows).
  /(^|\/)node_modules(\/|$)/,
  // Generator previews: re-created on every scenery run (#1363 D1-a).
  /^assets-src\/scenery\/renders\//,
  // Retired with the pre-#542 scene: its skills, the unbuilt physics crate and
  // the procedural boat models nothing loads.
  /^\.github\/skills\//,
  /^crates\//,
  /^public\/models\//,
];

function cruftIn(paths: readonly string[]): string[] {
  return paths.filter((p) => CRUFT_PATTERNS.some((re) => re.test(p)));
}

describe('#1363 repository hygiene', () => {
  const tracked = git('ls-files', '-z');

  it('the cruft patterns catch what they are meant to', () => {
    expect(
      cruftIn([
        'scripts/__pycache__/crew_body.cpython-313.pyc',
        'tools/helper.pyc',
        'docs/.DS_Store',
        'src/foo.ts.orig',
        '.github/skills/old-skill/SKILL.md',
        'bundle.zip',
        'fix.patch',
        'assets-src/scenery/renders/a01.png',
        'crates/x/Cargo.toml',
        'public/models/scull.glb',
        'workers/api/node_modules',
        'node_modules/vite/package.json',
      ]),
    ).toHaveLength(12);
    expect(
      cruftIn([
        'src/lib/renderer/engine/rideScene.ts',
        'assets-src/scenery/tier-e/e01-london-plane.step',
        'assets-src/scenery/lod1/r-142.glb',
        'docs/evolution/2025-11-rower.png',
        'scripts/scenery_kit/core.py',
        '.claude/skills/skill-exchange/SKILL.md',
      ]),
    ).toEqual([]);
  });

  it('no tracked file is cruft', () => {
    expect(tracked.length).toBeGreaterThan(0);
    expect(cruftIn(tracked)).toEqual([]);
  });

  it('no tracked file is one .gitignore says to ignore', () => {
    expect(git('ls-files', '-z', '--cached', '--ignored', '--exclude-standard')).toEqual([]);
  });

  it('.gitignore keeps the hygiene rules', () => {
    const rules = readFileSync(resolve(ROOT, '.gitignore'), 'utf8').split('\n').map((l) => l.trim());
    for (const rule of ['__pycache__/', '*.py[cod]', 'assets-src/scenery/renders/', '*.zip', '*.orig', '*.rej']) {
      expect(rules).toContain(rule);
    }
  });

  it('no workflow names a retired branch or a deleted path', () => {
    const workflows = tracked.filter((p) => /^\.github\/workflows\/.+\.ya?ml$/.test(p));
    expect(workflows.length).toBeGreaterThan(0);
    const stale = [['next', 'svelte-webgpu'].join('/'), ['prompts', 'rower-generation'].join('/')];
    const hits = workflows.flatMap((w) => {
      const text = readFileSync(resolve(ROOT, w), 'utf8');
      return stale.filter((s) => text.includes(s)).map((s) => `${w}: ${s}`);
    });
    expect(hits).toEqual([]);
  });

  it('the website history page keeps every image its milestones name', () => {
    const milestones = readFileSync(resolve(ROOT, 'docs/evolution/milestones.json'), 'utf8');
    const images = [...milestones.matchAll(/"([^"]+\.png)"/g)].map((m) => m[1]);
    expect(images.length).toBeGreaterThan(0);
    const trackedSet = new Set(tracked);
    for (const image of images) expect(trackedSet.has(`docs/evolution/${image}`)).toBe(true);
  });
});
