import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import fc from 'fast-check';
import { CROWN_LUMINANCE, crownColour } from '../lib/scenery/vegetationPalette';
// @ts-expect-error — a build script, plain ESM with no types.
import { CONE_RATIO, CROWN_LUMINANCE as BAKE_CROWN_LUMINANCE, STRIP_FAR_BIN_MM, cone, farGeometry, fitCrown, icosahedron, meanColour, stripCrowns, wantsFarRung } from '../../scripts/build-scenery-far.mjs';

/**
 * #1184 FR1 — every kit tree has a far rung beside it: a crown of at most 24
 * triangles plus a trunk, baked from the GLB, coloured so the tree's mean
 * colour holds within ΔE 3 across the switch.
 */

const ROOT = path.resolve(__dirname, '../..');
const TIER_E = path.join(ROOT, 'public/assets/scenery/tier-e');

interface Gltf {
  materials?: { name?: string; extras?: { leaf?: unknown }; pbrMetallicRoughness?: { baseColorFactor?: number[] } }[];
  meshes?: { primitives: { attributes: Record<string, number>; material?: number; indices?: number }[] }[];
  accessors?: { count: number }[];
}
const readJson = (file: string): Gltf => {
  const b = fs.readFileSync(file);
  return JSON.parse(b.subarray(20, 20 + b.readUInt32LE(12)).toString('utf8')) as Gltf;
};
type Rgb = [number, number, number];
const toLab = ([r, g, b]: Rgb): Rgb => {
  const X = r * 0.4124564 + g * 0.3575761 + b * 0.1804375;
  const Y = r * 0.2126729 + g * 0.7151522 + b * 0.072175;
  const Z = r * 0.0193339 + g * 0.119192 + b * 0.9503041;
  const f = (t: number) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  return [116 * f(Y) - 16, 500 * (f(X / 0.95047) - f(Y)), 200 * (f(Y) - f(Z / 1.08883))];
};
const dE = (a: Rgb, b: Rgb): number => {
  const [x, y] = [toLab(a), toLab(b)];
  return Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]);
};
/** Leaf colours of a GLB, weighted by vertex count. */
const leafColours = (doc: Gltf): [Rgb, number][] =>
  (doc.meshes ?? []).flatMap((m) =>
    m.primitives.flatMap((p) => {
      const mat = doc.materials?.[p.material ?? -1];
      if (mat?.extras?.leaf !== true) return [];
      const f = mat.pbrMetallicRoughness?.baseColorFactor ?? [1, 1, 1];
      return [[[f[0] ?? 1, f[1] ?? 1, f[2] ?? 1] as Rgb, doc.accessors?.[p.attributes['POSITION'] ?? -1]?.count ?? 0] as [Rgb, number]];
    }),
  );
const triangles = (doc: Gltf): number =>
  (doc.meshes ?? []).reduce((t, m) => t + m.primitives.reduce((u, p) => u + Math.floor((doc.accessors?.[p.indices ?? -1]?.count ?? 0) / 3), 0), 0);

const mainTrees = fs
  .readdirSync(TIER_E)
  .filter((f) => /^e\d\d-[a-z0-9-]+\.glb$/.test(f))
  .map((f) => f.replace(/\.glb$/, ''))
  .filter((id) => (wantsFarRung as (id: string) => boolean)(id));

describe('far tree rung (#1184 FR1)', () => {
  it('sits beside every kit tree that has leaves', () => {
    expect(mainTrees.length).toBeGreaterThan(20);
    const missing = mainTrees.filter((id) => !fs.existsSync(path.join(TIER_E, `${id}.far.glb`)) && leafColours(readJson(path.join(TIER_E, `${id}.glb`))).length > 0);
    expect(missing).toEqual([]);
  });

  it('ships raw and small: meshopt would make a 26-triangle rung bigger (#870)', () => {
    const files = fs.readdirSync(TIER_E).filter((f) => f.endsWith('.far.glb'));
    const heavy = files.filter((f) => fs.statSync(path.join(TIER_E, f)).size > 3 * 1024);
    expect(files.length).toBeGreaterThan(20);
    expect(heavy).toEqual([]);
  });

  it('is a crown of at most 24 triangles plus a trunk', () => {
    for (const id of mainTrees) {
      const file = path.join(TIER_E, `${id}.far.glb`);
      if (!fs.existsSync(file)) continue;
      const doc = readJson(file);
      expect(triangles(doc), id).toBeLessThanOrEqual(32);
      const crown = doc.meshes?.[0]?.primitives.find((p) => doc.materials?.[p.material ?? -1]?.extras?.leaf === true);
      expect(crown, id).toBeDefined();
      expect(Math.floor((doc.accessors?.[crown!.indices ?? -1]?.count ?? 0) / 3), id).toBeLessThanOrEqual(24);
    }
  });

  it('keeps the tree\'s mean crown colour within ΔE 3 across the switch (AC "Trees to the horizon")', () => {
    const drift: string[] = [];
    for (const id of mainTrees) {
      const file = path.join(TIER_E, `${id}.far.glb`);
      if (!fs.existsSync(file)) continue;
      const near = leafColours(readJson(path.join(TIER_E, `${id}.glb`)));
      const far = leafColours(readJson(file));
      const w = near.reduce((s, [, n]) => s + n, 0);
      const nearMean = near
        .reduce<Rgb>((s, [c, n]) => { const d = crownColour(c); return [s[0] + d[0] * n, s[1] + d[1] * n, s[2] + d[2] * n]; }, [0, 0, 0])
        .map((v) => v / w) as Rgb;
      const farShown = crownColour(far[0]![0]);
      const d = dE(nearMean, farShown);
      if (d > 3) drift.push(`${id} ΔE ${d.toFixed(2)}`);
    }
    expect(drift).toEqual([]);
  });

  it('picks a cone only for a crown that tapers upward', () => {
    const column = Array.from({ length: 30 }, (_, i) => [Math.cos(i), (i % 10), Math.sin(i)]);
    expect((fitCrown as (p: number[][]) => { shape: string })(column).shape).toBe('ellipsoid');
    const spruce = Array.from({ length: 60 }, (_, i) => { const y = i % 10; const r = 10 - y; return [r * Math.cos(i), y, r * Math.sin(i)]; });
    expect((fitCrown as (p: number[][]) => { shape: string; taper: number })(spruce).shape).toBe('cone');
    expect(CONE_RATIO).toBeGreaterThan(1);
  });

  it('fits the crown inside the leaf bounds and the trunk from the ground into the crown', () => {
    fc.assert(
      fc.property(
        fc.array(fc.tuple(fc.double({ min: -5, max: 5, noNaN: true }), fc.double({ min: 3, max: 12, noNaN: true }), fc.double({ min: -5, max: 5, noNaN: true })), { minLength: 4, maxLength: 80 }),
        (pts) => {
          const crown = (fitCrown as (p: number[][]) => { centre: number[]; half: number[]; shape: string })(pts);
          const geo = (farGeometry as (c: unknown, g: number) => { crown: { positions: number[]; indices: number[] }; trunk: { positions: number[]; indices: number[] } })(crown, 0);
          for (let i = 0; i < geo.crown.positions.length; i += 3) {
            for (let k = 0; k < 3; k += 1) {
              expect(Math.abs(geo.crown.positions[i + k]! - crown.centre[k]!)).toBeLessThanOrEqual(crown.half[k]! + 1e-9);
            }
          }
          expect(Math.min(...geo.trunk.positions.filter((_, i) => i % 3 === 1))).toBe(0);
          expect(geo.crown.indices.length / 3).toBeLessThanOrEqual(24);
          expect(geo.trunk.indices.length / 3).toBe(6);
        },
      ),
    );
  });

  it('uses closed unit shapes: icosahedron 20 triangles, cone 10 + 10', () => {
    expect((icosahedron as () => { faces: unknown[] })().faces).toHaveLength(20);
    expect((cone as (n: number) => { faces: unknown[] })(10).faces).toHaveLength(20);
  });

  it('weights the crown colour by vertex count', () => {
    expect((meanColour as (p: [string, number][]) => number[])([['0,0,0', 1], ['1,1,1', 3]])).toEqual([0.75, 0.75, 0.75]);
    expect((meanColour as (p: [string, number][]) => null)([])).toBeNull();
    // With `crown`, colours are averaged as the engine shows them.
    expect(BAKE_CROWN_LUMINANCE).toBe(CROWN_LUMINANCE);
    const shown = (meanColour as (p: [string, number][], crown: boolean) => Rgb)([['0.1,0.4,0.1', 1], ['0.05,0.2,0.05', 1]], true);
    expect(crownColour(shown).map((v) => +v.toFixed(6))).toEqual(crownColour([0.1, 0.4, 0.1]).map((v) => +v.toFixed(6)));
  });
});

// `treeline-far` — a 100 m treeline strip's LOD1 is ~10 k triangles, drawn to
// 1.2 km. Its far rung is a row of crowns, one per bin along the strip.
describe('stripCrowns', () => {
  const strip = (lengthMm: number, n: number): number[][] =>
    Array.from({ length: n }, (_, i) => [((i * 7919) % n) / n * lengthMm - lengthMm / 2, (i % 13) * 800, ((i * 31) % 17) * 300 - 2400]);

  it('fits one crown to each bin along the strip, in order, spanning it', () => {
    const crowns = stripCrowns(strip(100_000, 5000));
    expect(crowns.length).toBe(Math.ceil(100_000 / STRIP_FAR_BIN_MM));
    for (let i = 1; i < crowns.length; i += 1) expect(crowns[i]!.centre[0]).toBeGreaterThan(crowns[i - 1]!.centre[0]);
    expect(crowns[0]!.centre[0] - crowns[0]!.half[0]).toBeCloseTo(-50_000, -2);
    const last = crowns[crowns.length - 1]!;
    expect(last.centre[0] + last.half[0]).toBeGreaterThan(49_000);
    for (const c of crowns) {
      expect(c.half[0]).toBeLessThanOrEqual(STRIP_FAR_BIN_MM / 2 + 1);
      expect(c.shape).toBe('ellipsoid');
    }
  });

  it('leaves out a bin with too few points to make a crown', () => {
    const sparse = [...strip(16_000, 400), [40_000, 1000, 0], [40_100, 1200, 0]];
    expect(stripCrowns(sparse).every((c: { centre: number[] }) => c.centre[0]! < 20_000)).toBe(true);
  });
});
