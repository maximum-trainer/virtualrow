/**
 * #449 AC15 — NFR8 mount / unmount / re-mount disposal with three tier-r
 * placements. The engine's tier-r path feeds `composePlacementsForRoute`'s
 * output into `sceneryPass` through `instancePools`. Those two layers own
 * every GPU buffer created for a tier-r model, so the dispose contract is:
 *
 *   mount N × { pass + M pools }  →  dispose N × { pass + M pools }
 *     ⇒ `device.__log.destroyedBuffers` grows by (N × buffersPerMount)
 *
 * This spec drives the shared `sceneryPass` disposal path with the
 * tier-r kind, in the exact 3-placement shape #449 calls out, across a
 * mount / unmount / re-mount / unmount cycle (two mounts, two unmounts).
 */

import { describe, expect, it } from 'vitest';
import { makeMockDevice } from './_mockWebGPU';
import { createSceneryPass } from '../engine/sceneryPass';
import { createInstancePool, type InstancePool } from '../plan/instancePools';
import { mat4, mat4Identity } from '../math/mat4';
import { vec3 } from '../math/vec3';
import type { FrameContext } from '../engine/frameGraph';
import {
  composePlacementsForRoute,
  type ComposedPlacement,
} from '../../scenery/placementsForRoute';
import type { RoutePlacementsRegistry } from '../../scenery/routePlacements';

const COURSE_ID = 'ac15-course';
const ROUTE_METERS = 2000;

const makeRegistry = (): RoutePlacementsRegistry => ({
  $schemaVersion: 2,
  placements: {
    [COURSE_ID]: [
      {
        modelId: 'r-ac15-boathouse',
        assetPath: `/assets/scenery/tier-r/${COURSE_ID}/boathouse.glb`,
        distanceAlongRouteMeters: 400,
        bankSide: 'left',
        lateralOffsetMeters: 4,
        orientationDegrees: 0,
        scale: 1,
      },
      {
        modelId: 'r-ac15-bridge',
        assetPath: `/assets/scenery/tier-r/${COURSE_ID}/bridge.glb`,
        distanceAlongRouteMeters: 1000,
        bankSide: 'centre',
        lateralOffsetMeters: 0,
        orientationDegrees: 90,
        scale: 1,
      },
      {
        modelId: 'r-ac15-chapel',
        assetPath: `/assets/scenery/tier-r/${COURSE_ID}/chapel.glb`,
        distanceAlongRouteMeters: 1600,
        bankSide: 'right',
        lateralOffsetMeters: 5,
        orientationDegrees: 180,
        scale: 1,
      },
    ],
  },
});

const makeUniformBuffer = (device: ReturnType<typeof makeMockDevice>): GPUBuffer =>
  device.createBuffer({ size: 256, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });

const makePoolsFor = (
  device: ReturnType<typeof makeMockDevice>,
  placements: readonly ComposedPlacement[],
): InstancePool[] =>
  // Compressed into the pass's default 320 m draw-distance so every
  // placement is in range; the AC is about lifecycle, not culling.
  placements.map((_p, i) => {
    const z = -((i + 1) * 20);
    return createInstancePool(device, {
      kind: 'scenery',
      speciesIndex: i,
      positions: new Float32Array([0, 0, z]),
      bounds: { cx: 0, cy: 0, cz: z, radius: 10 },
    });
  });

const makeFrameCtx = (device: ReturnType<typeof makeMockDevice>): FrameContext => {
  const encoder = device.createCommandEncoder();
  return {
    device,
    encoder,
    swapView: {} as GPUTextureView,
    outputView: {} as GPUTextureView,
    depthView: {} as GPUTextureView,
    width: 320,
    height: 240,
    frame: {
      view: mat4(),
      proj: mat4(),
      viewProj: mat4Identity(mat4()),
      camPos: vec3(0, 2.6, 7),
      sunDir: vec3(0, 1, 0),
      fog: new Float32Array(4),
      time: 0,
    },
    colorCleared: true,
    depthCleared: true,
  };
};

const mountCycle = async (
  device: ReturnType<typeof makeMockDevice>,
  frameUniforms: GPUBuffer,
  placements: readonly ComposedPlacement[],
): Promise<{ draws: number; destroysDuringUnmount: number }> => {
  const pools = makePoolsFor(device, placements);
  const pass = await createSceneryPass({
    device,
    format: 'bgra8unorm',
    frameUniforms,
    sproutUniforms: frameUniforms,
    pools,
  });
  const ctx = makeFrameCtx(device);
  // A wide orthographic box so every placement sits inside the frustum
  // (same trick as the existing `sceneryPass` culling spec).
  const viewProj = mat4Identity(mat4());
  viewProj[0] = 1 / 1000;
  viewProj[5] = 1 / 1000;
  viewProj[10] = 1 / 1000;
  ctx.frame.viewProj = viewProj;
  const drawsBefore = device.__log.indirectDraws;
  pass.encode(ctx);
  const draws = device.__log.indirectDraws - drawsBefore;
  const destroysBefore = device.__log.destroyedBuffers;
  pass.dispose();
  pass.dispose(); // idempotent per the shared pattern
  for (const p of pools) {
    p.dispose();
    p.dispose(); // idempotent
  }
  return { draws, destroysDuringUnmount: device.__log.destroyedBuffers - destroysBefore };
};

describe('sceneryPass + tier-r placements — #449 AC15 NFR8', () => {
  it('composes exactly three tier-r placements for the course', () => {
    const composed = composePlacementsForRoute({
      routeId: COURSE_ID,
      routeMeters: ROUTE_METERS,
      courseId: COURSE_ID,
      tierR: makeRegistry(),
    });
    expect(composed).toHaveLength(3);
    expect(composed.map((p) => p.source)).toEqual(['tier-r', 'tier-r', 'tier-r']);
    expect(composed.map((p) => p.modelId)).toEqual([
      'r-ac15-boathouse',
      'r-ac15-bridge',
      'r-ac15-chapel',
    ]);
  });

  it('mount / unmount / re-mount / unmount frees every buffer each cycle', async () => {
    const device = makeMockDevice();
    const frameUniforms = makeUniformBuffer(device);
    const composed = composePlacementsForRoute({
      routeId: COURSE_ID,
      routeMeters: ROUTE_METERS,
      courseId: COURSE_ID,
      tierR: makeRegistry(),
    });
    expect(composed).toHaveLength(3);

    const first = await mountCycle(device, frameUniforms, composed);
    const second = await mountCycle(device, frameUniforms, composed);

    // One indirect draw per placement, on both mounts.
    expect(first.draws).toBe(3);
    expect(second.draws).toBe(3);

    // Each unmount frees buffers; the count is positive (pools + pass own
    // GPU resources) and stable across remounts (no leak, no accumulation).
    expect(first.destroysDuringUnmount).toBeGreaterThan(0);
    expect(second.destroysDuringUnmount).toBe(first.destroysDuringUnmount);
  });
});
