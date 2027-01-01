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

  it('counts the land the bank pass drew, frame by frame (`terrain-heightmap`)', () => {
    const telemetry = createTelemetry(() => undefined);
    const stats = createFrameStats({ telemetry, opts: { tier: 'medium' }, canShedCascades: true });
    const drawn = { draws: 9, triangles: 5000 };
    stats.bind({ ...targets(['bank', 'sceneryMesh']), bankPass: { terrain: { drawn, drawTiles: () => undefined, treelineY: 0 } } });
    stats.record(16, false, 0);
    expect(telemetry.renderStats.triangles).toBe(5000);
    drawn.triangles = 700;
    stats.record(16, false, 0);
    expect(telemetry.renderStats.triangles).toBe(700);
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

// `governor-detail` — no hard removals (owner, 2026-12-25): the detail
// distance moves in no faster than the boat moves forward, so what is in
// view ahead stays; a boat at rest changes nothing.
describe('createFrameStats: ground detail (governor-detail)', () => {
  const run = (canShedDetail: boolean, gpuMs: number, ms: number, metresPerSecond: number) => {
    let clock = 0;
    const spy = vi.spyOn(performance, 'now').mockImplementation(() => clock);
    const telemetry = createTelemetry(() => undefined);
    const stats = createFrameStats({ telemetry, opts: { tier: 'medium' }, canShedCascades: false, canShedDetail });
    const sent: { k: number; x: number }[] = [];
    stats.bind({
      ...targets(['sceneryMesh']),
      gpuTimer: { gpuMs },
      sceneryMeshPass: { stats: { draws: 0, instances: 0, triangles: 0 }, setDetailDistanceScale: (k: number) => sent.push({ k, x: telemetry.pos.x }) } as unknown as FrameStatsTargets['sceneryMeshPass'],
    });
    for (; clock < ms; clock += 16.7) {
      telemetry.pos.x += metresPerSecond * 0.0167;
      stats.record(16.7, false, clock);
    }
    const detailScale = telemetry.surface.detailScale;
    releaseTelemetry();
    spy.mockRestore();
    return { sent, detailScale };
  };

  it('leaves the detail at its full distance without the flag, however heavy the frame', () => {
    const { sent, detailScale } = run(false, 40, 30_000, 4.5);
    expect(sent.every(({ k }) => k === 1)).toBe(true);
    expect(detailScale).toBe(1);
  });

  it('with the flag, a heavy frame on the move draws the detail nearer in steps, down to the shed scale', async () => {
    const { DETAIL_SHED_SCALE } = await import('../../plan/gpuGovernor');
    const { sent, detailScale } = run(true, 40, 60_000, 4.5);
    const ks = sent.map(({ k }) => k);
    expect(ks[0]).toBe(1);
    expect(ks[ks.length - 1]).toBe(DETAIL_SHED_SCALE);
    expect(ks.length).toBeGreaterThan(3);
    for (let i = 1; i < ks.length; i += 1) expect(ks[i]!).toBeLessThan(ks[i - 1]!);
    expect(detailScale).toBe(DETAIL_SHED_SCALE);
  });

  it('never draws the detail nearer faster than the boat moves', async () => {
    const { DETAIL_DRAW_METRES } = await import('../../plan/sceneryDrawDistance');
    const { sent } = run(true, 40, 60_000, 4.5);
    for (let i = 1; i < sent.length; i += 1) {
      const fell = (sent[i - 1]!.k - sent[i]!.k) * DETAIL_DRAW_METRES;
      const moved = sent[i]!.x - sent[i - 1]!.x;
      expect(fell).toBeLessThanOrEqual(moved + 1e-6);
    }
  });

  it('with the boat at rest, removes nothing however heavy the frame', () => {
    const { sent } = run(true, 40, 60_000, 0);
    expect(sent.every(({ k }) => k === 1)).toBe(true);
  });

  it('with the flag, a light frame keeps the full distance', () => {
    const { sent } = run(true, 4, 30_000, 4.5);
    expect(sent.every(({ k }) => k === 1)).toBe(true);
  });
});
