import { describe, expect, it } from 'vitest';
import { RouteCurve } from '../../renderer/math/curve';
import { vec3 } from '../../renderer/math/vec3';
import {
  FALLBACK_FAR_ROW_MODELS,
  FAR_ROW_M,
  MID_ROW_SCALE,
  MOUNTAIN_RELIEF_MIN_M,
  realReliefMeters,
  MID_ROW_M,
  MOUNTAIN_ROW_SCALE,
  MOUNTAIN_CATALOGUE,
  SILHOUETTES_PER_ROW,
  SILHOUETTE_CATALOGUE,
  planDistantSilhouettes,
  silhouetteBaseId,
  silhouetteFamilyFor,
  silhouetteRowOf,
} from '../distantSilhouettes';
import { SCENERY_FOOTPRINTS } from '../sceneryFootprints.generated';
import { CAMERA_FAR_M } from '../../renderer/engine/cameraRange';
import { LANDSCAPE_REACH_M } from '../../adapters/landscapeArea';
import { sceneryCastsShadowFor, sceneryDrawDistanceFor } from '../../renderer/plan/sceneryDrawDistance';
import { streamLookaheadFloorFor } from '../../renderer/engine/sceneryStreamPlan';
import sceneryMeshWgsl from '../../renderer/passes/sceneryMesh.wgsl?raw';

const curve = new RouteCurve([vec3(0, 0, 0), vec3(0, 0, -3000), vec3(500, 0, -6000)], false);
// A mountainous course (#1181 FR6: the mountain kit needs ≥ 300 m of real relief).
const plan = (
  routeId = 'seeded',
  mode: 'medium' | 'low' | 'extra-high' = 'medium',
  profile = 'woodland' as const,
  reliefMeters: number | null = 600,
) => planDistantSilhouettes({ routeId, curve, mode, dominantProfile: profile, assetScale: 0.001, reliefMeters });

/** Distance from a point to the route polyline, metres (XZ). */
const toRoute = ([x, , z]: readonly number[]): number => {
  const pts = [[0, 0], [0, -3000], [500, -6000]];
  let best = Infinity;
  for (let i = 1; i < pts.length; i += 1) {
    const [ax, az] = pts[i - 1]!;
    const [bx, bz] = pts[i]!;
    const t = Math.max(0, Math.min(1, ((x! - ax!) * (bx! - ax!) + (z! - az!) * (bz! - az!)) / ((bx! - ax!) ** 2 + (bz! - az!) ** 2)));
    best = Math.min(best, Math.hypot(x! - (ax! + (bx! - ax!) * t), z! - (az! + (bz! - az!) * t)));
  }
  return best;
};

describe('distant silhouettes (#725 FR9, AC-R3)', () => {
  it('places nine at about 4 km and nine at about 2 km on medium and up', () => {
    const all = plan();
    const far = all.filter((p) => silhouetteRowOf(p.id) === 'far');
    const mid = all.filter((p) => silhouetteRowOf(p.id) === 'mid');
    expect(far).toHaveLength(SILHOUETTES_PER_ROW);
    expect(mid).toHaveLength(SILHOUETTES_PER_ROW);
    for (const p of far) {
      expect(toRoute(p.position)).toBeGreaterThan(FAR_ROW_M * 0.75);
      expect(Math.hypot(p.position[0], p.position[2] - p.progress * -6000)).toBeLessThan(CAMERA_FAR_M);
    }
    for (const p of mid) expect(toRoute(p.position)).toBeGreaterThan(MID_ROW_M * 0.75);
  });

  it('places the same silhouettes for the same seed, and others for another route', () => {
    expect(plan('seeded')).toEqual(plan('seeded'));
    expect(plan('another')).not.toEqual(plan('seeded'));
  });

  it('draws them only on medium and up', () => {
    expect(plan('seeded', 'low')).toEqual([]);
    expect(plan('seeded', 'extra-high')).toHaveLength(SILHOUETTES_PER_ROW * 2);
  });

  it('picks the mid-row hills by biome and the far-row mountains from the kit (#957 FR2)', () => {
    expect(silhouetteFamilyFor('small-city')).toBe('built');
    expect(silhouetteFamilyFor('beach')).toBe('coast');
    for (const p of plan('seeded', 'medium', 'woodland')) {
      const base = silhouetteBaseId(p.id);
      if (silhouetteRowOf(p.id) === 'far') {
        expect(MOUNTAIN_CATALOGUE).toContain(base);
      } else {
        expect(SILHOUETTE_CATALOGUE.wooded).toContain(base);
      }
    }
  });

  it('draws a silhouette at any distance, casts no shadow, and streams it 4.5 km ahead', () => {
    expect(sceneryDrawDistanceFor('m-01@far')).toBe(0);
    expect(sceneryCastsShadowFor('f11-hillside-wooded@mid')).toBe(false);
    expect(streamLookaheadFloorFor('m-01@far')).toBe(4500);
    expect(silhouetteBaseId('m-01@far')).toBe('m-01');
  });

  it('sees 5 km while the landscape fetch stays at 2 km', () => {
    expect(CAMERA_FAR_M).toBe(5000);
    expect(LANDSCAPE_REACH_M).toBe(2000);
  });

  it('draws a silhouette in the sky colour, not hazed away', () => {
    expect(sceneryMeshWgsl).toContain('if (inst.fx.w < 0.0) {');
  });
});

describe('horizon ridge retirement (#957 FR2, FR7)', () => {
  it('exports no HORIZON_RIDGE_* symbol from distantSilhouettes', async () => {
    const mod = (await import('../distantSilhouettes')) as Record<string, unknown>;
    for (const key of Object.keys(mod)) {
      expect(key).not.toMatch(/^HORIZON_RIDGE|^horizonRidge/);
    }
  });

  it('removes every horizonRidge reference from the sky shader', async () => {
    const sky = (await import('../../renderer/passes/sky.wgsl?raw')).default;
    expect(sky).not.toContain('horizonRidge');
  });
});

describe('the mountain kit on the far row', () => {
  it('stands at the size it was modelled, not four times it', () => {
    expect(MOUNTAIN_ROW_SCALE).toBe(1);
    const far = plan('seeded', 'extra-high').filter((p) => silhouetteRowOf(p.id) === 'far');
    expect(far.length).toBe(SILHOUETTES_PER_ROW);
    for (const p of far) {
      expect(MOUNTAIN_CATALOGUE).toContain(silhouetteBaseId(p.id));
      // Model units are millimetres, so a life-size mountain is drawn at 0.001.
      expect(p.scale / 0.001).toBeGreaterThanOrEqual(0.85);
      expect(p.scale / 0.001).toBeLessThanOrEqual(1.15);
    }
  });

  it('keeps each mountain whole inside the camera range', () => {
    for (const routeId of ['seeded', 'a', 'b', 'c']) {
      for (const p of plan(routeId, 'extra-high').filter((q) => silhouetteRowOf(q.id) === 'far')) {
        const footprint = SCENERY_FOOTPRINTS[silhouetteBaseId(p.id)]!;
        const halfWidth = footprint.radius * (p.scale / 0.001);
        expect(Math.hypot(toRoute(p.position), halfWidth)).toBeLessThan(CAMERA_FAR_M);
      }
    }
  });

  it('leaves the far models a route brings itself at the far-row scale', () => {
    const own = planDistantSilhouettes({ routeId: 'seeded', curve, mode: 'medium', dominantProfile: 'woodland', assetScale: 0.001, routeModels: ['r-1-ridge'] });
    for (const p of own.filter((q) => silhouetteRowOf(q.id) === 'far')) expect(p.scale / 0.001).toBeGreaterThan(3);
  });
});

describe('the fallback horizon (#1181 FR6)', () => {
  it('draws low rolling hills, never mountains, without relief data', () => {
    const far = plan('seeded', 'medium', 'woodland', null).filter((p) => silhouetteRowOf(p.id) === 'far');
    expect(far.length).toBe(SILHOUETTES_PER_ROW);
    for (const p of far) {
      expect(FALLBACK_FAR_ROW_MODELS).toContain(silhouetteBaseId(p.id));
      expect(p.scale / 0.001).toBeLessThanOrEqual(MID_ROW_SCALE * 1.15);
    }
  });

  it('needs at least 300 m of real relief for the mountain kit', () => {
    const isMountain = (p: { id: string }) => MOUNTAIN_CATALOGUE.includes(silhouetteBaseId(p.id));
    expect(plan('seeded', 'medium', 'woodland', MOUNTAIN_RELIEF_MIN_M - 1).some(isMountain)).toBe(false);
    expect(plan('seeded', 'medium', 'woodland', MOUNTAIN_RELIEF_MIN_M).filter((p) => silhouetteRowOf(p.id) === 'far').every(isMountain)).toBe(true);
  });

  it('reads relief from the elevation grid and the route profile, and null without either', () => {
    expect(realReliefMeters({})).toBeNull();
    expect(realReliefMeters({ gridHeights: new Float32Array([1, Number.NaN, 420, 12]) })).toBe(420);
    expect(realReliefMeters({ routeElevations: [10, 15, 340] })).toBe(330);
    expect(realReliefMeters({ gridHeights: [40], routeElevations: [0, 10] })).toBe(40);
  });
});
