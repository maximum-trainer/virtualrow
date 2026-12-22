/**
 * #1602 FR2 — blade ripples that spread: a small height field around the
 * boat, stepped as a damped 2D wave equation. Each blade extraction (the
 * puddle pool's new spawns, every boat on the water: FR3) and the stern
 * push it; the water adds its slope to the surface normal inside the patch.
 * Each cell holds a height and a vertical velocity (symplectic Euler), so
 * a mark is a displacement released at rest: it radiates as a ring.
 * The patch scrolls with the boat in whole cells, so what is on the water
 * stays put in the world.
 *
 * `rippleStep` is the CPU twin of `RIPPLE_STEP_WGSL` (same maths, same
 * constants), for the tests; the GPU runs the WGSL (`engine/rippleSim.ts`).
 */

/** Side of the patch, metres. */
export const RIPPLE_EXTENT_M = 32;
/** How fast a ring spreads, m/s. */
export const RIPPLE_WAVE_SPEED_MPS = 0.5;
/** Fixed simulation step, seconds. */
export const RIPPLE_STEP_S = 1 / 60;
/** At most this many steps a frame; a slower frame slows the water rather than blowing it up. */
export const RIPPLE_MAX_STEPS_PER_FRAME = 3;
/** Per-step damping of the velocity: a ring is at 1/e after about 2.4 s. */
export const RIPPLE_DAMPING = 0.993;
/** Per-step relaxation of the height, so a mark's mean level settles back to the surface. */
export const RIPPLE_RELAX = 0.9985;
/** Cells at each edge over which the field is faded out, so rings leave rather than reflect. */
export const RIPPLE_EDGE_CELLS = 6;
/** Impulses a frame (blade extractions and the stern). */
export const RIPPLE_MAX_IMPULSES = 16;
/** A blade extraction: a dip this deep (metres) and this wide (Gaussian radius, metres). */
export const RIPPLE_BLADE_DEPTH_M = -0.03;
export const RIPPLE_BLADE_RADIUS_M = 0.3;
/** The stern's push each step at full speed, metres. */
export const RIPPLE_HULL_DEPTH_M = -0.0015;
export const RIPPLE_HULL_RADIUS_M = 0.35;

/** One push: world x, z, Gaussian radius (m), height (m). */
export interface RippleImpulse {
  x: number;
  z: number;
  radius: number;
  height: number;
}

export interface RippleField {
  readonly n: number;
  readonly cell: number;
  /** Height then velocity per cell, row-major. */
  state: Float32Array;
  /** Lower-left corner (world x, z) of the grid. */
  origin: [number, number];
}

export const createRippleField = (n: number, extent = RIPPLE_EXTENT_M): RippleField => ({
  n,
  cell: extent / n,
  state: new Float32Array(n * n * 2),
  origin: [0, 0],
});

/** The patch's lower-left corner for a boat at (x, z), snapped to whole cells. */
export const rippleOriginFor = (x: number, z: number, n: number, extent = RIPPLE_EXTENT_M): [number, number] => {
  const cell = extent / n;
  return [Math.floor(x / cell) * cell - extent / 2, Math.floor(z / cell) * cell - extent / 2];
};

/** Courant factor (c·dt/h)². */
export const rippleCourant = (cell: number): number => {
  const k = (RIPPLE_WAVE_SPEED_MPS * RIPPLE_STEP_S) / cell;
  return k * k;
};

const edgeFade = (i: number, n: number): number => {
  const d = Math.min(i, n - 1 - i);
  const t = Math.max(0, Math.min(1, d / RIPPLE_EDGE_CELLS));
  return t * t * (3 - 2 * t);
};

/**
 * One step into a patch whose corner is `origin` (the old state is read at
 * its own origin's offset, so the patch can scroll between steps):
 * v' = (v + K∇²h)·damp, h' = (h + v')·relax + impulses, faded at the edges.
 */
export const rippleStep = (field: RippleField, origin: [number, number], impulses: readonly RippleImpulse[]): void => {
  const { n, cell } = field;
  const sx = Math.round((origin[0] - field.origin[0]) / cell);
  const sz = Math.round((origin[1] - field.origin[1]) / cell);
  const src = field.state;
  const h = (i: number, j: number): number => {
    const x = i + sx;
    const z = j + sz;
    return x < 0 || z < 0 || x >= n || z >= n ? 0 : src[(z * n + x) * 2]!;
  };
  const v = (i: number, j: number): number => {
    const x = i + sx;
    const z = j + sz;
    return x < 0 || z < 0 || x >= n || z >= n ? 0 : src[(z * n + x) * 2 + 1]!;
  };
  const k = rippleCourant(cell);
  const next = new Float32Array(n * n * 2);
  for (let j = 0; j < n; j++) {
    const fj = edgeFade(j, n);
    for (let i = 0; i < n; i++) {
      const c = h(i, j);
      const lap = h(i + 1, j) + h(i - 1, j) + h(i, j + 1) + h(i, j - 1) - 4 * c;
      const vel = (v(i, j) + k * lap) * RIPPLE_DAMPING;
      let height = (c + vel) * RIPPLE_RELAX;
      const wx = origin[0] + (i + 0.5) * cell;
      const wz = origin[1] + (j + 0.5) * cell;
      for (const im of impulses) {
        const dx = wx - im.x;
        const dz = wz - im.z;
        height += im.height * Math.exp(-(dx * dx + dz * dz) / (im.radius * im.radius));
      }
      const fade = fj * edgeFade(i, n);
      next[(j * n + i) * 2] = height * fade;
      next[(j * n + i) * 2 + 1] = vel * fade;
    }
  }
  field.state = next;
  field.origin = [origin[0], origin[1]];
};

/** Height of the field at world (x, z), nearest cell; 0 outside the patch. */
export const rippleHeightAt = (field: RippleField, x: number, z: number): number => {
  const i = Math.floor((x - field.origin[0]) / field.cell);
  const j = Math.floor((z - field.origin[1]) / field.cell);
  return i < 0 || j < 0 || i >= field.n || j >= field.n ? 0 : field.state[(j * field.n + i) * 2]!;
};

/**
 * The puddle pool's spawns since `seen` (its `spawnCount` last frame), as
 * blade impulses: each is one blade leaving the water, on any boat.
 * Pool layout: x, z, age, lifetime per vec4.
 */
export const bladeImpulsesSince = (
  pool: Float32Array,
  size: number,
  cursor: number,
  spawnCount: number,
  seen: number,
  out: RippleImpulse[],
  max = RIPPLE_MAX_IMPULSES,
): void => {
  const fresh = Math.min(spawnCount - seen, size, max - out.length);
  for (let k = 1; k <= fresh; k++) {
    const slot = (((cursor - k) % size) + size) % size;
    out.push({ x: pool[slot * 4]!, z: pool[slot * 4 + 1]!, radius: RIPPLE_BLADE_RADIUS_M, height: RIPPLE_BLADE_DEPTH_M });
  }
};

const f = (v: number): string => (Number.isInteger(v) ? `${v}.0` : `${v}`);

/**
 * The step on the GPU: `srcTex` (rg32float height, velocity) read at the
 * scroll shift, `dstTex` written. Mirrors {@link rippleStep}.
 */
export const RIPPLE_STEP_WGSL = /* wgsl */ `
const RIPPLE_DAMPING: f32 = ${f(RIPPLE_DAMPING)};
const RIPPLE_RELAX: f32 = ${f(RIPPLE_RELAX)};
const RIPPLE_EDGE_CELLS: f32 = ${f(RIPPLE_EDGE_CELLS)};
struct RippleStep {
  origin: vec2<f32>,
  cell: f32,
  courant: f32,
  shift: vec2<i32>,
  n: u32,
  impulseCount: u32,
  impulses: array<vec4<f32>, ${RIPPLE_MAX_IMPULSES}>,
};
@group(0) @binding(0) var<uniform> step: RippleStep;
@group(0) @binding(1) var srcTex: texture_2d<f32>;
@group(0) @binding(2) var dstTex: texture_storage_2d<rg32float, write>;

fn rippleRead(p: vec2<i32>) -> vec2<f32> {
  let n = i32(step.n);
  if (p.x < 0 || p.y < 0 || p.x >= n || p.y >= n) { return vec2<f32>(0.0); }
  return textureLoad(srcTex, p, 0).rg;
}

fn rippleEdge(i: i32) -> f32 {
  let d = f32(min(i, i32(step.n) - 1 - i));
  let t = clamp(d / RIPPLE_EDGE_CELLS, 0.0, 1.0);
  return t * t * (3.0 - 2.0 * t);
}

@compute @workgroup_size(8, 8)
fn cs_step(@builtin(global_invocation_id) id: vec3<u32>) {
  if (id.x >= step.n || id.y >= step.n) { return; }
  let ij = vec2<i32>(id.xy);
  let p = ij + step.shift;
  let s = rippleRead(p);
  let lap = rippleRead(p + vec2<i32>(1, 0)).x + rippleRead(p - vec2<i32>(1, 0)).x
    + rippleRead(p + vec2<i32>(0, 1)).x + rippleRead(p - vec2<i32>(0, 1)).x - 4.0 * s.x;
  let vel = (s.y + step.courant * lap) * RIPPLE_DAMPING;
  var h = (s.x + vel) * RIPPLE_RELAX;
  let w = step.origin + (vec2<f32>(ij) + 0.5) * step.cell;
  for (var k = 0u; k < step.impulseCount; k = k + 1u) {
    let im = step.impulses[k];
    let d = w - im.xy;
    h = h + im.w * exp(-dot(d, d) / (im.z * im.z));
  }
  let fade = rippleEdge(ij.x) * rippleEdge(ij.y);
  textureStore(dstTex, ij, vec4<f32>(h * fade, vel * fade, 0.0, 1.0));
}
`;

/**
 * The export: slope (∂h/∂x, ∂h/∂z) and height into a filterable
 * rgba16float texture the water samples with a linear sampler.
 */
export const RIPPLE_EXPORT_WGSL = /* wgsl */ `
struct RippleExport { n: u32, cell: f32, _pad: vec2<f32> };
@group(0) @binding(0) var<uniform> ex: RippleExport;
@group(0) @binding(1) var curTex: texture_2d<f32>;
@group(0) @binding(2) var outTex: texture_storage_2d<rgba16float, write>;

fn at(p: vec2<i32>) -> f32 {
  let n = i32(ex.n);
  return textureLoad(curTex, clamp(p, vec2<i32>(0), vec2<i32>(n - 1)), 0).r;
}

@compute @workgroup_size(8, 8)
fn cs_export(@builtin(global_invocation_id) id: vec3<u32>) {
  if (id.x >= ex.n || id.y >= ex.n) { return; }
  let p = vec2<i32>(id.xy);
  let gx = (at(p + vec2<i32>(1, 0)) - at(p - vec2<i32>(1, 0))) / (2.0 * ex.cell);
  let gz = (at(p + vec2<i32>(0, 1)) - at(p - vec2<i32>(0, 1))) / (2.0 * ex.cell);
  textureStore(outTex, p, vec4<f32>(gx, gz, at(p), 1.0));
}
`;

/** Bytes of the `RippleStep` uniform: 32 of header, then the impulses. */
export const RIPPLE_STEP_UNIFORM_BYTES = 32 + RIPPLE_MAX_IMPULSES * 16;

/** Packs one step's `RippleStep` uniform (layout above) into `out`. */
export const packRippleStep = (
  out: ArrayBuffer,
  origin: readonly [number, number],
  cell: number,
  shift: readonly [number, number],
  n: number,
  impulses: readonly RippleImpulse[],
): ArrayBuffer => {
  const view = new DataView(out);
  view.setFloat32(0, origin[0], true);
  view.setFloat32(4, origin[1], true);
  view.setFloat32(8, cell, true);
  view.setFloat32(12, rippleCourant(cell), true);
  view.setInt32(16, shift[0], true);
  view.setInt32(20, shift[1], true);
  view.setUint32(24, n, true);
  const count = Math.min(impulses.length, RIPPLE_MAX_IMPULSES);
  view.setUint32(28, count, true);
  for (let k = 0; k < RIPPLE_MAX_IMPULSES; k++) {
    const im = impulses[k];
    const o = 32 + k * 16;
    view.setFloat32(o, k < count && im ? im.x : 0, true);
    view.setFloat32(o + 4, k < count && im ? im.z : 0, true);
    view.setFloat32(o + 8, k < count && im ? im.radius : 1, true);
    view.setFloat32(o + 12, k < count && im ? im.height : 0, true);
  }
  return out;
};
