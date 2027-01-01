import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { WATER_SURFACE_Y } from '../../renderer/plan/waterStrip';
import { packKitMaterial } from '../buildingMaterials';
import { ROCK_PAINT, ROCK_SURFACE_WGSL, rockNoise, rockSurface } from '../rockSurface';

const DRY = WATER_SURFACE_Y + 20;
const spots = Array.from({ length: 400 }, (_, i) => [((i * 37) % 211) * 1.13, DRY + ((i * 13) % 97) * 0.31, ((i * 53) % 157) * 0.87] as const);
/** Metres a pixel covers: near the boat, and on a far hill. */
const [NEAR, FAR] = [0.022, 3.3];
const lights = (px: number, up = 0): number[] => spots.map((p) => rockSurface(p, up, px).tone[1]);
const spread = (v: readonly number[]): number => Math.max(...v) - Math.min(...v);
const mean = (v: readonly number[]): number => v.reduce((a, b) => a + b, 0) / v.length;

describe('rockSurface', () => {
  it('gives the noise its true slope, so the light falls on the marks that are drawn', () => {
    const at = fc.double({ min: -50, max: 50, noNaN: true });
    fc.assert(
      fc.property(at, at, at, (x, y, z) => {
        const h = 1e-4;
        const [v, gx, gy, gz] = rockNoise(x, y, z);
        expect(v).toBeGreaterThanOrEqual(-1e-9);
        expect(v).toBeLessThanOrEqual(1 + 1e-9);
        expect((rockNoise(x + h, y, z)[0] - rockNoise(x - h, y, z)[0]) / (2 * h)).toBeCloseTo(gx, 2);
        expect((rockNoise(x, y + h, z)[0] - rockNoise(x, y - h, z)[0]) / (2 * h)).toBeCloseTo(gy, 2);
        expect((rockNoise(x, y, z + h)[0] - rockNoise(x, y, z - h)[0]) / (2 * h)).toBeCloseTo(gz, 2);
      }),
    );
  });

  it('is stained and bedded close by, and keeps its colour on the whole', () => {
    expect(spread(lights(NEAR))).toBeGreaterThan(0.4);
    expect(mean(lights(NEAR))).toBeGreaterThan(0.75);
    expect(mean(lights(NEAR))).toBeLessThan(1.05);
  });

  it('drops what a pixel cannot hold, and stays stained at any distance', () => {
    const far = spots.map((p) => rockSurface(p, 0, FAR));
    expect(Math.max(...far.flatMap((s) => s.bump.map(Math.abs)))).toBe(0);
    expect(spread(lights(FAR))).toBeLessThan(spread(lights(NEAR)));
    expect(spread(lights(FAR))).toBeGreaterThan(0.15);
  });

  it('takes its light and relief from the photographed stone', () => {
    const [p] = spots;
    const plain = rockSurface(p!, 0, NEAR);
    const lit = rockSurface(p!, 0, NEAR, { tone: 1.2, bump: [0.3, 0, -0.1] });
    expect(lit.tone[1] / plain.tone[1]).toBeCloseTo(1.2, 6);
    expect(lit.bump[0] - plain.bump[0]).toBeCloseTo(0.3, 6);
    expect(lit.bump[2] - plain.bump[2]).toBeCloseTo(-0.1, 6);
  });

  it('is browner in the hollows than on the faces', () => {
    const [p] = spots;
    const warmth = (tone: number): number => { const s = rockSurface(p!, 0, NEAR, { tone, bump: [0, 0, 0] }); return s.tone[0] / s.tone[2]; };
    expect(warmth(0.4)).toBeGreaterThan(warmth(1));
  });

  it('is dark and bare at the water', () => {
    const foot = spots.map(([x, , z]) => rockSurface([x, WATER_SURFACE_Y, z], 1, NEAR));
    expect(mean(foot.map((s) => s.tone[1]))).toBeLessThan(0.6 * mean(lights(NEAR)));
    expect(foot.every((s) => s.turf === 0)).toBe(true);
  });

  it('carries turf where it lies flat, none where it is steep', () => {
    expect(mean(spots.map((p) => rockSurface(p, 1, NEAR).turf))).toBeGreaterThan(0.9);
    expect(spots.every((p) => rockSurface(p, 0.3, NEAR).turf === 0)).toBe(true);
  });

  it('is told apart from every building material', () => {
    expect(ROCK_PAINT).toBeLessThan(0);
    expect(packKitMaterial({ facade: 'brick', roof: null })).toBeGreaterThan(0);
    expect(ROCK_SURFACE_WGSL).toContain('fn rockSurface(p: vec3<f32>, up: f32, px: f32, photo: RockPhoto) -> RockSurface');
  });
});
