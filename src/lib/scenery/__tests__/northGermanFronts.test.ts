import { describe, expect, it } from 'vitest';
import { CONTINENTAL_PASTEL_WALLS, NORTH_GERMAN_STYLE, isNorthGermanPlain, regionalLookFor } from '../regionalBuildings';
import { placeOsmBuildings } from '../osmBuildingPlacement';

describe('north-german-fronts (regionalBuildings)', () => {
  const at = (lat: number, lng: number) => [{ lat, lng }];
  const share = (pred: (c: { facade: string; colour: string }) => boolean): number =>
    NORTH_GERMAN_STYLE.walls.filter(pred).reduce((n, c) => n + c.weight, 0) / NORTH_GERMAN_STYLE.walls.reduce((n, c) => n + c.weight, 0);

  it('knows the north German and Baltic plain from the rest of central Europe', () => {
    expect(isNorthGermanPlain(at(53.59, 9.99))).toBe(true); // Hamburg, the Alster
    expect(isNorthGermanPlain(at(53.08, 8.8))).toBe(true); // Bremen
    expect(isNorthGermanPlain(at(54.09, 12.13))).toBe(true); // Rostock
    expect(isNorthGermanPlain(at(50.08, 14.42))).toBe(false); // Prague
    expect(isNorthGermanPlain(at(52.52, 13.4))).toBe(false); // Berlin
    expect(isNorthGermanPlain(at(48.14, 11.58))).toBe(false); // Munich
    expect(isNorthGermanPlain(at(53.35, -6.26))).toBe(false); // Dublin: the oceanic set
    expect(isNorthGermanPlain([])).toBe(false);
  });

  it('dresses the walls in white render and red brick, not Schönbrunn pastels', () => {
    expect(share((c) => c.facade === 'render')).toBeGreaterThan(0.4);
    expect(share((c) => c.facade === 'brick')).toBeGreaterThan(0.35);
    const pastels = CONTINENTAL_PASTEL_WALLS.filter((c) => !['#e8dcb8', '#eeeae0', '#aa6447'].includes(c.colour)).map((c) => c.colour);
    for (const c of NORTH_GERMAN_STYLE.walls) expect(pastels).not.toContain(c.colour);
  });

  it('keeps every colour a hex and every weight positive', () => {
    for (const c of [...NORTH_GERMAN_STYLE.walls, ...NORTH_GERMAN_STYLE.roofs]) {
      expect(c.colour).toMatch(/^#[0-9a-f]{6}$/);
      expect(c.weight).toBeGreaterThan(0);
    }
  });

  const paint = (on: boolean, north: boolean): string =>
    JSON.stringify(
      placeOsmBuildings({
        buildings: Array.from({ length: 60 }, (_, i) => ({ x: i * 30, z: -60, halfWidth: 5, halfDepth: 4, height: 9, tagKind: 'house', id: 51000 + i })),
        course: null,
        caps: { maxBuildingsPerKm: 1000, maxBuildingsPerSegment: 1000, maxRoofForms: 3 },
        climate: 'continental',
        northGermanPlain: north,
        options: { regionalBuildings: true, pastelFronts: true, northGermanFronts: on },
        footing: null,
        halfWidthAt: () => 30,
      }).groups,
    );

  it('repaints the homes only on the plain and only with the flag', () => {
    expect(paint(true, true)).not.toBe(paint(false, true));
    expect(paint(true, false)).toBe(paint(false, false));
  });

  it('dresses flat-roofed blocks and pitched homes alike in clinker and white, the homes a little whiter', () => {
    // Flat: Jarrestadt's clinker and the white Etagenhäuser about even. Pitched: the white villas of the
    // Alster, and as well the dark clinker villas under a slate hip of Eppendorf and Alsterdorf.
    const brickShare = (pitched: boolean): number => {
      let brick = 0;
      for (let id = 0; id < 400; id++) {
        const look = regionalLookFor({ style: NORTH_GERMAN_STYLE, profile: 'residential', id: 7000 + id, pitched, tall: !pitched, flatRoof: !pitched });
        if (look.facade === 'brick') brick += 1;
      }
      return brick / 400;
    };
    expect(brickShare(false)).toBeGreaterThan(0.4);
    expect(brickShare(false)).toBeLessThan(0.65);
    expect(brickShare(true)).toBeGreaterThan(0.28);
    expect(brickShare(true)).toBeLessThan(0.55);
  });
});
