// #1141 FR1 — the frame record split out of `rideScene.ts`: the governor's
// render-scale ramp, pacing, render stats by group and the foliage counts.
import { describe, expect, it, vi } from 'vitest';
import { GROUPED_PASSES, createFrameStats, type FrameStatsTargets } from '../frameStats';
import { createTelemetry, releaseTelemetry } from '../telemetry';

const passes = (...names: string[]) => names.map((name) => ({ name })) as unknown as FrameStatsTargets['graph']['passes'];

const targets = (names: string[], boatVisible = true): FrameStatsTargets => ({
  graph: { passes: passes(...names) },
  gpuTimer: { gpuMs: 4 },
  boatPass: { boatVisible: { value: boatVisible }, ghostVisible: { value: false } } as unknown as FrameStatsTargets['boatPass'],
  sceneryMeshPass: { stats: { draws: 0, instances: 0, triangles: 0 } } as unknown as FrameStatsTargets['sceneryMeshPass'],
});

describe('createFrameStats', () => {
  it('counts the frame only once the graph is bound', () => {
    const telemetry = createTelemetry(() => undefined);
    const stats = createFrameStats({ telemetry, opts: { tier: 'medium' }, canShedCascades: true });
    stats.record(16, false, 0);
    expect(telemetry.frameStats.frame).toBe(0);
    stats.bind(targets(['shadow-0', 'sky', 'boat', 'sceneryMesh', 'postfx']));
    stats.record(16, false, 0);
    expect(telemetry.frameStats.frame).toBe(1);
    expect(telemetry.frameStats.dtMs).toBe(16);
    expect(telemetry.frameStats.gpuMs).toBe(4);
    releaseTelemetry();
  });

  it('publishes each pass\'s GPU time only when the timer times passes (gfx lab)', () => {
    const telemetry = createTelemetry(() => undefined);
    const stats = createFrameStats({ telemetry, opts: { tier: 'medium' }, canShedCascades: true });
    stats.bind(targets(['sky', 'postfx']));
    stats.record(16, false, 0);
    expect(telemetry.frameStats.passMs).toBeUndefined();
    stats.bind({ ...targets(['sky', 'postfx']), gpuTimer: { gpuMs: 4, perPass: true, passMs: { sky: 1.5, postfx: 2.5 } } });
    stats.record(16, false, 0);
    expect(telemetry.frameStats.passMs).toEqual({ sky: 1.5, postfx: 2.5 });
    releaseTelemetry();
  });

  it('a frame back from a hidden tab steps the simulation by nothing', () => {
    const telemetry = createTelemetry(() => undefined);
    const stats = createFrameStats({ telemetry, opts: { tier: 'medium' }, canShedCascades: true });
    stats.bind(targets(['sky']));
    stats.record(5000, true, 0);
    expect(telemetry.frameStats.simDtMs).toBe(0);
    expect(telemetry.framePacing.samples).toBe(0);
    releaseTelemetry();
  });

  it('leaves shadows, post-fx and a hidden boat out of the pass count', () => {
    const telemetry = createTelemetry(() => undefined);
    const stats = createFrameStats({ telemetry, opts: { tier: 'medium' }, canShedCascades: true });
    stats.bind(targets(['shadow-0', 'shadow-1', 'sky', 'boat', 'scenery', 'postfx'], false));
    stats.record(16, false, 0);
    // sky + scenery; the boat pass draws nothing with both boats hidden.
    expect(telemetry.renderStats.draws).toBe(2);
    // sky is the one pass outside the grouped counts.
    expect(telemetry.renderStats.drawCalls).toBe(1);
    expect(GROUPED_PASSES.has('scenery')).toBe(true);
    expect(GROUPED_PASSES.has('sky')).toBe(false);
    releaseTelemetry();
  });

  it('draws at the governor’s scale from the first frame', () => {
    const telemetry = createTelemetry(() => undefined);
    const stats = createFrameStats({ telemetry, opts: { tier: 'medium' }, canShedCascades: false });
    expect(stats.drawnScale).toBe(stats.governor.renderScale);
    stats.stepRenderScale(100);
    expect(stats.drawnScale).toBe(stats.governor.renderScale);
    releaseTelemetry();
  });

  it('reports the warm-up probe’s cost to the page once', () => {
    const telemetry = createTelemetry(() => undefined);
    const onWarmupCost = vi.fn();
    const stats = createFrameStats({ telemetry, opts: { tier: 'medium', onWarmupCost }, canShedCascades: true });
    stats.bind(targets(['sky']));
    for (let i = 0; i < 400; i += 1) stats.record(16, false, 0);
    expect(onWarmupCost.mock.calls.length).toBeLessThanOrEqual(1);
    releaseTelemetry();
  });

  it('reports the far-rung trees the mesh pass drew as __ROWER3D_FOLIAGE.farDrawn (#1184 FR1/FR6)', () => {
    const telemetry = createTelemetry(() => undefined);
    const stats = createFrameStats({ telemetry, opts: { tier: 'medium' }, canShedCascades: true });
    const t = targets(['sceneryMesh']);
    (t.sceneryMeshPass.stats as { farInstances: number }).farInstances = 37;
    stats.bind(t);
    stats.record(16, false, 0);
    expect(telemetry.foliage.farDrawn).toBe(37);
    releaseTelemetry();
  });
});
