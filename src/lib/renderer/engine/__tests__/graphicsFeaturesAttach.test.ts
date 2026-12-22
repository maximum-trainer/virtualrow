// Graphics-overhaul flags (docs/graphics-roadmap.md) reach the scene through
// `attach`: it resolves them per scene build from the tier and the developer
// overrides, hands them on as `RideSceneOpts.graphicsFeatures` (rideSceneTypes)
// and publishes the set for the capture tooling.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { attach } from '../attach';
import { resetWebGPUHealth } from '../health';
import { releaseTelemetry } from '../telemetry';
import type { RideSceneOpts } from '../rideSceneTypes';
import { DEFAULT_GRAPHICS_FEATURES, GRAPHICS_FEATURES_STORAGE_KEY, enabledGraphicsFeatures, graphicsFeaturesForTier } from '../../../scene/graphicsFeatures';
import { installGPUStub, makeMockAdapter, makeMockCanvas, makeMockGPU } from '../../__tests__/_mockWebGPU';

const published = () => (window as unknown as Record<string, unknown>)['__VIRTUALROW_GFX_FEATURES'];

describe('attach resolves the graphics flags for the scene', () => {
  beforeEach(() => {
    installGPUStub(makeMockGPU(makeMockAdapter()));
    resetWebGPUHealth();
    localStorage.clear();
    delete (window as unknown as Record<string, unknown>)['__VIRTUALROW_GFX_FEATURES'];
  });
  afterEach(() => {
    installGPUStub(undefined);
    releaseTelemetry();
    window.history.replaceState({}, '', '/');
    localStorage.clear();
  });

  const ride = async (tier: string) => {
    const renderer = (await attach(makeMockCanvas(), { testMode: true, tier })) as unknown as { dispose(): void };
    renderer.dispose();
  };

  it('publishes the graduated flags of the tier by default: the shipped look', async () => {
    await ride('medium');
    expect(published()).toEqual({ enabled: enabledGraphicsFeatures(graphicsFeaturesForTier('medium')), unknown: [] });
  });

  it('applies the stored pin, then the ?gfx= switch over it, and reports unknown names', async () => {
    localStorage.setItem(GRAPHICS_FEATURES_STORAGE_KEY, 'scenery-pbr,taa');
    window.history.replaceState({}, '', '/?gfx=-taa,sky-ibl,raytracing');
    await ride('high');
    const shown = published() as { enabled: string[]; unknown: string[] };
    const enabled = shown.enabled;
    expect(new Set(enabled)).toEqual(
      new Set([...enabledGraphicsFeatures(graphicsFeaturesForTier('high')).filter((id) => id !== 'taa'), 'scenery-pbr', 'sky-ibl']),
    );
    expect(enabled).not.toContain('taa');
    expect(shown.unknown).toEqual(['raytracing']);
  });

  it('types the scene option as the full flag record', () => {
    const opts: RideSceneOpts = { tier: 'low', graphicsFeatures: DEFAULT_GRAPHICS_FEATURES };
    expect(Object.keys(opts.graphicsFeatures ?? {})).toContain('scenery-pbr');
  });
});
