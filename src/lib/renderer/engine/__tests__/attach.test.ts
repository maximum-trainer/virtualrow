import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { attach, isSceneryRoute } from '../attach';
import { resetWebGPUHealth } from '../health';
import {
  installGPUStub,
  makeMockAdapter,
  makeMockCanvas,
  makeMockGPU,
} from '../../__tests__/_mockWebGPU';
import { releaseTelemetry } from '../telemetry';
import { buildSmokeFoliagePools } from '../../plan/instancePools';
import { GRAPHICS_FEATURES_STORAGE_KEY } from '../../../scene/graphicsFeatures';
import { fleetStrokeOffsetFor } from '../../plan/fleetKit';
import { DEFAULT_CREW_PALETTE } from '../../plan/crewPalette';

type WithTest = {
  _frameOnce: () => void;
  _telemetry: {
    frameStats: { frame: number };
    renderStats: { draws: number; sceneryDraws: number; sceneryDispatch: number };
    scenery: { pools: { kind: string; instanceCount: number }[]; dispatchCount: number; drawCount: number; foliageDraws?: number; landCover?: unknown; relief?: unknown; layerBudgets?: unknown; grounding?: unknown };
    buildings?: Record<string, unknown>;
    foliage: { trees: number; meshes: number; drawn: number; draws: number };
    contextState: { kind: string; backend: string };
  };
  dispose(): void;
};

// Every test here builds a whole scene. Alone each takes well under a second,
// but under the coverage pass on a loaded CI runner one crossed the 5 s default
// (dev, 2026-12-27), so the file gets a roomier budget.
vi.setConfig({ testTimeout: 30_000 });

beforeEach(() => {
  installGPUStub(makeMockGPU(makeMockAdapter()));
  resetWebGPUHealth();
});

afterEach(() => {
  installGPUStub(undefined);
  releaseTelemetry();
});

describe('attach', () => {
  it('returns null when WebGPU is unavailable', async () => {
    installGPUStub(undefined);
    const canvas = makeMockCanvas();
    const renderer = await attach(canvas);
    expect(renderer).toBeNull();
  });

  it('returns null on a software adapter', async () => {
    installGPUStub(makeMockGPU(makeMockAdapter({ software: true })));
    const canvas = makeMockCanvas();
    const renderer = await attach(canvas);
    expect(renderer).toBeNull();
  });

  it('mounts and draws one frame in testMode', async () => {
    const canvas = makeMockCanvas();
    const renderer = (await attach(canvas, { testMode: true })) as unknown as WithTest;
    expect(renderer).not.toBeNull();
    expect(canvas.getAttribute('data-backend')).toBe('webgpu');
    expect(renderer._telemetry.contextState.kind).toBe('ready');
    const before = renderer._telemetry.frameStats.frame;
    renderer._frameOnce();
    expect(renderer._telemetry.frameStats.frame).toBeGreaterThan(before);
    renderer.dispose();
    expect(canvas.getAttribute('data-backend')).toBeNull();
    // Disposing twice is a no-op.
    renderer.dispose();
  });

  it('waits for the GPU to finish a warm-up frame before it reports ready (#803)', async () => {
    const canvas = makeMockCanvas();
    const renderer = (await attach(canvas, { testMode: true })) as unknown as WithTest & {
      _liveDevice: { __log: { drainedAfterSubmits: number[] } };
    };
    expect(renderer._telemetry.contextState.kind).toBe('ready');
    // The mock GPU drains instantly, so the warm-up draws two frames and
    // waits after each one's submit. The frame graph also asks after every
    // submit, for its in-flight cap (#1184), so count distinct submits;
    // warmUp.test.ts pins the wait itself.
    const drained = [...new Set(renderer._liveDevice.__log.drainedAfterSubmits)];
    expect(drained.length).toBeGreaterThanOrEqual(2);
    expect(drained[0]).toBeGreaterThanOrEqual(1);
    expect(drained[1]).toBeGreaterThan(drained[0]!);
    renderer.dispose();
  });

  it('keeps drawing behind the loading screen and reports ready only after it has gone (#803)', async () => {
    const canvas = makeMockCanvas();
    let shownChecks = 0;
    const renderer = (await attach(canvas, {
      testMode: true,
      // Covered for the first three checks, gone from the fourth.
      loadingOverlayShown: () => {
        shownChecks += 1;
        return shownChecks <= 3;
      },
    })) as unknown as WithTest & { _liveDevice: { __log: { submits: number } } };
    expect(renderer._telemetry.contextState.kind).toBe('ready');
    expect(shownChecks).toBe(4);
    // Two drain frames, one per covered check, then three settle frames.
    expect(renderer._liveDevice.__log.submits).toBeGreaterThanOrEqual(2 + 3 + 3);
    renderer.dispose();
  });

  /**
   * #1658 — a second attach on the same canvas (a late route rebuilt in
   * place while the first is still warming up) reconfigures the canvas's one
   * context for its own device. The first scene must not then draw the
   * canvas's texture with its old device: Chrome rejects the composite pass
   * ("cannot be used with [Device]") and drops the frame's command buffer.
   *
   * Scenario: No cross-device texture use
   *   Given a scene is attached to a canvas
   *   And a second scene is attached to the same canvas
   *   When both draw frames
   *   Then no render pass uses a canvas view from another device
   *   And the newer scene keeps drawing
   */
  it('a scene whose canvas a newer attach reconfigured stops drawing to it (#1658)', async () => {
    // One context per canvas, as in a browser; its views name the device
    // the context was last configured with.
    let configured: unknown;
    const context = {
      configure: (c: GPUCanvasConfiguration) => {
        configured = c.device;
      },
      unconfigure: () => {
        configured = undefined;
      },
      getCurrentTexture: () => ({ createView: () => ({ __device: configured }) }),
    };
    const canvas = makeMockCanvas();
    (canvas as unknown as { getContext: () => unknown }).getContext = () => context;

    type Live = WithTest & { _liveDevice: { __log: { crossDeviceAttachments: string[] } } };
    const [first, second] = (await Promise.all([
      attach(canvas, { testMode: true }),
      attach(canvas, { testMode: true }),
    ])) as unknown as [Live, Live];
    // The older scene draws on after the newer one configured the canvas.
    first._frameOnce();
    first._frameOnce();
    const before = second._telemetry.frameStats.frame;
    second._frameOnce();

    expect(first._liveDevice.__log.crossDeviceAttachments).toEqual([]);
    expect(second._liveDevice.__log.crossDeviceAttachments).toEqual([]);
    expect(second._telemetry.frameStats.frame).toBeGreaterThan(before);
    first.dispose();
    second.dispose();
    // Two full attaches: allow for a loaded machine (pre-push runs the whole suite).
  }, 20_000);

  it('leaves vr:attach measures for the pipelines and the crew (#729 FR5)', async () => {
    // `vr:attach:atlas` is recorded around the atlas paint + upload, which
    // the mock queue (no writeTexture) skips; foliageAtlasUpload.test.ts
    // covers the upload.
    performance.clearMeasures();
    const renderer = await attach(makeMockCanvas(), { testMode: true });
    for (const phase of ['pipelines', 'crew']) {
      expect(performance.getEntriesByName(`vr:attach:${phase}`, 'measure').length, phase).toBeGreaterThan(0);
    }
    renderer?.dispose();
  });

  it('surfaces renderer-unavailable when getContext returns null', async () => {
    const canvas = makeMockCanvas();
    (canvas as unknown as { getContext(): null }).getContext = () => null;
    const renderer = await attach(canvas);
    expect(renderer).toBeNull();
  });

  it('runs the full colour-pass graph on every frame', async () => {
    const canvas = makeMockCanvas();
    const renderer = (await attach(canvas, { testMode: true })) as unknown as WithTest;
    expect(renderer).not.toBeNull();
    renderer._frameOnce();
    // sky, clouds, bank, scenery, water, boat, sceneryMesh, wake,
    // oarSplash, puddleDecals (#1164). (#890 FR3 retired the dedicated
    // buildings pass — the kit-mesh pass now draws every building, so
    // the colour-pass count drops by one.) Rain overlay is opt-in
    // (default off) and is not counted here. #1600 — plus the
    // first slice of the horizon panorama's bake (medium and up). At medium
    // the far ground is its own pass after the water, auto-exposure meters
    // the frame, and neither the depth resolve nor the water SSR capture runs.
    expect(renderer._telemetry.renderStats.draws).toBe(13);
    renderer.dispose();
  });

  it('publishes what the map land cover, terrain and built form put in the scene (#764 FR10, #763 FR9, #765 FR10)', async () => {
    const pools = buildSmokeFoliagePools({ speciesCount: 1, chunkCount: 1, perChunk: 1 });
    const landCoverSummary = { classesPresent: [3, 10], woodlandPolygons: 2, treelineInstances: 7, hedgeMetres: 120 };
    const reliefSummary = { runs: 5, placed: 3, maxElevationDeg: 8.5 };
    const builtSummary = { near: 40, mid: 6, skylineInstances: 9, landmarks: 2, source: 'cache' as const };
    const layerBudgets = { treelines: 300, woodlandTrees: 250, reliefPer4Km: 24, skylines: 40, landmarks: 12, buildingsPerKm: 320, maskBytes: 4194304 };
    const groundingSummary = { landforms: 3, minLandformClearanceM: 12.5, trees: 40, treesInsideLandforms: 0 };
    const withData = (await attach(makeMockCanvas(), {
      testMode: true,
      route: { pools, landCoverSummary, reliefSummary, builtSummary, layerBudgets, groundingSummary },
    })) as unknown as WithTest;
    expect(withData._telemetry.scenery.landCover).toEqual(landCoverSummary);
    // #885 FR6 — the budgets the plans held each layer to, beside the counts.
    expect(withData._telemetry.scenery.layerBudgets).toEqual(layerBudgets);
    // #886 FR5, FR6 — how the landforms and kit trees sit against the hills.
    expect(withData._telemetry.scenery.grounding).toEqual(groundingSummary);
    expect(withData._telemetry.scenery.relief).toEqual(reliefSummary);
    expect(withData._telemetry.buildings).toMatchObject(builtSummary);
    withData.dispose();
    const without = (await attach(makeMockCanvas(), { testMode: true, route: { pools } })) as unknown as WithTest;
    expect(without._telemetry.scenery.landCover).toBeNull();
    expect(without._telemetry.scenery.relief).toBeNull();
    expect(without._telemetry.scenery.layerBudgets).toBeNull();
    expect(without._telemetry.scenery.grounding).toBeNull();
    expect(without._telemetry.buildings).toMatchObject({ near: 0, mid: 0, skylineInstances: 0, landmarks: 0, source: 'unavailable' });
    without.dispose();
  });

  // `sprite-trees-off` (ready from basic) leaves no sprite pool to draw: the
  // leaf atlas they sample is neither painted nor fetched, and the loading
  // bar's "trees" phase settles at once.
  it('builds no sprite leaf atlas when no sprite pool is drawn (sprite-trees-off)', async () => {
    const pools = buildSmokeFoliagePools({ speciesCount: 1, chunkCount: 1, perChunk: 1 });
    type Live = WithTest & {
      _liveDevice: { __log: { createdTextures: { label: string }[] } };
      _telemetry: { textures: { atlasKind: string } };
    };
    const atlasMade = (r: Live) => r._liveDevice.__log.createdTextures.some((t) => t.label === 'foliage-atlas');
    const sprites = (await attach(makeMockCanvas(), { testMode: true, route: { pools } })) as unknown as Live;
    expect(atlasMade(sprites)).toBe(true);
    expect(sprites._telemetry.textures.atlasKind).not.toBe('none');
    sprites.dispose();
    const phases: [string, string][] = [];
    localStorage.setItem(GRAPHICS_FEATURES_STORAGE_KEY, 'sprite-trees-off');
    try {
      const off = (await attach(makeMockCanvas(), {
        testMode: true,
        route: { pools },
        onLoadPhase: (phase: string, status: string) => phases.push([phase, status]),
      })) as unknown as Live;
      expect(atlasMade(off)).toBe(false);
      expect(off._telemetry.textures.atlasKind).toBe('none');
      expect(phases).toContainEqual(['atlas', 'done']);
      off.dispose();
    } finally {
      localStorage.removeItem(GRAPHICS_FEATURES_STORAGE_KEY);
    }
  });

  it('wires scenery pools from a SceneryRoute', async () => {
    const canvas = makeMockCanvas();
    const pools = buildSmokeFoliagePools({ speciesCount: 2, chunkCount: 2, perChunk: 10 });
    const renderer = (await attach(canvas, {
      testMode: true,
      route: { pools },
    })) as unknown as WithTest;
    expect(renderer).not.toBeNull();
    expect(renderer._telemetry.scenery.pools.length).toBeGreaterThanOrEqual(4);
    expect(renderer._telemetry.scenery.dispatchCount).toBeGreaterThan(0);
    expect(renderer._telemetry.foliage.trees).toBe(2 * 2 * 10);
    expect(renderer._telemetry.foliage.meshes).toBe(4);
    // #870 — a draw call only for the pools in view and in range.
    expect(renderer._telemetry.foliage.draws).toBe(renderer._telemetry.scenery.foliageDraws);
    expect(renderer._telemetry.foliage.draws).toBeLessThanOrEqual(4);
    renderer.dispose();
  });

  // #742 VP-22 FR2/FR3 — an out-and-back whose legs run 60 m apart: the
  // gap between them is water, and a tree planted in it is not drawn.
  it('flags the parallel legs and takes scenery off the water between them', async () => {
    const curvePoints: [number, number, number][] = [];
    for (let z = 0; z >= -1000; z -= 50) curvePoints.push([0, 0, z]);
    for (let k = 1; k < 8; k += 1) {
      const a = (k / 8) * Math.PI;
      curvePoints.push([30 - 30 * Math.cos(a), 0, -1000 - 30 * Math.sin(a)]);
    }
    for (let z = -1000; z <= 0; z += 50) curvePoints.push([60, 0, z]);
    const pools = [{
      kind: 'foliage' as const,
      speciesIndex: 0,
      chunkIndex: 0,
      // In the gap between the legs, then well outside both.
      positions: new Float32Array([30, 0, -500, -100, 0, -500]),
      bounds: { cx: 0, cy: 0, cz: -500, radius: 200 },
    }];
    const renderer = (await attach(makeMockCanvas(), {
      testMode: true,
      route: { pools, curvePoints, waterEdgesForProgress: () => ({ left: 10, right: 10 }) },
    })) as unknown as WithTest & {
      _telemetry: {
        route: { selfParallel?: [number, number][]; rejectedOnWater?: number };
        clearance: { surface?: string };
      };
    };
    renderer._frameOnce();
    expect(renderer._telemetry.clearance.surface, 'the surface under the boat (FR6)').toBe('water');
    expect(renderer._telemetry.route.selfParallel?.length ?? 0).toBeGreaterThan(0);
    // #1033 — the half-disc turning basins centred on each terminus now reach
    // 20 m sideways at the end, so more pool items fall on water than under
    // the old 25 m disc one radius past the terminus.
    expect(renderer._telemetry.route.rejectedOnWater).toBeGreaterThanOrEqual(1);
    expect(renderer._telemetry.foliage.trees).toBe(1);
    renderer.dispose();
  });

  // #726 VP-08 FR6 — a model that fails to load is reported, not swallowed.
  it('reports scenery models whose fetch fails on __ROWER3D_SCENERY', async () => {
    const original = globalThis.fetch;
    globalThis.fetch = (async () => new Response(null, { status: 404 })) as typeof fetch;
    try {
      const renderer = (await attach(makeMockCanvas(), {
        testMode: true,
        route: {
          pools: [],
          sceneryGlbs: [{ id: 'a09-gazebo-hexagonal', instances: [{ position: [40, 0, -50], rotationY: 0, scale: 1 }] }],
        },
      })) as unknown as WithTest & {
        _telemetry: { scenery: { failed: number; failedIds: string[]; registered: number } };
      };
      for (let i = 0; i < 20 && renderer._telemetry.scenery.failed === 0; i += 1) {
        renderer._frameOnce();
        await new Promise((r) => setTimeout(r, 5));
      }
      expect(renderer._telemetry.scenery.failedIds).toContain('a09-gazebo-hexagonal');
      expect(renderer._telemetry.scenery.failed).toBe(renderer._telemetry.scenery.failedIds.length);
      renderer.dispose();
    } finally {
      globalThis.fetch = original;
    }
  });

  // #726 VP-08 FR3 — a model streamed in mid-ride starts its fade on the
  // frame it registers (reveal alpha 0) and is fully drawn after
  // `SCENERY_REVEAL_SECONDS` (4 s after #1189 FR2).
  it('reports each streamed model\'s reveal on __ROWER3D_SCENERY', async () => {
    const { readFileSync } = await import('node:fs');
    const { resolve } = await import('node:path');
    const bytes = readFileSync(resolve(process.cwd(), 'public/assets/scenery/tier-a/a01-buoy-lane-sphere.glb'));
    const original = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : (input as Request).url;
      if (url.endsWith('/b04-boat-rack-outdoor.glb')) return new Response(bytes);
      return new Response(null, { status: 404 });
    }) as typeof fetch;
    try {
      const renderer = (await attach(makeMockCanvas(), {
        testMode: true,
        // Far past the 600 m start window, so it streams in once the boat
        // has rowed there rather than before the first frame (FR1).
        route: {
          pools: [],
          curvePoints: [[0, 0, 0], [0, 0, -3000]],
          totalDistanceMeters: 3000,
          sceneryGlbs: [{ id: 'b04-boat-rack-outdoor', instances: [{ position: [30, 0, -2000], rotationY: 0, scale: 1 }] }],
        },
        getFrame: () => ({
          paceSPer500: 120,
          distanceMeters: 1900,
          cadence: 20,
          isPlaying: true,
          holdBoat: false,
          finished: false,
          intensityFactor: 1,
          elapsedSeconds: 10,
          ghost: null,
        }),
      })) as unknown as WithTest & {
        _telemetry: {
          scenery: {
            frame: number;
            registered: number;
            reveals: { id: string; registeredAtFrame: number; registeredAt: number; revealAlpha: number }[];
          };
        };
      };
      const scenery = renderer._telemetry.scenery;
      for (let i = 0; i < 40 && scenery.reveals.length === 0; i += 1) {
        renderer._frameOnce();
        await new Promise((r) => setTimeout(r, 5));
      }
      expect(scenery.reveals.map((r) => r.id)).toEqual(['b04-boat-rack-outdoor']);
      const reveal = scenery.reveals[0];
      expect(reveal!.registeredAtFrame).toBe(scenery.frame);
      expect(reveal!.revealAlpha).toBe(0);
      expect(scenery.registered).toBeGreaterThanOrEqual(1);
      renderer.dispose();
    } finally {
      globalThis.fetch = original;
    }
  });

  // #1149 — in a browser, a model streamed in mid-ride registers in idle
  // time between frames, not inside the frame: on the laptop at 4x CPU the
  // register frame was 110-140 ms (buffers + uploads + cell layout).
  it('registers a streamed model in idle time when the browser offers it (#1149)', async () => {
    const { readFileSync } = await import('node:fs');
    const { resolve } = await import('node:path');
    const bytes = readFileSync(resolve(process.cwd(), 'public/assets/scenery/tier-a/a01-buoy-lane-sphere.glb'));
    const original = globalThis.fetch;
    const g = globalThis as unknown as { requestIdleCallback?: unknown; cancelIdleCallback?: unknown };
    const idle: ((deadline: { timeRemaining(): number; didTimeout: boolean }) => void)[] = [];
    g.requestIdleCallback = (cb: (typeof idle)[number]) => idle.push(cb);
    g.cancelIdleCallback = () => undefined;
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : (input as Request).url;
      if (url.endsWith('/b04-boat-rack-outdoor.glb')) return new Response(bytes);
      return new Response(null, { status: 404 });
    }) as typeof fetch;
    try {
      const renderer = (await attach(makeMockCanvas(), {
        testMode: true,
        route: {
          pools: [],
          curvePoints: [[0, 0, 0], [0, 0, -3000]],
          totalDistanceMeters: 3000,
          sceneryGlbs: [{ id: 'b04-boat-rack-outdoor', instances: [{ position: [30, 0, -2000], rotationY: 0, scale: 1 }] }],
        },
        getFrame: () => ({
          paceSPer500: 120,
          distanceMeters: 1900,
          cadence: 20,
          isPlaying: true,
          holdBoat: false,
          finished: false,
          intensityFactor: 1,
          elapsedSeconds: 10,
          ghost: null,
        }),
      })) as unknown as WithTest & {
        _telemetry: { scenery: { frame: number; registered: number; reveals: { id: string }[] } };
      };
      const scenery = renderer._telemetry.scenery;
      // Let the fetch + decode land, frame by frame: nothing registers inside a frame.
      for (let i = 0; i < 40; i += 1) {
        renderer._frameOnce();
        await new Promise((r) => setTimeout(r, 5));
      }
      expect(scenery.reveals).toHaveLength(0);
      expect(idle.length).toBeGreaterThan(0);
      // The browser's idle time comes round: the queued model registers there.
      while (idle.length > 0) idle.shift()!({ timeRemaining: () => 10, didTimeout: false });
      expect(scenery.reveals.map((r) => r.id)).toEqual(['b04-boat-rack-outdoor']);
      renderer.dispose();
    } finally {
      globalThis.fetch = original;
      delete g.requestIdleCallback;
      delete g.cancelIdleCallback;
    }
  });

  // #726 VP-08 FR1 — the first frame already holds every model with an
  // instance within 600 m of the start, and the load reports its phases.
  describe('a fully dressed start (#726 FR1)', () => {
    const serve = async () => {
      const { readFileSync } = await import('node:fs');
      const { resolve } = await import('node:path');
      const bytes = readFileSync(resolve(process.cwd(), 'public/assets/scenery/tier-a/a01-buoy-lane-sphere.glb'));
      return (async (input: RequestInfo | URL) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.href : (input as Request).url;
        if (url.includes('/assets/scenery/')) return new Response(bytes);
        return new Response(null, { status: 404 });
      }) as typeof fetch;
    };
    const route = {
      pools: [],
      curvePoints: [[0, 0, 0], [0, 0, -3000]] as [number, number, number][],
      totalDistanceMeters: 3000,
      sceneryGlbs: [
        // Nearest instance 150 m in: inside the first-frame window
        // (#957 FR5, `FIRST_FRAME_LOOKAHEAD_METERS`).
        { id: 'b04-boat-rack-outdoor', instances: [{ position: [30, 0, -2000], rotationY: 0, scale: 1 }, { position: [30, 0, -150], rotationY: 0, scale: 1 }] },
        // 580 m straight ahead: past the near window but in the start
        // camera's view, so it is awaited too (#1221).
        { id: 'b05-quay-wall-stone', instances: [{ position: [-30, 0, -580], rotationY: 0, scale: 1 }] },
        // 1.7 km in: past the ground haze, hidden at the start; streams later.
        { id: 'b02-boathouse-uk-victorian', instances: [{ position: [-30, 0, -1700], rotationY: 0, scale: 1 }] },
        // 300 m along but 400 m off to the side: inside the stream look-ahead,
        // outside the start frustum — streams in during the first frames.
        { id: 'b01-boathouse-new-england', instances: [{ position: [-400, 0, -300], rotationY: 0, scale: 1 }] },
      ],
    };
    type Scenery = {
      nearStartIds: string[];
      startVisibleIds: string[];
      registeredAtFirstFrame: string[] | null;
      reveals: { id: string }[];
    };

    it('registers every first-frame model before the first frame, without a fade (#726 FR1, #957 FR5)', async () => {
      const original = globalThis.fetch;
      globalThis.fetch = await serve();
      try {
        const renderer = (await attach(makeMockCanvas(), { testMode: true, route })) as unknown as WithTest & {
          _telemetry: { scenery: Scenery };
        };
        const scenery = renderer._telemetry.scenery;
        // The engine's own course furniture at the start is in the first-frame
        // window too. b04's nearest instance is 150 m in; b05 at 580 m streams.
        expect(scenery.nearStartIds).toContain('b04-boat-rack-outdoor');
        // #1221 — what the start camera sees is awaited, not a fixed 200 m.
        expect(scenery.startVisibleIds, 'b05 at 580 m straight ahead is in view').toContain('b05-quay-wall-stone');
        expect(scenery.nearStartIds).toContain('b05-quay-wall-stone');
        expect(scenery.nearStartIds, 'b02 past the ground haze is hidden').not.toContain('b02-boathouse-uk-victorian');
        expect(scenery.nearStartIds, 'b01 off to the side is outside the frustum').not.toContain('b01-boathouse-new-england');
        // #957 FR5 — the first-frame set must be resident; streamed near
        // models may also arrive in time, so this is a superset check.
        for (const id of scenery.nearStartIds) expect(scenery.registeredAtFirstFrame ?? []).toContain(id);
        expect(
          scenery.reveals.filter((r) => scenery.nearStartIds.includes(r.id)),
          'first-frame models do not fade',
        ).toEqual([]);
        renderer.dispose();
      } finally {
        globalThis.fetch = original;
      }
    });

    // #957 FR5 / #1221 — a model inside the stream look-ahead but outside
    // the start camera's view streams in during the first frames rather than
    // holding up attach().
    it('streams a near-start model the start camera cannot see (#957 FR5, #1221)', async () => {
      const original = globalThis.fetch;
      globalThis.fetch = await serve();
      try {
        const renderer = (await attach(makeMockCanvas(), { testMode: true, route })) as unknown as WithTest & {
          _telemetry: { scenery: Scenery };
        };
        const scenery = renderer._telemetry.scenery;
        // Give the streamed fetches a few frames to land.
        for (let i = 0; i < 20 && !scenery.reveals.some((r) => r.id === 'b01-boathouse-new-england'); i += 1) {
          renderer._frameOnce();
          await new Promise((r) => setTimeout(r, 5));
        }
        expect(
          scenery.reveals.map((r) => r.id),
          'b01 off to the side fades in once streamed',
        ).toContain('b01-boathouse-new-england');
        renderer.dispose();
      } finally {
        globalThis.fetch = original;
      }
    });

    // #908 — the loader fetches a model's LOD1 only after its LOD0 settles,
    // so one model takes one of the start loader's in-flight slots, not two.
    // Before the fix the parallel Promise.all pushed a short row's peak past
    // the #287 host cap (26 vs 20 on main @ 70eadc8).
    it('fetches a model LOD1 only after its LOD0 settles (#908)', async () => {
      const original = globalThis.fetch;
      const { readFileSync } = await import('node:fs');
      const { resolve } = await import('node:path');
      const { resetSceneryManifest } = await import('../../../utils/sceneryManifest');
      resetSceneryManifest();
      const bytes = readFileSync(resolve(process.cwd(), 'public/assets/scenery/tier-a/a01-buoy-lane-sphere.glb'));
      const manifestBytes = readFileSync(resolve(process.cwd(), 'public/assets/scenery/manifest.json'));
      const inFlight = new Set<string>();
      const lod1Overlaps = new Set<string>();
      // #973 AC3 — HQ must not overlap an in-flight LOD0 or LOD1 of the same base.
      const hqOverlaps = new Set<string>();
      globalThis.fetch = (async (input: RequestInfo | URL) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.href : (input as Request).url;
        if (url.endsWith('/manifest.json')) return new Response(manifestBytes);
        if (!url.includes('/assets/scenery/')) return new Response(null, { status: 404 });
        const match = url.match(/\/([^/]+?)(\.lod1|\.lod0_hq)?\.glb(?:\?|$)/);
        const base = match?.[1] ?? '';
        const suffix = match?.[2] ?? '';
        const isLod1 = suffix === '.lod1';
        const isHq = suffix === '.lod0_hq';
        if (isLod1 && inFlight.has(base)) lod1Overlaps.add(base);
        if (isHq && (inFlight.has(base) || inFlight.has(`${base}.lod1`))) hqOverlaps.add(base);
        const key = isLod1 ? `${base}.lod1` : isHq ? `${base}.lod0_hq` : base;
        inFlight.add(key);
        await new Promise((r) => setTimeout(r, 1));
        inFlight.delete(key);
        return new Response(bytes);
      }) as typeof fetch;
      try {
        const renderer = (await attach(makeMockCanvas(), { testMode: true, route })) as unknown as WithTest & {
          _telemetry: { scenery: Scenery };
        };
        // b04-boat-rack-outdoor has a LOD1 in the manifest; its LOD0 must
        // be done before the LOD1 is requested.
        expect(renderer._telemetry.scenery.nearStartIds).toContain('b04-boat-rack-outdoor');
        expect([...lod1Overlaps], 'a model LOD1 fetched while its LOD0 was still in flight').toEqual([]);
        // #973 AC3 — HQ is only ever fetched after both LOD0 and LOD1 have settled.
        expect([...hqOverlaps], 'a model HQ fetched while its LOD0 or LOD1 was still in flight').toEqual([]);
        renderer.dispose();
      } finally {
        globalThis.fetch = original;
        resetSceneryManifest();
      }
    });

    // #753 FR1 — a stake's turn buoy is engine course furniture like the lane buoys.
    it('places a turn buoy at a stake and loads it with the start', async () => {
      const original = globalThis.fetch;
      globalThis.fetch = await serve();
      try {
        const withStake = (await attach(makeMockCanvas(), {
          testMode: true,
          // #957 FR5 — the stake must be inside the first-frame window to
          // still ship with the start (previous distance 400 m now streams).
          route: { ...route, turnBuoys: [{ x: 15, z: -150 }] },
        })) as unknown as WithTest & { _telemetry: { scenery: Scenery } };
        expect(withStake._telemetry.scenery.nearStartIds).toContain('a02-buoy-turn-cylinder');
        withStake.dispose();
        const without = (await attach(makeMockCanvas(), { testMode: true, route })) as unknown as WithTest & {
          _telemetry: { scenery: Scenery };
        };
        // #1033 — a buoy is now placed at each basin centre (one per
        // terminus), so a02 ships with the start even with no stakes;
        // this just checks the start loader doesn't fail without a stake.
        expect(without._telemetry.scenery.nearStartIds).toBeDefined();
        without.dispose();
      } finally {
        globalThis.fetch = original;
      }
    });

    // #1221 — a start that sees dozens of models still keeps inside the
    // #287 / #870 FR5 host cap (~20 GLB fetches at once).
    it('keeps a large start set inside the host fetch cap (#1221, #287)', async () => {
      const original = globalThis.fetch;
      const { readFileSync } = await import('node:fs');
      const { resolve } = await import('node:path');
      const bytes = readFileSync(resolve(process.cwd(), 'public/assets/scenery/tier-a/a01-buoy-lane-sphere.glb'));
      let inFlight = 0;
      let peak = 0;
      globalThis.fetch = (async (input: RequestInfo | URL) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.href : (input as Request).url;
        if (!url.includes('/assets/scenery/') || !url.endsWith('.glb')) return new Response(null, { status: 404 });
        inFlight += 1;
        peak = Math.max(peak, inFlight);
        await new Promise((r) => setTimeout(r, 2));
        inFlight -= 1;
        return new Response(bytes);
      }) as typeof fetch;
      try {
        const many = {
          ...route,
          sceneryGlbs: Array.from({ length: 40 }, (_, i) => ({
            id: `b9${String(i).padStart(2, '0')}-test-model`,
            instances: [{ position: [i % 2 ? 40 : -40, 0, -(100 + i * 30)] as [number, number, number], rotationY: 0, scale: 1 }],
          })),
        };
        const renderer = (await attach(makeMockCanvas(), { testMode: true, route: many })) as unknown as WithTest & {
          _telemetry: { scenery: Scenery };
        };
        expect(renderer._telemetry.scenery.startVisibleIds.length, 'most of the 40 are in view').toBeGreaterThan(20);
        for (let i = 0; i < 40 && inFlight > 0; i += 1) await new Promise((r) => setTimeout(r, 5));
        expect(peak).toBeLessThanOrEqual(20);
        renderer.dispose();
      } finally {
        globalThis.fetch = original;
      }
    });

    // #1221 — the loading bar counts the start models in: 0 of n first, then
    // one step per model, ending at n of n before the phase settles.
    it('counts the start models in for the loading bar (#1221)', async () => {
      const original = globalThis.fetch;
      globalThis.fetch = await serve();
      const counts: [string, number, number][] = [];
      try {
        const renderer = (await attach(makeMockCanvas(), {
          testMode: true,
          route,
          onLoadCount: (phase: string, done: number, total: number) => counts.push([phase, done, total]),
        })) as unknown as WithTest & { _telemetry: { scenery: Scenery } };
        const total = renderer._telemetry.scenery.nearStartIds.length;
        expect(total).toBeGreaterThan(0);
        expect(counts[0]).toEqual(['scenery-near', 0, total]);
        expect(counts[counts.length - 1]).toEqual(['scenery-near', total, total]);
        expect(counts.map(([, d]) => d)).toEqual([...Array(total + 1).keys()]);
        renderer.dispose();
      } finally {
        globalThis.fetch = original;
      }
    });

    it('reports each load phase once, the first frame last', async () => {
      const original = globalThis.fetch;
      globalThis.fetch = await serve();
      const reported: [string, string][] = [];
      try {
        const renderer = (await attach(makeMockCanvas(), {
          testMode: true,
          route,
          onLoadPhase: (phase: string, status: string) => reported.push([phase, status]),
        })) as unknown as WithTest;
        for (let i = 0; i < 20 && !reported.some(([p]) => p === 'atlas'); i += 1) {
          await new Promise((r) => setTimeout(r, 5));
        }
        const phases = reported.map(([p]) => p);
        expect([...phases].sort()).toEqual(['atlas', 'boat', 'crew', 'frame', 'scene', 'scenery-near']);
        expect(phases.indexOf('frame')).toBeGreaterThan(phases.indexOf('scenery-near'));
        expect(phases.indexOf('scenery-near')).toBeGreaterThan(phases.indexOf('scene'));
        // #957 FR5 — "streaming" when models are still arriving past the
        // first-frame window; "done" only when the whole look-ahead fit in it.
        expect(reported.find(([p]) => p === 'scenery-near')?.[1]).toMatch(/^(done|streaming)$/);
        renderer._frameOnce();
        expect(reported.filter(([p]) => p === 'frame')).toHaveLength(1);
        renderer.dispose();
      } finally {
        globalThis.fetch = original;
      }
    });
  });

  it('isSceneryRoute recognises the shape', () => {
    expect(isSceneryRoute({ pools: [] })).toBe(true);
    expect(isSceneryRoute(null)).toBe(false);
    expect(isSceneryRoute({})).toBe(false);
    expect(isSceneryRoute({ pools: 'not-an-array' })).toBe(false);
  });

  describe('crew option', () => {
    const captureBoatFetches = (): { urls: string[] } => {
      const urls: string[] = [];
      const original = globalThis.fetch;
      globalThis.fetch = (async (input: RequestInfo | URL) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.href : (input as Request).url;
        urls.push(url);
        // Return a 404 so the engine quietly falls back to the baked boat —
        // we only care about which URL was requested, not GLB bytes.
        return new Response(null, { status: 404 });
      }) as typeof fetch;
      // Patch-cleanup helper the test awaits before restoring.
      (urls as unknown as { restore(): void }).restore = () => {
        globalThis.fetch = original;
      };
      return urls as unknown as { urls: string[] };
    };

    it('decodes the scull through the GLB decoder pool, off the main thread (#729 FR4)', async () => {
      const poolUrls: string[] = [];
      const fetchImpl = (async (input: RequestInfo | URL) => {
        poolUrls.push(typeof input === 'string' ? input : input instanceof URL ? input.href : (input as Request).url);
        return new Response(null, { status: 404 });
      }) as typeof fetch;
      const renderer = await attach(makeMockCanvas(), { testMode: true, glbDecoderPool: { fetchImpl } } as never);
      expect(poolUrls.some((u) => u.endsWith('/assets/boat/scull-male.glb'))).toBe(true);
      renderer?.dispose();
    });

    it('defaults to scull-male.glb when no crew is passed (unchanged pre-seam behaviour)', async () => {
      const captured = captureBoatFetches() as unknown as string[] & { restore(): void };
      try {
        const canvas = makeMockCanvas();
        const renderer = (await attach(canvas, { testMode: true })) as unknown as WithTest;
        expect(renderer).not.toBeNull();
        const boatRequests = (captured as unknown as string[]).filter((u: string) => u.includes('/assets/boat/'));
        expect(boatRequests.some((u: string) => u.endsWith('/scull-male.glb'))).toBe(true);
        expect(boatRequests.some((u: string) => u.endsWith('/scull-female.glb'))).toBe(false);
        renderer.dispose();
      } finally {
        captured.restore();
      }
    });

    it('fetches scull-female.glb when crew is "female"', async () => {
      const captured = captureBoatFetches() as unknown as string[] & { restore(): void };
      try {
        const canvas = makeMockCanvas();
        const renderer = (await attach(canvas, { testMode: true, crew: 'female' })) as unknown as WithTest;
        expect(renderer).not.toBeNull();
        const boatRequests = (captured as unknown as string[]).filter((u: string) => u.includes('/assets/boat/'));
        expect(boatRequests.some((u: string) => u.endsWith('/scull-female.glb'))).toBe(true);
        expect(boatRequests.some((u: string) => u.endsWith('/scull-male.glb'))).toBe(false);
        renderer.dispose();
      } finally {
        captured.restore();
      }
    });

    it('fetches scull-male.glb when crew is explicitly "male"', async () => {
      const captured = captureBoatFetches() as unknown as string[] & { restore(): void };
      try {
        const canvas = makeMockCanvas();
        const renderer = (await attach(canvas, { testMode: true, crew: 'male' })) as unknown as WithTest;
        expect(renderer).not.toBeNull();
        const boatRequests = (captured as unknown as string[]).filter((u: string) => u.includes('/assets/boat/'));
        expect(boatRequests.some((u: string) => u.endsWith('/scull-male.glb'))).toBe(true);
        expect(boatRequests.some((u: string) => u.endsWith('/scull-female.glb'))).toBe(false);
        renderer.dispose();
      } finally {
        captured.restore();
      }
    });
  });
});

describe('conditions (#730 VP-12)', () => {
  type Cond = { name: string; sunElevationDeg: number; sunDisc: number; cloudCover: number; updates: number };
  const published = (): Cond | undefined =>
    (globalThis as unknown as { window?: Record<string, unknown> }).window?.['__ROWER3D_CONDITIONS'] as Cond | undefined;

  it('publishes the default lighting when no conditions are passed (FR5, FR6)', async () => {
    const renderer = (await attach(makeMockCanvas(), { testMode: true })) as unknown as WithTest;
    expect(published()?.name).toBe('default');
    expect(published()?.sunDisc).toBe(1);
    renderer.dispose();
    expect(published()).toBeUndefined();
  });

  it('applies the conditions passed at attach (FR1)', async () => {
    const renderer = (await attach(makeMockCanvas(), { testMode: true, conditions: 'dusk' })) as unknown as WithTest;
    expect(published()?.name).toBe('dusk');
    // #1133 RV-14 lowered dusk from 4° to 2°.
    expect(published()?.sunElevationDeg).toBe(2);
    renderer.dispose();
  });

  it('puts the conditions under the real sun when the shell passes one (#893 FR3)', async () => {
    const el = (20 * Math.PI) / 180;
    const sun: [number, number, number] = [Math.cos(el), Math.sin(el), 0];
    const renderer = (await attach(makeMockCanvas(), { testMode: true, conditions: 'golden', sun })) as unknown as WithTest & {
      setConditions(c: unknown): void;
    };
    expect(published()?.name).toBe('golden');
    expect(published()?.sunElevationDeg).toBeCloseTo(20, 6);
    // A live switch keeps the real sun.
    renderer.setConditions('dusk');
    expect(published()?.name).toBe('dusk');
    expect(published()?.sunElevationDeg).toBeCloseTo(20, 6);
    renderer.dispose();
  });

  it('switches live without a new device or scene (FR1, "switching mid-row")', async () => {
    let devices = 0;
    const gpu = makeMockGPU(makeMockAdapter());
    const adapter = (await gpu.requestAdapter()) as GPUAdapter;
    const original = adapter.requestDevice.bind(adapter);
    gpu.requestAdapter = async () =>
      ({
        ...adapter,
        requestDevice: async (d?: GPUDeviceDescriptor) => {
          devices += 1;
          return original(d);
        },
      }) as unknown as GPUAdapter;
    installGPUStub(gpu);
    const renderer = (await attach(makeMockCanvas(), { testMode: true, conditions: 'midday' })) as unknown as WithTest & {
      setConditions(c: unknown): void;
    };
    expect(devices).toBe(1);
    expect(published()?.name).toBe('midday');
    renderer.setConditions('overcast');
    renderer._frameOnce();
    expect(published()?.name).toBe('overcast');
    expect(published()?.sunDisc).toBe(0);
    expect(published()?.cloudCover).toBeGreaterThanOrEqual(0.8);
    expect(devices).toBe(1);
    // An unknown value is ignored rather than resetting the sky.
    renderer.setConditions('noon');
    expect(published()?.name).toBe('overcast');
    renderer.dispose();
  });
});

describe('water state (#1146 FR1/FR5)', () => {
  type Water = { name: string; windStrength: number; waveScale: number; chopScale: number; sprayScale: number; updates: number };
  const published = (): Water | undefined =>
    (globalThis as unknown as { window?: Record<string, unknown> }).window?.['__ROWER3D_WATER_STATE'] as Water | undefined;

  it('starts in Flat: a light breeze, waves and spray as shipped (maintainer, 12-11)', async () => {
    const renderer = (await attach(makeMockCanvas(), { testMode: true })) as unknown as WithTest;
    expect(published()).toMatchObject({ name: 'flat', waveScale: 1, chopScale: 1, sprayScale: 1 });
    expect(published()?.windStrength).toBeGreaterThan(0);
    renderer.dispose();
    expect(published()).toBeUndefined();
  });

  it('applies the state passed at attach and switches live; an unknown value is ignored', async () => {
    const renderer = (await attach(makeMockCanvas(), { testMode: true, waterState: 'light-chop' })) as unknown as WithTest & {
      setWaterState(s: unknown): void;
    };
    expect(published()?.name).toBe('light-chop');
    renderer.setWaterState('headwind-chop');
    renderer._frameOnce();
    expect(published()).toMatchObject({ name: 'headwind-chop', windStrength: 1 });
    expect(published()?.chopScale).toBeGreaterThan(1);
    renderer.setWaterState('storm');
    expect(published()?.name).toBe('headwind-chop');
    renderer.dispose();
  });

  it('exposes a test seam to switch the state mid-row', async () => {
    const renderer = (await attach(makeMockCanvas(), { testMode: true })) as unknown as WithTest;
    const w = (globalThis as unknown as { window: Record<string, unknown> }).window;
    (w['__ROWER3D_SET_WATER_STATE'] as (s: string) => void)('light-chop');
    expect(published()?.name).toBe('light-chop');
    renderer.dispose();
  });
});

describe('Scenario: Birds scatter, in the running scene (#1146 FR2)', () => {
  type Wild = { total: number; scattered: number; near: { kind: string; d: number; gapM: number; mode: string }[] };
  let clock = 0;
  let realNow: () => number;
  beforeEach(() => {
    clock = 1_000;
    realNow = performance.now.bind(performance);
    performance.now = () => clock;
  });
  afterEach(() => {
    performance.now = realNow;
  });

  it('Given a duck 20 m ahead on the course line, When the boat is within 15 m, Then the duck moves away within 1 s', async () => {
    let metres = 500;
    const renderer = (await attach(makeMockCanvas(), {
      testMode: true,
      route: { pools: [], totalDistanceMeters: 4000 },
      getFrame: () => ({
        paceSPer500: 120,
        distanceMeters: metres,
        cadence: 24,
        isPlaying: true,
        holdBoat: false,
        finished: false,
        intensityFactor: 1,
        elapsedSeconds: 60,
        ghost: null,
      }),
    })) as unknown as WithTest;
    const w = (globalThis as unknown as { window: Record<string, unknown> }).window;
    const wild = (): Wild => w['__ROWER3D_WILDLIFE'] as Wild;
    // Settle the boat on its distance, then clear the planned birds around it.
    for (let i = 0; i < 30; i += 1) { clock += 16.7; renderer._frameOnce(); }
    (w['__ROWER3D_PLACE_BIRD'] as (k: string, a: number, l: number) => void)('duck', 20, 0);
    let enteredAt = -1;
    let d = 0;
    for (let i = 0; i < 600; i += 1) {
      clock += 1000 / 60;
      metres += 4 / 60;
      renderer._frameOnce();
      const placed = wild().near.find((n) => n.kind === 'duck' && Math.abs(n.d) < 6 && n.mode !== 'idle') ?? wild().near.find((n) => n.kind === 'duck' && Math.abs(n.d) < 0.01);
      if (enteredAt < 0 && placed && placed.gapM <= 15) enteredAt = clock;
      if (enteredAt >= 0 && clock >= enteredAt + 1000) {
        d = placed?.d ?? 0;
        break;
      }
    }
    expect(enteredAt).toBeGreaterThan(0);
    expect(Math.abs(d)).toBeGreaterThan(1);
    renderer.dispose();
    expect(w['__ROWER3D_WILDLIFE']).toBeUndefined();
  });
});

describe('towpath figures (#1146 FR3)', () => {
  type Figures = { total: number; drawn: number; parts: number; near: { kind: string; s: number; d: number; phase: number }[] };
  let clock = 0;
  let realNow: () => number;
  beforeEach(() => {
    clock = 1_000;
    realNow = performance.now.bind(performance);
    performance.now = () => clock;
  });
  afterEach(() => {
    performance.now = realNow;
  });

  const frame = () => ({
    paceSPer500: 120, distanceMeters: 300, cadence: 24, isPlaying: true, holdBoat: false,
    finished: false, intensityFactor: 1, elapsedSeconds: 60, ghost: null,
  });
  const towpathForProgress = (_p: number, side: 'left' | 'right') => (side === 'right' ? { offsetMeters: 24, kind: 'foot' as const } : null);

  it('Scenario: on a route with a towpath, people walk the bank at tier medium, off the water', async () => {
    const renderer = (await attach(makeMockCanvas(), {
      testMode: true,
      tier: 'medium',
      route: { pools: [], totalDistanceMeters: 4000, towpathForProgress },
      getFrame: frame,
    })) as unknown as WithTest;
    const w = (globalThis as unknown as { window: Record<string, unknown> }).window;
    const figs = (): Figures => w['__ROWER3D_FIGURES'] as Figures;
    for (let i = 0; i < 10; i += 1) { clock += 16.7; renderer._frameOnce(); }
    expect(figs().total).toBeGreaterThan(5);
    expect(figs().drawn).toBeGreaterThan(0);
    expect(figs().parts).toBeGreaterThanOrEqual(figs().drawn * 8);
    const first = { ...figs().near[0]! };
    // On the right bank (placeBoat's + side), past the water's edge.
    expect(first.d).toBeGreaterThan(11);
    for (let i = 0; i < 120; i += 1) { clock += 1000 / 30; renderer._frameOnce(); }
    const moved = figs().near.find((n) => n.kind === first.kind && Math.abs(n.d - first.d) < 2 && n.s !== first.s);
    expect(moved).toBeDefined();
    renderer.dispose();
    expect(w['__ROWER3D_FIGURES']).toBeUndefined();
  });

  it('draws nobody at tier low', async () => {
    const renderer = (await attach(makeMockCanvas(), {
      testMode: true,
      tier: 'low',
      route: { pools: [], totalDistanceMeters: 4000, towpathForProgress },
      getFrame: frame,
    })) as unknown as WithTest;
    const w = (globalThis as unknown as { window: Record<string, unknown> }).window;
    for (let i = 0; i < 5; i += 1) { clock += 16.7; renderer._frameOnce(); }
    expect((w['__ROWER3D_FIGURES'] as Figures).drawn).toBe(0);
    renderer.dispose();
  });
});

describe('Scenario: Start venue is alive (#1146 FR7)', () => {
  type Figures = {
    drawn: number;
    near: { kind: string; s: number; d: number; phase: number; gapM: number }[];
    startVenue: { name: string; side: string; source: string } | null;
  };
  let clock = 0;
  let realNow: () => number;
  beforeEach(() => {
    clock = 1_000;
    realNow = performance.now.bind(performance);
    performance.now = () => clock;
  });
  afterEach(() => {
    performance.now = realNow;
  });

  const countdown = () => ({
    paceSPer500: 0, distanceMeters: 0, cadence: 0, isPlaying: false, holdBoat: true,
    finished: false, intensityFactor: 1, elapsedSeconds: 0, ghost: null,
  });

  it('Given a route whose start venue is a rowing club, Then at least two animated figures are within 50 m of the start line during the countdown', async () => {
    const renderer = (await attach(makeMockCanvas(), {
      testMode: true,
      tier: 'low',
      route: {
        pools: [],
        totalDistanceMeters: 4000,
        rowingClubs: [{ name: 'Test Rowing Club', alongMeters: 80, side: 'right', offsetMeters: 40, lat: 0, lng: 0 }],
      },
      getFrame: countdown,
    })) as unknown as WithTest;
    const w = (globalThis as unknown as { window: Record<string, unknown> }).window;
    const figs = (): Figures => w['__ROWER3D_FIGURES'] as Figures;
    for (let i = 0; i < 5; i += 1) { clock += 16.7; renderer._frameOnce(); }
    expect(figs().startVenue).toEqual({ name: 'Test Rowing Club', side: 'right', source: 'osm' });
    const before = figs().near.filter((n) => n.gapM <= 50).map((n) => ({ ...n }));
    expect(before.length).toBeGreaterThanOrEqual(2);
    for (let i = 0; i < 30; i += 1) { clock += 1000 / 30; renderer._frameOnce(); }
    const after = figs().near.filter((n) => n.gapM <= 50);
    const animated = after.filter((n) => !before.some((b) => b.kind === n.kind && b.s === n.s && b.phase === n.phase));
    expect(animated.length).toBeGreaterThanOrEqual(2);
    renderer.dispose();
  });

  it('a start with no club has no venue people', async () => {
    const renderer = (await attach(makeMockCanvas(), {
      testMode: true,
      tier: 'medium',
      route: { pools: [], totalDistanceMeters: 4000 },
      getFrame: countdown,
    })) as unknown as WithTest;
    const w = (globalThis as unknown as { window: Record<string, unknown> }).window;
    for (let i = 0; i < 3; i += 1) { clock += 16.7; renderer._frameOnce(); }
    expect((w['__ROWER3D_FIGURES'] as Figures).startVenue).toBeNull();
    expect((w['__ROWER3D_FIGURES'] as Figures).drawn).toBe(0);
    renderer.dispose();
  });
});

describe('coach launch (#1146 FR4)', () => {
  type Launch = { visible: boolean; lateral: number; gapM: number };
  let clock = 0;
  let realNow: () => number;
  beforeEach(() => {
    clock = 1_000;
    realNow = performance.now.bind(performance);
    performance.now = () => clock;
  });
  afterEach(() => {
    performance.now = realNow;
  });
  const frameAt = (metres: number, structuredWorkout: boolean) => ({
    paceSPer500: 120,
    distanceMeters: metres,
    cadence: 24,
    isPlaying: true,
    holdBoat: false,
    finished: false,
    intensityFactor: 1,
    elapsedSeconds: 60,
    ghost: null,
    structuredWorkout,
  });

  it('shadows the boat 12 m off the stroke side, out ahead, during a structured workout, and not on a free row', async () => {
    let metres = 300;
    let workout = false;
    const renderer = (await attach(makeMockCanvas(), {
      testMode: true,
      route: { pools: [], totalDistanceMeters: 4000 },
      getFrame: () => frameAt(metres, workout),
    })) as unknown as WithTest;
    const launch = (): Launch =>
      (globalThis as unknown as { window: Record<string, unknown> }).window['__ROWER3D_COACH_LAUNCH'] as Launch;
    for (let i = 0; i < 60; i += 1) { clock += 1000 / 60; metres += 4 / 60; renderer._frameOnce(); }
    expect(launch().visible).toBe(false);
    workout = true;
    for (let i = 0; i < 60 * 20; i += 1) { clock += 1000 / 60; metres += 4 / 60; renderer._frameOnce(); }
    expect(launch().visible).toBe(true);
    // Port: the side opposite placeBoat's positive lateral offset.
    expect(launch().lateral).toBe(-12);
    // Out ahead, where the chase view shows it whole (maintainer, 12 Dec).
    expect(launch().gapM).toBeGreaterThan(14);
    expect(launch().gapM).toBeLessThanOrEqual(20);
    renderer.dispose();
  });
});

describe('viewport insets (#733 VP-15)', () => {
  type Rect = { left: number; top: number; right: number; bottom: number };
  type Boat = { screenBounds: Rect | null; clearRect: Rect };
  const boat = (): Boat =>
    (globalThis as unknown as { window: Record<string, unknown> }).window['__ROWER3D_BOAT'] as Boat;
  const inside = (b: Rect, r: Rect): boolean =>
    b.left >= r.left - 0.5 && b.right <= r.right + 0.5 && b.top >= r.top - 0.5 && b.bottom <= r.bottom + 0.5;

  it('publishes the whole canvas as clear when no insets are passed', async () => {
    const renderer = (await attach(makeMockCanvas(), { testMode: true })) as unknown as WithTest;
    renderer._frameOnce();
    expect(boat().clearRect).toEqual({ left: 0, top: 0, right: 320, bottom: 240 });
    expect(boat().screenBounds).not.toBeNull();
    renderer.dispose();
  });

  it('frames the boat inside the clear area at attach and after a live change (FR1-FR3)', async () => {
    const renderer = (await attach(makeMockCanvas(), {
      testMode: true,
      viewportInsets: { top: 0, right: 0, bottom: 96, left: 0 },
    })) as unknown as WithTest & { setViewportInsets(i: unknown): void };
    renderer._frameOnce();
    expect(boat().clearRect.bottom).toBe(240 - 96);
    expect(inside(boat().screenBounds as Rect, boat().clearRect)).toBe(true);

    renderer.setViewportInsets({ top: 30, right: 0, bottom: 60, left: 0 });
    renderer._frameOnce();
    expect(boat().clearRect).toEqual({ left: 0, top: 30, right: 320, bottom: 180 });
    expect(inside(boat().screenBounds as Rect, boat().clearRect)).toBe(true);
    renderer.dispose();
  });
});

// #735 VP-17 FR3/FR5 — the camera telemetry reports the FOV actually drawn,
// including the portrait widening, rather than a constant 58.
describe('the ride camera publishes what it draws (#735)', () => {
  it('reports the portrait-widened FOV on a tall canvas', async () => {
    const { portraitFov, BASE_FOV } = await import('../camera');
    const canvas = makeMockCanvas();
    Object.assign(canvas, { width: 400, height: 800, clientWidth: 400, clientHeight: 800 });
    const renderer = (await attach(canvas, {
      testMode: true,
      getFrame: () => ({
        paceSPer500: 120,
        distanceMeters: 40,
        cadence: 24,
        isPlaying: false,
        holdBoat: false,
        finished: false,
        intensityFactor: 1,
        elapsedSeconds: 10,
        ghost: null,
        view: 'chase',
      }),
    })) as unknown as WithTest;
    renderer._frameOnce();
    const camera = (globalThis as unknown as { window: Record<string, unknown> }).window['__ROWER3D_CAMERA'] as {
      fov: number;
    };
    expect(camera.fov).toBeCloseTo(portraitFov(BASE_FOV, 0.5), 6);
    expect(camera.fov).toBeGreaterThan(BASE_FOV);
    renderer.dispose();
  });
});

describe('the boat is never behind the HUD (#733 FR3)', () => {
  type Rect = { left: number; top: number; right: number; bottom: number };
  const VIEWPORTS: [number, number][] = [
    [1280, 720],
    [1456, 840],
    [1920, 1080],
    [768, 1024],
    [844, 390],
  ];
  // #1136 — `cockpit` is a point-of-view from inside the hull looking astern,
  // so the boat is behind the eye and there is no screen-space boat box to
  // frame against the HUD clear-rect. The other four views are the external
  // framing views #937 exercises.
  const VIEWS = ['chase', 'side', 'bow', 'stern', 'high'] as const;

  for (const [w, h] of VIEWPORTS) {
    for (const view of VIEWS) {
      it(`${w}x${h} ${view}`, async () => {
        const canvas = makeMockCanvas();
        Object.assign(canvas, { width: w, height: h, clientWidth: w, clientHeight: h });
        // A full HUD on tall stages, the compact one (FR4, <= 28%) below 800 px.
        const bottom = Math.round(h * (h < 800 ? 0.28 : 0.4));
        const renderer = (await attach(canvas, {
          testMode: true,
          viewportInsets: { top: 0, right: 0, bottom, left: 0 },
          getFrame: () => ({
            paceSPer500: 120,
            distanceMeters: 40,
            cadence: 24,
            isPlaying: true,
            holdBoat: false,
            finished: false,
            intensityFactor: 1,
            elapsedSeconds: 10,
            ghost: null,
            view,
          }),
        })) as unknown as WithTest;
        for (let i = 0; i < 90; i++) renderer._frameOnce();
        const boat = (globalThis as unknown as { window: Record<string, unknown> }).window['__ROWER3D_BOAT'] as {
          screenBounds: Rect | null;
          clearRect: Rect;
        };
        const b = boat.screenBounds as Rect;
        const r = boat.clearRect;
        if (view === 'stern') {
          // The stern view is a close-up on the sculler (maintainer, 11 Dec): the
          // rower is in frame, the blades spill past the edges by design.
          expect(b, 'rower on screen').not.toBeNull();
          renderer.dispose();
          return;
        }
        if (view === 'bow') {
          // The bow view is a point-of-view shot from ahead of the bow,
          // looking down the course: the boat is behind the camera by
          // design, so there is nothing for the HUD to cover.
          expect(b).toBeNull();
          renderer.dispose();
          return;
        }
        expect(b, 'boat on screen').not.toBeNull();
        expect(b.left, 'left').toBeGreaterThanOrEqual(r.left);
        expect(b.right, 'right').toBeLessThanOrEqual(r.right);
        expect(b.top, 'top').toBeGreaterThanOrEqual(r.top);
        expect(b.bottom, 'bottom').toBeLessThanOrEqual(r.bottom);
        renderer.dispose();
      });
    }
  }
});

// #1136 FR1 (maintainer, 12-11: "Keep chase, amend the AC") — the default chase
// already makes the boat the subject: with oars it spans at least 15% of the
// canvas height at 1600x900 (measured 30% with the HUD, 49% without), and
// it stays clear of the HUD.
describe('the chase camera makes the boat the subject (#1136 FR1)', () => {
  type Rect = { left: number; top: number; right: number; bottom: number };
  for (const bottomShare of [0, 0.4]) {
    it(`1600x900, HUD inset ${bottomShare * 100}%: boat box is at least 15% of the height, clear of the HUD`, async () => {
      const canvas = makeMockCanvas();
      Object.assign(canvas, { width: 1600, height: 900, clientWidth: 1600, clientHeight: 900 });
      const renderer = (await attach(canvas, {
        testMode: true,
        viewportInsets: { top: 0, right: 0, bottom: Math.round(900 * bottomShare), left: 0 },
        getFrame: () => ({
          paceSPer500: 120,
          distanceMeters: 40,
          cadence: 24,
          isPlaying: true,
          holdBoat: false,
          finished: false,
          intensityFactor: 1,
          elapsedSeconds: 10,
          ghost: null,
          view: 'chase',
        }),
      })) as unknown as WithTest;
      for (let i = 0; i < 90; i++) renderer._frameOnce();
      const boat = (globalThis as unknown as { window: Record<string, unknown> }).window['__ROWER3D_BOAT'] as {
        screenBounds: Rect | null;
        clearRect: Rect;
      };
      const b = boat.screenBounds as Rect;
      const share = (b.bottom - b.top) / 900;
      expect(share).toBeGreaterThanOrEqual(0.15);
      const r = boat.clearRect;
      expect(b.top).toBeGreaterThanOrEqual(r.top);
      expect(b.bottom).toBeLessThanOrEqual(r.bottom);
      renderer.dispose();
    });
  }
});

// #728 VP-10 FR1/FR3 — with the scull GLB loaded, the race ghost is drawn
// from it (not the placeholder), a full 7 m lane to port, rowing at its
// own pace-derived rate.
describe('the race ghost rows the scull GLB (#728)', () => {
  it('draws the ghost from the scull at its own cadence, 8 m to port (#1135 FR2)', async () => {
    const { readFileSync } = await import('node:fs');
    const { resolve } = await import('node:path');
    const bytes = readFileSync(resolve(process.cwd(), 'public/assets/boat/scull-male.glb'));
    const original = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : (input as Request).url;
      if (url.endsWith('/scull-male.glb')) return new Response(bytes);
      return new Response(null, { status: 404 });
    }) as typeof fetch;
    try {
      const canvas = makeMockCanvas();
      const renderer = (await attach(canvas, {
        testMode: true,
        getFrame: () => ({
          paceSPer500: 120,
          distanceMeters: 40,
          cadence: 20,
          isPlaying: true,
          holdBoat: false,
          finished: false,
          intensityFactor: 1,
          elapsedSeconds: 10,
          ghost: { kind: 'pace', paceSPer500: 105 },
        }),
      })) as unknown as WithTest;
      for (let i = 0; i < 10; i++) renderer._frameOnce();
      const g = (globalThis as unknown as { window: Record<string, unknown> }).window['__ROWER3D_GHOST_METERS'] as {
        active: boolean;
        model: string;
        cadenceSpm: number;
        lane: number;
      };
      expect(g.active).toBe(true);
      expect(g.model).toBe('scull');
      expect(g.cadenceSpm).toBeCloseTo(28, 6);
      expect(g.lane).toBe(-8);
      // FR2 spec seam: in test mode the ghost can be left out of a frame,
      // so a spec can diff it against the water behind it.
      const hide = (globalThis as unknown as Record<string, unknown>)['__ROWER3D_HIDE_GHOST'] as (h: boolean) => void;
      expect(hide).toBeTypeOf('function');
      hide(true);
      renderer._frameOnce();
      expect(g.active, 'still raced, only not drawn').toBe(true);
      hide(false);
      const mask = (globalThis as unknown as Record<string, unknown>)['__ROWER3D_GHOST_MASK'] as (on: boolean) => void;
      expect(mask).toBeTypeOf('function');
      mask(true);
      renderer._frameOnce();
      mask(false);
      // #734 AC2: the player's scull can be masked the same way.
      const playerMask = (globalThis as unknown as Record<string, unknown>)['__ROWER3D_PLAYER_MASK'] as (on: boolean) => void;
      expect(playerMask).toBeTypeOf('function');
      playerMask(true);
      expect(() => renderer._frameOnce()).not.toThrow();
      playerMask(false);
      renderer.dispose();
      expect((globalThis as unknown as Record<string, unknown>)['__ROWER3D_HIDE_GHOST']).toBeUndefined();
      expect((globalThis as unknown as Record<string, unknown>)['__ROWER3D_PLAYER_MASK']).toBeUndefined();
    } finally {
      globalThis.fetch = original;
    }
  });
  // FR2 spec seam: the contrast check compares three frames (normal, mask,
  // ghost hidden) of the same pixels, so the ride must stand still between
  // them, or the oars and the hull's edge sample the water.
  it('holds the ride still across frames while __ROWER3D_HOLD_FRAME is on', async () => {
    const canvas = makeMockCanvas();
    let calls = 0;
    const renderer = (await attach(canvas, {
      testMode: true,
      getFrame: () => {
        calls += 1;
        return {
          paceSPer500: 120,
          distanceMeters: 40 + calls,
          cadence: 20,
          isPlaying: true,
          holdBoat: false,
          finished: false,
          intensityFactor: 1,
          elapsedSeconds: 10 + calls * 0.5,
          ghost: { kind: 'pace', paceSPer500: 105 },
        };
      },
    })) as unknown as WithTest;
    for (let i = 0; i < 5; i++) renderer._frameOnce();
    const read = () => {
      const g = (globalThis as unknown as { window: Record<string, unknown> }).window['__ROWER3D_GHOST_METERS'] as {
        value: number;
        strokePhase: number;
      };
      return { meters: g.value, phase: g.strokePhase };
    };
    const hold = (globalThis as unknown as Record<string, unknown>)['__ROWER3D_HOLD_FRAME'] as (on: boolean) => void;
    expect(hold).toBeTypeOf('function');
    hold(true);
    renderer._frameOnce();
    const held = read();
    for (let i = 0; i < 3; i++) renderer._frameOnce();
    expect(read()).toEqual(held);
    hold(false);
    renderer._frameOnce();
    expect(read().meters).not.toBe(held.meters);
    renderer.dispose();
    expect((globalThis as unknown as Record<string, unknown>)['__ROWER3D_HOLD_FRAME']).toBeUndefined();
  });

  // #1165 — the GPU drips spec draws one held frame with and without the
  // recovery drips, so the seam counts the beads in the air and retires them.
  it('exposes __ROWER3D_DRIPS in test mode and removes it on dispose', async () => {
    const canvas = makeMockCanvas();
    const renderer = (await attach(canvas, { testMode: true })) as unknown as WithTest;
    renderer._frameOnce();
    const drips = (globalThis as unknown as Record<string, unknown>)['__ROWER3D_DRIPS'] as {
      airborne: () => number;
      clear: () => void;
    };
    expect(drips.airborne()).toBe(0);
    drips.clear();
    expect(drips.airborne()).toBe(0);
    renderer.dispose();
    expect((globalThis as unknown as Record<string, unknown>)['__ROWER3D_DRIPS']).toBeUndefined();
  });

  // #724 VP-06 — the Charles arches cross the river, and the high
  // camera stays under the deck while it is beneath one.
  it('fits the Charles bridges and keeps the high camera under their decks', async () => {
    const canvas = makeMockCanvas();
    const routeMeters = 6000;
    const renderer = (await attach(canvas, {
      testMode: true,
      routeId: '1',
      route: { pools: [], totalDistanceMeters: routeMeters },
      getFrame: () => ({
        paceSPer500: 120,
        distanceMeters: 0,
        cadence: 20,
        isPlaying: true,
        holdBoat: false,
        finished: false,
        intensityFactor: 1,
        elapsedSeconds: 10,
        ghost: null,
        view: 'high',
      }),
    })) as unknown as WithTest;
    renderer._frameOnce();
    const w = (globalThis as unknown as { window: Record<string, unknown> }).window;
    const route = w['__ROWER3D_ROUTE'] as {
      spans?: Array<{ id: string; x: number; z: number; scale: number; ceiling: number | null }>;
    };
    const arches = (route.spans ?? []).filter((s) => s.id === 'c01-bridge-arch-masonry');
    expect(arches).toHaveLength(2);
    for (const arch of arches) {
      expect(arch.scale).toBeGreaterThan(1);
      expect(arch.ceiling).toBeGreaterThanOrEqual(4.5);
    }
    const seek = (globalThis as unknown as Record<string, unknown>)['__ROWER3D_SEEK_METERS'] as (m: number | null) => void;
    expect(seek).toBeTypeOf('function');
    const camera = () => w['__ROWER3D_CAMERA'] as { x: number; y: number; z: number; ceiling?: number | null };
    // Open water: the high view keeps its height.
    seek(0.4 * routeMeters);
    renderer._frameOnce();
    expect(camera().ceiling).toBeNull();
    const openY = camera().y;
    // The camera, 18 m of curve behind the boat, passes under the first
    // arch (progress 0.15 of the test's 200 m curve).
    let ducked = 0;
    for (let p = 0.1; p <= 0.3; p += 0.002) {
      seek(p * routeMeters);
      renderer._frameOnce();
      const c = camera();
      if (c.ceiling !== null && c.ceiling !== undefined) {
        ducked += 1;
        expect(c.y).toBeLessThanOrEqual(c.ceiling - 1 + 1e-6);
      }
    }
    expect(ducked).toBeGreaterThan(0);
    expect(openY).toBeGreaterThan(6);
    seek(null);
    renderer.dispose();
    expect((globalThis as unknown as Record<string, unknown>)['__ROWER3D_SEEK_METERS']).toBeUndefined();
  });
});

// #713 — the fleet rows the same scull GLB as the player (D1a): each
// member's hull in its own palette colour (D3a), a male or female crew
// from its seed (D2a), oars on the shared stroke with its own offset (D4a).
describe('the fleet rows the scull GLB (#713)', () => {
  it('draws every visible member from a scull with its own hull colour, crew and stroke offset', async () => {
    const { readFileSync } = await import('node:fs');
    const { resolve } = await import('node:path');
    const { FLEET_HULL_PALETTE } = await import('../fleet');
    const glbs: Record<string, Buffer> = {
      'scull-puppet-male.glb': readFileSync(resolve(process.cwd(), 'public/assets/boat/scull-puppet-male.glb')),
      'scull-puppet-female.glb': readFileSync(resolve(process.cwd(), 'public/assets/boat/scull-puppet-female.glb')),
    };
    const fetched: string[] = [];
    const original = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : (input as Request).url;
      const name = url.split('/').pop() ?? '';
      if (glbs[name]) {
        fetched.push(name);
        return new Response(new Uint8Array(glbs[name]));
      }
      return new Response(null, { status: 404 });
    }) as typeof fetch;
    try {
      const canvas = makeMockCanvas();
      const renderer = (await attach(canvas, {
        testMode: true,
        tier: 'extra-high',
        appearance: { ...DEFAULT_CREW_PALETTE, figure: 'male' },
        getFrame: () => ({
          paceSPer500: 120,
          distanceMeters: 40,
          cadence: 24,
          isPlaying: true,
          holdBoat: false,
          finished: false,
          intensityFactor: 1,
          elapsedSeconds: 10,
          ghost: null,
        }),
      })) as unknown as WithTest;
      for (let i = 0; i < 10; i++) renderer._frameOnce();
      // The player rows as the carved man, so both crews are loaded, once each.
      expect([...fetched].sort()).toEqual(['scull-puppet-female.glb', 'scull-puppet-male.glb']);
      const fleet = (globalThis as unknown as { window: Record<string, unknown> }).window['__ROWER3D_FLEET'] as {
        model: string;
        members: {
          crew: string;
          hullColor: number[];
          strokeOffset: number;
          index: number;
          kit: { top: number[]; hairstyle: string; hat: string };
        }[];
      };
      expect(fleet.model).toBe('scull');
      expect(fleet.members.length).toBeGreaterThan(0);
      const palette = FLEET_HULL_PALETTE.map((c) => Array.from(c.slice(0, 3)).map((v) => v.toFixed(3)).join());
      for (const m of fleet.members) {
        expect(['male', 'female']).toContain(m.crew);
        expect(palette, 'a palette colour, not the grey fallback').toContain(m.hullColor.map((v) => v.toFixed(3)).join());
        expect(m.strokeOffset).toBeGreaterThanOrEqual(0);
        expect(m.strokeOffset).toBeLessThan(1);
      }
      if (fleet.members.length > 1) {
        expect(new Set(fleet.members.map((m) => m.strokeOffset)).size, 'not in lockstep').toBeGreaterThan(1);
      }
      // #577 FR3 — golden-ratio steps by member index.
      for (const m of fleet.members) expect(m.strokeOffset).toBeCloseTo(fleetStrokeOffsetFor(m.index), 9);
      // #713 D5a — each member wears its own kit, never the player's (default navy) top.
      const navy = DEFAULT_CREW_PALETTE.top;
      for (const m of fleet.members) {
        expect(Math.hypot(m.kit.top[0]! - navy[0], m.kit.top[1]! - navy[1], m.kit.top[2]! - navy[2])).toBeGreaterThan(0.05);
        expect(['short', 'long', 'buzz', 'bun']).toContain(m.kit.hairstyle);
        expect(['none', 'cap', 'visor', 'beanie']).toContain(m.kit.hat);
      }
      renderer.dispose();
      expect((globalThis as unknown as Record<string, unknown>)['__ROWER3D_FLEET']).toBeUndefined();
    } finally {
      globalThis.fetch = original;
    }
  });
});

// #757 VP-33 — at the start of a route that does not loop, no fleet boat
// is drawn behind the start line (wrapped round to the finish).
describe('nothing stranded behind the start (#757)', () => {
  it('draws no fleet member behind the player at the start', async () => {
    const canvas = makeMockCanvas();
    const renderer = (await attach(canvas, {
      testMode: true,
      tier: 'extra-high',
      // A 4 km course that does not loop.
      route: { pools: [], totalDistanceMeters: 4000 },
      getFrame: () => ({
        paceSPer500: 120,
        distanceMeters: 0,
        cadence: 0,
        isPlaying: false,
        holdBoat: true,
        finished: false,
        intensityFactor: 1,
        elapsedSeconds: 0,
        ghost: null,
      }),
    })) as unknown as WithTest;
    for (let i = 0; i < 5; i++) renderer._frameOnce();
    const fleet = (globalThis as unknown as { window: Record<string, unknown> }).window['__ROWER3D_FLEET'] as {
      members: { distanceMeters: number }[];
    };
    for (const m of fleet.members) {
      expect(m.distanceMeters, 'ahead of the start, not wrapped to the finish').toBeLessThanOrEqual(400);
    }
    expect(fleet.members.length).toBeGreaterThan(0);
    renderer.dispose();
  });
});

// #737 VP-19 — frame timing the gates can read: the real interval between
// frames (FR1), a pacing window over it (FR3), and no lurch when a hidden
// tab comes back (FR6).
describe('frame timing (#737 VP-19)', () => {
  type Timing = WithTest & {
    _telemetry: {
      frameStats: { frame: number; dtMs: number; simDtMs: number };
      framePacing: { samples: number; p50: number; max: number; over50ms: number; longestStallMs: number };
    };
  };
  const rowing = () => ({
    paceSPer500: 120,
    distanceMeters: 100,
    cadence: 24,
    isPlaying: true,
    holdBoat: false,
    finished: false,
    intensityFactor: 1,
    elapsedSeconds: 30,
    ghost: null,
  });
  let clock = 0;
  let realNow: () => number;
  beforeEach(() => {
    clock = 1_000;
    realNow = performance.now.bind(performance);
    performance.now = () => clock;
  });
  afterEach(() => {
    performance.now = realNow;
  });

  it('publishes the real interval between frames as dtMs (FR1)', async () => {
    const renderer = (await attach(makeMockCanvas(), { testMode: true, getFrame: rowing })) as unknown as Timing;
    clock += 16.7;
    renderer._frameOnce();
    expect(renderer._telemetry.frameStats.dtMs).toBeCloseTo(16.7, 6);
    expect(renderer._telemetry.frameStats.simDtMs).toBeCloseTo(16.7, 6);
    clock += 250;
    renderer._frameOnce();
    expect(renderer._telemetry.frameStats.dtMs).toBeCloseTo(250, 6);
    expect(renderer._telemetry.frameStats.simDtMs).toBe(100);
    renderer.dispose();
  });

  it('publishes __ROWER3D_FRAME_PACING over the drawn frames (FR3)', async () => {
    const renderer = (await attach(makeMockCanvas(), { testMode: true, getFrame: rowing })) as unknown as Timing;
    for (let i = 0; i < 59; i += 1) {
      clock += 16.7;
      renderer._frameOnce();
    }
    clock += 80;
    renderer._frameOnce();
    const pacing = (globalThis as unknown as { window: Record<string, unknown> }).window[
      '__ROWER3D_FRAME_PACING'
    ] as Timing['_telemetry']['framePacing'];
    expect(pacing).toBe(renderer._telemetry.framePacing);
    expect(pacing.samples).toBe(60);
    expect(pacing.max).toBeCloseTo(80, 6);
    expect(pacing.over50ms).toBe(1);
    expect(pacing.p50).toBeCloseTo(16.7, 1);
    renderer.dispose();
    expect((globalThis as unknown as { window: Record<string, unknown> }).window['__ROWER3D_FRAME_PACING']).toBeUndefined();
  });

  it('Scenario: returning to the tab does not lurch (FR6)', async () => {
    const renderer = (await attach(makeMockCanvas(), { testMode: true, getFrame: rowing })) as unknown as Timing;
    for (let i = 0; i < 30; i += 1) {
      clock += 16.7;
      renderer._frameOnce();
    }
    const setVisibility = (state: 'hidden' | 'visible') => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state });
      document.dispatchEvent(new Event('visibilitychange'));
    };
    setVisibility('hidden');
    clock += 10_000;
    setVisibility('visible');
    renderer._frameOnce();
    expect(renderer._telemetry.frameStats.simDtMs).toBeLessThanOrEqual(100);
    expect(renderer._telemetry.frameStats.simDtMs).toBe(0);
    // The hidden time is not a stall the pacing gate should fail on.
    clock += 16.7;
    for (let i = 0; i < 15; i += 1) {
      renderer._frameOnce();
      clock += 16.7;
    }
    expect(renderer._telemetry.framePacing.longestStallMs).toBeLessThan(100);
    renderer.dispose();
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
  });
});

// #727 VP-09 FR2 — below extra-high the far cascades skip frames.
describe('far shadow cascades redraw less often (#727 FR2)', () => {
  const drawnPerFrame = async (tier: string) => {
    const canvas = makeMockCanvas();
    const renderer = (await attach(canvas, {
      testMode: true,
      tier,
      route: { pools: [], totalDistanceMeters: 4000 },
      getFrame: () => ({
        paceSPer500: 120,
        distanceMeters: 100,
        cadence: 24,
        isPlaying: true,
        holdBoat: false,
        finished: false,
        intensityFactor: 1,
        elapsedSeconds: 30,
        ghost: null,
      }),
    })) as unknown as WithTest & { _telemetry: { shadows: { cascades: number; cascadesDrawn?: number } } };
    const drawn: number[] = [];
    let cascades = 0;
    for (let i = 0; i < 8; i++) {
      renderer._frameOnce();
      cascades = renderer._telemetry.shadows.cascades;
      drawn.push(renderer._telemetry.shadows.cascadesDrawn ?? -1);
    }
    renderer.dispose();
    return { drawn, cascades };
  };

  it('redraws the nearest every frame and at most one of the far two at high', async () => {
    // attach's warm-up frames (#814) have already drawn every cascade once.
    const { drawn, cascades } = await drawnPerFrame('high');
    expect(cascades).toBe(3);
    // The 2nd every other frame, the 3rd one frame in four, never together.
    for (const n of drawn) expect(n).toBeGreaterThanOrEqual(1);
    for (const n of drawn) expect(n).toBeLessThanOrEqual(2);
    expect(drawn.reduce((a, b) => a + b, 0)).toBe(8 + 4 + 2);
  });

  it('draws every cascade every frame at extra-high', async () => {
    const { drawn, cascades } = await drawnPerFrame('extra-high');
    expect(drawn.every((n) => n === cascades)).toBe(true);
  });
});

describe('static shadows are cached (#1187 FR3)', () => {
  type Shadowed = WithTest & {
    _telemetry: { shadows: { cascades: number; cascadesDrawn?: number; staticCascadesDrawn?: number; draws: number; staticDraws?: number } };
  };
  const frameAt = (distanceMeters: number, holdBoat: boolean) => () => ({
    paceSPer500: 120,
    distanceMeters,
    cadence: 24,
    isPlaying: !holdBoat,
    holdBoat,
    finished: false,
    intensityFactor: 1,
    elapsedSeconds: 30,
    ghost: null,
  });

  let clock = 0;
  let realNow: () => number;
  beforeEach(() => {
    clock = 1_000;
    realNow = performance.now.bind(performance);
    performance.now = () => clock;
  });
  afterEach(() => {
    performance.now = realNow;
  });

  it('Scenario: the boat held still for 60 frames draws static casters on at most 2 of them', async () => {
    const renderer = (await attach(makeMockCanvas(), {
      testMode: true,
      tier: 'medium',
      route: { pools: [], totalDistanceMeters: 4000 },
      getFrame: frameAt(100, true),
    })) as unknown as Shadowed;
    let framesWithStatic = 0;
    let cascadesDrawn = 0;
    for (let i = 0; i < 60; i++) {
      renderer._frameOnce();
      clock += 33;
      if ((renderer._telemetry.shadows.staticCascadesDrawn ?? 0) > 0) framesWithStatic += 1;
      cascadesDrawn += renderer._telemetry.shadows.cascadesDrawn ?? 0;
    }
    expect(framesWithStatic).toBeLessThanOrEqual(2);
    // The movers are still drawn into every due cascade.
    expect(cascadesDrawn).toBeGreaterThanOrEqual(60);
    renderer.dispose();
  });

  it('redraws a cascade\'s static casters once the boat has rowed past its margin', async () => {
    let distance = 100;
    const renderer = (await attach(makeMockCanvas(), {
      testMode: true,
      tier: 'medium',
      route: { pools: [], totalDistanceMeters: 4000 },
      getFrame: () => frameAt(distance, false)(),
    })) as unknown as Shadowed;
    let staticCascades = 0;
    // #1186 — the landscape chase sits lower and farther back, so the near
    // slice spans more water: row long enough for the boat (which closes on
    // the reported distance at its own pace) to cross several margins.
    const frames = 480;
    for (let i = 0; i < frames; i++) {
      distance += 2;
      clock += 33;
      renderer._frameOnce();
      staticCascades += renderer._telemetry.shadows.staticCascadesDrawn ?? 0;
    }
    // The near cascade re-centres many times, the far ones a few, but far
    // fewer than the redraw a frame the cadence alone would do.
    expect(staticCascades).toBeGreaterThan(3);
    expect(staticCascades).toBeLessThan(frames / 4);
    renderer.dispose();
  });
});

describe('GPU-time governor (#1187 FR5)', () => {
  type Gov = WithTest & {
    _telemetry: {
      surface: { width: number; renderScale: number; governorSteps: number; cascadesShed: number; tierDropDue: boolean };
      shadows: { cascades: number };
    };
  };
  const rowing = () => ({
    paceSPer500: 120,
    distanceMeters: 100,
    cadence: 24,
    isPlaying: true,
    holdBoat: false,
    finished: false,
    intensityFactor: 1,
    elapsedSeconds: 30,
    ghost: null,
  });
  const w = (globalThis as unknown as { window: Record<string, unknown> }).window;
  let clock = 0;
  let realNow: () => number;
  beforeEach(() => {
    clock = 1_000;
    realNow = performance.now.bind(performance);
    performance.now = () => clock;
    w['__PLAYWRIGHT_TESTING'] = true;
  });
  afterEach(() => {
    performance.now = realNow;
    delete w['__PLAYWRIGHT_TESTING'];
    delete w['__ROWER3D_FORCE_GPU_MS'];
  });
  const rowFor = (renderer: Gov, ms: number) => {
    for (let t = 0; t < ms; t += 16.7) {
      clock += 16.7;
      renderer._frameOnce();
    }
  };

  it('Scenario: 40 ms of GPU at scale 1.0 is drawn at 0.85 or lower after 5 s, with no tier change yet', async () => {
    w['__ROWER3D_FORCE_GPU_MS'] = 40;
    const renderer = (await attach(makeMockCanvas(), { testMode: true, tier: 'medium', getFrame: rowing })) as unknown as Gov;
    const fullWidth = renderer._telemetry.surface.width;
    rowFor(renderer, 5_400);
    expect(renderer._telemetry.surface.renderScale).toBeLessThanOrEqual(0.85);
    expect(renderer._telemetry.surface.width).toBeLessThan(fullWidth);
    // The tier changes on the next row, never this one: the scene is not rebuilt mid-row.
    expect(renderer._telemetry.surface.governorSteps).toBeGreaterThan(0);
    renderer.dispose();
  });

  it('sheds the ground detail, then the far cascade after the scale steps, then asks for a tier on the next row', async () => {
    w['__ROWER3D_FORCE_GPU_MS'] = 40;
    const renderer = (await attach(makeMockCanvas(), { testMode: true, tier: 'medium', getFrame: rowing })) as unknown as Gov;
    // The probe takes 40 ms straight to 0.7 at ~2.5 s; 5 s later the ground
    // detail is drawn nearer (governor-detail, on by default) and, the frame
    // still over budget, the cascade goes a quarter second after it.
    rowFor(renderer, 7_000);
    expect(renderer._telemetry.surface.renderScale).toBe(0.7);
    expect(renderer._telemetry.surface.cascadesShed).toBe(0);
    rowFor(renderer, 1_500);
    expect(renderer._telemetry.surface.cascadesShed).toBe(1);
    expect(renderer._telemetry.shadows.cascades).toBe(2);
    rowFor(renderer, 5_200);
    // Shedding saved nothing (the forced GPU time did not move), so it is put back.
    expect(renderer._telemetry.surface.cascadesShed).toBe(0);
    expect(renderer._telemetry.surface.tierDropDue).toBe(true);
    renderer.dispose();
  });

  it('Scenario: the warm-up probe finds 30 ms over the 60 Hz budget: it softens, and keeps the tier (30 fps, #1629)', async () => {
    w['__ROWER3D_FORCE_GPU_MS'] = 30;
    const renderer = (await attach(makeMockCanvas(), { testMode: true, tier: 'medium', getFrame: rowing })) as unknown as Gov;
    rowFor(renderer, 3_000);
    // Straight to the scale whose pixel cost fits, without waiting out a 5 s window.
    expect(renderer._telemetry.surface.renderScale).toBe(0.7);
    expect(renderer._telemetry.surface.tierDropDue).toBe(false);
    renderer.dispose();
  });

  it('Scenario: the warm-up probe finds 50 ms, a miss of 30 fps, so the next row on auto starts a tier lower', async () => {
    w['__ROWER3D_FORCE_GPU_MS'] = 50;
    const renderer = (await attach(makeMockCanvas(), { testMode: true, tier: 'medium', getFrame: rowing })) as unknown as Gov;
    rowFor(renderer, 3_000);
    expect(renderer._telemetry.surface.tierDropDue).toBe(true);
    renderer.dispose();
  });

  it('reports the warm-up cost to the ride page once, for the tier probe (#1187 FR6)', async () => {
    w['__ROWER3D_FORCE_GPU_MS'] = 30;
    const costs: { p95Ms: number | null; budgetMs: number }[] = [];
    const renderer = (await attach(makeMockCanvas(), {
      testMode: true,
      tier: 'medium',
      getFrame: rowing,
      onWarmupCost: (c) => costs.push(c),
    })) as unknown as Gov;
    rowFor(renderer, 6_000);
    expect(costs).toHaveLength(1);
    expect(costs[0]?.p95Ms).toBe(30);
    renderer.dispose();
  });

  it('at basic, the lowest tier, scales down but never flags a tier drop', async () => {
    w['__ROWER3D_FORCE_GPU_MS'] = 30;
    const renderer = (await attach(makeMockCanvas(), { testMode: true, tier: 'basic', getFrame: rowing })) as unknown as Gov;
    rowFor(renderer, 20_000);
    expect(renderer._telemetry.surface.renderScale).toBe(0.7);
    expect(renderer._telemetry.surface.tierDropDue).toBe(false);
    renderer.dispose();
  });

  it('leaves a frame inside its budget at full scale', async () => {
    w['__ROWER3D_FORCE_GPU_MS'] = 8;
    const renderer = (await attach(makeMockCanvas(), { testMode: true, tier: 'medium', getFrame: rowing })) as unknown as Gov;
    rowFor(renderer, 12_000);
    expect(renderer._telemetry.surface.renderScale).toBe(1);
    expect(renderer._telemetry.surface.governorSteps).toBe(0);
    renderer.dispose();
  });
});
