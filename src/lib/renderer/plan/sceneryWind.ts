/**
 * #1146 RV-27 FR1 — wind sway in the kit scenery.
 *
 * Tree crowns, reeds and flags move in the vertex stage of
 * `sceneryMesh.wgsl`, scaled by the water state's `windStrength`
 * (`domain/waterState.ts`). This file is the single source: the WGSL snippet
 * below is generated from the same constants as the CPU mirror
 * {@link swayOffset}, which the unit tests measure.
 *
 * Each registered kit mesh carries a sway kind (`swayKindFor`):
 *
 * - `crown`: only vertices the decoder flagged as leaves (`uv.z` 2 or 3,
 *   #847 FR3 / #1185) move, by their height above the tree's foot, so the
 *   trunk stays planted and the crown leans and rocks. A mesh with no leaf
 *   vertices (a boathouse, the boat) is untouched, which is why `crown` is
 *   the default.
 * - `plant`: every vertex moves by its height above the foot: reeds and
 *   grass, which the kit does not flag as leaves.
 * - `flag`: vertices flutter by their horizontal distance from the pole, so
 *   the pole stands still and the free edge of the flag moves most.
 * - `none`: never moves.
 *
 * The sway is a lean down-wind plus an oscillation, modulated by a slow
 * gust that travels along the wind, so neighbouring trees move together but
 * not in lock-step. The shadow pass draws casters from a static cache
 * (#1187), so shadows do not sway: the amplitudes are small enough (a 15 m
 * crown moves at most ~0.3 m) that nobody can see the difference.
 */

export type SwayKind = 'none' | 'crown' | 'plant' | 'flag';

export const SWAY_KIND_CODE: Readonly<Record<SwayKind, number>> = { none: 0, crown: 1, plant: 2, flag: 3 };

/** Horizontal wind direction in engine world (x, z), unit length. */
export const WIND_DIR: readonly [number, number] = [0.8, 0.6];

/** Metres of crown displacement per metre of height, at full wind. */
export const CROWN_SWAY_PER_M = 0.02;
/** Metres of reed displacement per metre of height, at full wind. */
export const PLANT_SWAY_PER_M = 0.12;
/** Metres of flag flutter per metre from the pole, at full wind. */
export const FLAG_FLUTTER_PER_M = 0.18;

/** Oscillation rates, radians per second. */
export const CROWN_FREQ = 1.4;
export const PLANT_FREQ = 2.6;
export const FLAG_FREQ = 7.5;

const PLANT_ID = /reed|rush|cattail|bulrush|grass/;
const FLAG_ID = /flagpole|-flag\b|bunting|banner/;

/** The sway kind for a kit id (its LOD rung suffix ignored). */
export const swayKindFor = (id: string): SwayKind => {
  const base = id.replace(/\.(lod1|lod0_hq|far)$/, '');
  if (FLAG_ID.test(base)) return 'flag';
  if (PLANT_ID.test(base)) return 'plant';
  return 'crown';
};

/** The slow gust envelope at a foot position, 0.6..1. */
export const gust = (footX: number, footZ: number, t: number): number =>
  0.8 + 0.2 * Math.sin(t * 0.7 - (footX * WIND_DIR[0] + footZ * WIND_DIR[1]) * 0.08);

/**
 * CPU mirror of `scenerySway` in the WGSL: the world-space (x, z) offset of
 * a vertex `height` metres above its instance's foot, `radial` metres from
 * it horizontally (only `flag` reads it, along `radialDir`), for a mesh of
 * `kind`. `leaf` says whether the decoder flagged the vertex as a leaf.
 */
export const swayOffset = (args: {
  kind: SwayKind;
  wind: number;
  t: number;
  footX: number;
  footZ: number;
  height: number;
  leaf: boolean;
  radial?: number;
  radialDir?: readonly [number, number];
  seed?: number;
}): [number, number] => {
  const { kind, wind, t, footX, footZ, leaf } = args;
  const h = Math.max(args.height, 0);
  const seed = args.seed ?? 0;
  if (kind === 'none' || wind <= 0) return [0, 0];
  const g = gust(footX, footZ, t);
  if (kind === 'crown' || kind === 'plant') {
    if (kind === 'crown' && !leaf) return [0, 0];
    const perM = kind === 'crown' ? CROWN_SWAY_PER_M : PLANT_SWAY_PER_M;
    const freq = kind === 'crown' ? CROWN_FREQ : PLANT_FREQ;
    const amp = wind * perM * h * g;
    const osc = Math.sin(t * freq + seed * 6.2831853);
    const along = amp * (0.6 + 0.4 * osc);
    const across = amp * 0.25 * Math.sin(t * freq * 1.37 + seed * 4.1);
    return [WIND_DIR[0] * along - WIND_DIR[1] * across, WIND_DIR[1] * along + WIND_DIR[0] * across];
  }
  // flag
  const r = Math.max(args.radial ?? 0, 0);
  const dir = args.radialDir ?? [1, 0];
  const amp = wind * FLAG_FLUTTER_PER_M * r * g;
  const flutter = Math.sin(t * FLAG_FREQ - r * 3 + seed * 6.2831853);
  // Across the flag's own plane: perpendicular to the pole-to-vertex line.
  return [-dir[1] * amp * flutter, dir[0] * amp * flutter];
};

const f = (n: number): string => {
  const s = n.toFixed(6);
  return s.includes('.') ? s : `${s}.0`;
};

/**
 * WGSL `scenerySway(kind, wind, t, world, foot, leaf, seed) -> vec3<f32>`:
 * the world-space offset {@link swayOffset} computes, generated from the
 * same constants.
 */
export const SCENERY_SWAY_WGSL = /* wgsl */ `
const WIND_DIR: vec2<f32> = vec2<f32>(${f(WIND_DIR[0])}, ${f(WIND_DIR[1])});
fn scenerySway(kind: f32, wind: f32, t: f32, world: vec3<f32>, foot: vec3<f32>, leaf: bool, seed: f32) -> vec3<f32> {
  if (kind < 0.5 || wind <= 0.0) {
    return vec3<f32>(0.0);
  }
  let g = 0.8 + 0.2 * sin(t * 0.7 - dot(foot.xz, WIND_DIR) * 0.08);
  if (kind < 2.5) {
    let isCrown = kind < 1.5;
    if (isCrown && !leaf) {
      return vec3<f32>(0.0);
    }
    let h = max(world.y - foot.y, 0.0);
    let perM = select(${f(PLANT_SWAY_PER_M)}, ${f(CROWN_SWAY_PER_M)}, isCrown);
    let freq = select(${f(PLANT_FREQ)}, ${f(CROWN_FREQ)}, isCrown);
    let amp = wind * perM * h * g;
    let along = amp * (0.6 + 0.4 * sin(t * freq + seed * 6.2831853));
    let across = amp * 0.25 * sin(t * freq * 1.37 + seed * 4.1);
    return vec3<f32>(WIND_DIR.x * along - WIND_DIR.y * across, 0.0, WIND_DIR.y * along + WIND_DIR.x * across);
  }
  let d = world.xz - foot.xz;
  let r = length(d);
  let dir = select(vec2<f32>(1.0, 0.0), d / max(r, 1e-4), r > 1e-4);
  let amp = wind * ${f(FLAG_FLUTTER_PER_M)} * r * g;
  let flutter = sin(t * ${f(FLAG_FREQ)} - r * 3.0 + seed * 6.2831853);
  return vec3<f32>(-dir.y * amp * flutter, 0.0, dir.x * amp * flutter);
}
`;
