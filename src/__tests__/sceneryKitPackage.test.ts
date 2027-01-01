// @vitest-environment node
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

/**
 * #1141 FR2 — `scripts/build_scenery.py` was one 4,000-line file. The recipes
 * now live in the `scripts/scenery_kit` package, one module per kit tier, and
 * `build_scenery.py` is only the command line (its flags and output are
 * unchanged; the byte-for-byte comparison is `scripts/compare_scenery_builds.py`).
 *
 * This pins the shape: a thin CLI, a module per tier, and every model id in
 * the registry built by the module of its own tier.
 */
const SCRIPTS = path.join(process.cwd(), 'scripts');
const KIT = path.join(SCRIPTS, 'scenery_kit');

const TIER_MODULE: Readonly<Record<string, string>> = {
  a: 'tier_a',
  b: 'tier_b',
  c: 'tier_c',
  d: 'tier_d',
  e: 'tier_e',
  f: 'tier_f',
  g: 'tier_g',
  l: 'tier_l',
  // Hand-measured venue landmarks (the rest of tier-r is generated, #449).
  r: 'tier_r',
  // The street kit: parked cars, signs, terraces and their planting.
  s: 'tier_s',
  // #1146 — wildlife and the bank-side figure parts.
  w: 'tier_w',
};
// #1323 — the bridge approach ramps (c20–c26) are tier C, in a module of their own.
const moduleForId = (id: string): string => {
  if (id.startsWith('d-osm-')) return 'tier_d_osm';
  if (/^c2\d-ramp-/.test(id)) return 'tier_c_ramps';
  return TIER_MODULE[id.charAt(0)] ?? `unknown tier for ${id}`;
};

describe('#1141 FR2: the scenery kit is a package by tier', () => {
  it('build_scenery.py is a thin command line over the package', () => {
    const cli = fs.readFileSync(path.join(SCRIPTS, 'build_scenery.py'), 'utf8');
    expect(cli.split('\n').length).toBeLessThan(60);
    expect(cli).toMatch(/from scenery_kit\.registry import LOD1_MODELS, MODELS/);
    expect(cli).not.toMatch(/^def /m);
  });

  it('has one module per kit tier, plus config, palette, core and registry', () => {
    const modules = fs.readdirSync(KIT).filter((f) => f.endsWith('.py')).map((f) => f.replace(/\.py$/, ''));
    for (const m of [...Object.values(TIER_MODULE), 'tier_d_osm', 'config', 'palette', 'core', 'registry']) {
      expect(modules, m).toContain(m);
    }
  });

  it('every registered model is built by the module of its own tier', () => {
    const registry = fs.readFileSync(path.join(KIT, 'registry.py'), 'utf8');
    const builderModule = new Map<string, string>();
    for (const [, mod, names] of registry.matchAll(/from \.(\w+) import \(([^)]*)\)/g)) {
      for (const name of (names ?? '').split(/[\s,]+/).filter((n) => n && !n.startsWith('#'))) {
        builderModule.set(name, mod ?? '');
      }
    }
    const entries = [...registry.matchAll(/"([a-z0-9][a-z0-9-]+)"\s*:\s*(\w+)/g)];
    expect(entries.length).toBeGreaterThan(150);
    const misplaced = entries
      .map(([, id, fn]) => ({ id: id ?? '', fn: fn ?? '', mod: builderModule.get(fn ?? '') }))
      .filter(({ id, mod }) => mod !== moduleForId(id));
    expect(misplaced).toEqual([]);
  });
});
