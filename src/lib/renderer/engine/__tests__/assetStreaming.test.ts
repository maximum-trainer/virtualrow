// #1141 FR1 — asset loading and streaming split out of `rideScene.ts`: the
// start set the first frame waits for, the per-frame registration and the
// failures it reports.
import { describe, expect, it, vi } from 'vitest';
import { makeMockDevice } from '../../__tests__/_mockWebGPU';
import { mat4 } from '../../math/mat4';
import { RouteCurve } from '../../math/curve';
import { vec3 } from '../../math/vec3';
import type { FrameUniforms } from '../frameGraph';
import { FLEET_INSTANCE_CAPACITY } from '../../passes/boat';
import { REMOTE_FLEET_CAPACITY } from '../../plan/remoteBoatFleet';
import {
  SHADOW_NEUTRAL_MODEL_IDS,
  createSceneryLoader,
  createSceneryStreaming,
  rungKeepsUvs,
  scullInstanceCount,
  usesBuildingAtlas,
  type DecodedSceneryLods,
  type SceneryLoaderDeps,
  type SceneryStreamingDeps,
} from '../assetStreaming';
import { LAMP_GLASS_CODE } from '../sceneryMeshBuffers';
import { createCameraRig } from '../camera';
import { createPlacement } from '../characterPlacement';
import { MAX_EXTRA_GHOSTS } from '../scullPosing';
import { createTelemetry, releaseTelemetry } from '../telemetry';

const at = (x: number, z: number) => {
  const m = mat4();
  m[12] = x;
  m[14] = z;
  return m;
};

const streaming = (models: Record<string, [number, number][]>, failing: ReadonlySet<string> = new Set(), frozen = false) => {
  const telemetry = createTelemetry(() => undefined);
  const registerSceneryModel = vi.fn();
  const setInstances = vi.fn();
  const loadSceneryModel = vi.fn(async (id: string) => {
    if (failing.has(id)) throw new Error('404');
    return {} as DecodedSceneryLods;
  });
  const deps: SceneryStreamingDeps = {
    device: makeMockDevice(),
    telemetry,
    sceneryMeshPass: { setInstances, unregister: () => true } as unknown as SceneryStreamingDeps['sceneryMeshPass'],
    loader: { loadSceneryModel, registerSceneryModel },
    routeCurve: new RouteCurve([vec3(0, 0, 0), vec3(0, 0, -3000)], false),
    totalDistanceMeters: 3000,
    sceneryInstanceMats: new Map(Object.entries(models).map(([id, xs]) => [id, xs.map(([x, z]) => at(x, z))])),
    sceneryInstancesFor: (id) => [at(0, id.length)],
    boatPlacement: createPlacement(),
    cameraRig: createCameraRig(),
    frame: { time: 0, fog: new Float32Array([0.001, 0.0005, 0, 0]) } as unknown as FrameUniforms,
    viewSize: () => ({ width: 800, height: 600 }),
    testMode: false,
    ...(frozen ? { frozen: true } : {}),
    waterCurveSource: [[0, 0, 0], [0, 0, -3000]],
  };
  return { telemetry, registerSceneryModel, setInstances, loadSceneryModel, s: createSceneryStreaming(deps) };
};

const hooks = { isDisposed: () => false, firstFrameDrawn: () => false };

describe('scull instances', () => {
  it('hold the player, slot 0, the extra ghosts, the fleet only where it rows, and a full room of remote rowers', () => {
    expect(scullInstanceCount(0)).toBe(2 + MAX_EXTRA_GHOSTS + REMOTE_FLEET_CAPACITY);
    expect(scullInstanceCount(3)).toBe(2 + MAX_EXTRA_GHOSTS + FLEET_INSTANCE_CAPACITY + REMOTE_FLEET_CAPACITY);
  });

  it('small course props cast no shadow (#688)', () => {
    expect(SHADOW_NEUTRAL_MODEL_IDS.has('a01-buoy-lane-sphere')).toBe(true);
    expect(SHADOW_NEUTRAL_MODEL_IDS.has('a06-finish-tower')).toBe(false);
  });
});

describe('createSceneryStreaming', () => {
  it('registers the models near the start before the first frame, and leaves the far ones', async () => {
    const t = streaming({ 'a06-finish-tower': [[5, -50]], 'b01-boathouse-new-england': [[20, -2900]] });
    const status = await t.s.startLoading(null, hooks);
    expect(status).not.toBe('failed');
    expect(t.registerSceneryModel).toHaveBeenCalledWith('a06-finish-tower', expect.anything());
    expect(t.registerSceneryModel).not.toHaveBeenCalledWith('b01-boathouse-new-england', expect.anything());
    expect(t.s.sceneryLoaded.has('a06-finish-tower')).toBe(true);
    expect(t.telemetry.scenery.nearStartIds).toContain('a06-finish-tower');
    releaseTelemetry();
  });

  it('reports a start model that fails to load, rather than swallowing it', async () => {
    const t = streaming({ 'a06-finish-tower': [[5, -50]] }, new Set(['a06-finish-tower']));
    await t.s.startLoading(null, hooks);
    expect(t.telemetry.scenery.failedIds).toEqual(['a06-finish-tower']);
    expect(t.telemetry.scenery.failed).toBe(1);
    releaseTelemetry();
  });

  it('hands back the speed it was given, for the wake fallback (#1166)', () => {
    const t = streaming({});
    expect(t.s.speed()).toBe(0);
    t.s.setSpeed(4.2);
    expect(t.s.speed()).toBe(4.2);
    releaseTelemetry();
  });

  it('a model decoded after the first frame registers on a later frame, with a fade', async () => {
    const t = streaming({ 'a06-finish-tower': [[5, -50]] });
    await t.s.startLoading(null, { isDisposed: () => false, firstFrameDrawn: () => true });
    expect(t.registerSceneryModel).not.toHaveBeenCalled();
    t.s.stepFrame(0, false);
    expect(t.telemetry.scenery.frame).toBe(1);
    expect(t.registerSceneryModel).toHaveBeenCalledWith('a06-finish-tower', expect.anything(), 0);
    expect(t.telemetry.scenery.reveals.map((r) => r.id)).toEqual(['a06-finish-tower']);
    releaseTelemetry();
  });
  // A frozen scene's clock stands still: a fade started at that time never
  // got past 0, and a model streamed in after the first frame stayed
  // invisible in every frozen frame, its shadow drawn (the lab's course 61
  // bridges, br61c). Frozen, it registers revealed.
  it('a model streamed in while the scene is frozen registers revealed, not with a fade', async () => {
    const t = streaming({ 'a06-finish-tower': [[5, -50]] }, new Set(), true);
    await t.s.startLoading(null, { isDisposed: () => false, firstFrameDrawn: () => true });
    t.s.stepFrame(0, false);
    expect(t.registerSceneryModel).toHaveBeenCalledWith('a06-finish-tower', expect.anything(), undefined);
    releaseTelemetry();
  });
});

describe('the cliffs\' stone (`terrain-cliffs`)', () => {
  const mesh = { positions: new Float32Array(9), normals: new Float32Array(9), indices: new Uint32Array([0, 1, 2]), colors: new Float32Array(9) } as unknown as DecodedSceneryLods;
  const loaderWith = (photo: GPUTexture | null) => {
    const setAlbedo = vi.fn();
    const loadRockPhoto = vi.fn(() => Promise.resolve(photo));
    const loader = createSceneryLoader({
      device: makeMockDevice(),
      sceneryMeshPass: { register: vi.fn(), setAlbedo } as unknown as SceneryLoaderDeps['sceneryMeshPass'],
      tierCaps: { fleetCount: 0, drawSceneryHq: false, shadowSceneryHq: false, farTreeMetres: 0 } as unknown as SceneryLoaderDeps['tierCaps'],
      loadRockPhoto,
    } as unknown as SceneryLoaderDeps);
    return { loader, setAlbedo, loadRockPhoto };
  };

  it('is the photo on the rock models, and fetched for nothing else', async () => {
    const photo = { destroy: vi.fn() } as unknown as GPUTexture;
    const { loader, setAlbedo, loadRockPhoto } = loaderWith(photo);
    loader.registerSceneryModel('e01-london-plane', mesh);
    expect(loadRockPhoto).not.toHaveBeenCalled();
    loader.registerSceneryModel('f55-rock-face', mesh);
    loader.registerSceneryModel('f57-broken-rock', mesh);
    await Promise.resolve();
    expect(setAlbedo.mock.calls).toEqual([['f55-rock-face', photo], ['f57-broken-rock', photo]]);
  });

  it('stays plain when the photo does not load', async () => {
    const { loader, setAlbedo } = loaderWith(null);
    loader.registerSceneryModel('f55-rock-face', mesh);
    await Promise.resolve();
    expect(setAlbedo).not.toHaveBeenCalled();
  });
});

describe('building material atlas (#1194 FR5)', () => {
  it('binds the atlas on kit buildings and masonry bridges, nothing else', () => {
    expect(usesBuildingAtlas('d-osm-house-small')).toBe(true);
    expect(usesBuildingAtlas('c01-bridge-arch-masonry')).toBe(true);
    expect(usesBuildingAtlas('c03-bridge-truss-steel')).toBe(false);
    expect(usesBuildingAtlas('e01-london-plane')).toBe(false);
    // `kit-textured` — the authored buildings only with the flag.
    expect(usesBuildingAtlas('b02-boathouse-uk-victorian')).toBe(false);
    expect(usesBuildingAtlas('b02-boathouse-uk-victorian', true)).toBe(true);
    expect(usesBuildingAtlas('e01-london-plane', true)).toBe(false);
  });
});

// `treeline-cards`: a tier-F model drawn as leaf cards needs its UVs on
// every rung, or the LOD1 and HQ cards draw as solid squares.
describe('rung UVs', () => {
  it('keeps a rung\'s UVs when it carries the atlas, or when it is a kit tree', () => {
    expect(rungKeepsUvs('f45-treeline-strip', { albedo: { uri: '../../flora/leaf-cards.png' } })).toBe(true);
    expect(rungKeepsUvs('f45-treeline-strip', {})).toBe(false);
    expect(rungKeepsUvs('e04-english-oak', {})).toBe(true);
  });

  // `glass-variety` / `window-detail`: the decoder marks each window pane in
  // the UVs (`markWindowPanes`), but a flat building rung dropped them, so
  // every pane read the zero buffer: one id, no (u, v), no variety.
  it('keeps the UVs of a flat building rung whose window panes the decoder marked', () => {
    const marked = new Float32Array([0, 0, 0, 0.25, 17.4, 0]);
    expect(rungKeepsUvs('d-osm-house-small', { uvs: marked })).toBe(true);
    expect(rungKeepsUvs('d-osm-house-small', { uvs: new Float32Array(6) })).toBe(false);
    expect(rungKeepsUvs('d-osm-house-small', {})).toBe(false);
  });

  // The stream dropped the decoder's marks of a model without a texture, which kept every lamp dark at dusk.
  it('keeps the UVs of a lamp whose glass the decoder marked', () => {
    expect(rungKeepsUvs('s23-lamp-acorn', { uvs: new Float32Array([0, 0, 0, 0, 0, LAMP_GLASS_CODE]) })).toBe(true);
    expect(rungKeepsUvs('s23-lamp-acorn', { uvs: new Float32Array(6) })).toBe(false);
  });
});

describe('HQ rung requests (#870 FR4)', () => {
  it('asks for HQ only for models with an instance near the route, never for silhouettes', async () => {
    const t = streaming({
      'e04-english-oak': [[20, -40]],
      'f10-ridge-rolling-meadow': [[600, -60]],
      'f10-ridge-rolling-meadow@far': [[20, -60]],
    });
    await t.s.startLoading(null, hooks);
    await Promise.resolve();
    const hqFor = new Map(t.loadSceneryModel.mock.calls.map((c) => [c[0], (c as unknown as [string, { hq?: boolean }])[1]?.hq]));
    expect(hqFor.get('e04-english-oak')).toBe(true);
    expect(hqFor.get('f10-ridge-rolling-meadow')).toBe(false);
    expect(hqFor.get('f10-ridge-rolling-meadow@far')).toBe(false);
  });

  it('publishes where the boat passes closest to each model, for the lab to frame it (GFX_FOCUS)', () => {
    const t = streaming({ 'f25-bramble-scrub': [[200, -2000], [15, -1500]] });
    const focus = t.telemetry.scenery.focus?.['f25-bramble-scrub'];
    expect(focus?.progress).toBeCloseTo(0.5, 2);
    expect(focus?.lateralM).toBeCloseTo(15, 3);
    // And how many there are: the lab's variety count.
    expect(focus?.count).toBe(2);
    // And which way its front faces: a kit model's street front is its local
    // -z once upright, so an unrotated one faces -z.
    expect(focus?.front).toEqual([0, -1]);
    // And how far that front stands from the spot: the model's extent toward
    // it, times the instance's stretch, so the lab can stand clear of a deep
    // footprint's wall rather than inside the building.
    expect(focus?.frontM).toBeCloseTo(0.9992, 3);
  });
});

describe('rung AO (`baked-ao`)', () => {
  const ao = new Float32Array([0.4, 1]);

  it('hands a rung\'s baked AO to the pass only with the flag on', async () => {
    const { rungAo } = await import('../assetStreaming');
    expect(rungAo({ ao }, true)).toEqual({ ao });
    expect(rungAo({ ao }, false)).toEqual({});
    expect(rungAo({}, true)).toEqual({});
  });
});

describe('loader distance rules (`scrub-far`)', () => {
  // Medium: trees mesh to 400 m, far rung from 320 m out to 1500 m.
  const trees = { meshMetres: 400, farMetres: 1500, farStartMetres: 320 };

  it('hand the alder scrub to a far rung where its 250 m mesh starts to fade, only with the flag', async () => {
    const { loaderDistanceRules } = await import('../assetStreaming');
    const on = loaderDistanceRules(true, trees, 'medium');
    const off = loaderDistanceRules(false, trees, 'medium');
    // The mesh keeps its detail distance and its detail shadow: the cost stays a 26-triangle rung.
    expect(on.drawFor('e09-alder-scrub')).toBe(250);
    expect(on.farBand('e09-alder-scrub')).toEqual({ startMetres: 200, drawMetres: 1500 });
    expect(on.farBand('e09-alder-scrub-autumn')).toEqual({ startMetres: 200, drawMetres: 1500 });
    expect(off.farBand('e09-alder-scrub')).toBeNull();
    expect(on.visibleFor('e09-alder-scrub')).toBe(1500);
    expect(off.visibleFor('e09-alder-scrub')).toBe(250);
  });

  it('`terrain-heightmap`: end a model where the hill under it has dissolved, and leave the silhouettes', async () => {
    const { loaderDistanceRules } = await import('../assetStreaming');
    const land = loaderDistanceRules(false, trees, 'medium', true);
    const plain = loaderDistanceRules(false, trees, 'medium');
    expect([plain.drawFor('d-osm-apartments-large'), land.drawFor('d-osm-office-small')]).toEqual([0, 1700]);
    expect(land.drawFor('g01-skyscraper-tower@far')).toBe(plain.drawFor('g01-skyscraper-tower@far'));
    expect(land.drawFor('f37-park-bench')).toBe(plain.drawFor('f37-park-bench'));
    expect(land.farBand('e04-english-oak')).toEqual(plain.farBand('e04-english-oak'));
  });

  it('give a kit tree its tier band either way, and no band where the tier draws none', async () => {
    const { loaderDistanceRules } = await import('../assetStreaming');
    for (const flag of [true, false]) {
      const r = loaderDistanceRules(flag, trees, 'medium');
      expect(r.farBand('e04-english-oak')).toEqual({ startMetres: 320, drawMetres: 1500 });
      expect(r.visibleFor('e04-english-oak')).toBe(1500);
      expect(r.farBand('f25-bramble-scrub')).toBeNull();
      expect(r.farBand('f37-park-bench')).toBeNull();
    }
    const low = loaderDistanceRules(true, { meshMetres: 240, farMetres: 0, farStartMetres: 0 }, 'low');
    expect(low.farBand('e09-alder-scrub')).toBeNull();
    expect(low.farBand('e04-english-oak')).toBeNull();
  });
});
