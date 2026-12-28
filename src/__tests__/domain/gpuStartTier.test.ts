// #1691 FR2 — Auto's starting estimate from what the browser says about the GPU.
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import {
  REFERENCE_BACKING_PIXELS,
  adapterFingerprint,
  estimateStartTier,
  gpuClassOf,
  type GpuProfile,
} from '../../lib/domain/gpuStartTier';
import { PROBE_TIERS } from '../../lib/domain/tierProbeSearch';
import { tierRank } from '../../lib/domain/performanceTier';
import samples from '../fixtures/gpuAdapterInfo.json';

const laptop = (vendor: string, architecture: string, extra: Partial<GpuProfile> = {}): GpuProfile => ({
  vendor,
  architecture,
  device: '',
  description: '',
  maxTextureDimension2D: 16384,
  backingPixels: REFERENCE_BACKING_PIXELS,
  handheld: false,
  ...extra,
});

describe('gpuClassOf', () => {
  it('reads the architecture whatever its spelling (Dawn writes "Gen 12 LP", Chrome reports "gen-12lp")', () => {
    expect(gpuClassOf('intel', 'gen-12lp')).toBe(gpuClassOf('Intel', 'Gen 12 LP'));
    expect(gpuClassOf('qualcomm', 'adreno-7xx')).toBe('qualcomm/adreno7xx');
  });

  it('an empty or unknown architecture is the vendor alone', () => {
    expect(gpuClassOf('apple', '')).toBe('apple/');
    expect(gpuClassOf('', '')).toBe('/');
  });
});

describe('estimateStartTier', () => {
  it("Dan's laptop: Intel gen-9 starts at medium, the RTX 2070 (Turing) at extra-high (#1629 measured)", () => {
    expect(estimateStartTier(laptop('intel', 'gen-9')).tier).toBe('medium');
    expect(estimateStartTier(laptop('nvidia', 'turing')).tier).toBe('extra-high');
  });

  it('an unknown adapter keeps the pre-#1691 start, medium, and says it guessed', () => {
    const e = estimateStartTier(laptop('', ''));
    expect(e.tier).toBe('medium');
    expect(e.source).toBe('default');
    expect(estimateStartTier(laptop('some-new-vendor', 'mystery')).source).toBe('default');
  });

  it('phones and tablets start no higher than high', () => {
    expect(estimateStartTier(laptop('nvidia', 'lovelace', { handheld: true })).tier).toBe('high');
    expect(estimateStartTier(laptop('qualcomm', 'adreno-8xx', { handheld: true })).tier).toBe('high');
  });

  it('Apple GPUs: a Mac starts at high, an iPhone or iPad at medium', () => {
    expect(estimateStartTier(laptop('apple', '')).tier).toBe('high');
    expect(estimateStartTier(laptop('apple', 'metal-3', { handheld: true })).tier).toBe('medium');
  });

  it('a GPU that cannot make an 8K texture starts no higher than low', () => {
    expect(estimateStartTier(laptop('nvidia', 'turing', { maxTextureDimension2D: 4096 })).tier).toBe('low');
  });

  it('a 4K screen starts two tiers lower than a 1080p one', () => {
    const at1080 = estimateStartTier(laptop('amd', 'rdna-2'));
    const at4k = estimateStartTier(laptop('amd', 'rdna-2', { backingPixels: 3840 * 2160 }));
    expect(tierRank(at1080.tier) - tierRank(at4k.tier)).toBe(2);
  });

  it('never picks ultra (Auto stops at extra-high)', () => {
    fc.assert(
      fc.property(fc.constantFrom(...samples.map((s) => s)), fc.boolean(), (s, handheld) => {
        const tier = estimateStartTier(laptop(s.vendor, s.architecture, { handheld })).tier;
        expect(PROBE_TIERS).toContain(tier);
      }),
    );
  });

  it('law: more pixels never raises the starting tier', () => {
    fc.assert(
      fc.property(
        fc.constantFrom(...samples),
        fc.boolean(),
        fc.integer({ min: 100_000, max: 20_000_000 }),
        fc.integer({ min: 0, max: 20_000_000 }),
        (s, handheld, a, extra) => {
          const base = laptop(s.vendor, s.architecture, { handheld });
          const fewer = estimateStartTier({ ...base, backingPixels: a }).tier;
          const more = estimateStartTier({ ...base, backingPixels: a + extra }).tier;
          expect(tierRank(more)).toBeLessThanOrEqual(tierRank(fewer));
        },
      ),
    );
  });

  it('law: being a phone or tablet never raises the starting tier', () => {
    fc.assert(
      fc.property(fc.constantFrom(...samples), (s) => {
        const desk = estimateStartTier(laptop(s.vendor, s.architecture)).tier;
        const hand = estimateStartTier(laptop(s.vendor, s.architecture, { handheld: true })).tier;
        expect(tierRank(hand)).toBeLessThanOrEqual(tierRank(desk));
      }),
    );
  });

  it('every sample adapter in the support-matrix fixture is recognised', () => {
    for (const s of samples) {
      const e = estimateStartTier(laptop(s.vendor, s.architecture, { handheld: s.handheld }));
      expect(e.source, `${s.vendor} ${s.architecture}`).toBe(s.vendor === '' ? 'default' : 'adapter');
    }
  });
});

describe('adapterFingerprint', () => {
  it('changes when Chrome moves from the Intel iGPU to the NVIDIA dGPU', () => {
    const intel = adapterFingerprint({ vendor: 'intel', architecture: 'gen-9', device: '', description: '' });
    const nvidia = adapterFingerprint({ vendor: 'nvidia', architecture: 'turing', device: '', description: '' });
    expect(intel).not.toBe(nvidia);
  });

  it('is null when the browser says nothing about the GPU (nothing to compare)', () => {
    expect(adapterFingerprint({ vendor: '', architecture: '', device: '', description: '' })).toBeNull();
  });
});
