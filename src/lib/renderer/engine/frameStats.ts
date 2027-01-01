/**
 * #1141 FR1 — a frame's cost and pacing: the GPU-time governor (#1187) and
 * the render-scale ramp it drives, the frame-pacing and GPU-time windows,
 * the render stats by group, the debug panel's numbers and the row's frame
 * record, and the foliage counts.
 *
 * Split out of `rideScene.ts`. `createFrameStats` is built where the scene
 * built its governor, so the warm-up probe's clock starts at the same moment;
 * the passes it counts are bound once the frame graph exists.
 */

/// <reference types="@webgpu/types" />

import { DETAIL_DRAW_METRES } from '../plan/sceneryDrawDistance';
import type { BoatPass } from '../passes/boat';
import type { BankPass } from '../passes/bank';
import type { SceneryMeshPass } from '../passes/sceneryMesh';
import { createDisplayInterval, createGpuGovernor, type GovernorAction } from '../plan/gpuGovernor';
import { recordRenderStats } from '../renderStats';
import { noteRowGovernorStep, noteRowTierDropDue, readRowGeneration, recordRowFrame, setRowRenderScale } from '../rowPerformance';
import { testSeamsEnabled } from '../../deployEnv';
import { speciesDrawnOf } from './foliageSummary';
import type { FrameGraph } from './frameGraph';
import { SIM_DT_CLAMP_MS, createFramePacing, recordFrameDt, summariseFramePacing } from './framePacing';
import { assembleRenderStats, emptyPanelStats, writePanelStats } from './frameRenderStats';
import type { GpuFrameTimer } from './gpuFrameTimer';
import type { RideSceneOpts } from './rideSceneTypes';
import type { TelemetryHandles } from './telemetry';
import { hasLowerTier, resolvedTier } from './tierCaps';

/** #737 FR3 — passes whose draws `renderStats.groups` already counts one by one. */
export const GROUPED_PASSES: ReadonlySet<string> = new Set(['scenery', 'sceneryMesh', 'buildings']);

/**
 * #1187 FR5 — a render-scale change lands over this long, in a few smaller
 * steps, so the picture softens rather than pops.
 */
const RENDER_SCALE_RAMP_MS = 300;
const RENDER_SCALE_RAMP_STEPS = 3;

/**
 * `governor-detail` — no hard removals (owner, 2026-12-25): the detail
 * distance moves no faster than the boat does. Ahead, what is in view comes
 * nearer faster than the limit falls back, so it stays; only detail that
 * would come into view is held back, and what is passed leaves behind. A
 * boat at rest changes nothing. The pass is told in steps of this much scale
 * (a few small uniform writes each).
 */
const DETAIL_SEND_STEP = 0.02;

/** #1187 FR5 — the test seam that stands in for the GPU timer (`__ROWER3D_FORCE_GPU_MS`). */
const readForcedGpuMs = (): number | null => {
  const g = globalThis as unknown as { window?: Record<string, unknown> };
  const w = g.window;
  if (!w || !testSeamsEnabled(w)) return null;
  const v = w['__ROWER3D_FORCE_GPU_MS'];
  return typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : null;
};

/** #1187 FR1 — frames in the panel's GPU-time window, and how often it is re-sorted. */
const GPU_WINDOW_FRAMES = 120;
const GPU_SUMMARY_EVERY_FRAMES = 15;

/**
 * #1187 — the display's frame interval, kept across scenes: the tier probe
 * rebuilds the scene at each candidate tier, and each judges its warm-up
 * against the display the scenes before it measured.
 */
const pageDisplayInterval = createDisplayInterval();

/** Internal clock used by the test harness. */
const now = (): number =>
  typeof performance !== 'undefined' ? performance.now() : Date.now();

export interface FrameStatsDeps {
  telemetry: TelemetryHandles;
  opts: Pick<RideSceneOpts, 'tier' | 'onWarmupCost'>;
  /** The shadow atlas holds more than one cascade, so the governor may shed one. */
  canShedCascades: boolean;
  /** `governor-detail` — the governor may draw ground detail nearer before the picture softens. */
  canShedDetail?: boolean;
}

/** What the frame record counts, bound once the frame graph is built. */
export interface FrameStatsTargets {
  graph: Pick<FrameGraph, 'passes'>;
  gpuTimer: Pick<GpuFrameTimer, 'gpuMs'> & Partial<Pick<GpuFrameTimer, 'perPass' | 'passMs'>> | null;
  boatPass: Pick<BoatPass, 'boatVisible' | 'ghostVisible'>;
  bankPass?: Pick<BankPass, 'terrain'>;
  sceneryMeshPass: Pick<SceneryMeshPass, 'stats'> & Partial<Pick<SceneryMeshPass, 'setDetailDistanceScale'>>;
}

export type FrameStats = ReturnType<typeof createFrameStats>;

export const createFrameStats = (deps: FrameStatsDeps) => {
  const { telemetry, opts } = deps;
  // #1187 FR5 — the GPU-time governor: render scale first, then a far
  // cascade where shedding it pays, then a tier on the next row. Per scene,
  // so a device-lost rebuild starts it fresh.
  // #1187 FR6 — its first timed frames, drawn behind the loading screen, are
  // the warm-up probe of this tier's real cost.
  const governor = createGpuGovernor({
    nowMs: now(),
    canShedCascades: deps.canShedCascades,
    canShedDetail: deps.canShedDetail === true,
    probe: true,
    // Basic is the floor: no tier below it to ask the next row for.
    canDropTier: hasLowerTier(opts.tier),
    display: pageDisplayInterval,
    // #1149 FR5 / D1149-a — a sustained CPU breach of this tier's budget
    // asks for the same tier step.
    tier: resolvedTier(opts.tier),
  });
  let governorRow = readRowGeneration();
  let warmupCostSent = false;
  // The scale drawn now, ramping toward the governor's over RENDER_SCALE_RAMP_MS.
  let drawnScale = governor.renderScale;
  let rampFrom = drawnScale;
  let rampStartMs = 0;
  setRowRenderScale(drawnScale);
  // `governor-detail` — the detail scale drawn now, moving toward the governor's
  // as the boat moves (DETAIL_SEND_STEP).
  let drawnDetail = governor.detailScale;
  let detailSent = -1;
  let lastX: number | null = null;
  let lastZ = 0;
  /** Move the drawn detail scale toward the governor's by the metres the boat moved, and hand it on. */
  const stepDetailScale = (pass: FrameStatsTargets['sceneryMeshPass']): void => {
    const { x, z } = telemetry.pos;
    const moved = lastX === null ? 0 : Math.hypot(x - lastX, z - lastZ);
    lastX = x;
    lastZ = z;
    const target = governor.detailScale;
    if (drawnDetail !== target) {
      // A jump (a reset, a new course) is no motion to pace by.
      const reach = moved < DETAIL_DRAW_METRES ? moved / DETAIL_DRAW_METRES : 0;
      drawnDetail = drawnDetail > target ? Math.max(target, drawnDetail - reach) : Math.min(target, drawnDetail + reach);
    }
    if (detailSent < 0 || drawnDetail === target ? drawnDetail !== detailSent : Math.abs(drawnDetail - detailSent) >= DETAIL_SEND_STEP) {
      detailSent = drawnDetail;
      pass.setDetailDistanceScale?.(drawnDetail);
    }
    telemetry.surface.detailScale = detailSent;
  };
  const pacing = createFramePacing();
  // #1187 FR1 — the panel's GPU time: a median over the last ~2 s of frames,
  // re-summarised every few frames rather than sorted each one.
  const gpuWindow = createFramePacing(GPU_WINDOW_FRAMES);
  const gpuSummary = summariseFramePacing(gpuWindow);
  const panelStats = emptyPanelStats();
  let targets: FrameStatsTargets | null = null;
  const bind = (passes: FrameStatsTargets): void => {
    targets = passes;
  };

  /** #1187 FR5 — step the drawn render scale toward the governor's, at the frame's start. */
  const stepRenderScale = (cpuStart: number): void => {
  if (drawnScale !== governor.renderScale) {
    const target = governor.renderScale;
    if (rampStartMs === 0) {
      rampStartMs = cpuStart;
      rampFrom = drawnScale;
    }
    const t = Math.min(1, (cpuStart - rampStartMs) / RENDER_SCALE_RAMP_MS);
    // Whole steps of the ramp, so the targets are rebuilt a few times, not every frame.
    const k = Math.ceil(t * RENDER_SCALE_RAMP_STEPS) / RENDER_SCALE_RAMP_STEPS;
    drawnScale = k >= 1 ? target : rampFrom + (target - rampFrom) * k;
    if (k >= 1) rampStartMs = 0;
    telemetry.surface.renderScale = drawnScale;
  }
  };

  /** The frame's record, after the graph has run: pacing, governor, render stats, panel, foliage. */
  const record = (realDtMs: number, resuming: boolean, cpuStart: number): void => {
    const bound = targets;
    if (!bound) return;
    const { graph, gpuTimer, boatPass, sceneryMeshPass } = bound;
    telemetry.frameStats.frame += 1;
    telemetry.frameStats.dtMs = realDtMs;
    // FR6: what the simulation stepped by. The first frame back from a
    // hidden tab restarts the clocks, so it steps by nothing.
    telemetry.frameStats.simDtMs = resuming ? 0 : Math.min(realDtMs, SIM_DT_CLAMP_MS);
    if (!resuming && realDtMs > 0) recordFrameDt(pacing, realDtMs);
    telemetry.frameStats.cpuMs = now() - cpuStart;
    // #1149 — telemetry, not frame cost: summarised after `cpuMs` is taken.
    summariseFramePacing(pacing, telemetry.framePacing);
    // #584 AC3: the GPU-side frame time, read back one frame behind by the
    // timer's bracket passes. Stays 0 when the adapter has no `timestamp-query`.
    telemetry.frameStats.gpuMs = gpuTimer?.gpuMs ?? 0;
    if (gpuTimer?.perPass && gpuTimer.passMs) telemetry.frameStats.passMs = gpuTimer.passMs;
    if (telemetry.frameStats.gpuMs > 0) recordFrameDt(gpuWindow, telemetry.frameStats.gpuMs);
    // #1187 FR5 — a new row gives the governor its chance to recover.
    const row = readRowGeneration();
    if (row !== governorRow) {
      governorRow = row;
      governor.beginRow(now());
      // The probe ran before the row began: tell this row it wants a lower tier next time.
      if (governor.probeTierDrop) noteRowTierDropDue();
    }
    if (resuming) governor.reset(now());
    else if (realDtMs > 0) {
      const action: GovernorAction | null = governor.sample({
        nowMs: now(),
        dtMs: realDtMs,
        gpuMs: readForcedGpuMs() ?? telemetry.frameStats.gpuMs,
        // A pinned governor (visual baselines, `__ROWER3D_FORCE_GPU_MS`) is
        // pinned on the CPU side too.
        cpuMs: readForcedGpuMs() === null ? telemetry.frameStats.cpuMs : 0,
      });
      if (action) {
        noteRowGovernorStep();
        if (action === 'tier-drop' || governor.probeTierDrop) noteRowTierDropDue();
      }
    }
    setRowRenderScale(governor.renderScale);
    stepDetailScale(sceneryMeshPass);
    telemetry.surface.governorSteps = governor.steps;
    telemetry.surface.cascadesShed = governor.cascadesShed;
    telemetry.surface.tierDropDue = governor.tierDropDue || governor.probeTierDrop;
    if (!warmupCostSent && governor.probeResult) {
      warmupCostSent = true;
      opts.onWarmupCost?.(governor.probeResult);
    }
    if (telemetry.frameStats.frame % GPU_SUMMARY_EVERY_FRAMES === 0) summariseFramePacing(gpuWindow, gpuSummary);
    let draws = 0;
    let otherPasses = 0;
    for (const p of graph.passes) {
      if (p.name.startsWith('shadow')) continue;
      if (p.name === 'postfx') continue;
      if (p.name === 'boat' && !boatPass.boatVisible.value && !boatPass.ghostVisible.value) continue;
      draws += 1;
      if (!GROUPED_PASSES.has(p.name)) otherPasses += 1;
    }
    // #737 FR2 — this frame's counts, by group; cumulative ones in total*.
    assembleRenderStats(telemetry.renderStats, {
      passes: draws,
      otherPasses,
      sceneryDispatch: telemetry.scenery.dispatchCount,
      sceneryMesh: sceneryMeshPass.stats,
      sprites: { draws: telemetry.scenery.spriteDraws, pools: telemetry.scenery.pools },
      buildings: telemetry.buildings,
      shadows: telemetry.shadows,
      land: bound.bankPass?.terrain?.drawn,
      shadowAtlasBytes: telemetry.shadows.atlasBytes,
    });
    // #737 FR3 — the debug panel's frame cost and pacing, against the tier's budget.
    writePanelStats(panelStats, {
      stats: telemetry.renderStats,
      pacing: telemetry.framePacing,
      tier: opts.tier,
      now: Date.now(),
      gpuMedianMs: gpuSummary.p50,
    });
    recordRenderStats(panelStats);
    // #1187 FR7 — the row's frame times, for the session telemetry.
    if (!resuming && realDtMs > 0) {
      recordRowFrame({
        tier: panelStats.performanceMode,
        dtMs: realDtMs,
        gpuMs: telemetry.frameStats.gpuMs,
        cpuMs: telemetry.frameStats.cpuMs,
      });
    }
    let trees = 0;
    let meshes = 0;
    let treesDrawn = 0;
    let treesRead = false;
    for (const p of telemetry.scenery.pools) {
      if (p.kind !== 'foliage') continue;
      trees += p.instanceCount;
      meshes += 1;
      if (p.drawn >= 0) {
        treesDrawn += p.drawn;
        treesRead = true;
      }
    }
    telemetry.foliage.trees = trees;
    telemetry.foliage.meshes = meshes;
    telemetry.foliage.draws = telemetry.scenery.foliageDraws ?? 0;
    // #737 FR4 — what the GPU cull kept, read back every few frames; −1
    // until the first read lands.
    telemetry.foliage.drawn = treesRead ? treesDrawn : meshes === 0 ? 0 : -1;
    telemetry.foliage.speciesDrawn = speciesDrawnOf(telemetry.scenery.pools);
    // #1184 FR1/FR6 — kit trees drawn as their far rung this frame.
    telemetry.foliage.farDrawn = sceneryMeshPass.stats.farInstances ?? 0;
  };

  return {
    governor,
    get drawnScale(): number {
      return drawnScale;
    },
    bind,
    stepRenderScale,
    record,
  };
};
