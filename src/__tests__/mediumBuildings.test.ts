import { describe, expect, it } from 'vitest';
import { GRAPHICS_FEATURES, applyGraphicsFeatureSpec, formatGraphicsFeatureSpec, MEDIUM_BUILDING_FLAGS, graphicsFeaturesForTier, resolveGraphicsFeatures } from '../lib/scene/graphicsFeatures';

describe('medium-buildings (graphicsFeatures)', () => {
  it('is on from medium (graduated 1 Jan 2027), off below', () => {
    for (const tier of ['basic', 'low'] as const) {
      expect(graphicsFeaturesForTier(tier)['medium-buildings']).toBe(false);
    }
    for (const tier of ['medium', 'high', 'extra-high', 'ultra'] as const) {
      expect(graphicsFeaturesForTier(tier)['medium-buildings']).toBe(true);
      for (const id of MEDIUM_BUILDING_FLAGS) expect(graphicsFeaturesForTier(tier)[id], `${tier} ${id}`).toBe(true);
    }
  });

  it('keeps the instance-heavy flags off at medium', () => {
    const medium = graphicsFeaturesForTier('medium');
    for (const id of ['terrace-tiling', 'large-perimeter', 'roof-clutter', 'window-detail', 'town-aprons'] as const) expect(medium[id]).toBe(false);
  });

  it('turns the reduced building set on at medium when asked for', () => {
    const { flags } = resolveGraphicsFeatures({ tier: 'medium', url: 'medium-buildings', debugTools: true });
    for (const id of MEDIUM_BUILDING_FLAGS) expect(flags[id]).toBe(true);
    // The instance-heavy ones stay off: row tiling, perimeter blocks, roof clutter.
    for (const id of ['osm-terraces', 'terrace-tiling', 'large-perimeter', 'roof-clutter', 'window-detail'] as const) expect(flags[id]).toBe(false);
  });

  it('names only ready building flags, each once', () => {
    expect(new Set(MEDIUM_BUILDING_FLAGS).size).toBe(MEDIUM_BUILDING_FLAGS.length);
    for (const id of MEDIUM_BUILDING_FLAGS) expect(GRAPHICS_FEATURES[id].status).toBe('ready');
  });

  it('lets a later layer still turn one of them off', () => {
    const { flags } = resolveGraphicsFeatures({ tier: 'medium', url: 'medium-buildings,-half-timber', debugTools: true });
    expect(flags['half-timber']).toBe(false);
    expect(flags['oriel-fronts']).toBe(true);
  });

  it('a stored canonical spec keeps a member off under medium-buildings', () => {
    const { flags } = resolveGraphicsFeatures({ tier: 'medium', url: 'medium-buildings,-house-dormers', debugTools: true });
    const again = applyGraphicsFeatureSpec(graphicsFeaturesForTier('ultra'), formatGraphicsFeatureSpec(flags)).flags;
    expect(again).toEqual(flags);
    expect(again['house-dormers']).toBe(false);
  });
});
