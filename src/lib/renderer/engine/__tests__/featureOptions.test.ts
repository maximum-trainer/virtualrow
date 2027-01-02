import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { DEFAULT_GRAPHICS_FEATURES, GRAPHICS_FEATURE_IDS, type GraphicsFeature } from '../../../scene/graphicsFeatures';
import { coursePlacementFeatures, floatsOnDrawnWater, hullSitFor, postFxFeatures, sceneryLoaderFeatures } from '../featureOptions';

const only = (...ids: GraphicsFeature[]) => ({ ...DEFAULT_GRAPHICS_FEATURES, ...Object.fromEntries(ids.map((id) => [id, true])) });

const trueFields = (options: object): string[] =>
  Object.entries(options)
    .filter(([, v]) => v === true)
    .map(([k]) => k);

describe('sceneryLoaderFeatures', () => {
  it('turns everything off without flags', () => {
    expect(trueFields(sceneryLoaderFeatures(undefined))).toEqual([]);
    expect(trueFields(sceneryLoaderFeatures(DEFAULT_GRAPHICS_FEATURES))).toEqual([]);
  });

  it.each([
    ['foliage-cards', 'foliageCards'],
    ['card-core-shade', 'coreShade'],
    ['kit-facades', 'facades'],
    ['kit-pylon', 'pylon'],
    ['treeline-far-near', 'treelineFarNear'],
    ['kit-textured', 'kitTextured'],
  ] as const)('%s turns on %s and nothing else', (flag, field) => {
    expect(trueFields(sceneryLoaderFeatures(only(flag)))).toEqual([field]);
  });

  it('law: one flag turns on at most one loader option', () => {
    fc.assert(
      fc.property(fc.constantFrom(...GRAPHICS_FEATURE_IDS), (id) => {
        const options = sceneryLoaderFeatures(only(id));
        const set = Object.values(options).filter((v) => v !== false && v !== null);
        expect(set.length).toBeLessThanOrEqual(1);
      }),
    );
  });

  it('gives the tree line and wooded hill leaf cards before the plain kit', () => {
    expect(sceneryLoaderFeatures(only()).treeline).toBe(false);
    expect(sceneryLoaderFeatures(only('treeline-cards')).treeline).toBe('cards');
    expect(sceneryLoaderFeatures(only()).woodhill).toBe(false);
    expect(sceneryLoaderFeatures(only('woodhill-cards')).woodhill).toBe('cards');
  });
});

describe('hullSitFor', () => {
  it('sinks only the puppet\'s hull, whichever figure rows it', () => {
    expect(hullSitFor(undefined)).toBeUndefined();
    expect(hullSitFor(only())).toBeUndefined();
    const sit = hullSitFor(only('puppet-rower', 'water-flat-strip'));
    expect(sit).toBeGreaterThan(0);
  });

  it('keeps the first hull\'s lift on water that rolls with the swell (basic, low, medium)', () => {
    expect(hullSitFor(only('puppet-rower'))).toBeUndefined();
  });
});

describe('floatsOnDrawnWater', () => {
  it('floats the boat with boat-waterline, and wherever the strip rolls with the swell', () => {
    expect(floatsOnDrawnWater(only('water-flat-strip'))).toBe(false);
    expect(floatsOnDrawnWater(only('water-flat-strip', 'boat-waterline'))).toBe(true);
    expect(floatsOnDrawnWater(only())).toBe(true);
    expect(floatsOnDrawnWater(undefined)).toBe(true);
  });
});

describe('coursePlacementFeatures', () => {
  const lake = (x: number, z: number): boolean => x + z > 0;

  it('hands the drawn lake on only with lake-clear', () => {
    expect(coursePlacementFeatures(only(), lake).drawnLake).toBeUndefined();
    expect(coursePlacementFeatures(only('lake-clear'), lake).drawnLake).toBe(lake);
  });

  it('maps its switches', () => {
    expect(trueFields(coursePlacementFeatures(only('trees-off-water', 'bank-ashore'), lake))).toEqual([
      'treesOffWater',
      'bankAshore',
    ]);
    expect(trueFields(coursePlacementFeatures(only('seen-stretches'), lake))).toEqual(['seenStretches']);
  });
});

describe('postFxFeatures', () => {
  it('maps its switches and leaves the sharpen to taa with taa-sharpen', () => {
    const off = postFxFeatures(undefined);
    expect(off.sharpen).toBe(0);
    expect(trueFields(off)).toEqual([]);
    expect(postFxFeatures(only('taa-sharpen')).sharpen).toBe(0);
    expect(postFxFeatures(only('taa', 'taa-sharpen')).sharpen).toBeGreaterThan(0);
    expect(trueFields(postFxFeatures(only('bloom-quarter', 'highlight-hue', 'ao-reach')))).toEqual(['bloomQuarter', 'highlightHue', 'aoReach']);
  });
});
