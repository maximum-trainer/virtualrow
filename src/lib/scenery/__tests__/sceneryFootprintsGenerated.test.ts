import { describe, expect, it } from 'vitest';
import manifest from '../../../../public/assets/scenery/manifest.json';
import { SCENERY_FOOTPRINTS } from '../sceneryFootprints.generated';

// sceneryFootprints.generated.ts is written by scripts/generate-scenery-manifest.mjs.
// If someone rebuilds the manifest but forgets to regenerate the table, sync
// placement code would read stale radii. This pins the two together (#723).
describe('sceneryFootprints.generated mirrors manifest.json', () => {
  const models = (manifest as { models: Record<string, { footprint?: unknown }> }).models;

  it('has one entry for every manifest model that carries a footprint', () => {
    const withFootprint = Object.keys(models).filter((id) => models[id]!.footprint).sort();
    expect(Object.keys(SCENERY_FOOTPRINTS).sort()).toEqual(withFootprint);
  });

  it('copies each footprint verbatim', () => {
    for (const [id, footprint] of Object.entries(SCENERY_FOOTPRINTS)) {
      expect(footprint, id).toEqual(models[id]!.footprint);
    }
  });

  it('carries the #891 §1 autumn-variant footprints', () => {
    // Each deciduous tier-E species that ships an autumn palette must appear
    // in the generated footprint table too, so placement code picks the same
    // radius for the summer twin and its autumn variant.
    const AUTUMN_IDS = [
      'e01-london-plane-autumn',
      'e02-weeping-willow-autumn',
      'e03-lombardy-poplar-autumn',
      'e04-english-oak-autumn',
      'e05-red-maple-autumn',
      'e06-white-birch-autumn',
      'e09-alder-scrub-autumn',
      'e16-european-beech-autumn',
      'e17-horse-chestnut-autumn',
      'e18-lime-linden-autumn',
      'e19-silver-birch-autumn',
      'e20-field-maple-autumn',
      'e24-american-sycamore-autumn',
    ] as const;
    for (const id of AUTUMN_IDS) {
      expect(SCENERY_FOOTPRINTS, id).toHaveProperty(id);
    }
  });

  it('carries the #891 §1 winter-only bare willow footprint', () => {
    // e22 is the only winter-variant entry in §1's seasonal table; it shares
    // the summer willow's trunk but swaps the crown for bare twigs.
    expect(SCENERY_FOOTPRINTS).toHaveProperty('e22-weeping-willow-bare-winter');
  });
});

describe('footprintHalfDepthFor (bank-grass)', () => {
  it('is the farther of the footprint edges across the model (Z), not its radius', async () => {
    const { footprintHalfDepthFor, footprintRadiusFor, BUILT_IN_FOOTPRINT_LOOKUP } = await import('../sceneryFootprints');
    const lookup = (id: string) => (id === 'strip' ? { minX: -2, maxX: 2, minZ: -0.4, maxZ: 0.6, extentX: 4, extentZ: 1, radius: 2, centreX: 0, centreZ: 0.1 } : null);
    expect(footprintHalfDepthFor('strip', lookup)).toBe(0.6);
    // With no footprint it falls back to the radius rule.
    expect(footprintHalfDepthFor('nothing', lookup)).toBe(footprintRadiusFor('nothing', lookup));
    expect(footprintHalfDepthFor('f48-grass-margin', BUILT_IN_FOOTPRINT_LOOKUP)).toBeLessThan(0.6);
  });
});

describe('footprintReachFor (bank-grass)', () => {
  it('is the half-depth for a strip along the bank and the radius for everything else', async () => {
    const { footprintReachFor, footprintHalfDepthFor, footprintRadiusFor, ALONG_BANK_STRIP_IDS, BUILT_IN_FOOTPRINT_LOOKUP } = await import('../sceneryFootprints');
    for (const id of ALONG_BANK_STRIP_IDS) expect(footprintReachFor(id, BUILT_IN_FOOTPRINT_LOOKUP)).toBe(footprintHalfDepthFor(id, BUILT_IN_FOOTPRINT_LOOKUP));
    for (const id of ['f03-bank-reed-margin', 'e04-english-oak', 'a11-bank-railing']) {
      expect(footprintReachFor(id, BUILT_IN_FOOTPRINT_LOOKUP)).toBe(footprintRadiusFor(id, BUILT_IN_FOOTPRINT_LOOKUP));
    }
  });
});

describe('footprintReachFor (bank-berm)', () => {
  it('is the water-side extent (maxZ) for a water-facing strip, its half-depth without a footprint', async () => {
    const { footprintReachFor, footprintHalfDepthFor, WATER_FACING_STRIP_IDS, BUILT_IN_FOOTPRINT_LOOKUP } = await import('../sceneryFootprints');
    expect([...WATER_FACING_STRIP_IDS]).toContain('f49-grassy-berm');
    expect(footprintReachFor('f49-grassy-berm', BUILT_IN_FOOTPRINT_LOOKUP)).toBeCloseTo(1.5, 3);
    expect(footprintHalfDepthFor('f49-grassy-berm', BUILT_IN_FOOTPRINT_LOOKUP)).toBeGreaterThan(2.5);
    expect(footprintReachFor('f49-grassy-berm', () => null)).toBe(footprintHalfDepthFor('f49-grassy-berm', () => null));
  });
});
