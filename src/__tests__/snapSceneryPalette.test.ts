import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
// @ts-expect-error — a build script, plain ESM with no types.
import { applyMaterialRules, deltaE76, planSnap, rgbLinearToLab } from '../../scripts/snap-scenery-palette.mjs';

/**
 * #1132 FR2/FR3 — Dan's hard 24-swatch cap (12-12): the snap step merges a
 * biome's colours down to at most N swatches, each an authored colour, and
 * running it again changes nothing.
 */

type Rgb = [number, number, number];
interface Row {
  colour: Rgb;
  count: number;
}
interface Plan {
  map: Map<string, Rgb>;
  swatches: Rgb[];
  maxShift: number;
}
const plan = planSnap as (rows: Row[], max?: number, de?: number) => Plan;
const key = (c: readonly number[]): string => c.map((v) => v.toFixed(6)).join(',');

const unit = fc.double({ min: 0, max: 1, noNaN: true });
const rowsArb = fc
  .uniqueArray(fc.tuple(unit, unit, unit), { minLength: 1, maxLength: 60, selector: (c) => key(c) })
  .chain((colours) =>
    fc.tuple(fc.constant(colours), fc.array(fc.integer({ min: 1, max: 40 }), { minLength: colours.length, maxLength: colours.length })),
  )
  .map(([colours, counts]) => colours.map((colour, i) => ({ colour: colour as Rgb, count: counts[i] ?? 1 })));

describe('snap-scenery-palette planSnap (#1132)', () => {
  it('never leaves more than the cap, and every swatch is an authored colour', () => {
    fc.assert(
      fc.property(rowsArb, fc.integer({ min: 1, max: 24 }), (rows, max) => {
        const p = plan(rows, max);
        expect(p.swatches.length).toBeLessThanOrEqual(max);
        const authored = new Set(rows.map((r) => key(r.colour)));
        for (const s of p.swatches) expect(authored.has(key(s))).toBe(true);
        for (const r of rows) expect(p.map.has(key(r.colour))).toBe(true);
      }),
    );
  });

  it('is idempotent: snapping the snapped colours moves nothing', () => {
    fc.assert(
      fc.property(rowsArb, fc.integer({ min: 1, max: 24 }), (rows, max) => {
        const first = plan(rows, max);
        const counts = new Map<string, Row>();
        for (const r of rows) {
          const to = first.map.get(key(r.colour)) as Rgb;
          const row = counts.get(key(to)) ?? { colour: to, count: 0 };
          row.count += r.count;
          counts.set(key(to), row);
        }
        const second = plan([...counts.values()], max);
        for (const [from, to] of second.map) expect(key(to)).toBe(from);
        expect(second.maxShift).toBe(0);
      }),
    );
  });

  it('keeps a palette already inside the cap at ΔE 3 or less', () => {
    const rows: Row[] = [
      { colour: [0.5, 0.2, 0.1], count: 3 },
      { colour: [0.1, 0.4, 0.1], count: 2 },
    ];
    const p = plan(rows, 24);
    expect(p.swatches).toHaveLength(2);
    expect(p.maxShift).toBe(0);
  });

  it('merges the nearest pair first and keeps the more-used colour', () => {
    const rows: Row[] = [
      { colour: [0.8, 0.1, 0.1], count: 1 },
      { colour: [0.7, 0.1, 0.1], count: 5 },
      { colour: [0.1, 0.1, 0.8], count: 1 },
    ];
    const p = plan(rows, 2);
    expect(p.swatches.map(key).sort()).toEqual([key([0.1, 0.1, 0.8]), key([0.7, 0.1, 0.1])].sort());
    const d = deltaE76(rgbLinearToLab([0.8, 0.1, 0.1]), rgbLinearToLab([0.7, 0.1, 0.1])) as number;
    expect(p.maxShift).toBeCloseTo(d, 6);
  });
});

describe('snap-scenery-palette material rules (#1132 guide)', () => {
  const rules = applyMaterialRules as (pbr: { metallicFactor?: number; roughnessFactor?: number }) => boolean;

  it('reads a missing metallic factor as a dielectric, not glTF\'s default metal', () => {
    const pbr: { metallicFactor?: number; roughnessFactor?: number } = {};
    expect(rules(pbr)).toBe(true);
    expect(pbr.metallicFactor).toBe(0);
  });

  it('makes metalness binary and clamps dielectric roughness into [0.4, 1]', () => {
    fc.assert(
      fc.property(fc.option(unit, { nil: undefined }), fc.option(unit, { nil: undefined }), (metal, rough) => {
        const pbr: { metallicFactor?: number; roughnessFactor?: number } = {};
        if (metal !== undefined) pbr.metallicFactor = metal;
        if (rough !== undefined) pbr.roughnessFactor = rough;
        rules(pbr);
        expect([0, 1]).toContain(pbr.metallicFactor);
        if (pbr.metallicFactor === 0) {
          const r = pbr.roughnessFactor ?? 1;
          expect(r).toBeGreaterThanOrEqual(0.4);
          expect(r).toBeLessThanOrEqual(1);
        }
        expect(rules(pbr)).toBe(false);
      }),
    );
  });
});
