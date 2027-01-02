import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import {
  LOW_BUILDING_FLAGS,
  MEDIUM_BUILDING_FLAGS,
  DEFAULT_GRAPHICS_FEATURES,
  GRAPHICS_FEATURES,
  GRAPHICS_FEATURE_IDS,
  GRAPHICS_FEATURES_STORAGE_KEY,
  OVERHAUL_MIN_TIER,
  applyGraphicsFeatureSpec,
  enabledGraphicsFeatures,
  graphicsFeaturesForTier,
  formatGraphicsFeatureSpec,
  isGraphicsFeature,
  readStoredGraphicsFeatureSpec,
  readUrlGraphicsFeatureSpec,
  resolveGraphicsFeatures,
  writeStoredGraphicsFeatures,
  type GraphicsFeatureFlags,
} from '../lib/scene/graphicsFeatures';
import { ALL_PERFORMANCE_MODES, tierAtLeast } from '../lib/domain/performanceTier';
import { publishGraphicsFeatures, readGraphicsFeatures } from '../lib/adapters/graphicsFeatureSource';

const flagsArb: fc.Arbitrary<GraphicsFeatureFlags> = fc
  .array(fc.boolean(), { minLength: GRAPHICS_FEATURE_IDS.length, maxLength: GRAPHICS_FEATURE_IDS.length })
  .map((bits) => applyGraphicsFeatureSpec(DEFAULT_GRAPHICS_FEATURES, GRAPHICS_FEATURE_IDS.filter((_, i) => bits[i]).join(',')).flags);

const tokenArb = fc.oneof(
  fc.constantFrom(...GRAPHICS_FEATURE_IDS),
  fc.constantFrom(...GRAPHICS_FEATURE_IDS).map((id) => `-${id}`),
  fc.constantFrom('all', 'none'),
  fc.stringMatching(/^[a-z]{1,8}$/),
);
const specArb = fc.array(tokenArb, { maxLength: 8 }).map((tokens) => tokens.join(','));

const memoryStorage = (initial: Record<string, string> = {}) => {
  const data = new Map(Object.entries(initial));
  return {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
    removeItem: (k: string) => void data.delete(k),
    data,
  };
};

describe('graphics feature catalogue', () => {
  it('describes every flag id, with a phase and summary', () => {
    for (const id of GRAPHICS_FEATURE_IDS) {
      expect(GRAPHICS_FEATURES[id].summary.length).toBeGreaterThan(0);
      expect(GRAPHICS_FEATURES[id].phase).toBeGreaterThanOrEqual(1);
    }
  });

  it('defaults every flag off, so the shipped look is unchanged', () => {
    expect(enabledGraphicsFeatures(DEFAULT_GRAPHICS_FEATURES)).toEqual([]);
  });
});

describe('applyGraphicsFeatureSpec', () => {
  it('turns named flags on and dash-named flags off, left to right', () => {
    const { flags, unknown } = applyGraphicsFeatureSpec(DEFAULT_GRAPHICS_FEATURES, 'scenery-pbr, taa -taa +sky-ibl');
    expect(enabledGraphicsFeatures(flags)).toEqual(['scenery-pbr', 'sky-ibl']);
    expect(unknown).toEqual([]);
  });

  it('reports unknown names without changing anything', () => {
    const { flags, unknown } = applyGraphicsFeatureSpec(DEFAULT_GRAPHICS_FEATURES, 'raytracing,-bloom2');
    expect(flags).toEqual(DEFAULT_GRAPHICS_FEATURES);
    expect(unknown).toEqual(['raytracing', '-bloom2']);
  });

  it('law: `all` and `none` reset every flag before the tokens after them', () => {
    fc.assert(
      fc.property(flagsArb, specArb, (base, rest) => {
        const all = applyGraphicsFeatureSpec(base, `all,${rest}`).flags;
        const fromAll = applyGraphicsFeatureSpec(applyGraphicsFeatureSpec(base, 'all').flags, rest).flags;
        expect(all).toEqual(fromAll);
        expect(enabledGraphicsFeatures(applyGraphicsFeatureSpec(base, 'none').flags)).toEqual([]);
      }),
    );
  });

  it('law: applying a spec twice equals applying it once', () => {
    fc.assert(
      fc.property(flagsArb, specArb, (base, spec) => {
        const once = applyGraphicsFeatureSpec(base, spec).flags;
        expect(applyGraphicsFeatureSpec(once, spec).flags).toEqual(once);
      }),
    );
  });

  it('law: a blank or missing spec is the identity', () => {
    fc.assert(
      fc.property(flagsArb, fc.constantFrom(null, undefined, '', ' , '), (base, spec) => {
        expect(applyGraphicsFeatureSpec(base, spec).flags).toEqual(base);
      }),
    );
  });
});

describe('formatGraphicsFeatureSpec', () => {
  it('law: the canonical spec pins the whole set over any base', () => {
    fc.assert(
      fc.property(flagsArb, flagsArb, (flags, base) => {
        expect(applyGraphicsFeatureSpec(base, formatGraphicsFeatureSpec(flags)).flags).toEqual(flags);
      }),
    );
  });

  it('names only known flags', () => {
    fc.assert(
      fc.property(flagsArb, (flags) => {
        for (const token of formatGraphicsFeatureSpec(flags).split(',')) {
          expect(isGraphicsFeature(token.replace(/^-/, ''))).toBe(true);
        }
      }),
    );
  });
});

describe('graphicsFeaturesForTier', () => {
  const tierArb = fc.constantFrom<string | undefined>(...ALL_PERFORMANCE_MODES, 'auto', undefined);

  it('law: a tier only ever turns on ready features, and only from high up but for the player\'s own look and the named exceptions', () => {
    fc.assert(
      fc.property(tierArb, (tier) => {
        const enabled = enabledGraphicsFeatures(graphicsFeaturesForTier(tier));
        for (const id of enabled) {
          expect(GRAPHICS_FEATURES[id].status).toBe('ready');
          if (GRAPHICS_FEATURES[id].everyTier) continue;
          // `medium-buildings` (ready from medium) turns its set on there.
          if (MEDIUM_BUILDING_FLAGS.includes(id) && tierAtLeast(tier, 'medium')) continue;
          // `low-buildings` (ready from low) likewise.
          if (LOW_BUILDING_FLAGS.includes(id) && tierAtLeast(tier, 'low')) continue;
          const belowHighFrom = GRAPHICS_FEATURES[id].belowHighFrom;
          if (belowHighFrom !== undefined) {
            expect(tierAtLeast(tier, belowHighFrom)).toBe(true);
            continue;
          }
          const floor = GRAPHICS_FEATURES[id].minTier ?? OVERHAUL_MIN_TIER;
          expect(tierAtLeast(tier, floor)).toBe(true);
          expect(tierAtLeast(tier, OVERHAUL_MIN_TIER)).toBe(true);
        }
      }),
    );
  });

  // Basic draws no houses, so it lays no ground round them and parks no cars.
  const BASIC_LOOK = ['field-trails', 'mapped-ways', 'puppet-rower', 'regional-lamps', 'regional-streets', 'way-furniture'];

  it('gives basic the player\'s rower, the ways and their lamps and benches, and nothing else of the overhaul', () => {
    expect(enabledGraphicsFeatures(graphicsFeaturesForTier('basic')).sort()).toEqual(BASIC_LOOK);
  });

  it('gives low and medium the houses\' grounds and the parked cars too, and nothing else of the overhaul', () => {
    // Low adds the colours and placement of the building work (`low-buildings`, graduated 1 Jan 2027),
    // and the far buildings' boxes (`building-far`, graduated 2 Jan 2027: a saving on every tier).
    expect(enabledGraphicsFeatures(graphicsFeaturesForTier('low')).sort()).toEqual(
      [...new Set([...BASIC_LOOK, 'house-grounds', 'regional-cars', 'building-far', 'low-buildings', ...LOW_BUILDING_FLAGS])].sort(),
    );
    // Medium adds the reduced building set (`medium-buildings`, graduated 1 Jan 2027).
    expect(enabledGraphicsFeatures(graphicsFeaturesForTier('medium')).sort()).toEqual(
      [...new Set([...BASIC_LOOK, 'house-grounds', 'regional-cars', 'building-far', 'low-buildings', ...LOW_BUILDING_FLAGS, 'medium-buildings', ...MEDIUM_BUILDING_FLAGS])].sort(),
    );
  });

  it('turns every ready feature on at high, extra-high and ultra', () => {
    const ready = GRAPHICS_FEATURE_IDS.filter((id) => GRAPHICS_FEATURES[id].status === 'ready');
    expect(ready.length).toBeGreaterThan(100);
    // The building flags held back so high keeps its GPU time (1 Jan 2027) start at extra-high.
    const fromExtraHigh = ready.filter((id) => GRAPHICS_FEATURES[id].minTier === 'extra-high');
    expect(enabledGraphicsFeatures(graphicsFeaturesForTier('high'))).toEqual(ready.filter((id) => !fromExtraHigh.includes(id)));
    for (const tier of ['extra-high', 'ultra'] as const) {
      expect(enabledGraphicsFeatures(graphicsFeaturesForTier(tier))).toEqual(ready);
    }
  });

  it('law: raising the tier never turns a feature off', () => {
    const order = ALL_PERFORMANCE_MODES;
    for (let i = 1; i < order.length; i += 1) {
      const lower = graphicsFeaturesForTier(order[i - 1]);
      const higher = graphicsFeaturesForTier(order[i]);
      for (const id of GRAPHICS_FEATURE_IDS) if (lower[id]) expect(higher[id]).toBe(true);
    }
  });

  it('turns nothing on for an unknown or missing tier', () => {
    expect(graphicsFeaturesForTier(undefined)).toEqual(DEFAULT_GRAPHICS_FEATURES);
    expect(graphicsFeaturesForTier('hyper')).toEqual(DEFAULT_GRAPHICS_FEATURES);
  });
});

describe('the flag declaration', () => {
  it('lists every declared flag once, in declaration order', () => {
    expect(GRAPHICS_FEATURE_IDS).toEqual(Object.keys(GRAPHICS_FEATURES));
    expect(new Set(GRAPHICS_FEATURE_IDS).size).toBe(GRAPHICS_FEATURE_IDS.length);
  });

  it('knows a declared name and nothing inherited', () => {
    expect(isGraphicsFeature('taa')).toBe(true);
    expect(isGraphicsFeature('toString')).toBe(false);
    expect(isGraphicsFeature('no-such-flag')).toBe(false);
  });
});

describe('resolveGraphicsFeatures', () => {
  it('layers build, then stored, then URL', () => {
    const { flags } = resolveGraphicsFeatures({
      build: 'scenery-pbr,taa',
      stored: '-taa,sky-ibl',
      url: '-sky-ibl,kit-pylon',
      debugTools: true,
    });
    expect(enabledGraphicsFeatures(flags)).toEqual(['scenery-pbr', 'kit-pylon']);
  });

  it('law: without debug tools (production) only the build decides', () => {
    fc.assert(
      fc.property(specArb, specArb, specArb, (build, stored, url) => {
        const resolved = resolveGraphicsFeatures({ build, stored, url, debugTools: false }).flags;
        expect(resolved).toEqual(applyGraphicsFeatureSpec(DEFAULT_GRAPHICS_FEATURES, build).flags);
      }),
    );
  });

  it('collects unknown tokens from every layer it reads', () => {
    const { unknown } = resolveGraphicsFeatures({ build: 'x', stored: 'y', url: 'z', debugTools: true });
    expect(unknown).toEqual(['x', 'y', 'z']);
  });
});

describe('graduated defaults (group 1 of the proposal)', () => {
  it('turns each ready flag on from high; below it only the rower the player chose', () => {
    const ready = GRAPHICS_FEATURE_IDS.filter((id) => GRAPHICS_FEATURES[id].status === 'ready');
    // regional group (2026-12-24): building-variety, regional-roofs, regional-reeds, regional-trees, regional-hedgerows, garden-boundaries.
    // landscape variety group (2026-12-24): treeline-ridge, treeline-variants, townscape-variants, woodland-stands, margin-variants, card-core-shade, card-ground.
    // bank and water edge group (2026-12-24): bank-footing, bank-atlas-soft, shore-fill-edge, water-skirt, bank-lip.
    // season group (2026-12-24): kit-ground-season, winter-bare.
    // building look group (2026-12-24): regional-buildings, kit-facades, kit-textured, kit-weathering.
    // card tree group (2026-12-24): foliage-cards, treeline-cards.
    // older candidates (2026-12-24): bank-ashore, venue-facing, lake-clear, landmark-clear, grade-contrast, canopy-depth, ring-townscape, skyline-heights, landmark-kit.
    // light and sky group (2026-12-24): camera-framing, sky-ibl, scenery-pbr, taa-sharpen, upscale-sharp, low-clouds, meter-horizon, sky-offcentre-ray, sky-chroma, highlight-hue, ground-climate.
    // water group (2026-12-24): water-reflections, water-shoreline, water-body, wake-natural, water-caustics, hull-contact, water-capillary, water-glint, water-scatter, water-fine-ripples, water-crest-ripples, water-clouds-coarse, water-ssr-cull, water-far-calm, water-diffuse-light, water-caustics-warp, water-ssr-reach, water-scatter-graze, water-glint-smooth, water-caustics-shallow, water-glint-crests, water-canal-olive, water-ssr-contact, water-short-crests, water-ssr-low.
    // scenery five (2026-12-24): baked-ao, bank-fringe, leaf-photo, bank-grass, sprite-trees-off.
    // terraces pair (2026-12-24): osm-terraces, terraces-near.
    // The visible three (owner's decision, 2026-12-25): water-spectrum, parkland, glass-variety.
    // Ride start (owner's decision, 2026-12-25): ride-start-split, layout-steps.
    // ground-late (owner's decision, 2026-12-25).
    // embankment-scrub from medium (owner's decision, 2026-12-25).
    // governor-detail (owner's decision, 2026-12-25).
    // Gated to high and up (maintainer, 2026-12-26): low-clouds, water-ssr-low and
    // low-far-trees, which only changed basic and low, are gone.
    // Dead switches removed (maintainer, 2026-12-27): low-sun-lift and sky-sun-world
    // acted only where a tier lacked auto-exposure or the sky model; every
    // tier has both.
    // rower and boat group (2026-12-27): puppet-rower, boat-float, oar-water, ao-reach.
    // streets and parked cars (2026-12-30): house-grounds, mapped-ways, field-trails, way-furniture, regional-streets, regional-lamps, regional-cars.
    // The buildings push (2026-12-24 to 2026-12-30, merged 2026-12-30): its
    // flags graduated on low and now start at high like every other one.
    // north-german-fronts (2026-12-31): Hamburg's white render and red clinker.
    // medium-buildings and low-buildings (2027-01-01): the reduced building sets from medium and low.
    expect(ready.length).toBe(232);
    // The player's own choice of look shows on every tier (owner's decision, 2026-12-29).
    expect(graphicsFeaturesForTier('basic')['puppet-rower']).toBe(true);
    // The building flags held back to extra-high (1 Jan 2027) so high keeps its GPU time.
    for (const id of ready) expect(graphicsFeaturesForTier(GRAPHICS_FEATURES[id].minTier === 'extra-high' ? 'extra-high' : 'high')[id]).toBe(true);
  });
});

describe('browser access', () => {
  it('reads the ?gfx= switch and the stored pin', () => {
    const storage = memoryStorage({ [GRAPHICS_FEATURES_STORAGE_KEY]: 'taa' });
    const host = { location: { search: '?review=1&gfx=scenery-pbr,-taa' }, localStorage: storage };
    expect(readUrlGraphicsFeatureSpec(host)).toBe('scenery-pbr,-taa');
    expect(readStoredGraphicsFeatureSpec(host)).toBe('taa');
    // On top of the tier's graduated defaults: the build adds sky-ibl, the
    // URL scenery-pbr and takes taa off.
    const tierDefaults = enabledGraphicsFeatures(graphicsFeaturesForTier('high')).filter((id) => id !== 'taa');
    expect(new Set(enabledGraphicsFeatures(readGraphicsFeatures(host, 'high', true, 'sky-ibl').flags))).toEqual(
      new Set([...tierDefaults, 'scenery-pbr', 'sky-ibl']),
    );
  });

  it('ignores the stored pin and URL in production', () => {
    const host = {
      location: { search: '?gfx=all' },
      localStorage: memoryStorage({ [GRAPHICS_FEATURES_STORAGE_KEY]: 'all' }),
    };
    // Production keeps the tier's graduated defaults and nothing else.
    expect(enabledGraphicsFeatures(readGraphicsFeatures(host, 'extra-high', false, undefined).flags)).toEqual(
      enabledGraphicsFeatures(graphicsFeaturesForTier('extra-high')),
    );
  });

  it('treats a throwing storage as no pin', () => {
    const host = {
      localStorage: {
        getItem: () => {
          throw new Error('blocked');
        },
        setItem: () => {
          throw new Error('blocked');
        },
        removeItem: () => {
          throw new Error('blocked');
        },
      },
    };
    expect(readStoredGraphicsFeatureSpec(host)).toBeNull();
    expect(() => writeStoredGraphicsFeatures(host, DEFAULT_GRAPHICS_FEATURES)).not.toThrow();
    expect(readStoredGraphicsFeatureSpec(undefined)).toBeNull();
    expect(readUrlGraphicsFeatureSpec(undefined)).toBeNull();
  });

  it('writes a canonical pin and clears it with null', () => {
    const storage = memoryStorage();
    const host = { localStorage: storage };
    const flags = applyGraphicsFeatureSpec(DEFAULT_GRAPHICS_FEATURES, 'taa').flags;
    writeStoredGraphicsFeatures(host, flags);
    expect(storage.data.get(GRAPHICS_FEATURES_STORAGE_KEY)).toBe(formatGraphicsFeatureSpec(flags));
    writeStoredGraphicsFeatures(host, null);
    expect(storage.data.has(GRAPHICS_FEATURES_STORAGE_KEY)).toBe(false);
  });

  it('publishes the resolved set for the tooling, but not in production', () => {
    const applied = resolveGraphicsFeatures({ url: 'taa,bogus', debugTools: true });
    const target: Record<string, unknown> = {};
    publishGraphicsFeatures(target, applied, true);
    expect(target['__VIRTUALROW_GFX_FEATURES']).toEqual({ enabled: ['taa'], unknown: ['bogus'] });
    const prod: Record<string, unknown> = {};
    publishGraphicsFeatures(prod, applied, false);
    expect(prod).toEqual({});
  });
});

