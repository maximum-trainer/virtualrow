import { describe, it, expect } from 'vitest';
import {
  BUILDING_PALETTE,
  BUILDING_PALETTE_VARIANTS,
  BUILDING_PALETTE_WGSL,
  buildingIdFor,
  buildingPaletteFor,
  hashBuildingId,
} from '../buildingPalette';

const lum = ([r, g, b]: readonly number[]) => 0.2126 * r + 0.7152 * g + 0.0722 * b;

describe('BUILDING_PALETTE (#846 FR3, D2-a)', () => {
  it('carries 12 trios, three variants for each of the four profiles, each with an accent', () => {
    expect(BUILDING_PALETTE).toHaveLength(12);
    expect(BUILDING_PALETTE_VARIANTS).toBe(3);
    for (const e of BUILDING_PALETTE) {
      for (const c of [e.base, e.wall, e.roof, e.accent]) {
        expect(c).toHaveLength(3);
        for (const v of c) expect(v).toBeGreaterThanOrEqual(0);
        for (const v of c) expect(v).toBeLessThanOrEqual(1);
      }
    }
  });

  it('gives every variant of a profile its own wall colour', () => {
    for (let p = 0; p < 4; p += 1) {
      const walls = new Set(BUILDING_PALETTE.slice(p * 3, p * 3 + 3).map((e) => e.wall.join()));
      expect(walls.size).toBe(3);
    }
  });

  it('keeps the trim a readable colour of its own, not the wall tint', () => {
    for (const e of BUILDING_PALETTE) {
      expect(Math.abs(lum(e.accent) - lum(e.wall)) + Math.hypot(...e.accent.map((v, i) => v - e.wall[i]))).toBeGreaterThan(0.12);
    }
  });

  it('keeps every wall out of the mud under ACES: luma at least 0.3', () => {
    for (const e of BUILDING_PALETTE) expect(lum(e.wall)).toBeGreaterThan(0.3);
  });

  it('writes the shader arrays from the same table', () => {
    expect(BUILDING_PALETTE_WGSL).toContain('const PALETTE_WALL = array<vec3<f32>, 12>(');
    expect(BUILDING_PALETTE_WGSL).toContain('const PALETTE_ACCENT = array<vec3<f32>, 12>(');
    const w = BUILDING_PALETTE[4].wall.map((v) => v.toFixed(3)).join(', ');
    expect(BUILDING_PALETTE_WGSL).toContain(`vec3<f32>(${w})`);
  });
});

describe('buildingPaletteFor (#846 FR8, AC-R1)', () => {
  const FIXTURE_IDS = [
    1, 2, 3, 42, 99, 1000, 4096, 65535, 123456, 987654, 2 ** 20, 2 ** 24 + 7, 31415926, 27182818, 161803398, 2 ** 31 - 1,
    2 ** 31, 3000000000, 4294967295, 555555555,
  ];

  it.each(FIXTURE_IDS)('is deterministic for id %i and stays inside its profile', (id) => {
    for (const [p, profile] of (['residential', 'commercial', 'industrial', 'fallback'] as const).entries()) {
      const slot = buildingPaletteFor(id, profile);
      expect(buildingPaletteFor(id, profile)).toBe(slot);
      expect(Math.floor(slot / 3)).toBe(p);
    }
  });

  it('spreads the 20 fixtures over every variant', () => {
    const variants = new Set(FIXTURE_IDS.map((id) => buildingPaletteFor(id, 'residential') % 3));
    expect(variants.size).toBe(3);
  });

  it('paints a row of 10 residential houses in at least 3 variants (AC: not one colour)', () => {
    const row = Array.from({ length: 10 }, (_, i) => buildingPaletteFor(buildingIdFor({ x: 40, z: -20 * i }), 'residential'));
    expect(new Set(row).size).toBeGreaterThanOrEqual(3);
  });

  it('hashes to an unsigned 32-bit integer', () => {
    for (const id of FIXTURE_IDS) {
      const h = hashBuildingId(id);
      expect(Number.isInteger(h)).toBe(true);
      expect(h).toBeGreaterThanOrEqual(0);
      expect(h).toBeLessThan(2 ** 32);
    }
  });
});

describe('buildingIdFor (#846 FR8, NFR3)', () => {
  it('uses the building id when there is one', () => {
    expect(buildingIdFor({ id: 777, x: 1, z: 2 })).toBe(777);
  });

  it('keys a building without one by its footprint centre, stable to the decimetre', () => {
    expect(buildingIdFor({ x: 12.31, z: -40.02 })).toBe(buildingIdFor({ x: 12.29, z: -39.98 }));
    expect(buildingIdFor({ x: 12.3, z: -40 })).not.toBe(buildingIdFor({ x: 12.3, z: -60 }));
  });
});
