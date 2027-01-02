import { describe, expect, it } from 'vitest';
import { GRAPHICS_FEATURES, applyGraphicsFeatureSpec, formatGraphicsFeatureSpec, LOW_BUILDING_FLAGS, MEDIUM_BUILDING_FLAGS, graphicsFeaturesForTier, resolveGraphicsFeatures } from '../lib/scene/graphicsFeatures';

describe('low-buildings (graphicsFeatures)', () => {
  it('is on from low (graduated 1 Jan 2027), off on basic, which draws no houses', () => {
    expect(graphicsFeaturesForTier('basic')['low-buildings']).toBe(false);
    for (const id of LOW_BUILDING_FLAGS) expect(graphicsFeaturesForTier('basic')[id]).toBe(false);
    for (const tier of ['low', 'medium', 'high', 'extra-high', 'ultra'] as const) {
      for (const id of LOW_BUILDING_FLAGS) expect(graphicsFeaturesForTier(tier)[id], `${tier} ${id}`).toBe(true);
    }
  });

  it('leaves the per-vertex palettes out: they cost 0.01-0.02 ms at low', () => {
    const low = graphicsFeaturesForTier('low');
    for (const id of ['masonry-palette', 'roof-palette', 'brick-tones', 'stone-trim'] as const) {
      expect(LOW_BUILDING_FLAGS).not.toContain(id);
      expect(low[id]).toBe(false);
    }
  });

  it('turns only colours and placement fixes on at low: no detail model, no extra instance', () => {
    const { flags } = resolveGraphicsFeatures({ tier: 'low', url: 'low-buildings', debugTools: true });
    for (const id of LOW_BUILDING_FLAGS) expect(flags[id]).toBe(true);
    for (const id of ['house-porches', 'house-balconies', 'half-timber', 'osm-terraces', 'town-aprons', 'roof-clutter', 'window-detail', 'shop-fronts'] as const) expect(flags[id]).toBe(false);
  });

  it('is a subset of the medium set, of ready flags, each once', () => {
    expect(new Set(LOW_BUILDING_FLAGS).size).toBe(LOW_BUILDING_FLAGS.length);
    for (const id of LOW_BUILDING_FLAGS) {
      expect(GRAPHICS_FEATURES[id].status).toBe('ready');
      expect(MEDIUM_BUILDING_FLAGS).toContain(id);
    }
  });

  it('a stored canonical spec keeps a member off under low-buildings', () => {
    const { flags } = resolveGraphicsFeatures({ tier: 'low', url: 'low-buildings,-footprint-fit', debugTools: true });
    const again = applyGraphicsFeatureSpec(graphicsFeaturesForTier('ultra'), formatGraphicsFeatureSpec(flags)).flags;
    expect(again).toEqual(flags);
    expect(again['footprint-fit']).toBe(false);
  });
});

describe('low-buildings reads the tags', () => {
  it('names bundle-tag-kinds, or regional-architecture finds no institution to build in masonry', () => {
    expect(LOW_BUILDING_FLAGS).toContain('bundle-tag-kinds');
    expect(LOW_BUILDING_FLAGS).toContain('regional-architecture');
  });
});

describe('medium-buildings takes the regional architecture', () => {
  it('names regional-architecture and lone-aprons', () => {
    expect(MEDIUM_BUILDING_FLAGS).toContain('regional-architecture');
    expect(MEDIUM_BUILDING_FLAGS).toContain('lone-aprons');
  });
});
