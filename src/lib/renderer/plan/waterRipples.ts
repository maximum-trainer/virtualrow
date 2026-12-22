/**
 * `water-fine-ripples` (docs/graphics-roadmap.md) — the centimetre ripples a
 * breeze raises, as the slope of noise rather than wave trains.
 *
 * Within a few metres of a phone's chase camera even the capillaries (26-45
 * cm) span fifty pixels a crest, so the water under the boat read as an
 * out-of-focus smear. Short sine trains were tried first: at a slope that
 * shows at all (0.15), three or five of them crossing draw a woven lattice,
 * crest-bent or not (reports/gfx/rip1-3). Here the slope is the gradient of
 * three rotated octaves of value noise, in closed form, drifting downwind:
 * aperiodic, so it reads as a ruffled surface (rip4). Each octave fades as it
 * shrinks under a pixel, and the whole fades out with distance, where the
 * capillaries and the wave table take over.
 *
 * The CPU functions are the twins of {@link WATER_RIPPLES_WGSL}; tests pin
 * the gradient against finite differences of the noise.
 */

/** The largest ripple cell, metres. */
export const RIPPLE_CELL_M = 0.16;
/** Each octave's cell against the one before. */
export const RIPPLE_OCTAVE_SHRINK = 0.56;
export const RIPPLE_OCTAVES = 3;
/** How the ripples drift, m/s (each octave a little faster). */
export const RIPPLE_DRIFT: readonly [number, number] = [0.25, 0.1];
/** Slope scale: about the steepness of a breeze's ripples. */
export const RIPPLE_SLOPE = 0.12;
/** Metres from the camera over which the ripples fade out. */
export const RIPPLE_FADE = { near: 6, far: 22 } as const;
/** The rotation between octaves (cos, sin): 53°, so no two share a grid. */
const TURN: readonly [number, number] = [0.6, 0.8];

const fract = (x: number): number => x - Math.floor(x);
const smoothstep = (a: number, b: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/**
 * A repeatable 0..1 per integer cell. The cell is wrapped to [0, 289) first:
 * a GPU's f32 sine of a few million turns correlated along lines, which the
 * crests drew as straight streaks out on the course (reports/gfx/hs1).
 */
export const rippleHash = (cx: number, cy: number): number => {
  const wx = cx - 289 * Math.floor(cx / 289);
  const wy = cy - 289 * Math.floor(cy / 289);
  return fract(Math.sin(wx * 127.1 + wy * 311.7) * 43758.5453);
};

/** Smooth value noise in [0, 1]: a smoothstep blend of the four corner hashes. */
export const rippleNoise = (x: number, y: number): number => {
  const cx = Math.floor(x);
  const cy = Math.floor(y);
  const fx = x - cx;
  const fy = y - cy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const a = rippleHash(cx, cy);
  const b = rippleHash(cx + 1, cy);
  const d = rippleHash(cx, cy + 1);
  const e = rippleHash(cx + 1, cy + 1);
  return a + (b - a) * ux + (d - a) * uy + (a - b - d + e) * ux * uy;
};

/** The gradient of {@link rippleNoise}, in closed form. */
export const rippleNoiseGrad = (x: number, y: number): [number, number] => {
  const cx = Math.floor(x);
  const cy = Math.floor(y);
  const fx = x - cx;
  const fy = y - cy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const dux = 6 * fx * (1 - fx);
  const duy = 6 * fy * (1 - fy);
  const a = rippleHash(cx, cy);
  const b = rippleHash(cx + 1, cy);
  const d = rippleHash(cx, cy + 1);
  const e = rippleHash(cx + 1, cy + 1);
  const k = a - b - d + e;
  return [dux * (b - a + k * uy), duy * (d - a + k * ux)];
};

/** How much of the ripples shows at a distance from the camera. */
export const rippleNear = (distance: number): number => 1 - smoothstep(RIPPLE_FADE.near, RIPPLE_FADE.far, distance);

/**
 * The ripples' surface slope (dh/dx, dh/dz) at world (x, z), time `t`, for a
 * pixel `footprint` metres wide, times `scale`. Twin of `waterRippleNoise`.
 * Each octave is noise in a rotated, shifted frame; its gradient is turned
 * back into the world frame.
 */
export const rippleSlope = (x: number, z: number, t: number, footprint: number, scale: number, crest = false): [number, number] => {
  let gx = 0;
  let gz = 0;
  forEachOctave(x, z, t, footprint, (qx, qz, c, s, fade) => {
    const [nx, nz] = rippleNoiseGrad(qx, qz);
    // `water-crest-ripples`: the octave's height is 0.5 − |n − 0.5|, so its
    // slope is the noise slope turned by −sign(n − 0.5).
    const turn = crest ? -Math.sign(rippleNoise(qx, qz) - 0.5) : 1;
    // d/dp = Rᵀ ∇n / cell; the 1/cell is folded into the slope scale (cell-relative height).
    gx += (c * nx + s * nz) * fade * turn;
    gz += (-s * nx + c * nz) * fade * turn;
  });
  return [gx * scale, gz * scale];
};

/** Walks the octaves: noise coordinates, rotation (c, s), cell and fade for each. */
const forEachOctave = (
  x: number,
  z: number,
  t: number,
  footprint: number,
  visit: (qx: number, qz: number, c: number, s: number, fade: number, cell: number) => void,
): void => {
  let cell = RIPPLE_CELL_M;
  let c = 1;
  let s = 0;
  for (let i = 0; i < RIPPLE_OCTAVES; i += 1) {
    const px = x - RIPPLE_DRIFT[0] * t * (1 + 0.4 * i);
    const pz = z - RIPPLE_DRIFT[1] * t * (1 + 0.4 * i);
    // q = R p / cell + offset, R = [[c, -s], [s, c]] as WGSL's column-major mat2x2(c, s, -s, c).
    const qx = (c * px - s * pz) / cell + i * 17.3;
    const qz = (s * px + c * pz) / cell + i * 5.1;
    visit(qx, qz, c, s, 1 - smoothstep(cell / 4, cell / 1.5, footprint), cell);
    cell *= RIPPLE_OCTAVE_SHRINK;
    const nc = TURN[0] * c - TURN[1] * s;
    s = TURN[1] * c + TURN[0] * s;
    c = nc;
  }
};

/**
 * The surface height whose gradient {@link rippleSlope} is (scale 1), each
 * octave scaled by its cell: round, or crested. For tests.
 */
export const rippleHeight = (x: number, z: number, t: number, footprint: number, crest = false): number => {
  let height = 0;
  forEachOctave(x, z, t, footprint, (qx, qz, _c, _s, fade, cell) => {
    const n = rippleNoise(qx, qz);
    height += (crest ? 0.5 - Math.abs(n - 0.5) : n) * cell * fade;
  });
  return height;
};

const f = (n: number): string => {
  const str = n.toFixed(6);
  return str.includes('.') ? str : `${str}.0`;
};

/** WGSL for `rippleHash`, `rippleNoiseGrad` and `waterRippleNoise(p, t, footprint, scale)`. */
export const WATER_RIPPLES_WGSL = /* wgsl */ `
fn rippleHash(c: vec2<f32>) -> f32 {
  let w = c - 289.0 * floor(c / 289.0);
  return fract(sin(dot(w, vec2<f32>(127.1, 311.7))) * 43758.5453);
}

fn rippleNoiseGrad(p: vec2<f32>) -> vec2<f32> {
  let c = floor(p);
  let fr = p - c;
  let u = fr * fr * (3.0 - 2.0 * fr);
  let du = 6.0 * fr * (1.0 - fr);
  let a = rippleHash(c);
  let b = rippleHash(c + vec2<f32>(1.0, 0.0));
  let d = rippleHash(c + vec2<f32>(0.0, 1.0));
  let e = rippleHash(c + vec2<f32>(1.0, 1.0));
  let k = a - b - d + e;
  return vec2<f32>(du.x * ((b - a) + k * u.y), du.y * ((d - a) + k * u.x));
}

fn rippleNoiseValue(p: vec2<f32>) -> f32 {
  let c = floor(p);
  let fr = p - c;
  let u = fr * fr * (3.0 - 2.0 * fr);
  let a = rippleHash(c);
  let b = rippleHash(c + vec2<f32>(1.0, 0.0));
  let d = rippleHash(c + vec2<f32>(0.0, 1.0));
  let e = rippleHash(c + vec2<f32>(1.0, 1.0));
  return a + (b - a) * u.x + (d - a) * u.y + (a - b - d + e) * u.x * u.y;
}

fn waterRippleNoise(p: vec2<f32>, t: f32, footprint: f32, scale: f32) -> vec2<f32> {
  // Past the near fade (rippleNear) the ripples add nothing: skip the noise.
  if (scale <= 0.0) {
    return vec2<f32>(0.0, 0.0);
  }
  var g = vec2<f32>(0.0, 0.0);
  var cell = ${f(RIPPLE_CELL_M)};
  var rot = mat2x2<f32>(1.0, 0.0, 0.0, 1.0);
  let turn = mat2x2<f32>(${f(TURN[0])}, ${f(TURN[1])}, ${f(-TURN[1])}, ${f(TURN[0])});
  for (var i = 0; i < ${RIPPLE_OCTAVES}; i = i + 1) {
    let drift = vec2<f32>(${f(RIPPLE_DRIFT[0])}, ${f(RIPPLE_DRIFT[1])}) * t * (1.0 + 0.4 * f32(i));
    let q = rot * (p - drift) / cell + vec2<f32>(f32(i) * 17.3, f32(i) * 5.1);
    let fade = 1.0 - smoothstep(cell / 4.0, cell / 1.5, footprint);
    // Each octave is finer than the last, so once one is faded out under
    // the pixel every later one is too (waterRipples.test.ts).
    if (fade <= 0.0) {
      break;
    }
    var og = rippleNoiseGrad(q);
    // \`water-crest-ripples\` — ridged octaves: sharp crests, broad troughs.
    if (WATER_CREST_RIPPLES) {
      og = og * -sign(rippleNoiseValue(q) - 0.5);
    }
    g = g + (transpose(rot) * og) * fade;
    cell = cell * ${f(RIPPLE_OCTAVE_SHRINK)};
    rot = turn * rot;
  }
  return g * scale;
}

const WATER_RIPPLE_SLOPE: f32 = ${f(RIPPLE_SLOPE)};

fn rippleNear(dist: f32) -> f32 {
  return 1.0 - smoothstep(${f(RIPPLE_FADE.near)}, ${f(RIPPLE_FADE.far)}, dist);
}
`;
