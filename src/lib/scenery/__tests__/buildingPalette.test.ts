import { describe, it, expect } from 'vitest';
import {
  BUILDING_PALETTE,
  BUILDING_PALETTE_VARIANTS,
  BUILDING_PALETTE_WGSL,
  OSM_BUILDING_TINT_STRENGTH,
  OSM_BUILDING_TINT_VARIANTS,
  buildingIdFor,
  buildingPaletteFor,
  hashBuildingId,
  osmBuildingTintFor,
  osmColourTint,
} from '../buildingPalette';

const lum = ([r, g, b]: readonly number[]) => 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;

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
      expect(Math.abs(lum(e.accent) - lum(e.wall)) + Math.hypot(...e.accent.map((v, i) => v - e.wall[i]!))).toBeGreaterThan(0.12);
    }
  });

  it('keeps every wall out of the mud under ACES: luma at least 0.3', () => {
    for (const e of BUILDING_PALETTE) expect(lum(e.wall)).toBeGreaterThan(0.3);
  });

  it('writes the shader arrays from the same table', () => {
    expect(BUILDING_PALETTE_WGSL).toContain('const PALETTE_WALL = array<vec3<f32>, 12>(');
    expect(BUILDING_PALETTE_WGSL).toContain('const PALETTE_ACCENT = array<vec3<f32>, 12>(');
    const w = BUILDING_PALETTE[4]!.wall.map((v) => v.toFixed(3)).join(', ');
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

describe('osmBuildingTintFor (#942)', () => {
  it('is deterministic for a given id', () => {
    for (const id of [1, 42, 161803398, 2 ** 31, 4294967295]) {
      const a = osmBuildingTintFor(id);
      const b = osmBuildingTintFor(id);
      expect(a.rgb).toEqual(b.rgb);
      expect(a.strength).toBe(b.strength);
    }
  });

  it('keeps the multiplier within a readable band so the GLB colour survives', () => {
    for (const id of [1, 2, 3, 42, 99, 1000, 65535, 161803398, 2 ** 31 - 1, 4294967295]) {
      const { rgb, strength } = osmBuildingTintFor(id);
      expect(strength).toBe(OSM_BUILDING_TINT_STRENGTH);
      for (const c of rgb) {
        expect(c).toBeGreaterThan(0.75);
        expect(c).toBeLessThan(1.25);
      }
    }
  });

  it('spreads a row of 10 neighbouring houses over several tints (AC: two adjacent differ)', () => {
    // Same kit entry's instances, laid out 15 m apart along a terrace.
    const row = Array.from({ length: 10 }, (_, i) =>
      osmBuildingTintFor(buildingIdFor({ x: 40, z: -15 * i })),
    );
    // Two adjacent instances of one kit id get different tints.
    for (let i = 1; i < row.length; i += 1) {
      const diff = Math.hypot(
        row[i]!.rgb[0] - row[i - 1]!.rgb[0],
        row[i]!.rgb[1] - row[i - 1]!.rgb[1],
        row[i]!.rgb[2] - row[i - 1]!.rgb[2],
      );
      expect(diff).toBeGreaterThan(0.01);
    }
    // And across the row the hash uses more than one variant.
    const variants = new Set(row.map((t) => t.rgb.map((v) => v.toFixed(1)).join(',')));
    expect(variants.size).toBeGreaterThanOrEqual(3);
  });

  it('exposes the variant count the module ships', () => {
    expect(OSM_BUILDING_TINT_VARIANTS).toBeGreaterThan(1);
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

describe('osmColourTint (#1194 FR3)', () => {
  it('reads hex and common names, and nothing else', () => {
    expect(osmColourTint('#ffffff')).not.toBeNull();
    expect(osmColourTint('fff')).toEqual(osmColourTint('#ffffff'));
    expect(osmColourTint('Light Grey')).toEqual(osmColourTint('lightgrey'));
    expect(osmColourTint('sort of mauve')).toBeNull();
  });

  it('darkens a black wall and brightens a white one, within bounds', () => {
    const black = osmColourTint('black')!;
    const white = osmColourTint('white')!;
    expect(black[0]).toBeLessThan(1);
    expect(white[0]).toBeGreaterThan(1);
    for (const v of [...black.slice(0, 3), ...white.slice(0, 3)]) {
      expect(v).toBeGreaterThanOrEqual(0.2);
      expect(v).toBeLessThanOrEqual(2.5);
    }
    expect(white[3]).toBeGreaterThan(0);
  });
});
