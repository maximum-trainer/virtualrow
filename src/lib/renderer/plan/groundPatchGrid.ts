/**
 * `house-grounds`, `mapped-ways`, `field-trails` — the ground patches
 * (`scenery/groundPatches.ts`) packed for the bank shader, and the shader's
 * side of it.
 *
 * A fragment of ground must find the few patches over it among thousands. The
 * course is cut into {@link CELL_M} cells, gathered in blocks of
 * {@link BLOCK_CELLS} a side; only blocks with something in them are stored,
 * so a course ten kilometres long costs its banks, not its bounding box. A
 * cell lists its patches in painting order and the shader paints them one
 * over the other, each edge filtered by the metres its pixel covers, so a
 * path is as crisp at the bow as it is calm at the far end of the reach.
 */
import { PATCH_KINDS, patchBox, WALK_M, type GroundPatch } from '../../scenery/groundPatches';
import { LAID_SURFACES, linearColour, STREET_STYLES, type StreetStyle } from '../../scenery/streetStyles';

/** Small, so a pixel tests few patches: 12 m cells listed 3.5 on average, these 2.6, for 1.5 MB more on a 5 km town course. */
export const CELL_M = 6;
export const BLOCK_CELLS = 16;
const BLOCK_M = CELL_M * BLOCK_CELLS;
/** Most patches a cell paints; past it the ones painted first (beds, trails) give way. */
export const CELL_MAX = 15;
/**
 * A trail, a gravel way or a path is drawn wider far off, by this share of
 * the metres a pixel covers, up to so many metres a side. From the boat the
 * ground is edge-on: at its true share of a pixel a path 2 m wide was gone
 * a hundred metres out.
 */
export const WAY_WIDEN_SHARE = 0.4;
export const WAY_WIDEN_MAX_M = 1.4;
/** A patch is filed this far past its edge, for that and its ragged border, metres. */
const EDGE_M = WAY_WIDEN_MAX_M + 0.2;
/** Floats a patch takes: its axis's ends, then half width, kind, surface and one spare. */
const PATCH_FLOATS = 8;

export interface GroundPatchGrid {
  /** One header vec4 (block grid's origin x, z, width, height), then two vec4 a listed patch. */
  readonly patches: Float32Array<ArrayBuffer>;
  /** The block grid (0 none, else 1 + block number), then each block's cells: first patch × 16 + count. */
  readonly cells: Uint32Array<ArrayBuffer>;
  readonly listed: number;
}

const COUNT_BITS = 4;

export const packGroundPatches = (patches: readonly GroundPatch[]): GroundPatchGrid | null => {
  if (patches.length === 0) return null;
  let minX = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxZ = -Infinity;
  const byKind = [...patches].sort((a, b) => PATCH_KINDS.indexOf(a.kind) - PATCH_KINDS.indexOf(b.kind));
  for (const p of byKind) {
    const r = p.half + EDGE_M;
    minX = Math.min(minX, p.ax - r, p.bx - r);
    maxX = Math.max(maxX, p.ax + r, p.bx + r);
    minZ = Math.min(minZ, p.az - r, p.bz - r);
    maxZ = Math.max(maxZ, p.az + r, p.bz + r);
  }
  const originX = Math.floor(minX / BLOCK_M) * BLOCK_M;
  const originZ = Math.floor(minZ / BLOCK_M) * BLOCK_M;
  const width = Math.floor((maxX - originX) / BLOCK_M) + 1;
  const height = Math.floor((maxZ - originZ) / BLOCK_M) + 1;
  const cellsAcross = width * BLOCK_CELLS;
  const lists = new Map<number, GroundPatch[]>();
  const halfCell = (CELL_M * Math.SQRT2) / 2;
  for (const p of byKind) {
    const box = patchBox(p);
    const c = Math.cos(box.yaw);
    const s = Math.sin(box.yaw);
    const reachX = Math.abs(c) * box.halfAlong + Math.abs(s) * box.halfAcross + EDGE_M;
    const reachZ = Math.abs(s) * box.halfAlong + Math.abs(c) * box.halfAcross + EDGE_M;
    for (let i = Math.floor((box.x - reachX - originX) / CELL_M); i <= Math.floor((box.x + reachX - originX) / CELL_M); i += 1) {
      for (let j = Math.floor((box.z - reachZ - originZ) / CELL_M); j <= Math.floor((box.z + reachZ - originZ) / CELL_M); j += 1) {
        // A slanting path's box is mostly corners it never touches.
        const dx = originX + (i + 0.5) * CELL_M - box.x;
        const dz = originZ + (j + 0.5) * CELL_M - box.z;
        if (Math.abs(dx * c + dz * s) > box.halfAlong + EDGE_M + halfCell || Math.abs(-dx * s + dz * c) > box.halfAcross + EDGE_M + halfCell) continue;
        const key = j * cellsAcross + i;
        const list = lists.get(key);
        if (list) list.push(p);
        else lists.set(key, [p]);
      }
    }
  }
  const blocks = new Map<number, number>();
  for (const key of lists.keys()) {
    const i = key % cellsAcross;
    const j = (key - i) / cellsAcross;
    const block = Math.floor(j / BLOCK_CELLS) * width + Math.floor(i / BLOCK_CELLS);
    if (!blocks.has(block)) blocks.set(block, blocks.size);
  }
  const cells = new Uint32Array(width * height + blocks.size * BLOCK_CELLS * BLOCK_CELLS);
  for (const [block, n] of blocks) cells[block] = n + 1;
  let listed = 0;
  for (const list of lists.values()) listed += Math.min(CELL_MAX, list.length);
  const out = new Float32Array(4 + listed * PATCH_FLOATS);
  out.set([originX, originZ, width, height]);
  let next = 0;
  for (const [key, list] of lists) {
    const i = key % cellsAcross;
    const j = (key - i) / cellsAcross;
    const n = blocks.get(Math.floor(j / BLOCK_CELLS) * width + Math.floor(i / BLOCK_CELLS)) ?? 0;
    const kept = list.slice(-CELL_MAX);
    cells[width * height + n * BLOCK_CELLS * BLOCK_CELLS + (j % BLOCK_CELLS) * BLOCK_CELLS + (i % BLOCK_CELLS)] = (next << COUNT_BITS) | kept.length;
    for (const p of kept) {
      out.set([p.ax, p.az, p.bx, p.bz, p.half, PATCH_KINDS.indexOf(p.kind), LAID_SURFACES.indexOf(p.surface ?? 'plain'), 0], 4 + next * PATCH_FLOATS);
      next += 1;
    }
  }
  return { patches: out, cells, listed };
};

/** The patches a packed grid lists at (x, z), as the shader finds them: kind indices in painting order. */
export const patchesAt = (grid: GroundPatchGrid, x: number, z: number): number[] => {
  const [ox = 0, oz = 0, width = 0, height = 0] = grid.patches;
  const i = Math.floor((x - ox) / CELL_M);
  const j = Math.floor((z - oz) / CELL_M);
  if (i < 0 || j < 0 || i >= width * BLOCK_CELLS || j >= height * BLOCK_CELLS) return [];
  const block = grid.cells[Math.floor(j / BLOCK_CELLS) * width + Math.floor(i / BLOCK_CELLS)] ?? 0;
  if (block === 0) return [];
  const cell = grid.cells[width * height + (block - 1) * BLOCK_CELLS * BLOCK_CELLS + (j % BLOCK_CELLS) * BLOCK_CELLS + (i % BLOCK_CELLS)] ?? 0;
  return Array.from({ length: cell & CELL_MAX }, (_, k) => grid.patches[4 + ((cell >>> COUNT_BITS) + k) * PATCH_FLOATS + 5] ?? 0);
};

/** How the ground is painted: `full` with its stones, joints and road lines, `plain` one colour a surface. */
export type GroundPaint = 'full' | 'plain';

const surfaceConstants = LAID_SURFACES.map((k, i) => `const LAID_${k.toUpperCase()}: u32 = ${i}u;`).join('\n');

/** The region's colours and road lines as the shader's constants. */
const streetConstants = (style: StreetStyle): string => {
  const colours = Object.entries(style.colours).map(([name, hex]) =>
    `const STREET_${name.toUpperCase()}: vec3<f32> = vec3<f32>(${linearColour(hex).map((v) => v.toFixed(4)).join(', ')});`);
  return `${colours.join('\n')}\nconst CENTRE_DASHED: bool = ${style.centre === 'dashed'};\nconst CENTRE_DOUBLE: bool = ${style.centre === 'double'};`;
};

const kindConstants = PATCH_KINDS.map((k, i) => `const PATCH_${k.toUpperCase()}: u32 = ${i}u;`).join('\n');

/**
 * `laidSurface(surface, uv, ...)` in the region's colours and lines, for the
 * ground patches. Without a region they keep one plain look.
 */
export const streetSurfaceWgsl = (region?: StreetStyle): string => /* wgsl */ `
${surfaceConstants}
${streetConstants(region ?? STREET_STYLES.other)}

// Stones, slabs, bricks, concrete or asphalt laid along \`uv\` (metres). Seen
// from the boat a joint is finer than a pixel: what is left of the setts then
// is their arcs and the patches they were lifted and relaid in.
fn laidSurface(surface: u32, uv: vec2<f32>, xz: vec2<f32>, half: f32, px: f32, grit: f32, worn: f32, mid: f32) -> vec3<f32> {
  let close = 1.0 - smoothstep(0.03, 0.12, px);
  switch (surface) {
    case LAID_SETTS: {
      // Small stones in arcs 1.3 m wide, the feet of the arcs a little darker.
      let bow = abs(toLine(uv.y, 1.3)) / 0.65;
      let row = (uv.x + 0.42 * bow * bow) / 0.11;
      let stone = hash12(vec2<f32>(floor(row), floor(uv.y / 0.11 + 0.5 * fract(floor(row) * 0.5) * 2.0)));
      let gaps = max(joint(toLine(row, 1.0) * 0.11, 0.006, px), joint(toLine(uv.y + 0.055 * floor(row), 0.11), 0.006, px));
      let bands = 0.94 + 0.12 * valueNoise(xz / 0.35);
      let relaid = smoothstep(0.5, 0.6, valueNoise(xz / 2.3 + vec2<f32>(11.0, 5.0)));
      let tone = mix(1.0, 0.8 + 0.44 * stone, close) * mix(1.0, bands * (1.06 - 0.16 * bow * bow), mid) * (1.05 - 0.12 * relaid * mid);
      return STREET_SETTS * tone * (0.92 + 0.2 * worn) * (1.0 - 0.38 * gaps);
    }
    case LAID_BRICK: {
      // Clinker on edge, across the way, every other row shifted half a brick.
      let row = floor(uv.x / 0.1);
      let sv = uv.y / 0.21 + 0.5 * fract(row * 0.5) * 2.0;
      let one = hash12(vec2<f32>(row, floor(sv)));
      let gaps = max(joint(toLine(uv.x, 0.1), 0.006, px), joint(toLine(sv, 1.0) * 0.21, 0.006, px));
      let batch = 0.86 + 0.28 * valueNoise(uv / vec2<f32>(1.4, 0.8));
      return STREET_BRICK * mix(1.0, 0.7 + 0.6 * one, close) * mix(1.0, batch, mid) * (0.9 + 0.2 * worn) * (1.0 - 0.4 * gaps);
    }
    case LAID_CONCRETE: {
      // Poured in bays, each its own shade, a scored joint between them.
      let bay = clamp(half * 2.0, 1.5, 4.5);
      let shade = mix(1.0, 0.88 + 0.24 * hash12(vec2<f32>(floor(uv.x / bay + 0.5), 3.0)), mid);
      let gaps = joint(toLine(uv.x + bay * 0.5, bay), 0.02, px);
      return STREET_CONCRETE * shade * (0.88 + 0.1 * grit + 0.14 * worn) * (1.0 - 0.45 * gaps);
    }
    case LAID_SLABS: {
      let row = floor(uv.y / 0.6);
      let su = uv.x / 0.6 + 0.5 * fract(row * 0.5) * 2.0;
      let tone = mix(1.0, 0.86 + 0.28 * hash12(vec2<f32>(floor(su) + 7.0, row)), mid);
      let gaps = max(joint(toLine(uv.y, 0.6), 0.012, px), joint(toLine(su, 1.0) * 0.6, 0.012, px));
      return STREET_SLABS * tone * (0.88 + 0.22 * worn) * (1.0 - 0.45 * gaps);
    }
    default: {
      // Asphalt: patched, darker where it was relaid.
      let relaid = smoothstep(0.58, 0.62, valueNoise(floor(xz / 2.6) * 0.37 + vec2<f32>(4.0, 1.0)));
      return STREET_ASPHALT * (0.82 + 0.14 * grit + 0.24 * worn) * (1.0 - 0.18 * relaid * mid);
    }
  }
}
`;

/**
 * `paintGroundPatches(base, xz, dx, dy)` — the ground's colour with its
 * patches painted over it, and in `a` how much of it they cover. `dx`, `dy`
 * are the screen derivatives of `xz`. Without a grid the base comes back and
 * nothing is bound. Needs {@link streetSurfaceWgsl} before it. `plain` is for
 * the tiers below high: from the boat their joints and grain are finer than a
 * pixel, and shading them was nearly all the ground cost.
 */
export const groundPatchWgsl = (on: boolean, paint: GroundPaint = 'full'): string =>
  !on ? NO_PATCHES_WGSL : paint === 'plain' ? PATCH_HEAD_WGSL + PLAIN_PAINT_WGSL : PATCH_HEAD_WGSL + FULL_PAINT_WGSL;

/** The grid, and the way from a point to the patches its cell lists. */
const PATCH_HEAD_WGSL = /* wgsl */ `
const GROUND_PATCHES: bool = true;
@group(3) @binding(0) var<storage, read> groundPatches: array<vec4<f32>>;
@group(3) @binding(1) var<storage, read> groundCells: array<u32>;
${kindConstants}
const WALK_M: f32 = ${WALK_M.toFixed(2)};
const PATCH_CELL_M: f32 = ${CELL_M.toFixed(1)};
const PATCH_BLOCK: i32 = ${BLOCK_CELLS};

// The share of a pixel \`px\` metres wide at x that lies within \`h\` of 0.
fn bandCover(x: f32, h: f32, px: f32) -> f32 {
  return (clamp(x + px * 0.5, -h, h) - clamp(x - px * 0.5, -h, h)) / px;
}

// The patches listed at xz: the first one's index and how many.
fn patchesListed(xz: vec2<f32>) -> vec2<u32> {
  let head = groundPatches[0];
  let cell = vec2<i32>(floor((xz - head.xy) / PATCH_CELL_M));
  let size = vec2<i32>(head.zw);
  if (any(cell < vec2<i32>(0)) || any(cell >= size * PATCH_BLOCK)) { return vec2<u32>(0u); }
  let b = cell / PATCH_BLOCK;
  let block = groundCells[b.y * size.x + b.x];
  if (block == 0u) { return vec2<u32>(0u); }
  let c = cell - b * PATCH_BLOCK;
  let entry = groundCells[u32(size.x * size.y) + (block - 1u) * u32(PATCH_BLOCK * PATCH_BLOCK) + u32(c.y * PATCH_BLOCK + c.x)];
  return vec2<u32>(entry >> ${COUNT_BITS}u, entry & ${CELL_MAX}u);
}
`;

const FULL_PAINT_WGSL = /* wgsl */ `
// One kind's ground: \`uv\` metres along and across the patch, \`inner\` metres
// in from its edge, \`half\` and \`len\` its half width and length. \`a\` is how
// much of what is under it it hides.
fn patchGround(kind: u32, surface: u32, xz: vec2<f32>, uv: vec2<f32>, inner: f32, half: f32, len: f32, px: f32) -> vec4<f32> {
  let near = 1.0 - smoothstep(0.03, 0.14, px);
  let mid = 1.0 - smoothstep(0.2, 0.9, px);
  let grit = mix(0.5, hash12(floor(xz * 16.0)), near);
  let worn = valueNoise(xz / 3.1);
  let fine = mix(0.5, valueNoise(xz / 0.42), mid);
  switch (kind) {
    case PATCH_BED: {
      // Dug soil under low planting: clumps in greens, a few in flower.
      let clump = smoothstep(0.2, 0.7, mix(0.6, valueNoise(xz / 0.9 + vec2<f32>(3.1, 9.4)), mid));
      let leaf = mix(vec3<f32>(0.04, 0.066, 0.026), vec3<f32>(0.075, 0.1, 0.04), valueNoise(xz / 1.7));
      let bloom = step(0.93, hash12(floor(xz * 7.0))) * near * clump;
      let c = mix(vec3<f32>(0.058, 0.05, 0.034) * (0.8 + 0.4 * fine), leaf, clump);
      return vec4<f32>(mix(c, vec3<f32>(0.42, 0.24, 0.26), bloom * 0.7), 0.92);
    }
    case PATCH_TRAIL: {
      // Bare earth down the middle, thinning into the grass at its edges.
      let bare = smoothstep(0.1, 0.55, inner / max(half, 0.1) + 0.7 * (fine - 0.4));
      return vec4<f32>(STREET_EARTH * (0.78 + 0.3 * grit + 0.18 * worn), 0.92 * mix(0.9, bare, mid));
    }
    case PATCH_GRAVEL: {
      // Rolled stone, paler in the wheel lines, weeds along the middle.
      let wheel = mix(0.5, smoothstep(0.55, 0.15, abs(abs(uv.y) - 0.75)), step(1.2, half));
      let weed = smoothstep(0.45, 0.75, fine) * (1.0 - wheel) * 0.5 * step(1.2, half);
      let c = STREET_GRAVEL * (0.74 + 0.26 * grit + 0.16 * worn + 0.12 * wheel);
      return vec4<f32>(mix(c, vec3<f32>(0.12, 0.15, 0.06), weed), 1.0);
    }
    case PATCH_PAVING: {
      let kerb = 1.0 - smoothstep(0.12, 0.12 + max(px, 0.02), inner);
      let c = laidSurface(select(surface, LAID_SLABS, surface == LAID_PLAIN), uv, xz, half, px, grit, worn, mid);
      return vec4<f32>(mix(c, STREET_KERB, kerb * 0.7), 1.0);
    }
    case PATCH_PATH: {
      // Old asphalt, sanded pale by feet, grass creeping in from the edges.
      let creep = (1.0 - smoothstep(0.0, 0.3, inner - 0.22 * fine)) * mid;
      if (surface != LAID_PLAIN && surface != LAID_ASPHALT) {
        return vec4<f32>(laidSurface(surface, uv, xz, half, px, grit, worn, mid), 1.0 - 0.35 * creep);
      }
      return vec4<f32>(STREET_PATH * (0.84 + 0.14 * grit + 0.2 * worn), 1.0 - 0.75 * creep);
    }
    case PATCH_WALK: {
      // The pavement of a street: its kerb stands where the street's own box begins.
      let c = laidSurface(surface, uv, xz, WALK_M * 0.5, px, grit, worn, mid);
      let kerb = joint(inner - WALK_M + 0.1, 0.1, px);
      let gutter = 0.3 * (1.0 - smoothstep(0.0, 0.25, inner)) * mid;
      return vec4<f32>(mix(c * (1.0 - gutter), STREET_KERB * (0.9 + 0.2 * fine), kerb), 1.0);
    }
    default: {
      var c = laidSurface(select(surface, LAID_ASPHALT, surface == LAID_PLAIN), uv, xz, half, px, grit, worn, mid);
      let paint = STREET_EDGELINE * (0.8 + 0.2 * fine);
      if (kind == PATCH_LOT) {
        // Bays down each long side, from the end the cars are counted from.
        let deep = step(half - abs(uv.y), 5.0) * select(step(0.0, uv.y), 1.0, half > 7.4);
        let bay = joint(toLine(uv.x, 2.5), 0.05, px) * deep;
        let oil = smoothstep(0.62, 0.8, valueNoise(uv / 1.1)) * deep * 0.35;
        c = mix(c * (1.0 - oil), paint, bay);
        let kerb = 1.0 - smoothstep(0.14, 0.14 + max(px, 0.02), inner);
        c = mix(c, vec3<f32>(0.36, 0.35, 0.33), kerb);
      } else if (kind == PATCH_ROAD) {
        // Nobody paints lines on stones.
        let lined = select(1.0, 0.0, surface == LAID_SETTS || surface == LAID_BRICK);
        var middle = joint(select(uv.y, abs(uv.y) - 0.13, CENTRE_DOUBLE), 0.06, px);
        if (CENTRE_DASHED) { middle *= mix(0.4, step(fract(uv.x / 7.5), 0.4), mid); }
        c = mix(c, paint, joint(half - 0.3 - abs(uv.y), 0.05, px) * lined);
        c = mix(c, STREET_CENTRELINE * (0.8 + 0.2 * fine), middle * lined);
      }
      return vec4<f32>(c, 1.0);
    }
  }
}

fn paintGroundPatches(base: vec3<f32>, xz: vec2<f32>, dx: vec2<f32>, dy: vec2<f32>) -> vec4<f32> {
  let listed = patchesListed(xz);
  let first = listed.x;
  let count = listed.y;
  if (count == 0u) { return vec4<f32>(base, 0.0); }
  let ragged = valueNoise(xz / 0.8) - 0.5;
  // From the top down: what a road hides is never shaded.
  var over = vec3<f32>(0.0);
  var open = 1.0;
  // The patches of one kind are one surface: the pixel takes the piece it is
  // deepest inside, so a path has no seam where two of its pieces meet.
  var kind = 99u;
  var surface = 0u;
  var cover = 0.0;
  var inner = -1e3;
  var uv = vec2<f32>(0.0);
  var span = vec2<f32>(0.0);
  var kindPx = 1.0;
  for (var k = 0u; k <= count; k = k + 1u) {
    var next = 99u;
    var axis = vec4<f32>(0.0);
    var more = vec4<f32>(0.0);
    if (k < count) {
      let at = first + count - 1u - k;
      axis = groundPatches[1u + at * 2u];
      more = groundPatches[2u + at * 2u];
      next = u32(more.y);
    }
    if (next != kind) {
      if (cover > 0.002) {
        let g = patchGround(kind, surface, xz, uv, inner, span.x, span.y, kindPx);
        over += g.rgb * (g.a * cover * open);
        open *= 1.0 - g.a * cover;
        if (open < 0.004) { break; }
      }
      kind = next;
      cover = 0.0;
      inner = -1e3;
    }
    if (k == count) { break; }
    let along = axis.zw - axis.xy;
    let len = max(length(along), 0.01);
    let t = along / len;
    let n = vec2<f32>(-t.y, t.x);
    let p = xz - axis.xy;
    let q = vec2<f32>(dot(p, t), dot(p, n));
    // Soft ground has a soft, wandering edge; laid ground a straight one.
    let soft = select(0.0, 1.0, kind <= PATCH_GRAVEL);
    let px = vec2<f32>(abs(dot(dx, t)) + abs(dot(dy, t)), abs(dot(dx, n)) + abs(dot(dy, n))) * 0.75 + vec2<f32>(0.015 + 0.16 * soft);
    let wander = ragged * soft * 0.35;
    let way = kind == PATCH_TRAIL || kind == PATCH_GRAVEL || kind == PATCH_PATH || kind == PATCH_WALK;
    let widen = select(0.0, min(px.y * ${WAY_WIDEN_SHARE.toFixed(2)}, ${WAY_WIDEN_MAX_M.toFixed(2)}), way);
    let share = bandCover(q.x - len * 0.5, max(len * 0.5 + wander, 0.05), px.x) * bandCover(q.y, max(more.x + wander + widen, 0.05), px.y);
    let depth = min(more.x - abs(q.y), len * 0.5 - abs(q.x - len * 0.5));
    cover = max(cover, share);
    if (depth > inner) {
      inner = depth;
      surface = u32(more.z);
      uv = q;
      span = vec2<f32>(more.x, len);
      kindPx = max(px.x, px.y);
    }
  }
  return vec4<f32>(over + base * open, 1.0 - open);
}
`;

const PLAIN_PAINT_WGSL = /* wgsl */ `
fn laidColour(surface: u32) -> vec3<f32> {
  switch (surface) {
    case LAID_SETTS: { return STREET_SETTS; }
    case LAID_BRICK: { return STREET_BRICK; }
    case LAID_CONCRETE: { return STREET_CONCRETE; }
    case LAID_SLABS: { return STREET_SLABS; }
    default: { return STREET_ASPHALT; }
  }
}

// One kind's ground in one colour, the mean of what the full paint draws.
fn plainGround(kind: u32, surface: u32) -> vec4<f32> {
  switch (kind) {
    case PATCH_BED: { return vec4<f32>(0.057, 0.077, 0.033, 0.92); }
    case PATCH_TRAIL: { return vec4<f32>(STREET_EARTH, 0.8); }
    case PATCH_GRAVEL: { return vec4<f32>(STREET_GRAVEL, 1.0); }
    case PATCH_PAVING: { return vec4<f32>(laidColour(select(surface, LAID_SLABS, surface == LAID_PLAIN)), 1.0); }
    case PATCH_PATH: { return vec4<f32>(select(laidColour(surface), STREET_PATH, surface == LAID_PLAIN || surface == LAID_ASPHALT), 1.0); }
    default: { return vec4<f32>(laidColour(surface), 1.0); }
  }
}

fn paintGroundPatches(base: vec3<f32>, xz: vec2<f32>, dx: vec2<f32>, dy: vec2<f32>) -> vec4<f32> {
  let listed = patchesListed(xz);
  var over = vec3<f32>(0.0);
  var open = 1.0;
  // From the top down, as the full paint; the pieces of one kind are one
  // surface, so a path has no seam where two of them meet.
  var kind = 99u;
  var surface = 0u;
  var cover = 0.0;
  for (var k = 0u; k < listed.y; k = k + 1u) {
    let at = listed.x + listed.y - 1u - k;
    let axis = groundPatches[1u + at * 2u];
    let more = groundPatches[2u + at * 2u];
    let next = u32(more.y);
    if (next != kind) {
      if (cover > 0.002) {
        let g = plainGround(kind, surface);
        over += g.rgb * (g.a * cover * open);
        open *= 1.0 - g.a * cover;
        cover = 0.0;
        if (open < 0.02) { break; }
      }
      kind = next;
    }
    let along = axis.zw - axis.xy;
    let len = max(length(along), 0.01);
    let t = along / len;
    let n = vec2<f32>(-t.y, t.x);
    let p = xz - axis.xy;
    let px = vec2<f32>(abs(dot(dx, t)) + abs(dot(dy, t)), abs(dot(dx, n)) + abs(dot(dy, n))) * 0.75 + vec2<f32>(0.015);
    let way = kind >= PATCH_TRAIL && kind <= PATCH_WALK && kind != PATCH_PAVING;
    let widen = select(0.0, min(px.y * ${WAY_WIDEN_SHARE.toFixed(2)}, ${WAY_WIDEN_MAX_M.toFixed(2)}), way);
    let share = bandCover(dot(p, t) - len * 0.5, len * 0.5, px.x) * bandCover(dot(p, n), more.x + widen, px.y);
    if (share > cover) {
      cover = share;
      surface = u32(more.z);
    }
  }
  if (cover > 0.002) {
    let g = plainGround(kind, surface);
    over += g.rgb * (g.a * cover * open);
    open *= 1.0 - g.a * cover;
  }
  return vec4<f32>(over + base * open, 1.0 - open);
}
`;

const NO_PATCHES_WGSL = /* wgsl */ `
const GROUND_PATCHES: bool = false;
fn paintGroundPatches(base: vec3<f32>, xz: vec2<f32>, dx: vec2<f32>, dy: vec2<f32>) -> vec4<f32> { return vec4<f32>(base, 0.0); }
`;
