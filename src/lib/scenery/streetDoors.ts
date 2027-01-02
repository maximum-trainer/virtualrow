/**
 * `street-doors` (docs/graphics-roadmap.md) — a town building's front doors.
 *
 * `ground-shops` opens shops in about half the buildings that may keep
 * them; the rest showed a ground floor of the same windows as every storey
 * above, no way in. Real blocks have a street door every stair or two: a
 * stone step, a coloured leaf with a fanlight over it, a small canopy. Here
 * a building `ground-shops` leaves shut gets one door in each cell of
 * `pitch` metres along the wall (14–24 m, per building), a few cells
 * skipped, each door its own colour. Returns the wall's albedo there as
 * `ground-shops` does, `wall · w + rgb` ([r, g, b, w]), in the same slot,
 * so the kit's own ground-floor window gives way where a door falls on it.
 * `u` metres along the wall, `y` above the foot, `fp` metres a pixel. Pure;
 * the WGSL is the same.
 */
import { SHOPS, shopStyleOf } from './groundShops';

export const DOORS = {
  pitchM: [14, 24] as const,
  /** Share of cells with a door. */
  share: 0.85,
  halfWidthM: [0.55, 0.75] as const,
  topM: 2.35,
  frameM: 0.08,
  /** The fanlight: the leaf's top this far down, glass above it. */
  fanlightM: 0.45,
  canopyM: [2.5, 2.62] as const,
  canopyOverM: 0.35,
  stepTopM: 0.16,
  stepOverM: 0.25,
  leaves: [
    [0.22, 0.12, 0.06], // stained oak
    [0.05, 0.14, 0.09], // dark green
    [0.05, 0.05, 0.055], // black
    [0.3, 0.07, 0.07], // oxblood
    [0.12, 0.17, 0.24], // slate blue
    [0.55, 0.52, 0.45], // pale grey
  ] as const,
  frame: [0.06, 0.06, 0.06] as const,
  glass: [0.04, 0.05, 0.06] as const,
  canopy: [0.18, 0.18, 0.19] as const,
  step: [0.55, 0.53, 0.49] as const,
} as const;

type Affine = [number, number, number, number];
type Rgb = readonly [number, number, number];
const fract = (x: number): number => x - Math.floor(x);
const clamp = (x: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, x));
const mix = (a: number, b: number, t: number): number => a + (b - a) * t;
const inside = (x: number, lo: number, hi: number, fp: number): number =>
  clamp((x - lo) / Math.max(fp, 1e-4) + 0.5, 0, 1) * clamp((hi - x) / Math.max(fp, 1e-4) + 0.5, 0, 1);
const hash1 = (x: number): number => fract(Math.sin(x * 127.1 + 311.7) * 43758.5453);

/** The door cell's pitch (m) for a building. */
export const doorPitch = (seed: number): number => mix(DOORS.pitchM[0], DOORS.pitchM[1], hash1(seed * 17.3 + 2.1));

export const streetDoors = (u: number, y: number, fp: number, seed: number): Affine => {
  const d = DOORS;
  if (shopStyleOf(seed) !== 0 || y > d.canopyM[1] + fp || y < -0.5) return [0, 0, 0, 1];
  const pitch = doorPitch(seed);
  const t = u / pitch;
  const k = Math.floor(t);
  const hc = hash1(k * 5.1 + seed * 31);
  if (hc >= d.share) return [0, 0, 0, 1];
  const x = (t - k - 0.5) * pitch;
  const hw = mix(d.halfWidthM[0], d.halfWidthM[1], fract(hc * 7.7));
  const leaf = d.leaves[Math.min(d.leaves.length - 1, Math.floor(fract(hc * 13.1) * d.leaves.length))]!;
  let w = 1;
  let c: [number, number, number] = [0, 0, 0];
  const put = (m: number, colour: Rgb): void => {
    w *= 1 - m;
    c = [mix(c[0], colour[0], m), mix(c[1], colour[1], m), mix(c[2], colour[2], m)];
  };
  // Step, canopy, then the opening: frame, leaf, fanlight.
  put(inside(y, -0.5, d.stepTopM, fp) * inside(x, -hw - d.stepOverM, hw + d.stepOverM, fp), d.step);
  put(inside(y, d.canopyM[0], d.canopyM[1], fp) * inside(x, -hw - d.canopyOverM, hw + d.canopyOverM, fp), d.canopy);
  const opening = inside(y, d.stepTopM, d.topM, fp) * inside(x, -hw, hw, fp);
  const inner = inside(y, d.stepTopM, d.topM - d.frameM, fp) * inside(x, -hw + d.frameM, hw - d.frameM, fp);
  put(opening, d.frame);
  put(inner * inside(y, d.stepTopM, d.topM - d.fanlightM, fp), leaf);
  put(inner * inside(y, d.topM - d.fanlightM + d.frameM, d.topM - d.frameM, fp), d.glass);
  // The canopy's shadow on the wall and leaf under it.
  const shade = inside(y, d.canopyM[0] - 0.35, d.canopyM[0], fp) * inside(x, -hw - d.canopyOverM, hw + d.canopyOverM, fp) * 0.35;
  return [c[0] * (1 - shade), c[1] * (1 - shade), c[2] * (1 - shade), w * (1 - shade)];
};

const f = (x: number): string => x.toFixed(4);
const v3 = (c: readonly number[]): string => `vec3<f32>(${f(c[0]!)}, ${f(c[1]!)}, ${f(c[2]!)})`;

/** Needs `GROUND_SHOPS_WGSL` (gsInside, gsHash) before it. */
export const STREET_DOORS_WGSL = /* wgsl */ `
// \`street-doors\` — see \`scenery/streetDoors.ts\`. wall * w + rgb.
fn sdPut(acc: vec4<f32>, m: f32, colour: vec3<f32>) -> vec4<f32> {
  return vec4<f32>(mix(acc.rgb, colour, m), acc.w * (1.0 - m));
}
fn streetDoors(u: f32, y: f32, fp: f32, seed: f32) -> vec4<f32> {
  // Only where \`ground-shops\` opened no shops (its own test).
  if (fract(sin(seed * 71.3 + 4.7) * 43758.5453) < ${f(SHOPS.share)} || y > ${f(DOORS.canopyM[1])} + fp || y < -0.5) {
    return vec4<f32>(0.0, 0.0, 0.0, 1.0);
  }
  let pitch = mix(${f(DOORS.pitchM[0])}, ${f(DOORS.pitchM[1])}, gsHash(seed * 17.3 + 2.1));
  let t = u / pitch;
  let k = floor(t);
  let hc = gsHash(k * 5.1 + seed * 31.0);
  if (hc >= ${f(DOORS.share)}) {
    return vec4<f32>(0.0, 0.0, 0.0, 1.0);
  }
  let x = (t - k - 0.5) * pitch;
  let hw = mix(${f(DOORS.halfWidthM[0])}, ${f(DOORS.halfWidthM[1])}, fract(hc * 7.7));
  let li = min(${DOORS.leaves.length - 1}u, u32(floor(fract(hc * 13.1) * ${DOORS.leaves.length}.0)));
  var leaf = ${v3(DOORS.leaves[0])};
${DOORS.leaves
  .slice(1)
  .map((l, i) => `  if (li == ${i + 1}u) { leaf = ${v3(l)}; }`)
  .join('\n')}
  var a = vec4<f32>(0.0, 0.0, 0.0, 1.0);
  a = sdPut(a, gsInside(y, -0.5, ${f(DOORS.stepTopM)}, fp) * gsInside(x, -hw - ${f(DOORS.stepOverM)}, hw + ${f(DOORS.stepOverM)}, fp), ${v3(DOORS.step)});
  a = sdPut(a, gsInside(y, ${f(DOORS.canopyM[0])}, ${f(DOORS.canopyM[1])}, fp) * gsInside(x, -hw - ${f(DOORS.canopyOverM)}, hw + ${f(DOORS.canopyOverM)}, fp), ${v3(DOORS.canopy)});
  let opening = gsInside(y, ${f(DOORS.stepTopM)}, ${f(DOORS.topM)}, fp) * gsInside(x, -hw, hw, fp);
  let inner = gsInside(y, ${f(DOORS.stepTopM)}, ${f(DOORS.topM - DOORS.frameM)}, fp) * gsInside(x, -hw + ${f(DOORS.frameM)}, hw - ${f(DOORS.frameM)}, fp);
  a = sdPut(a, opening, ${v3(DOORS.frame)});
  a = sdPut(a, inner * gsInside(y, ${f(DOORS.stepTopM)}, ${f(DOORS.topM - DOORS.fanlightM)}, fp), leaf);
  a = sdPut(a, inner * gsInside(y, ${f(DOORS.topM - DOORS.fanlightM + DOORS.frameM)}, ${f(DOORS.topM - DOORS.frameM)}, fp), ${v3(DOORS.glass)});
  let shade = gsInside(y, ${f(DOORS.canopyM[0] - 0.35)}, ${f(DOORS.canopyM[0])}, fp) * gsInside(x, -hw - ${f(DOORS.canopyOverM)}, hw + ${f(DOORS.canopyOverM)}, fp) * 0.35;
  return a * (1.0 - shade);
}
`;
