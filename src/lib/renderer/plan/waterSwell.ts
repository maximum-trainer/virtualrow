/**
 * `boat-waterline` (docs/graphics-roadmap.md) — the water's swell, and the
 * surface the water strip actually draws with it.
 *
 * The water vertex stage lifts each strip vertex by {@link waterSwell}
 * (up to ±0.27 m). The strip is one vertex per bank and a row every ~10 m,
 * so between vertices the rasteriser interpolates: the drawn surface is a
 * plane in each strip triangle, not the swell itself. A boat that floats on
 * the water has to sit on that plane; {@link createStripSurface} finds it.
 */
import type { WaterStripGeometry } from './waterStrip';

/** Height of the swell at scene (x, z), time `t` seconds. Twin of `WATER_SWELL_WGSL`. */
export const waterSwell = (x: number, z: number, t: number): number => {
  const w = 0.9 * x + 0.2 * z + t * 1.3;
  return Math.sin(w) * 0.18 + Math.sin(w * 1.9 + 0.4) * 0.09;
};

/** The shader twin, called by the water vertex stage. */
export const WATER_SWELL_WGSL = /* wgsl */ `
fn waterSwell(xz: vec2<f32>, t: f32) -> f32 {
  let w = dot(vec2<f32>(0.9, 0.2), xz) + t * 1.3;
  return sin(w) * 0.18 + sin(w * 1.9 + 0.4) * 0.09;
}
`;

/** The drawn water at a point: its height, and its slope along x and z. */
export interface SurfacePoint {
  y: number;
  gx: number;
  gz: number;
}

export interface StripSurface {
  /** The drawn surface at scene (x, z) at time `t`, or null off the strip. */
  at(x: number, z: number, t: number): SurfacePoint | null;
}

const CELL_M = 25;

/**
 * The strip's triangles as `buildWaterStrip` indexes them — (L_i, R_i,
 * L_i+1) and (R_i, R_i+1, L_i+1) — bucketed on a grid for lookup.
 */
/**
 * `water-flat-strip` (docs/graphics-roadmap.md) — `swell: false` when the
 * water is drawn without the swell, so the boat floats on what is drawn.
 */
export const createStripSurface = (strip: Pick<WaterStripGeometry, 'positions'>, options: { swell: boolean } = { swell: true }): StripSurface => {
  const swellAt = (x: number, z: number, t: number): number => (options.swell ? waterSwell(x, z, t) : 0);
  const p = strip.positions;
  const stations = Math.floor(p.length / 6);
  // Vertex v of the strip: station floor(v / 2), left (even) or right (odd).
  const vx = (v: number): number => p[v * 3]!;
  const vy = (v: number): number => p[v * 3 + 1]!;
  const vz = (v: number): number => p[v * 3 + 2]!;
  const triangles: number[] = [];
  const grid = new Map<string, number[]>();
  const key = (ix: number, iz: number): string => `${ix},${iz}`;
  for (let i = 0; i + 1 < stations; i += 1) {
    const b = i * 2;
    for (const tri of [
      [b, b + 1, b + 2],
      [b + 1, b + 3, b + 2],
    ] as const) {
      const index = triangles.push(tri[0], tri[1], tri[2]) / 3 - 1;
      const xs = tri.map(vx);
      const zs = tri.map(vz);
      for (let ix = Math.floor(Math.min(...xs) / CELL_M); ix <= Math.floor(Math.max(...xs) / CELL_M); ix += 1) {
        for (let iz = Math.floor(Math.min(...zs) / CELL_M); iz <= Math.floor(Math.max(...zs) / CELL_M); iz += 1) {
          const k = key(ix, iz);
          const list = grid.get(k);
          if (list) list.push(index);
          else grid.set(k, [index]);
        }
      }
    }
  }

  const at = (x: number, z: number, t: number): SurfacePoint | null => {
    const candidates = grid.get(key(Math.floor(x / CELL_M), Math.floor(z / CELL_M)));
    if (!candidates) return null;
    for (const index of candidates) {
      const a = triangles[index * 3]!;
      const b = triangles[index * 3 + 1]!;
      const c = triangles[index * 3 + 2]!;
      const ax = vx(a);
      const az = vz(a);
      const e1x = vx(b) - ax;
      const e1z = vz(b) - az;
      const e2x = vx(c) - ax;
      const e2z = vz(c) - az;
      const det = e1x * e2z - e2x * e1z;
      if (Math.abs(det) < 1e-9) continue;
      const dx = x - ax;
      const dz = z - az;
      const u = (dx * e2z - e2x * dz) / det;
      const v = (e1x * dz - dx * e1z) / det;
      if (u < -1e-9 || v < -1e-9 || u + v > 1 + 1e-9) continue;
      const ha = vy(a) + swellAt(ax, az, t);
      const hb = vy(b) + swellAt(vx(b), vz(b), t);
      const hc = vy(c) + swellAt(vx(c), vz(c), t);
      const d1 = hb - ha;
      const d2 = hc - ha;
      // The plane through the three: h = ha + u·d1 + v·d2, with u, v linear in (x, z).
      const gx = (d1 * e2z - d2 * e1z) / det;
      const gz = (d2 * e1x - d1 * e2x) / det;
      return { y: ha + u * d1 + v * d2, gx, gz };
    }
    return null;
  };

  return { at };
};
