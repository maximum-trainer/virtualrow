import { describe, it, expect, beforeEach } from 'vitest';
import { flushSync } from 'svelte';
import {
  GraphicsQualityStore,
  GRAPHICS_QUALITY_STORAGE_KEY,
  GRAPHICS_QUALITY_OPTIONS,
  migrateLegacyQuality,
} from '../lib/ui/graphicsQuality.svelte';
import { tierCapsFor } from '../lib/renderer/engine/tierCaps';

/**
 * Runes port of useGraphicsQuality (#455 FR5). Same storage key and migration,
 * so a rower's remembered tier survives the #542 rebuild.
 */
describe('GraphicsQualityStore (#542 port of useGraphicsQuality)', () => {
  beforeEach(() => localStorage.clear());

  it('promises shadows only at tiers that cast them', () => {
    const hintFor = (tier: string) => GRAPHICS_QUALITY_OPTIONS.find((o) => o.value === tier)?.hint;
    for (const tier of ['basic', 'low'] as const) {
      expect(tierCapsFor(tier).drawShadows).toBe(false);
      expect(hintFor(tier)).toMatch(/^No shadows/);
    }
    expect(tierCapsFor('medium').drawShadows).toBe(true);
    expect(hintFor('medium')).toMatch(/^Shadows/);
  });

  it('offers auto plus every tier, ultra at the top (#455 FR6)', () => {
    expect(GRAPHICS_QUALITY_OPTIONS.map((o) => o.value)).toEqual([
      'auto',
      'basic',
      'low',
      'medium',
      'high',
      'extra-high',
      'ultra',
    ]);
  });

  it('keeps a stored ultra choice', () => {
    expect(migrateLegacyQuality('ultra')).toBe('ultra');
  });

  it('migrates the legacy three-tier values on read (#455 D3)', () => {
    expect(migrateLegacyQuality('low')).toBe('basic');
    expect(migrateLegacyQuality('high')).toBe('extra-high');
    expect(migrateLegacyQuality('auto')).toBe('auto');
    expect(migrateLegacyQuality('medium')).toBe('medium');
    expect(migrateLegacyQuality('nonsense')).toBe('auto');
    expect(migrateLegacyQuality(null)).toBe('auto');
  });

  it('defaults to auto with nothing stored', () => {
    expect(new GraphicsQualityStore().quality).toBe('auto');
  });

  it('seeds from a migrated stored value', () => {
    localStorage.setItem(GRAPHICS_QUALITY_STORAGE_KEY, 'high');
    expect(new GraphicsQualityStore().quality).toBe('extra-high');
  });

  it('persists the rower’s choice under the same key', () => {
    const store = new GraphicsQualityStore();
    store.setQuality('low');
    expect(store.quality).toBe('low');
    expect(localStorage.getItem(GRAPHICS_QUALITY_STORAGE_KEY)).toBe('low');
  });

  it('ignores an invalid value', () => {
    const store = new GraphicsQualityStore();
    store.setQuality('bogus' as never);
    expect(store.quality).toBe('auto');
  });

  it('hands the engine undefined for auto and the tier otherwise', () => {
    const cleanup = $effect.root(() => {
      const store = new GraphicsQualityStore();
      flushSync();
      expect(store.performanceMode).toBeUndefined();
      store.setQuality('high');
      flushSync();
      expect(store.performanceMode).toBe('high');
    });
    cleanup();
  });

  it('exposes an independent distance axis defaulting to auto (#591-fu P2c)', () => {
    const store = new GraphicsQualityStore();
    expect(store.distance).toBe('auto');
    expect(store.quality).toBe('auto');
  });

  it('each axis persists under its own storage key', () => {
    const store = new GraphicsQualityStore();
    store.setQuality('high');
    store.setDistance('medium');
    expect(localStorage.getItem('virtualrow:graphics-quality')).toBe('high');
    expect(localStorage.getItem('virtualrow:graphics-distance')).toBe('medium');
    expect(store.quality).toBe('high');
    expect(store.distance).toBe('medium');
  });

  it('setDistance ignores invalid values just like setQuality', () => {
    const store = new GraphicsQualityStore();
    store.setDistance('bogus' as never);
    expect(store.distance).toBe('auto');
  });

  it('distance seeds from a migrated legacy value stored under the distance key', () => {
    localStorage.setItem('virtualrow:graphics-distance', 'low');
    expect(new GraphicsQualityStore().distance).toBe('basic');
  });

  it('distanceMode mirrors performanceMode auto → undefined mapping', () => {
    const cleanup = $effect.root(() => {
      const store = new GraphicsQualityStore();
      flushSync();
      expect(store.distanceMode).toBeUndefined();
      store.setDistance('high');
      flushSync();
      expect(store.distanceMode).toBe('high');
    });
    cleanup();
  });

  it('the two axes are independent — moving one leaves the other alone', () => {
    const store = new GraphicsQualityStore();
    store.setQuality('low');
    expect(store.distance).toBe('auto');
    store.setDistance('extra-high');
    expect(store.quality).toBe('low');
  });

  describe('#1548 a five-tier choice survives a reload', () => {
    it('FR1 Low and High come back as Low and High from the same storage', () => {
      const store = new GraphicsQualityStore();
      store.setQuality('low');
      store.setDistance('high');
      const reloaded = new GraphicsQualityStore();
      expect(reloaded.quality).toBe('low');
      expect(reloaded.distance).toBe('high');
    });

    it('FR1 survives any number of reloads', () => {
      new GraphicsQualityStore().setQuality('high');
      new GraphicsQualityStore();
      new GraphicsQualityStore();
      expect(new GraphicsQualityStore().quality).toBe('high');
    });

    it('FR2 a pre-#455 three-tier value is migrated once, then kept', () => {
      localStorage.setItem(GRAPHICS_QUALITY_STORAGE_KEY, 'low');
      expect(new GraphicsQualityStore().quality).toBe('basic');
      expect(localStorage.getItem(GRAPHICS_QUALITY_STORAGE_KEY)).toBe('basic');
      expect(new GraphicsQualityStore().quality).toBe('basic');
    });

    it('FR2 a migrated user who then picks Low keeps Low', () => {
      localStorage.setItem(GRAPHICS_QUALITY_STORAGE_KEY, 'high');
      const store = new GraphicsQualityStore();
      expect(store.quality).toBe('extra-high');
      store.setQuality('low');
      expect(new GraphicsQualityStore().quality).toBe('low');
    });
  });
});
