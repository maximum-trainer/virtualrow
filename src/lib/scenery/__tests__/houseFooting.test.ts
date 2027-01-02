import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { cellHash } from '../seededRandom';
import { boxDistance, patchBox, type Point } from '../groundPatches';
import { FOOTING_MAX_M, FOOTING_MIN_M, footingFor, footingRegionFor, footingStrips, footingWidth, planting, PLANTING_IDS } from '../ground/houseFooting';
import { shrubsOf, standingGround, terraceBox, terraceOf } from '../ground/houseTerraces';
import { propModel } from '../routeGround';
import { STREET_REGIONS } from '../streetStyles';
import type { GroundHouse, GroundProp, Roll } from '../ground/types';

const roll: Roll = (x, z, salt) => cellHash(Math.round(x * 2), Math.round(z * 2), salt);
const metres = (min: number, max: number) => fc.double({ min, max, noNaN: true });
const home = fc.record({ x: metres(-500, 500), z: metres(-500, 500), yaw: metres(-3, 3), halfAlong: metres(3, 12), halfAcross: metres(3, 8), use: fc.constant('home' as const) });
const inland: Point = [0, 1];
const gravel = footingFor('central-europe');
const paved = footingFor('mediterranean');

/** Many homes in a row along a bank, each its own size and turn. */
const street = (n: number): GroundHouse[] =>
  Array.from({ length: n }, (_, k) => ({ x: k * 31.7, z: 40 + (k % 5) * 3.3, yaw: ((k * 0.37) % 0.6) - 0.3, halfAlong: 4 + (k % 7), halfAcross: 3.5 + (k % 4) * 0.8, use: 'home' }));

describe('house-footing: the strip at the wall', () => {
  it('is gravel in central and northern Europe and paved where the Mediterranean paves', () => {
    expect(footingFor('central-europe').kind).toBe('gravel');
    expect(footingFor('nordic').kind).toBe('gravel');
    expect(footingFor('britain').kind).toBe('gravel');
    expect(paved).toMatchObject({ kind: 'path', surface: 'slabs' });
    for (const region of STREET_REGIONS) expect(['gravel', 'path']).toContain(footingFor(region).kind);
  });

  it('is paved all over Italy, where the streets are central Europe’s too', () => {
    expect(footingFor(footingRegionFor('central-europe', 'it')).kind).toBe('path');
    expect(footingRegionFor('central-europe', 'ce')).toBe('central-europe');
    expect(footingRegionFor('north-east-america', null)).toBe('north-east-america');
  });

  it('runs along every wall, a strip 0.5 to 0.9 m wide outside it, and never a paved square', () => {
    fc.assert(fc.property(home, metres(2, 80), (h: GroundHouse, room) => {
      const w = footingWidth(h, room, roll);
      expect(w).toBeGreaterThanOrEqual(FOOTING_MIN_M - 1e-9);
      expect(w).toBeLessThanOrEqual(FOOTING_MAX_M + 1e-9);
      const strips = footingStrips(h, gravel, room, roll);
      expect(strips).toHaveLength(4);
      for (const s of strips) {
        expect(s.kind).toBe('gravel');
        expect(2 * s.half).toBeCloseTo(w, 6);
        const box = patchBox(s);
        // Its middle lies half its width outside the wall.
        expect(boxDistance(h, box.x, box.z)).toBeCloseTo(w / 2, 4);
      }
    }));
  });

  it('is paved in the region’s terrace stone where it is not gravel', () => {
    const strips = footingStrips(street(1)[0]!, paved, 30, roll);
    expect(strips.every((s) => s.kind === 'path' && s.surface === 'slabs')).toBe(true);
  });

  it('takes the place of the wide ring and the bed round a home, and leaves every other building as it was', () => {
    fc.assert(fc.property(home, metres(2, 80), (h: GroundHouse, room) => {
      const laid = standingGround(h, inland, room, roll, gravel);
      expect(laid.filter((p) => p.kind === 'bed')).toHaveLength(0);
      const walls = laid.filter((p) => Math.abs(boxDistance(h, patchBox(p).x, patchBox(p).z) - footingWidth(h, room, roll) / 2) < 1e-4);
      expect(walls.length).toBeGreaterThanOrEqual(4);
    }));
    const block: GroundHouse = { ...street(1)[0]!, use: 'block' };
    expect(standingGround(block, inland, 30, roll, gravel)).toEqual(standingGround(block, inland, 30, roll));
    const h = street(1)[0]!;
    expect(standingGround(h, inland, 30, roll).some((p) => p.kind === 'bed')).toBe(true);
  });
});

describe('house-footing: what grows at the walls', () => {
  const plantedAll = (homes: readonly GroundHouse[]) =>
    homes.map((h) => ({ h, ...planting(h, inland, 40, [], roll, gravel, terraceBox(h, inland, 40, roll)) }));

  it('stands beyond the strip, out of the terrace and clear of the doors', () => {
    fc.assert(fc.property(home, metres(3, 80), metres(-1, 1), (h: GroundHouse, room, slide) => {
      const terrace = terraceBox(h, inland, room, roll);
      const door: Point = [h.x + slide * h.halfAlong, h.z - h.halfAcross];
      const { props, beds } = planting(h, inland, room, [door], roll, gravel, terrace);
      const w = footingWidth(h, room, roll);
      for (const p of props) {
        expect(boxDistance(h, p.x, p.z)).toBeGreaterThan(w);
        if (terrace) expect(boxDistance(terrace, p.x, p.z)).toBeGreaterThan(0.5);
        expect(Math.hypot(p.x - door[0], p.z - door[1])).toBeGreaterThan(1.8);
      }
      for (const b of beds) expect(b.kind).toBe('bed');
    }));
  });

  it('plants nothing against the wall that looks away from the water', () => {
    for (const { h, props } of plantedAll(street(60))) {
      const [c, s] = [Math.cos(h.yaw), Math.sin(h.yaw)];
      for (const p of props.filter((q) => q.what !== 'column')) {
        const [dx, dz] = [p.x - h.x, p.z - h.z];
        const [u, v] = [dx * c + dz * s, -dx * s + dz * c];
        const n: Point = Math.abs(u) - h.halfAlong > Math.abs(v) - h.halfAcross ? [Math.sign(u) * c, Math.sign(u) * s] : [-Math.sign(v) * s, Math.sign(v) * c];
        expect(n[0] * inland[0] + n[1] * inland[1]).toBeLessThanOrEqual(0.35 + 1e-9);
      }
    }
  });

  it('is not the same row of shrubs at every house: walls bare, hedged or planted with a few plants of different kinds and sizes', () => {
    const all = plantedAll(street(200));
    const props = all.flatMap((a) => a.props);
    const whats = new Set(props.map((p) => p.what));
    expect(whats.has('hedge')).toBe(true);
    expect(whats.has('mound')).toBe(true);
    expect(whats.has('clump')).toBe(true);
    expect(whats.has('column')).toBe(true);
    expect(new Set(props.map((p) => (p.size ?? 1).toFixed(2))).size).toBeGreaterThan(20);
    // Some homes have nothing at all against a wall the river sees; no two planted homes alike, mostly.
    const looks = all.map((a) => a.props.map((p) => `${p.what}:${(p.size ?? 1).toFixed(1)}`).sort().join(','));
    expect(looks.filter((l) => l === '').length).toBeGreaterThan(0);
    expect(new Set(looks).size).toBeGreaterThan(all.length * 0.6);
    // The gaps between plants differ: not a plant every 3 m.
    const gaps = new Set(all.flatMap((a) => a.props.slice(1).map((p, i) => Math.hypot(p.x - a.props[i]!.x, p.z - a.props[i]!.z).toFixed(1))));
    expect(gaps.size).toBeGreaterThan(20);
  });

  it('costs no more instances than the shrub border tiles did', () => {
    const homes = street(200);
    const before = homes.reduce((n, h) => n + shrubsOf(h, inland, 40, [], roll).length, 0);
    const after = plantedAll(homes).reduce((n, a) => n + a.props.length, 0);
    expect(after).toBeLessThanOrEqual(before);
  });

  it('lays a bed only under what is planted in one', () => {
    for (const { props, beds } of plantedAll(street(80))) {
      const bedded = props.filter((p) => p.what === 'mound' || p.what === 'clump' || p.what === 'shrubs');
      if (bedded.length === 0) expect(beds).toHaveLength(0);
      for (const b of beds) expect(bedded.some((p) => boxDistance(patchBox(b), p.x, p.z) < 0.6)).toBe(true);
    }
  });

  it('plants a terrace’s edge the same varied way, with a gap for its steps', () => {
    const edges = street(120).flatMap((h) => {
      const t = terraceOf(h, inland, 40, roll, gravel);
      return t.filter((p) => p.what !== 'terrace' && p.what !== 'parasol');
    });
    expect(edges.some((p) => p.what === 'shrubs' && p.stretch === undefined)).toBe(false);
    expect(new Set(edges.map((p) => p.what)).size).toBeGreaterThan(1);
  });

  it('draws every plant from a kit model (GLB-first)', () => {
    const manifest = JSON.parse(readFileSync(join(process.cwd(), 'public/assets/scenery/manifest.json'), 'utf8')) as { models: Record<string, unknown> };
    for (const id of PLANTING_IDS) expect(manifest.models[id], id).toBeDefined();
    const props = plantedAll(street(100)).flatMap((a) => a.props);
    for (const p of props) expect(PLANTING_IDS).toContain(propModel(p as GroundProp));
  });
});
