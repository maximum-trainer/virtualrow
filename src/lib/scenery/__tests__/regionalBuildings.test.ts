// `regional-buildings` — the OSM-kit houses wear their region's walls and roofs.
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import {
  BUILDING_STYLES,
  KIT_AUTHORED,
  MULTIPLIER_MAX,
  MULTIPLIER_MIN,
  buildingStyleFor,
  colourMultiplier,
  packMultiplier,
  regionalLookFor,
  unpackMultiplier,
} from '../regionalBuildings';
import { TREE_CLIMATES } from '../treeClimate';

const looks = (climate: Parameters<typeof buildingStyleFor>[0], profile = 'house', n = 3000) =>
  Array.from({ length: n }, (_, id) => regionalLookFor({ style: buildingStyleFor(climate), profile, id, pitched: true }));

describe('BUILDING_STYLES', () => {
  it('names a style for every climate but `other`, each with walls and roofs', () => {
    for (const c of TREE_CLIMATES) {
      const s = BUILDING_STYLES[c];
      if (c === 'other') expect(s).toBeNull();
      else {
        expect(s!.walls.length).toBeGreaterThan(0);
        expect(s!.roofs.length).toBeGreaterThan(0);
      }
    }
  });

  it('reaches every target colour within the packed range from the kit colours (no clamping)', () => {
    for (const s of Object.values(BUILDING_STYLES)) {
      if (!s) continue;
      for (const { wall, roof } of Object.values(KIT_AUTHORED)) {
        for (const c of s.walls) for (const v of colourMultiplier(c.colour, wall)) expect(v).toBeLessThan(MULTIPLIER_MAX);
        if (roof) for (const c of s.roofs) for (const v of colourMultiplier(c.colour, roof)) {
          expect(v).toBeGreaterThan(MULTIPLIER_MIN);
          expect(v).toBeLessThan(MULTIPLIER_MAX);
        }
      }
    }
  });
});

describe('packMultiplier', () => {
  it('round-trips within 2 %, never packs to 0, and fits f32 exactly', () => {
    const ch = fc.double({ min: MULTIPLIER_MIN, max: MULTIPLIER_MAX, noNaN: true });
    fc.assert(
      fc.property(ch, ch, ch, (a, b, c) => {
        const packed = packMultiplier([a, b, c]);
        const back = unpackMultiplier(packed);
        [a, b, c].forEach((v, i) => expect(Math.abs(back[i]! / v - 1)).toBeLessThan(0.012));
        expect(packed).toBeGreaterThan(0);
        expect(packed).toBeLessThan(2 ** 24);
      }),
    );
  });
});

describe('regionalLookFor', () => {
  it('leaves the kit alone without a style, and for shops, works and churches', () => {
    expect(regionalLookFor({ style: null, profile: 'house', id: 7, pitched: true })).toEqual({ wall: 0, roofMul: 0 });
    for (const profile of ['commercial', 'industrial', 'church']) {
      expect(regionalLookFor({ style: buildingStyleFor('oceanic'), profile, id: 7, pitched: true })).toEqual({ wall: 0, roofMul: 0 });
    }
  });

  it('paints no wall darker than real masonry: ACES\'s toe crushed a 0.11-luminance brick to black in shade', () => {
    const lum = (hex: string) => {
      const n = Number.parseInt(hex.slice(1), 16);
      const c = [16, 8, 0].map((s) => ((n >> s) & 255) / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
      return 0.2126 * c[0]! + 0.7152 * c[1]! + 0.0722 * c[2]!;
    };
    for (const climate of TREE_CLIMATES) {
      for (const wall of buildingStyleFor(climate)?.walls ?? []) expect(lum(wall.colour), `${climate} ${wall.colour}`).toBeGreaterThanOrEqual(0.12);
    }
  });

  it('never builds a seven-storey block in timber: a tall one takes the apartments\' finishes', () => {
    const tall = Array.from({ length: 400 }, (_, id) => regionalLookFor({ style: buildingStyleFor('na-east'), profile: 'residential', id, pitched: false, tall: true }));
    expect(tall.some((l) => l.facade === 'timber')).toBe(false);
    expect(tall.every((l) => l.facade === 'brick')).toBe(true);
    const low = Array.from({ length: 400 }, (_, id) => regionalLookFor({ style: buildingStyleFor('na-east'), profile: 'residential', id, pitched: true }));
    expect(low.some((l) => l.facade === 'timber')).toBe(true);
  });

  it('builds the Thames in brick and the Mediterranean in render, by the weights', () => {
    const share = (ls: ReturnType<typeof looks>, f: string) => ls.filter((l) => l.facade === f).length / ls.length;
    expect(share(looks('oceanic'), 'brick')).toBeCloseTo(9 / 13, 1);
    expect(share(looks('mediterranean'), 'render')).toBeCloseTo(10 / 12, 1);
    expect(share(looks('boreal'), 'timber')).toBeCloseTo(10 / 11, 1);
    expect(looks('mediterranean').every((l) => l.roof === 'tile')).toBe(true);
  });

  it('varies street by street: several walls and roofs among neighbours', () => {
    const ls = looks('continental', 'house', 40);
    expect(new Set(ls.map((l) => l.wall)).size).toBeGreaterThanOrEqual(4);
    expect(new Set(ls.map((l) => l.roofMul)).size).toBeGreaterThanOrEqual(2);
  });

  it('is deterministic per building', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 2 ** 31 }), (id) => {
        const a = regionalLookFor({ style: buildingStyleFor('na-east'), profile: 'residential', id, pitched: true });
        expect(regionalLookFor({ style: buildingStyleFor('na-east'), profile: 'residential', id, pitched: true })).toEqual(a);
      }),
    );
  });

  it('keeps a tagged colour, a tagged finish, a flat roof and a block without a pitched roof', () => {
    const style = buildingStyleFor('oceanic');
    for (let id = 0; id < 200; id += 1) {
      expect(regionalLookFor({ style, profile: 'house', id, pitched: true, taggedColour: true }).wall).toBe(0);
      const stone = regionalLookFor({ style, profile: 'house', id, pitched: true, taggedFacade: 'stone' });
      expect(stone.facade).toBe('stone');
      expect(regionalLookFor({ style, profile: 'house', id, pitched: true, flatRoof: true }).roofMul).toBe(0);
      expect(regionalLookFor({ style, profile: 'house', id, pitched: false }).roofMul).toBe(0);
      const apt = regionalLookFor({ style: buildingStyleFor('boreal'), profile: 'apartments', id, pitched: false });
      expect(apt.facade === undefined || apt.facade !== 'timber').toBe(true);
    }
  });
});
