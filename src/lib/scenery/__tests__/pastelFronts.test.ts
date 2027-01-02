import { describe, expect, it } from 'vitest';
import { BUILDING_STYLES, CONTINENTAL_PASTEL_WALLS } from '../regionalBuildings';

describe('pastel-fronts (regionalBuildings)', () => {
  const share = (walls: readonly { colour: string; weight: number }[], colours: readonly string[]): number =>
    walls.filter((c) => colours.includes(c.colour)).reduce((n, c) => n + c.weight, 0) / walls.reduce((n, c) => n + c.weight, 0);
  const pale = ['#e8dcb8', '#eeeae0'];

  it('gives cream and white about a quarter of the weight, from over half', () => {
    expect(share(BUILDING_STYLES.continental!.walls, pale)).toBeGreaterThan(0.5);
    expect(share(CONTINENTAL_PASTEL_WALLS, pale)).toBeLessThan(0.3);
  });

  it('keeps every colour a valid hex and every weight positive', () => {
    for (const c of CONTINENTAL_PASTEL_WALLS) {
      expect(c.colour).toMatch(/^#[0-9a-f]{6}$/);
      expect(c.weight).toBeGreaterThan(0);
    }
  });
});

describe('shop-walls (regionalBuildings)', () => {
  it('paints small shops of a one-brick region in several street tones', async () => {
    const { regionalLookFor, BUILDING_STYLES: S, SHOP_STREET_WALLS } = await import('../regionalBuildings');
    const walls = new Set(Array.from({ length: 200 }, (_, id) => regionalLookFor({ style: S['na-east'], profile: 'shop', id, pitched: false }).wall));
    expect(walls.size).toBeGreaterThan(4);
    expect(SHOP_STREET_WALLS.every((c) => c.facade !== 'timber')).toBe(true);
  });

  it('leaves a profile the kit does not paint as authored', async () => {
    const { regionalLookFor, BUILDING_STYLES: S } = await import('../regionalBuildings');
    expect(regionalLookFor({ style: S['na-east'], profile: 'commercial', id: 7, pitched: false }).wall).toBe(0);
  });
});
