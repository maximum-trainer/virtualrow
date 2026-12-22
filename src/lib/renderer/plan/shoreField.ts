/**
 * #1601 — the shoreline field: one texture around the course holding, per
 * texel, the signed distance to the nearest shore (positive on the water)
 * and how much tree canopy stands over or beside it. The water reads it
 * to darken and calm the water near the bank and to lay tree shade on the
 * water beyond the shadow cascades, on lakes as on the river.
 *
 * Pure: the scene hands in the water's own triangles (strip, basins, lake
 * tessellation) and the trees; {@link buildShoreField} rasterises the water,
 * runs an exact Euclidean distance transform (Felzenszwalb & Huttenlocher)
 * and splats the canopy. {@link shoreFieldAt} is the CPU twin of the
 * shader's lookup.
 */

/** Distances are stored as 0.5 ± d / (2 · range): ±32 m, about 0.25 m a step. */
export const SHORE_FIELD_RANGE_M = 32;
/** Land kept around the water, metres, so a bank tree's shade still lands. */
export const SHORE_FIELD_MARGIN_M = 40;
/** A kit tree's canopy radius per unit of scale, metres. */
export const SHORE_TREE_CANOPY_M = 4;
/** A sprite flora instance's canopy radius, metres. */
export const SHORE_FLORA_CANOPY_M = 2;

export interface ShoreGeometry {
  /** xyz interleaved, scene metres. */
  positions: Float32Array;
  indices: Uint16Array | Uint32Array;
}

export interface CanopyDisc {
  x: number;
  z: number;
  radius: number;
}

export interface ShoreField {
  size: number;
  originX: number;
  originZ: number;
  extent: number;
  /** Signed metres to the shore, + on water, row-major (z rows). */
  distance: Float32Array;
  /** Canopy cover 0..1. */
  shade: Float32Array;
  /** rg8unorm: encoded distance, shade. */
  data: Uint8Array<ArrayBuffer>;
}

/** A square around every water vertex, plus the margin. */
export const shoreFieldBounds = (geometries: readonly ShoreGeometry[], margin = SHORE_FIELD_MARGIN_M): { originX: number; originZ: number; extent: number } | null => {
  let minX = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxZ = -Infinity;
  for (const g of geometries) {
    for (let i = 0; i < g.positions.length; i += 3) {
      const x = g.positions[i]!;
      const z = g.positions[i + 2]!;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (z < minZ) minZ = z;
      if (z > maxZ) maxZ = z;
    }
  }
  if (!(maxX >= minX && maxZ >= minZ)) return null;
  const extent = Math.max(maxX - minX, maxZ - minZ) + 2 * margin;
  return { originX: (minX + maxX) / 2 - extent / 2, originZ: (minZ + maxZ) / 2 - extent / 2, extent };
};

/** Marks every texel whose centre lies in a triangle. */
const rasterise = (mask: Uint8Array, size: number, ox: number, oz: number, texel: number, g: ShoreGeometry): void => {
  const p = g.positions;
  for (let t = 0; t + 2 < g.indices.length; t += 3) {
    const a = g.indices[t]! * 3;
    const b = g.indices[t + 1]! * 3;
    const c = g.indices[t + 2]! * 3;
    const ax = p[a]!, az = p[a + 2]!, bx = p[b]!, bz = p[b + 2]!, cx = p[c]!, cz = p[c + 2]!;
    const area = (bx - ax) * (cz - az) - (bz - az) * (cx - ax);
    if (area === 0) continue;
    const i0 = Math.max(0, Math.floor((Math.min(ax, bx, cx) - ox) / texel - 0.5));
    const i1 = Math.min(size - 1, Math.ceil((Math.max(ax, bx, cx) - ox) / texel - 0.5));
    const j0 = Math.max(0, Math.floor((Math.min(az, bz, cz) - oz) / texel - 0.5));
    const j1 = Math.min(size - 1, Math.ceil((Math.max(az, bz, cz) - oz) / texel - 0.5));
    for (let j = j0; j <= j1; j++) {
      const z = oz + (j + 0.5) * texel;
      for (let i = i0; i <= i1; i++) {
        const x = ox + (i + 0.5) * texel;
        const w0 = ((bx - x) * (cz - z) - (bz - z) * (cx - x)) / area;
        const w1 = ((cx - x) * (az - z) - (cz - z) * (ax - x)) / area;
        const w2 = 1 - w0 - w1;
        if (w0 >= 0 && w1 >= 0 && w2 >= 0) mask[j * size + i] = 1;
      }
    }
  }
};

const INF = 1e20;

/** 1D squared distance transform of `f` (Felzenszwalb & Huttenlocher). */
const edt1d = (f: Float64Array, n: number, d: Float64Array, v: Int32Array, z: Float64Array): void => {
  let k = 0;
  v[0] = 0;
  z[0] = -INF;
  z[1] = INF;
  for (let q = 1; q < n; q++) {
    let s = (f[q]! + q * q - (f[v[k]!]! + v[k]! * v[k]!)) / (2 * q - 2 * v[k]!);
    while (s <= z[k]!) {
      k--;
      s = (f[q]! + q * q - (f[v[k]!]! + v[k]! * v[k]!)) / (2 * q - 2 * v[k]!);
    }
    k++;
    v[k] = q;
    z[k] = s;
    z[k + 1] = INF;
  }
  k = 0;
  for (let q = 0; q < n; q++) {
    while (z[k + 1]! < q) k++;
    d[q] = (q - v[k]!) * (q - v[k]!) + f[v[k]!]!;
  }
};

/** Texels to the nearest texel where `seed(i)` holds, for every texel. */
const distanceTo = (size: number, seed: (i: number) => boolean): Float32Array => {
  const grid = new Float64Array(size * size);
  for (let i = 0; i < grid.length; i++) grid[i] = seed(i) ? 0 : INF;
  const f = new Float64Array(size);
  const d = new Float64Array(size);
  const v = new Int32Array(size);
  const z = new Float64Array(size + 1);
  for (let x = 0; x < size; x++) {
    for (let y = 0; y < size; y++) f[y] = grid[y * size + x]!;
    edt1d(f, size, d, v, z);
    for (let y = 0; y < size; y++) grid[y * size + x] = d[y]!;
  }
  const out = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) f[x] = grid[y * size + x]!;
    edt1d(f, size, d, v, z);
    for (let x = 0; x < size; x++) out[y * size + x] = Math.sqrt(d[x]!);
  }
  return out;
};

export interface ShoreFieldInput {
  size: number;
  water: readonly ShoreGeometry[];
  canopy: readonly CanopyDisc[];
}

export const buildShoreField = ({ size, water, canopy }: ShoreFieldInput): ShoreField | null => {
  const bounds = size > 0 ? shoreFieldBounds(water) : null;
  if (!bounds) return null;
  const { originX, originZ, extent } = bounds;
  const texel = extent / size;
  const mask = new Uint8Array(size * size);
  for (const g of water) rasterise(mask, size, originX, originZ, texel, g);
  // Water texels measure to the nearest land texel and land to the nearest
  // water; the shore lies half a texel inside each.
  const toLand = distanceTo(size, (i) => mask[i] === 0);
  const toWater = distanceTo(size, (i) => mask[i] === 1);
  const distance = new Float32Array(size * size);
  for (let i = 0; i < distance.length; i++) {
    distance[i] = mask[i] ? (toLand[i]! - 0.5) * texel : -(toWater[i]! - 0.5) * texel;
  }
  const shade = new Float32Array(size * size);
  for (const tree of canopy) {
    const r = tree.radius;
    if (!(r > 0)) continue;
    const ci = (tree.x - originX) / texel - 0.5;
    const cj = (tree.z - originZ) / texel - 0.5;
    const rt = r / texel + 1;
    const i0 = Math.max(0, Math.floor(ci - rt));
    const i1 = Math.min(size - 1, Math.ceil(ci + rt));
    const j0 = Math.max(0, Math.floor(cj - rt));
    const j1 = Math.min(size - 1, Math.ceil(cj + rt));
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        const dd = Math.hypot((i - ci) * texel, (j - cj) * texel);
        // Full under the crown, fading over its outer quarter and one texel.
        const cover = Math.max(0, Math.min(1, (r + texel - dd) / (0.25 * r + texel)));
        const k = j * size + i;
        if (cover > shade[k]!) shade[k] = cover;
      }
    }
  }
  const data = new Uint8Array(size * size * 2);
  for (let i = 0; i < distance.length; i++) {
    data[i * 2] = Math.round(Math.max(0, Math.min(1, 0.5 + distance[i]! / (2 * SHORE_FIELD_RANGE_M))) * 255);
    data[i * 2 + 1] = Math.round(shade[i]! * 255);
  }
  return { size, originX, originZ, extent, distance, shade, data };
};

/**
 * CPU twin of the shader's lookup: the decoded distance (metres) and shade
 * at world (x, z), bilinear over texel centres as a linear sampler reads them.
 */
export const shoreFieldAt = (field: ShoreField, x: number, z: number): { distance: number; shade: number } => {
  const u = ((x - field.originX) / field.extent) * field.size - 0.5;
  const v = ((z - field.originZ) / field.extent) * field.size - 0.5;
  const i0 = Math.floor(u);
  const j0 = Math.floor(v);
  const fu = u - i0;
  const fv = v - j0;
  const clampI = (i: number): number => Math.max(0, Math.min(field.size - 1, i));
  const at = (ch: number, i: number, j: number): number => field.data[(clampI(j) * field.size + clampI(i)) * 2 + ch]! / 255;
  const lerp = (ch: number): number =>
    (at(ch, i0, j0) * (1 - fu) + at(ch, i0 + 1, j0) * fu) * (1 - fv) + (at(ch, i0, j0 + 1) * (1 - fu) + at(ch, i0 + 1, j0 + 1) * fu) * fv;
  return { distance: (lerp(0) - 0.5) * 2 * SHORE_FIELD_RANGE_M, shade: lerp(1) };
};

/** Canopy discs from the kit trees (`e…` ids) and the sprite flora pools. */
export const canopyDiscs = (
  glbs: readonly { id: string; instances: readonly { position: readonly [number, number, number]; scale: number }[] }[],
  floraPositions: readonly Float32Array[],
): CanopyDisc[] => {
  const out: CanopyDisc[] = [];
  for (const g of glbs) {
    if (!/^e\d/.test(g.id)) continue;
    for (const inst of g.instances) out.push({ x: inst.position[0], z: inst.position[2], radius: SHORE_TREE_CANOPY_M * (inst.scale > 0 ? inst.scale : 1) });
  }
  for (const p of floraPositions) {
    for (let i = 0; i + 2 < p.length; i += 3) out.push({ x: p[i]!, z: p[i + 2]!, radius: SHORE_FLORA_CANOPY_M });
  }
  return out;
};
