/**
 * Pins the WGSL constants block `sceneryFeatureWgsl` writes, byte for byte:
 * with no flags, with every flag it reads on, with each one on alone, and
 * with `window-surrounds` both with and without `window-detail`, at one and
 * four samples. Recorded before the function was split into named parts.
 */
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { sceneryFeatureWgsl } from '../lib/renderer/passes/sceneryMesh';
import { DEFAULT_GRAPHICS_FEATURES, type GraphicsFeature, type GraphicsFeatureFlags } from '../lib/scene/graphicsFeatures';

/** Every flag the block reads. */
const READ: readonly GraphicsFeature[] = [
  'bank-detail', 'brick-tones', 'canopy-depth', 'card-edge', 'card-shade', 'curtain-wall', 'eave-cornices',
  'eave-shade', 'flat-roofs', 'foliage-cards', 'glass-occlusion', 'glass-variety', 'ground-climate', 'ground-shops',
  'industrial-cladding', 'kit-ground-season', 'kit-weathering', 'masonry-palette', 'roof-eaves', 'roof-gardens',
  'roof-palette', 'sash-rails', 'scenery-pbr', 'shop-fit', 'shop-glass', 'sky-ibl', 'stone-trim', 'storey-bands',
  'street-doors', 'surround-fit', 'taa', 'terrace-units', 'terrain-cliffs', 'timber-trim', 'wall-bounce',
  'wall-variety', 'window-curtains', 'window-detail', 'window-reveals', 'window-surrounds', 'winter-bare',
  'works-colours',
];

const withOn = (names: readonly GraphicsFeature[]): GraphicsFeatureFlags => {
  const flags: Record<GraphicsFeature, boolean> = { ...DEFAULT_GRAPHICS_FEATURES };
  for (const n of names) flags[n] = true;
  return flags;
};

const digest = (s: string): string => createHash('sha256').update(s).digest('hex').slice(0, 16);

describe('sceneryFeatureWgsl characterisation', () => {
  it('writes the same block with no flags and with every flag it reads', () => {
    expect(sceneryFeatureWgsl(undefined)).toMatchSnapshot();
    expect(sceneryFeatureWgsl(withOn(READ), 4)).toMatchSnapshot();
  });

  it('writes the same block for each flag alone, at one and four samples', () => {
    const cases: Record<string, string> = {};
    for (const samples of [1, 4]) {
      cases[`none@${samples}`] = digest(sceneryFeatureWgsl(DEFAULT_GRAPHICS_FEATURES, samples));
      cases[`all@${samples}`] = digest(sceneryFeatureWgsl(withOn(READ), samples));
      for (const name of READ) cases[`${name}@${samples}`] = digest(sceneryFeatureWgsl(withOn([name]), samples));
      cases[`surrounds+detail@${samples}`] = digest(sceneryFeatureWgsl(withOn(['window-surrounds', 'window-detail']), samples));
    }
    expect(cases).toMatchSnapshot();
  });
});
