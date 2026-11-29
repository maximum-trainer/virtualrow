import { describe, expect, it } from 'vitest';
import { RouteCurve } from '../../renderer/math/curve';
import { vec3 } from '../../renderer/math/vec3';
import {
  FAR_ROW_M,
  MID_ROW_M,
  SILHOUETTES_PER_ROW,
  SILHOUETTE_CATALOGUE,
  planDistantSilhouettes,
  silhouetteBaseId,
  silhouetteFamilyFor,
  silhouetteRowOf,
} from '../distantSilhouettes';
import { CAMERA_FAR_M } from '../../renderer/engine/cameraRange';
import { LANDSCAPE_REACH_M } from '../../services/landscapeArea';
import { sceneryCastsShadowFor, sceneryDrawDistanceFor } from '../../renderer/plan/sceneryDrawDistance';
import { streamLookaheadFloorFor } from '../../renderer/engine/sceneryStreamPlan';
import sceneryMeshWgsl from '../../renderer/passes/sceneryMesh.wgsl?raw';

const curve = new RouteCurve([vec3(0, 0, 0), vec3(0, 0, -3000), vec3(500, 0, -6000)], false);
const plan = (routeId = 'seeded', mode: 'medium' | 'low' | 'extra-high' = 'medium', profile = 'woodland' as const) =>
  planDistantSilhouettes({ routeId, curve, mode, dominantProfile: profile, assetScale: 0.001 });

/** Distance from a point to the route polyline, metres (XZ). */
const toRoute = ([x, , z]: readonly number[]): number => {
  const pts = [[0, 0], [0, -3000], [500, -6000]];
  let best = Infinity;
  for (let i = 1; i < pts.length; i += 1) {
    const [ax, az] = pts[i - 1];
    const [bx, bz] = pts[i];
    const t = Math.max(0, Math.min(1, ((x - ax) * (bx - ax) + (z - az) * (bz - az)) / ((bx - ax) ** 2 + (bz - az) ** 2)));
    best = Math.min(best, Math.hypot(x - (ax + (bx - ax) * t), z - (az + (bz - az) * t)));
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

  it('picks the models by the route biome', () => {
    expect(silhouetteFamilyFor('small-city')).toBe('built');
    expect(silhouetteFamilyFor('beach')).toBe('coast');
    for (const p of plan('seeded', 'medium', 'woodland')) {
      expect(SILHOUETTE_CATALOGUE.wooded).toContain(silhouetteBaseId(p.id));
    }
  });

  it('draws a silhouette at any distance, casts no shadow, and streams it 4.5 km ahead', () => {
    expect(sceneryDrawDistanceFor('f46-hill-ridge-far@far')).toBe(0);
    expect(sceneryCastsShadowFor('f11-hillside-wooded@mid')).toBe(false);
    expect(streamLookaheadFloorFor('f46-hill-ridge-far@far')).toBe(4500);
    expect(silhouetteBaseId('f46-hill-ridge-far@far')).toBe('f46-hill-ridge-far');
  });

  it('sees 5 km while the landscape fetch stays at 2 km', () => {
    expect(CAMERA_FAR_M).toBe(5000);
    expect(LANDSCAPE_REACH_M).toBe(2000);
  });

  it('draws a silhouette in the sky colour, not hazed away', () => {
    expect(sceneryMeshWgsl).toContain('if (inst.fx.w < 0.0) {');
  });
});

describe('horizon ridge line (#725 FR9, D b)', () => {
  it('rolls between its low and high marks around the horizon', async () => {
    const { horizonRidgeDeg, HORIZON_RIDGE_MIN_DEG, HORIZON_RIDGE_MAX_DEG, HORIZON_RIDGE_WGSL } = await import('../distantSilhouettes');
    const heights = Array.from({ length: 360 }, (_, i) => horizonRidgeDeg(((i - 180) * Math.PI) / 180));
    expect(Math.min(...heights)).toBeGreaterThanOrEqual(HORIZON_RIDGE_MIN_DEG);
    expect(Math.max(...heights)).toBeLessThanOrEqual(HORIZON_RIDGE_MAX_DEG);
    expect(Math.max(...heights) - Math.min(...heights)).toBeGreaterThan(0.4);
    expect(HORIZON_RIDGE_WGSL).toContain('fn horizonRidge(ray: vec3<f32>, col: vec3<f32>) -> vec3<f32>');
    const sky = (await import('../../renderer/passes/sky.wgsl?raw')).default;
    expect(sky).toContain('col = horizonRidge(viewRay(in.ndc), col);');
  });
});
