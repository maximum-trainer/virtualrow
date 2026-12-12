// #1149 — `cpuMs` is the engine's frame cost. Summarising the 600-frame pacing
// window (an in-place sort, every frame) is telemetry, so it is not counted:
// at 4x CPU it showed up as ~2 ms of the frames the low-end spec measures.
import { afterEach, describe, expect, it, vi } from 'vitest';

let clock = 0;
vi.mock('../framePacing', async (importOriginal) => {
  const real = await importOriginal<typeof import('../framePacing')>();
  return {
    ...real,
    summariseFramePacing: (...args: Parameters<typeof real.summariseFramePacing>) => {
      clock += 40;
      return real.summariseFramePacing(...args);
    },
  };
});

import { createFrameStats, type FrameStatsTargets } from '../frameStats';
import { createTelemetry, releaseTelemetry } from '../telemetry';

const targets: FrameStatsTargets = {
  graph: { passes: [{ name: 'sky' }] },
  gpuTimer: { gpuMs: 4 },
  boatPass: { boatVisible: { value: true }, ghostVisible: { value: false } },
  sceneryMeshPass: { stats: { draws: 0, instances: 0, triangles: 0 } },
} as unknown as FrameStatsTargets;

afterEach(() => {
  vi.restoreAllMocks();
  releaseTelemetry();
});

describe('cpuMs window (#1149)', () => {
  it('does not count the pacing summary, which still updates every frame', () => {
    vi.spyOn(performance, 'now').mockImplementation(() => clock);
    const telemetry = createTelemetry(() => undefined);
    const stats = createFrameStats({ telemetry, opts: { tier: 'low' }, canShedCascades: true });
    stats.bind(targets);
    clock = 1000;
    const cpuStart = clock;
    clock += 5; // the frame's own work
    stats.record(16, false, cpuStart);
    expect(telemetry.frameStats.cpuMs).toBe(5);
    expect(telemetry.framePacing.samples).toBe(1);
  });
});
