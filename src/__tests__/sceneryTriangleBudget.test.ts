/**
 * #973 AC5 — the scenery plan's per-frame triangle total at `extra-high`
 * on Loch Ness (`landscape/180.json`) and Stonehaven (`osm/175.json`)
 * stays inside `RENDER_BUDGET['extra-high'].triangles`.
 *
 * Unit spec over the fixture plan: no GPU, no engine attach. Mirrors what
 * `playwright/tests/webgpu-frame-pacing.spec.ts` enforces at runtime, so a
 * regression in LOD pick, draw distance or HQ membership reads here first.
 *
 * Camera is placed on the route midpoint, facing down the course. For every
 * `sceneryGlbs` instance the test picks the LOD rung the engine would draw
 * (`pickSceneryLod`), honours `sceneryDrawDistanceFor` and the `sceneryLod`
 * HQ/LOD1 cones, and sums `triangles` × 1 per instance.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import type { Coordinate, WaterRoute } from '../lib/types/index';
import { toEngineRoute } from '../lib/ui/sceneryRoute';
import {
  SCENERY_LOD0_HQ_METRES,
  SCENERY_LOD1_METRES,
  pickSceneryLod,
  type SceneryLodRung,
} from '../lib/renderer/plan/sceneryLod';
import { sceneryDrawDistanceFor } from '../lib/renderer/plan/sceneryDrawDistance';
import { RENDER_BUDGET } from '../lib/renderer/renderBudget';
import rawManifest from '../../public/assets/scenery/manifest.json';
import type { SceneryManifest } from '../lib/utils/sceneryManifest';

const manifest = rawManifest as unknown as SceneryManifest;

const DIR = join(process.cwd(), 'src/__tests__/fixtures');
const routeOf = (file: string): Coordinate[] =>
  JSON.parse(readFileSync(join(DIR, file), 'utf8')).route as Coordinate[];

const lengthOf = (c: Coordinate[]): number =>
  c.slice(1).reduce((m, p, i) => {
    const a = c[i]!;
    const dy = (p.lat - a.lat) * 111_320;
    const dx = (p.lng - a.lng) * 111_320 * Math.cos((a.lat * Math.PI) / 180);
    return m + Math.hypot(dx, dy);
  }, 0);

const routeFor = (id: string, name: string, coordinates: Coordinate[]): WaterRoute =>
  ({
    id,
    name,
    description: '',
    distance: lengthOf(coordinates) / 1000,
    difficulty: 'easy',
    location: '',
    coordinates,
    elevationGain: 0,
    estimatedTime: 20,
    tags: [],
    createdAt: new Date(0),
  }) as unknown as WaterRoute;

/**
 * The world-space camera position used for the AC5 sample frame: the
 * engine route reports each instance in a scene-local XZ plane centred on
 * the route. The midpoint is `(0, 0, 0)` by the same convention
 * `toEngineRoute` uses (it builds the strip around the route centreline),
 * so a single sample at the origin is a fair representative frame.
 */
const SAMPLE_EYE: [number, number] = [0, 0];

const COURSES = [
  { id: 'rownative-180', name: 'Loch Ness', file: 'landscape/180.json' },
  { id: 'rownative-175', name: 'Stonehaven coast', file: 'osm/175.json' },
] as const;

const rungsFor = (id: string): ReadonlySet<SceneryLodRung> => {
  const entry = manifest.models[id];
  const rungs = new Set<SceneryLodRung>();
  if (!entry) return rungs;
  rungs.add('lod0');
  if (entry.lod1) rungs.add('lod1');
  if (entry.lod0_hq) rungs.add('lod0_hq');
  return rungs;
};

const trianglesAtRung = (id: string, rung: SceneryLodRung): number => {
  const entry = manifest.models[id];
  if (!entry) return 0;
  if (rung === 'lod0_hq' && entry.lod0_hq) return entry.lod0_hq.triangles;
  if (rung === 'lod1' && entry.lod1) return entry.lod1.triangles;
  return entry.triangles;
};

describe.each(COURSES)('#973 AC5 — extra-high triangle total on $name', (course) => {
  const coordinates = routeOf(course.file);
  const route = routeFor(course.id, course.name, coordinates);

  // 15s (default 5s): Windows laptop pre-push occasionally hits the 5s cap
  // under full-suite contention (plan-layer walk is CPU-bound per course).
  // Runs ~1.4s in isolation; CI unaffected.
  it('stays inside RENDER_BUDGET["extra-high"].triangles at a representative frame', () => {
    const scene = toEngineRoute(route, null, 'extra-high');
    expect(scene).toBeDefined();
    const groups = scene?.sceneryGlbs ?? [];
    expect(groups.length).toBeGreaterThan(0);

    let total = 0;
    for (const group of groups) {
      const rungs = rungsFor(group.id);
      if (rungs.size === 0) continue;

      const drawRange = sceneryDrawDistanceFor(group.id);
      // 0 == draw at any distance; cap by the HQ+LOD1 model so the sample
      // frame is bounded regardless.
      const maxDrawM = drawRange === 0 ? Infinity : drawRange;

      for (const instance of group.instances) {
        const [x, , z] = instance.position;
        const d = Math.hypot(x - SAMPLE_EYE[0], z - SAMPLE_EYE[1]);
        if (d > maxDrawM) continue;
        const rung = pickSceneryLod(d, 'extra-high', rungs);
        total += trianglesAtRung(group.id, rung);
      }
    }

    expect(total, 'extra-high per-frame scenery triangles at route midpoint').toBeLessThanOrEqual(
      RENDER_BUDGET['extra-high'].triangles,
    );
  }, 15_000);

  it('draws HQ for every hero instance inside the 40 m near-cone', () => {
    const scene = toEngineRoute(route, null, 'extra-high');
    const groups = scene?.sceneryGlbs ?? [];
    for (const group of groups) {
      const rungs = rungsFor(group.id);
      if (!rungs.has('lod0_hq')) continue;
      for (const instance of group.instances) {
        const [x, , z] = instance.position;
        const d = Math.hypot(x - SAMPLE_EYE[0], z - SAMPLE_EYE[1]);
        if (d >= SCENERY_LOD0_HQ_METRES) continue;
        if (d >= SCENERY_LOD1_METRES) continue;
        expect(
          pickSceneryLod(d, 'extra-high', rungs),
          `${group.id} at ${d.toFixed(1)} m within the HQ cone`,
        ).toBe('lod0_hq');
      }
    }
  }, 15_000);
});
