/// <reference types="@webgpu/types" />
import { describe, expect, it, vi } from 'vitest';

import { makeMockDevice } from '../../__tests__/_mockWebGPU';
import { createWaterSpectrum, spectrumSizeFor } from '../waterSpectrum';
import { createWaterMotion } from '../waterMotion';
import { createPuddleDecalState } from '../puddleDecals';
import type { FrameContext } from '../frameGraph';

/** `water-spectrum` — the pass that sums the wave set into the tiling slope texture. */

const encodeAt = (device: ReturnType<typeof makeMockDevice>, pass: { encode(ctx: FrameContext): void }, time: number): void => {
  pass.encode({ encoder: device.createCommandEncoder(), frame: { time } } as unknown as FrameContext);
};

describe('createWaterSpectrum', () => {
  it('a 256² tile at high and up, 128² below', () => {
    expect(spectrumSizeFor('extra-high')).toBe(256);
    expect(spectrumSizeFor('high')).toBe(256);
    expect(spectrumSizeFor('medium')).toBe(128);
    expect(spectrumSizeFor('low')).toBe(128);
    expect(spectrumSizeFor(undefined)).toBe(128);
  });

  it('sums the waves, then fills the mips down to 16², every frame', async () => {
    const device = makeMockDevice();
    const spectrum = await createWaterSpectrum(device, 'high');
    expect(device.__log.createdComputePipelines).toEqual(expect.arrayContaining(['water-spectrum-sum', 'water-spectrum-down']));
    encodeAt(device, spectrum.pass, 1.5);
    // 256 → 128 → 64 → 32 → 16: the sum and four mip steps.
    expect(device.__log.computeDispatches).toBe(5);
    encodeAt(device, spectrum.pass, 1.6);
    expect(device.__log.computeDispatches).toBe(10);
  });

  it('hands the tile to the water pass once', async () => {
    const spectrum = await createWaterSpectrum(makeMockDevice(), 'medium');
    const setSpectrum = vi.fn();
    spectrum.connect({ setSpectrum });
    expect(setSpectrum).toHaveBeenCalledTimes(1);
  });

  it('water motion runs it before the water only with the flag', async () => {
    const off = await createWaterMotion(makeMockDevice(), 'medium', createPuddleDecalState());
    expect(off.passes.map((p) => p.name)).not.toContain('water-spectrum');
    const on = await createWaterMotion(makeMockDevice(), 'medium', createPuddleDecalState(), undefined, null, true);
    expect(on.passes.map((p) => p.name)).toContain('water-spectrum');
    const setSpectrum = vi.fn();
    on.connect({ setSpectrum });
    expect(setSpectrum).toHaveBeenCalledTimes(1);
  });
});
