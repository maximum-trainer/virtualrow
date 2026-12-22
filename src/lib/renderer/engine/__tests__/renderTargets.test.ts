import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { installGPUStub, makeMockAdapter, makeMockCanvas, makeMockDevice, makeMockGPU } from '../../__tests__/_mockWebGPU';
import type { PerformanceTier } from '../shadowConfig';
import type { FrameContext } from '../frameGraph';
import { createRenderTargets } from '../renderTargets';
import type { TelemetryHandles } from '../telemetry';

/** The passes one resolve draws at `tier`, or null where the tier has no resolve pass. */
const resolvePassesAt = async (tier: PerformanceTier): Promise<readonly string[] | null> => {
  const device = makeMockDevice();
  const targets = createRenderTargets({
    canvas: makeMockCanvas(),
    device,
    format: 'rgba16float',
    telemetry: { surface: {} } as unknown as TelemetryHandles,
    opts: { tier },
  });
  const pass = await targets.createResolvePass();
  pass?.encode({ encoder: device.createCommandEncoder() } as unknown as FrameContext);
  targets.dispose();
  return pass ? device.__log.encoderPasses : null;
};

describe('renderTargets: what the MSAA resolve copies', () => {
  beforeEach(() => installGPUStub(makeMockGPU(makeMockAdapter())));
  afterEach(() => installGPUStub(undefined));

  it('high and extra-high resolve colour and the depth that SSAO and DOF read', async () => {
    for (const tier of ['high', 'extra-high'] as const) {
      expect(await resolvePassesAt(tier), tier).toEqual(['msaa-colour-resolve', 'msaa-depth-resolve']);
    }
  });

  it('medium resolves colour only: nothing there reads the depth', async () => {
    expect(await resolvePassesAt('medium')).toEqual(['msaa-colour-resolve']);
  });

  it('basic and low draw single-sample, so there is nothing to resolve', async () => {
    for (const tier of ['basic', 'low'] as const) expect(await resolvePassesAt(tier), tier).toBeNull();
  });
});
