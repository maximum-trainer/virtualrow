/**
 * `terrace-units` (docs/graphics-roadmap.md) — each house of a terrace its
 * own seed.
 *
 * A terrace GLB (`osmTerraces.ts`: `-x2`, `-x3`, `-d2`) is two or three of a
 * kit house side by side, sometimes two rows back to back, in one mesh. It
 * draws as one instance, and the instance's seed chose the shade, window
 * style and frame paint, so every house of a row looked the same. The
 * material code carries the row (houses along it, rows, the houses' pitch in
 * model units), and the shader works out which house a point falls in from
 * its position in the model's frame (the model is centred on its houses),
 * and gives that house a seed of its own. Pure.
 */

/** Above the atlas codes (< 1024) and `KIT_INDUSTRIAL_BIT` (1024). */
export const TERRACE_UNIT_BIT = 2048;
const ROWS_BIT = 8192;
const PITCH_UNIT = 16384;
/** The pitch in tenths of a model unit, at most 25.5. */
const PITCH_STEPS = 255;

export interface TerraceUnits {
  /** Houses along the row (1-3). */
  count: number;
  /** Rows back to back (1-2). */
  rows: number;
  /** Pitch of the houses along the row, in model units (metres as authored). */
  unitM: number;
}

/** What `materialCode` gains for a row; 0 for one house. Exact in an f32 (< 2^24). */
export const packTerraceUnits = ({ count, rows, unitM }: TerraceUnits): number => {
  if (count * rows <= 1) return 0;
  const pitch = Math.max(1, Math.min(PITCH_STEPS, Math.round(unitM * 10)));
  return (Math.min(3, count) - 1) * TERRACE_UNIT_BIT + (rows > 1 ? ROWS_BIT : 0) + pitch * PITCH_UNIT;
};

export const unpackTerraceUnits = (code: number): TerraceUnits => {
  const c = Math.round(code);
  return {
    count: (Math.floor(c / TERRACE_UNIT_BIT) % 4) + 1,
    rows: Math.floor(c / ROWS_BIT) % 2 === 1 ? 2 : 1,
    unitM: Math.floor(c / PITCH_UNIT) / 10,
  };
};

/**
 * The house a point at (`lx`, `lz`) in the model's frame falls in: 0..count-1
 * along the row, plus `count` on the back row. Clamped to the row's ends.
 */
export const terraceUnitIndex = (lx: number, lz: number, count: number, rows: number, unitM: number): number => {
  const k = Math.min(count - 1, Math.max(0, Math.floor(lx / Math.max(unitM, 1e-3) + count / 2)));
  return k + (rows > 1 && lz < 0 ? count : 0);
};

const fract = (x: number): number => x - Math.floor(x);

/** House `k`'s seed (−1..1) from the building's. */
export const terraceUnitSeed = (seed: number, k: number): number => fract(Math.sin(seed * 12.9898 + (k + 1) * 78.233) * 43758.5453) * 2 - 1;

export const TERRACE_UNITS_WGSL = /* wgsl */ `
// \`terrace-units\` — see \`scenery/terraceUnits.ts\`. The seed of the house
// a point of a kit building falls in: the instance's own for one house.
fn buildingSeed(code: u32, p: vec3<f32>, model: mat4x4<f32>, seed: f32) -> f32 {
  let count = (code / ${TERRACE_UNIT_BIT}u) % 4u + 1u;
  let rows = (code / ${ROWS_BIT}u) % 2u + 1u;
  if (count * rows <= 1u) {
    return seed;
  }
  let unitM = max(f32(code / ${PITCH_UNIT}u) * 0.1, 1e-3);
  let d = p - model[3].xyz;
  let ax = model[0].xyz;
  let az = model[2].xyz;
  let lx = dot(d, ax) / max(dot(ax, ax), 1e-8);
  let lz = dot(d, az) / max(dot(az, az), 1e-8);
  let n = f32(count);
  let k = clamp(floor(lx / unitM + n * 0.5), 0.0, n - 1.0) + select(0.0, n, rows > 1u && lz < 0.0);
  return fract(sin(seed * 12.9898 + (k + 1.0) * 78.233) * 43758.5453) * 2.0 - 1.0;
}
`;
