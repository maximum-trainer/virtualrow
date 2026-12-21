import { describe, expect, it } from 'vitest';
import fc from 'fast-check';

import {
  createPanoramaBakeState,
  panoramaEye,
  PANORAMA_BLUR_TEXELS,
  PANORAMA_NORMAL_SHARE,
  PANORAMA_WGSL,
  panoramaBlend,
  panoramaElevationFade,
  panoramaWaterFade,
  panoramaLookupDir,
  panoramaSchedule,
  panoramaSliceViewProj,
  panoramaUv,
  PANORAMA_ELEV_MAX_DEG,
  PANORAMA_ELEV_MIN_DEG,
  PANORAMA_PROXY_RADIUS_M,
  PANORAMA_REBAKE_M,
  PANORAMA_SLICES,
  PANORAMA_STREAM_REBAKE_S,
} from '../horizonPanorama';

/** #1600 AC4 — the panorama's direction-to-UV mapping and its re-bake trigger. */

const RAD = Math.PI / 180;
const dirFrom = (az: number, elev: number): [number, number, number] => [
  Math.sin(az) * Math.cos(elev),
  Math.sin(elev),
  -Math.cos(az) * Math.cos(elev),
];

/** Where the bake's raster puts a direction: slice k's clip space, as texture uv. */
const rasterUv = (k: number, dir: readonly number[]): { u: number; v: number; inside: boolean } => {
  const eye = panoramaEye(10, -40);
  const m = panoramaSliceViewProj(new Float32Array(16), k, eye);
  const p = [eye[0] + dir[0]! * 300, eye[1] + dir[1]! * 300, eye[2] + dir[2]! * 300, 1];
  const clip = [0, 1, 2, 3].map((r) => m[r]! * p[0]! + m[4 + r]! * p[1]! + m[8 + r]! * p[2]! + m[12 + r]! * p[3]!);
  const x = clip[0]! / clip[3]!;
  const y = clip[1]! / clip[3]!;
  const z = clip[2]! / clip[3]!;
  return {
    u: (k + (x + 1) / 2) / PANORAMA_SLICES,
    v: (1 - y) / 2,
    inside: Math.abs(x) <= 1 + 1e-5 && Math.abs(y) <= 1 + 1e-5 && z >= 0 && z <= 1,
  };
};

describe('#1600 panorama mapping', () => {
  it('the lookup lands where the slice raster drew the same direction', () => {
    fc.assert(
      fc.property(
        fc.double({ min: 0, max: 2 * Math.PI - 1e-6, noNaN: true }),
        // A slice's edge sees a little less elevation than its centre (a flat frustum).
        fc.double({ min: PANORAMA_ELEV_MIN_DEG + 0.4, max: PANORAMA_ELEV_MAX_DEG - 2, noNaN: true }),
        (az, elevDeg) => {
          const dir = dirFrom(az, elevDeg * RAD);
          const uv = panoramaUv(dir)!;
          const k = Math.min(PANORAMA_SLICES - 1, Math.floor(uv.u * PANORAMA_SLICES));
          const r = rasterUv(k, dir);
          expect(r.inside).toBe(true);
          expect(Math.abs(r.u - uv.u)).toBeLessThan(1e-4);
          expect(Math.abs(r.v - uv.v)).toBeLessThan(1e-4);
        },
      ),
      { numRuns: 300 },
    );
  });

  it('runs once round the horizon: slice k holds azimuths k·45° to (k+1)·45°', () => {
    for (let k = 0; k < PANORAMA_SLICES; k += 1) {
      const uv = panoramaUv(dirFrom(((k + 0.5) * 2 * Math.PI) / PANORAMA_SLICES, 5 * RAD))!;
      expect(uv.u).toBeCloseTo((k + 0.5) / PANORAMA_SLICES, 6);
    }
  });

  it('above the band the sky stands in; below it the bottom row', () => {
    expect(panoramaUv(dirFrom(1, (PANORAMA_ELEV_MAX_DEG + 2) * RAD))).toBeNull();
    expect(panoramaUv(dirFrom(1, -30 * RAD))!.v).toBe(1);
  });

  it('parallax: from off the bake point the lookup still finds the same spot on the proxy', () => {
    const eye = panoramaEye(0, 0);
    const p: [number, number, number] = [60, eye[1] - 0.5, -80];
    const r = dirFrom(0.7, 4 * RAD);
    const d = panoramaLookupDir(p, r, eye);
    // Walk the ray to the cylinder and check the lookup points at it.
    let t = 0;
    while (Math.hypot(p[0] + r[0] * t, p[2] + r[2] * t) < PANORAMA_PROXY_RADIUS_M) t += 0.01;
    const hit = [p[0] + r[0] * t - eye[0], p[1] + r[1] * t - eye[1], p[2] + r[2] * t - eye[2]];
    const len = Math.hypot(hit[0]!, hit[1]!, hit[2]!);
    for (let i = 0; i < 3; i += 1) expect(d[i]!).toBeCloseTo(hit[i]! / len, 3);
    // At the bake point the ray's own direction comes back.
    const at = panoramaLookupDir(eye, r, eye);
    for (let i = 0; i < 3; i += 1) expect(at[i]!).toBeCloseTo(r[i]!, 6);
  });
});

describe('#1600 FR2 re-bake trigger', () => {
  const run = (state: ReturnType<typeof createPanoramaBakeState>, x: number, z: number, frames: number, casterVersion = 0, dt = 1 / 60) => {
    const steps = [];
    for (let i = 0; i < frames; i += 1) steps.push(panoramaSchedule(state, { x, z, dt, casterVersion }));
    return steps;
  };

  it('bakes one slice a frame and swaps in only when every slice is done', () => {
    const state = createPanoramaBakeState();
    const steps = run(state, 5, 7, PANORAMA_SLICES + 2);
    expect(steps.slice(0, PANORAMA_SLICES).map((s) => s!.slice)).toEqual([...Array(PANORAMA_SLICES).keys()]);
    expect(steps.slice(0, PANORAMA_SLICES).map((s) => s!.completes)).toEqual([...Array(PANORAMA_SLICES - 1).fill(false), true]);
    expect(steps.slice(PANORAMA_SLICES)).toEqual([null, null]);
    expect(state.origin).toEqual({ x: 5, z: 7 });
  });

  it('a whole bake renders from the point it started at, however far the boat goes meanwhile', () => {
    const state = createPanoramaBakeState();
    panoramaSchedule(state, { x: 0, z: 0, dt: 0, casterVersion: 0 });
    const later = panoramaSchedule(state, { x: 40, z: 0, dt: 0, casterVersion: 0 })!;
    expect([later.x, later.z]).toEqual([0, 0]);
  });

  it(`re-bakes past ${PANORAMA_REBAKE_M} m, not before, and never for a turn`, () => {
    const state = createPanoramaBakeState();
    run(state, 0, 0, PANORAMA_SLICES);
    expect(run(state, 0, -PANORAMA_REBAKE_M + 1, 3)).toEqual([null, null, null]);
    expect(panoramaSchedule(state, { x: 0, z: -PANORAMA_REBAKE_M - 1, dt: 0, casterVersion: 0 })).toMatchObject({ slice: 0 });
  });

  it('kit streamed in re-bakes, no sooner than the stream interval', () => {
    const state = createPanoramaBakeState();
    run(state, 0, 0, PANORAMA_SLICES, 1);
    expect(panoramaSchedule(state, { x: 0, z: 0, dt: 0.5, casterVersion: 2 })).toBeNull();
    expect(panoramaSchedule(state, { x: 0, z: 0, dt: PANORAMA_STREAM_REBAKE_S, casterVersion: 2 })).toMatchObject({ slice: 0 });
  });
});

describe('#1600 panoramaBlend — edges carry no dark outline (laptop, 12-20)', () => {
  const sky = [0.6, 0.75, 0.9] as const;
  const land = [0.2, 0.35, 0.15] as const;
  it('a half-covered edge texel is half sky, half land', () => {
    // Bilinear filtering of opaque land beside a clear (0,0,0,0) texel.
    const edge = [land[0] * 0.5, land[1] * 0.5, land[2] * 0.5, 0.5] as const;
    const out = panoramaBlend(sky, edge, 1);
    out.forEach((c, i) => expect(c).toBeCloseTo((sky[i]! + land[i]!) / 2, 6));
  });
  it('law: never darker than the darker of sky and land, at any coverage', () => {
    for (let a = 0; a <= 1; a += 0.05) {
      for (let g = 0; g <= 1; g += 0.25) {
        const out = panoramaBlend(sky, [land[0] * a, land[1] * a, land[2] * a, a], g);
        out.forEach((c, i) => expect(c).toBeGreaterThanOrEqual(Math.min(sky[i]!, land[i]!) - 1e-9));
      }
    }
  });
  it('water.wgsl blends the panorama premultiplied, as the twin does', async () => {
    const { readFileSync } = await import('node:fs');
    const { resolve } = await import('node:path');
    const src = readFileSync(resolve(process.cwd(), 'src/lib/renderer/passes/water.wgsl'), 'utf8');
    expect(src).toContain('sky * (1.0 - pano.a * nearGuard) + pano.rgb * nearGuard');
  });
});

describe('#1600 the far shore reflects as a smeared band (laptop, 12-20)', () => {
  it('looks the panorama up along a calmer normal, through a blur', () => {
    expect(PANORAMA_NORMAL_SHARE).toBeGreaterThan(0);
    expect(PANORAMA_NORMAL_SHARE).toBeLessThan(1);
    expect(PANORAMA_BLUR_TEXELS).toBeGreaterThanOrEqual(1);
    expect(PANORAMA_WGSL).toContain('const PANORAMA_NORMAL_SHARE: f32');
    expect(PANORAMA_WGSL).toContain('const PANORAMA_BLUR_TEXELS: f32');
  });
});

describe('#1615 — near-boat water does not reflect the panorama as patches (laptop, 12-21)', () => {
  // The chase camera sits ~2.6 m up; the panorama is baked from 0.5 m over
  // the water, so a near tree or boathouse is baked high in the band and,
  // parallax-corrected against a 400 m cylinder, lands as a blob on the
  // water beside the boat. Only near-level lookups (the far shore) are true.
  const lookupTan = (distance: number): number => {
    const camH = 2.6;
    const p: [number, number, number] = [distance, 0, 0];
    const l = Math.hypot(distance, camH);
    const r: [number, number, number] = [distance / l, camH / l, 0]; // mirror of the view ray
    const eye = panoramaEye(0, 0);
    const d = panoramaLookupDir(p, r, eye);
    return d[1] / Math.hypot(d[0], d[2]);
  };

  it('keeps the far shore: water 80 m out reflects the panorama in full', () => {
    expect(panoramaElevationFade(lookupTan(80))).toBeGreaterThan(0.99);
  });

  it('drops it beside the boat: water 8–20 m out reflects no panorama', () => {
    for (const d of [8, 12, 16, 20]) expect(panoramaElevationFade(lookupTan(d))).toBeLessThan(0.01);
  });

  it('fades smoothly and only one way with elevation', () => {
    let prev = 1 + 1e-9;
    for (let t = 0; t < 0.4; t += 0.001) {
      const f = panoramaElevationFade(t);
      expect(f).toBeLessThanOrEqual(prev);
      expect(prev - f).toBeLessThan(0.05);
      prev = f;
    }
  });

  it('the shader scales its lookup by the same fade', async () => {
    const { readFileSync } = await import('node:fs');
    const { fileURLToPath } = await import('node:url');
    const { dirname, join } = await import('node:path');
    const wgsl = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'passes', 'water.wgsl'), 'utf8');
    expect(wgsl).toMatch(/smoothstep\(PANORAMA_FADE_TAN_LO, PANORAMA_FADE_TAN_HI, tanUp\)/);
    expect(PANORAMA_WGSL).toContain('const PANORAMA_FADE_TAN_LO: f32');
    expect(PANORAMA_WGSL).toContain('const PANORAMA_FADE_TAN_HI: f32');
  });
});

describe('#1615 — a wave cannot tip near-boat water back into the panorama (laptop pass 5, 12-21)', () => {
  // Pass 5 left a small dark-rimmed island at the old patch: there a wave
  // tilted the lookup ray under 3 degrees. The fade now also follows the
  // flat mirror ray, which no wave moves.
  const camH = 2.6;
  const toEye = (d: number): [number, number, number] => {
    const l = Math.hypot(d, camH);
    return [-d / l, camH / l, 0];
  };

  it('near water (8–20 m) gets no panorama even when the wave lays the lookup ray flat', () => {
    for (const d of [8, 12, 16, 20]) expect(panoramaWaterFade(toEye(d), 0)).toBeLessThan(0.01);
  });

  it('far water (80 m) keeps it in full', () => {
    const v = toEye(80);
    expect(panoramaWaterFade(v, v[1] / Math.hypot(v[0], v[2]) * 0.6)).toBeGreaterThan(0.99);
  });

  it('is the product of the flat-ray and lookup-ray fades', () => {
    const v = toEye(40);
    const flat = v[1] / Math.hypot(v[0], v[2]);
    expect(panoramaWaterFade(v, 0.07)).toBeCloseTo(panoramaElevationFade(flat) * panoramaElevationFade(0.07), 9);
  });

  it('water.wgsl scales the panorama by the flat-ray fade too', async () => {
    const { readFileSync } = await import('node:fs');
    const { fileURLToPath } = await import('node:url');
    const { dirname, join } = await import('node:path');
    const wgsl = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'passes', 'water.wgsl'), 'utf8');
    expect(wgsl).toMatch(/smoothstep\(PANORAMA_FADE_TAN_LO, PANORAMA_FADE_TAN_HI, flatTan\)/);
  });
});
