import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Coordinate, WaterRoute } from '../lib/types/index';
import { toEngineRoute } from '../lib/ui/sceneryRoute';
import type { PerformanceMode } from '../lib/scenery/sceneryPlacement';
import { DENSITY_FLOOR, floorTarget } from '../lib/scenery/densityFloor';
import { SCENERY_INSTANCE_BYTES } from '../lib/renderer/passes/sceneryMesh';

/**
 * #725 FR8, AC-R1 — the density floor on real courses: a loch, a canal and a
 * coast. (The realism pass named a Vilnius canal; rownative has no Vilnius
 * course, so the Heerenveen canal stands in.)
 */
const DIR = join(process.cwd(), 'src/__tests__/fixtures');
const routeOf = (file: string): Coordinate[] => JSON.parse(readFileSync(join(DIR, file), 'utf8')).route;
const lengthOf = (c: Coordinate[]) =>
  c.slice(1).reduce((m, p, i) => {
    const a = c[i];
    const dy = (p.lat - a!.lat) * 111_320;
    const dx = (p.lng - a!.lng) * 111_320 * Math.cos((a!.lat * Math.PI) / 180);
    return m + Math.hypot(dx, dy);
  }, 0);

const COURSES: Array<{ id: string; name: string; coordinates: Coordinate[] }> = [
  { id: 'rownative-180', name: 'Loch Ness', coordinates: routeOf('landscape/180.json') },
  { id: 'rownative-277', name: 'Heerenveen canal', coordinates: routeOf('osm/277.json') },
  { id: 'rownative-175', name: 'Stonehaven coast', coordinates: routeOf('osm/175.json') },
];
const TIERS: PerformanceMode[] = ['basic', 'low', 'medium', 'high', 'extra-high'];

const routeFor = (c: (typeof COURSES)[number]): WaterRoute =>
  ({
    id: c.id,
    name: c.name,
    description: '',
    distance: lengthOf(c.coordinates) / 1000,
    difficulty: 'easy',
    location: '',
    coordinates: c.coordinates,
    elevationGain: 0,
    estimatedTime: 20,
    tags: [],
    createdAt: new Date(0),
  }) as unknown as WaterRoute;

// Each scene is laid out once per course and tier: a long course at
// extra-high is the costliest layout in the suite.
const scenes = new Map<string, ReturnType<typeof toEngineRoute>>();
const sceneOf = (route: WaterRoute, tier: PerformanceMode) => {
  const key = `${route.id}|${tier}`;
  if (!scenes.has(key)) scenes.set(key, toEngineRoute(route, null, tier));
  return scenes.get(key)!;
};

describe.each(COURSES)('density floor on $name (#725 AC-R1)', (course) => {
  const route = routeFor(course);
  const length = lengthOf(course.coordinates);

  it.each(TIERS)('meets the %s floor on every 100 m of each bank it plants', (tier) => {
    const scene = sceneOf(route, tier)!;
    const floor = DENSITY_FLOOR[tier];
    const report = scene.densityFloor!;
    expect(report).toBeDefined();
    for (const side of ['left', 'right'] as const) {
      const { trees, bank } = report[side];
      // A bank with nothing planted (the sea side of a coast) has no floor.
      if (trees.every((n) => n === 0) && bank.every((n) => n === 0)) continue;
      const blocked = new Set(report[side].blocked);
      // The keep-clear rules (#723, #760) outrank the floor: a window where
      // another leg's lane or the far shore turns the fill away is reported
      // blocked. Every other window meets the floor, and blocked ones are rare.
      expect(blocked.size / trees.length, `${side} windows blocked`).toBeLessThanOrEqual(0.1);
      const short = trees.map((n, w) => (blocked.has(w) ? 0 : n - floorTarget(w, length, floor.treeEveryM))).filter((d) => d < 0);
      expect(short, `${side} windows short of trees`).toEqual([]);
      if (floor.bankEveryM !== null) {
        const shortBank = bank.map((n, w) => (blocked.has(w) ? 0 : n - floorTarget(w, length, floor.bankEveryM!))).filter((d) => d < 0);
        expect(shortBank, `${side} windows short of bank objects`).toEqual([]);
      }
    }
    // The first tier of a course lays its scene out (Loch Ness at extra-high is
    // the costliest layout in the suite): 5 s timed out under a full pre-push
    // run on the laptop (15 Dec 2026), as sceneryTriangleBudget did (f1dae570).
  }, 15_000);

  it('stays inside the kit budget at extra-high: instance data well under the 80 MB resident ceiling', () => {
    const scene = sceneOf(route, 'extra-high')!;
    const instances = (scene.sceneryGlbs ?? []).reduce((n, g) => n + g.instances.length, 0);
    const perKm = instances / (length / 1000);
    expect(perKm).toBeLessThan(1500);
    expect(instances * SCENERY_INSTANCE_BYTES).toBeLessThan(4 * 1024 * 1024);
  });

  it('is deterministic', () => {
    const a = sceneOf(route, 'medium')!;
    const b = toEngineRoute({ ...route }, null, 'medium')!;
    expect(a.densityFloor).toEqual(b.densityFloor);
    // The second layout is built afresh, as costly as the first tier's above:
    // 5.7 s under CI contention on Loch Ness (1 Jan 2027).
  }, 15_000);
});
