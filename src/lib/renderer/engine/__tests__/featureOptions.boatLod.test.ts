import { describe, expect, it } from 'vitest';
import { applyGraphicsFeatureSpec, DEFAULT_GRAPHICS_FEATURES } from '../../../scene/graphicsFeatures';
import { sceneryLoaderFeatures } from '../featureOptions';

describe('featureOptions: boat-lod', () => {
  const boatLod = (spec: string) => sceneryLoaderFeatures(applyGraphicsFeatureSpec(DEFAULT_GRAPHICS_FEATURES, spec).flags).boatLod;

  it('loads the crews’ lighter models only with the flag on', () => {
    expect(boatLod('puppet-rower')).toBe(false);
    expect(boatLod('puppet-rower,boat-lod')).toBe(true);
    expect(sceneryLoaderFeatures(undefined).boatLod).toBe(false);
  });
});
