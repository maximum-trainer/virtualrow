/**
 * #894 FR4 — partial screen-space reflections on the water, medium and up
 * (`tierCaps.drawWaterSsr`, raised from extra-high by #1134).
 *
 * Before the water draws, `waterSsrCapture` copies what is already on
 * screen (sky, bank, OSM buildings, sprite flora) and its depth. The water
 * fragment then walks its reflected ray through the scene in a handful of
 * growing steps; the first step that lands behind what the depth buffer
 * holds, within a thickness, is the reflected point, and its colour stands
 * in for the sky's along that ray. One depth-comparison bounce, no
 * refinement: a bank or a building appears upside down in the water,
 * fading where the ray leaves the screen or runs far. Kit models and the
 * boat draw after the water and are not in it (the "partial"); #1600's
 * horizon panorama (`horizonPanorama.ts`) reflects the kit where SSR misses.
 *
 * `ssrMarch` is the CPU twin of `WATER_SSR_WGSL`'s `ssrHit`, for tests.
 *
 * #1615 — the ray marched is the calm one (`calmReflect`, the #1600
 * panorama's share), the hit is the crossing between two steps rather than
 * a step, it is read bilinearly, and it fades out by thickness and march
 * distance: near-boat water no longer breaks into dark-rimmed patches.
 */
import type { Mat4 } from '../math/mat4';
import { PANORAMA_NORMAL_SHARE } from './horizonPanorama';

type Vec3 = readonly [number, number, number];

/** Steps along the reflected ray. */
export const SSR_STEPS = 20;
/** Metres the first step reaches; each step is {@link SSR_GROWTH} times the last. */
export const SSR_FIRST_STEP_M = 0.6;
export const SSR_GROWTH = 1.22;
/** How far behind the depth buffer a step may land and still count as a hit, metres. */
export const SSR_THICKNESS_M = 6;
/** How far in front of the depth buffer the march takes its start (the water) to be, metres. */
export const SSR_ORIGIN_GAP_M = 0.5;
/** Share of the screen at each edge over which a hit fades out. */
export const SSR_EDGE_FADE = 0.08;
/**
 * `water-ssr-sides` — the share at the left and right edges. A mirror ray
 * off flat water climbs its own column, so a hit near a side edge is still
 * on screen: the 8 % fade blanked the reflection of the trees standing
 * there (reports/gfx). The top, where the rays leave, keeps the wide fade.
 */
export const SSR_SIDE_EDGE_FADE = 0.02;

/** A hit's screen-edge weight at `(u, v)`; `sides` narrows the left and right fade. Pure, the shader's `ssrEdge`. */
export const ssrEdgeWeight = (u: number, v: number, sides: boolean): number => {
  const side = sides ? SSR_SIDE_EDGE_FADE : SSR_EDGE_FADE;
  return Math.max(0, Math.min(1, Math.min(Math.min(u, 1 - u) / side, Math.min(v, 1 - v) / SSR_EDGE_FADE)));
};

/**
 * `water-reflections` — once the kit (boats, oars, trees) is in the capture,
 * a fixed 6 m slab reports a hit for a ray passing far behind a thin oar or
 * under a hull: a speckle, or a boat floating in the wrong place. The tight
 * march counts a hit only within twice the step that reached it.
 */
export const SSR_TIGHT_PER_STEP = 2;
/**
 * `water-ssr-reach` — the share of the march after which a hit starts to
 * fade. The linear fade over every step left a bank or a bridge pillar,
 * reached after many growing steps, at a third to a half of its strength
 * (reports/gfx/rf1-rf3); the fade only has to hide the march running out.
 */
export const SSR_REACH_FADE_FROM = 0.75;
/** A hit's weight for the step `i` that found it (the tight march's twin). */
export const ssrStepWeight = (i: number, reach: boolean): number =>
  reach ? 1 - smoothstep(SSR_REACH_FADE_FROM, 1, (i + 1) / SSR_STEPS) : 1 - i / SSR_STEPS;
export const SSR_TIGHT_MIN_M = 0.25;
export const ssrTightThickness = (step: number): number => Math.max(step * SSR_TIGHT_PER_STEP, SSR_TIGHT_MIN_M);

/**
 * `water-reflections` — metres the first step adds per metre of the water's
 * distance from the camera. Water 100 m out mirrors a bank or a bridge tens
 * to hundreds of metres beyond it, past the reach of fixed steps (~143 m);
 * steps in proportion to the distance stay about the same on screen.
 */
export const SSR_STEP_PER_M = 0.02;
export const ssrFirstStep = (camDist: number): number => SSR_FIRST_STEP_M + camDist * SSR_STEP_PER_M;

/** Distance along the ray of step `i` (0-based), from a first step of `first` metres. */
export const ssrStepDistance = (i: number, first: number = SSR_FIRST_STEP_M): number =>
  (first * (Math.pow(SSR_GROWTH, i + 1) - 1)) / (SSR_GROWTH - 1);

/**
 * #1615 FR1 / D1 — the reflected ray the SSR marches: `toEye` (unit, water
 * to camera) mirrored about a normal `share` of the way from straight up to
 * the wave normal `n`, as #1600's panorama lookup does. The full wave normal
 * swung the ray between bank hits and misses and broke the near water into
 * dark-rimmed patches (laptop, 12-20).
 */
export const calmReflect = (toEye: Vec3, n: Vec3, share = PANORAMA_NORMAL_SHARE): [number, number, number] => {
  const m: [number, number, number] = [n[0] * share, 1 - share + n[1] * share, n[2] * share];
  const ml = Math.hypot(m[0], m[1], m[2]);
  const c: [number, number, number] = [m[0] / ml, m[1] / ml, m[2] / ml];
  const d = toEye[0] * c[0] + toEye[1] * c[1] + toEye[2] * c[2];
  // reflect(-v, c) = -v + 2 (v·c) c; lifted off the water as water.wgsl does.
  const r: [number, number, number] = [-toEye[0] + 2 * d * c[0], Math.max(-toEye[1] + 2 * d * c[1], 0.02), -toEye[2] + 2 * d * c[2]];
  const rl = Math.hypot(r[0], r[1], r[2]);
  return [r[0] / rl, r[1] / rl, r[2] / rl];
};


const mulPoint = (m: Mat4, p: Vec3): [number, number, number, number] => [
  m[0]! * p[0] + m[4]! * p[1] + m[8]! * p[2] + m[12]!,
  m[1]! * p[0] + m[5]! * p[1] + m[9]! * p[2] + m[13]!,
  m[2]! * p[0] + m[6]! * p[1] + m[10]! * p[2] + m[14]!,
  m[3]! * p[0] + m[7]! * p[1] + m[11]! * p[2] + m[15]!,
];

/** Distance in front of the camera for an NDC depth, with WebGPU's 0..1 depth and `proj` (column-major). */
export const linearDepth = (proj: Mat4, ndcDepth: number): number => proj[14]! / (ndcDepth + proj[10]!);

/** Distance the march reaches: its last step. */
export const SSR_MARCH_END_M = ssrStepDistance(SSR_STEPS - 1);

const smoothstep = (e0: number, e1: number, x: number): number => {
  const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
};

/**
 * #1615 FR2 — how much a hit counts, from how far behind the depth buffer
 * the ray's crossing lies (`behind`, metres) and how far along the
 * ray it is (`t`, metres). Falls smoothly to 0 at the thickness limit and
 * at the march end, where the old weight cut off hard (a hit just inside
 * the limit full, one just outside nothing: the dark rim).
 */
export const ssrFade = (behind: number, t: number): number =>
  (1 - smoothstep(SSR_THICKNESS_M * 0.4, SSR_THICKNESS_M, behind)) * (1 - smoothstep(SSR_MARCH_END_M * 0.5, SSR_MARCH_END_M, t));

/**
 * March from `origin` along unit `dir`. `sceneDepth(u, v)` is the NDC depth
 * the capture holds at screen (u, v) (0..1, v down). Returns the screen
 * point hit and its weight (edge, thickness and distance fade), or null.
 *
 * #1615 FR1 — the hit is not the step that first lands behind the scene
 * but the point between it and the step before where the ray crossed the
 * depth buffer (linear in the two depth gaps), so the hit slides with the
 * ray instead of jumping a whole step when the crossing moves to the next.
 */
export const ssrMarch = (
  origin: Vec3,
  dir: Vec3,
  viewProj: Mat4,
  proj: Mat4,
  sceneDepth: (u: number, v: number) => number,
): { u: number; v: number; weight: number } | null => {
  const project = (t: number): { u: number; v: number; behind: number } | null => {
    const q: Vec3 = [origin[0] + dir[0] * t, origin[1] + dir[1] * t, origin[2] + dir[2] * t];
    const c = mulPoint(viewProj, q);
    if (c[3] <= 1e-4) return null;
    const x = c[0] / c[3];
    const y = c[1] / c[3];
    const z = c[2] / c[3];
    if (Math.abs(x) > 1 || Math.abs(y) > 1 || z > 1) return null;
    const u = x * 0.5 + 0.5;
    const v = 0.5 - y * 0.5;
    return { u, v, behind: linearDepth(proj, z) - linearDepth(proj, sceneDepth(u, v)) };
  };
  let prevT = 0;
  // The water point itself is taken to lie just in front of the depth
  // buffer, as the shader does: it saves a depth read per fragment.
  let prevBehind = -SSR_ORIGIN_GAP_M;
  for (let i = 0; i < SSR_STEPS; i += 1) {
    const t = ssrStepDistance(i);
    const s = project(t);
    if (!s) return null;
    if (s.behind > 0 && prevBehind <= 0) {
      const f = prevBehind < 0 ? -prevBehind / (s.behind - prevBehind) : 0;
      const tHit = prevT + (t - prevT) * f;
      const at = project(tHit) ?? s;
      // How far behind the depth buffer the crossing itself lies: ~0 where
      // the ray meets a surface, large where it slipped behind a thin
      // object. Unlike the step's own gap it does not jump when the
      // crossing moves to the next step.
      const thick = Math.abs(at.behind);
      if (thick < SSR_THICKNESS_M) {
        const edge = Math.min(at.u, 1 - at.u, at.v, 1 - at.v) / SSR_EDGE_FADE;
        const weight = Math.max(0, Math.min(1, edge)) * ssrFade(thick, tHit);
        return { u: at.u, v: at.v, weight };
      }
    }
    prevT = t;
    prevBehind = s.behind;
  }
  return null;
};

/**
 * `water-reflections` — `ssrHitTight`'s twin: march from a first step of
 * `firstStep` metres (`ssrFirstStep`), counting a hit only within
 * `ssrTightThickness` of the step that reached it, weighted by
 * `ssrStepWeight` (`reach`: `water-ssr-reach`).
 */
export const ssrMarchTight = (
  origin: Vec3,
  dir: Vec3,
  viewProj: Mat4,
  proj: Mat4,
  sceneDepth: (u: number, v: number) => number,
  firstStep: number = SSR_FIRST_STEP_M,
  reach = false,
): { u: number; v: number; weight: number } | null => {
  for (let i = 0; i < SSR_STEPS; i += 1) {
    const t = ssrStepDistance(i, firstStep);
    const step = t - (i > 0 ? ssrStepDistance(i - 1, firstStep) : 0);
    const q: Vec3 = [origin[0] + dir[0] * t, origin[1] + dir[1] * t, origin[2] + dir[2] * t];
    const c = mulPoint(viewProj, q);
    if (c[3] <= 1e-4) return null;
    const x = c[0] / c[3];
    const y = c[1] / c[3];
    const z = c[2] / c[3];
    if (Math.abs(x) > 1 || Math.abs(y) > 1 || z > 1) return null;
    const u = x * 0.5 + 0.5;
    const v = 0.5 - y * 0.5;
    const behind = linearDepth(proj, z) - linearDepth(proj, sceneDepth(u, v));
    if (behind > 0 && behind < ssrTightThickness(step)) {
      const edge = Math.min(u, 1 - u, v, 1 - v) / SSR_EDGE_FADE;
      return { u, v, weight: Math.max(0, Math.min(1, edge)) * ssrStepWeight(i, reach) };
    }
  }
  return null;
};

/**
 * `water-ssr-contact` — samples along the reflected ray before the tight
 * march's first step, as fractions of it. With `boat-waterline` the hull
 * stands 0-16 cm on the water, and from the side the ray passes it within
 * that first step (0.6 m + 2 cm per metre of distance): its first sample is
 * already above the hull, which had no reflection (reports/gfx/hr4, sc1).
 * The hull's mirror image covers the water out to about one first step in
 * front of it, so the probes fill the step, not only its start.
 */
export const SSR_PROBE_FRACTIONS = [0.2, 0.4, 0.6, 0.8] as const;
/** Water further from the camera than this does not probe: the hull is a few pixels there. */
export const SSR_PROBE_MAX_M = 60;
/** The slab behind the depth buffer a probe counts, for a first step: twice the spacing, at least the tight minimum. */
export const ssrProbeThickness = (firstStep: number): number => ssrTightThickness(firstStep * 0.2);

/**
 * The probes, CPU twin of `ssrProbe`: the first that lands behind the depth
 * buffer within its slab is the hit, at full weight but for the screen edge.
 */
export const ssrProbe = (
  origin: Vec3,
  dir: Vec3,
  viewProj: Mat4,
  proj: Mat4,
  sceneDepth: (u: number, v: number) => number,
  firstStep: number,
): { u: number; v: number; weight: number } | null => {
  const slab = ssrProbeThickness(firstStep);
  for (const f of SSR_PROBE_FRACTIONS) {
    const t = f * firstStep;
    const q: Vec3 = [origin[0] + dir[0] * t, origin[1] + dir[1] * t, origin[2] + dir[2] * t];
    const c = mulPoint(viewProj, q);
    if (c[3] <= 1e-4) return null;
    const ndc = [c[0] / c[3], c[1] / c[3], c[2] / c[3]];
    if (Math.abs(ndc[0]!) > 1 || Math.abs(ndc[1]!) > 1 || ndc[2]! > 1) return null;
    const u = ndc[0]! * 0.5 + 0.5;
    const v = 0.5 - ndc[1]! * 0.5;
    const behind = linearDepth(proj, ndc[2]!) - linearDepth(proj, sceneDepth(u, v));
    if (behind > 0 && behind < slab) {
      const edge = Math.min(u, 1 - u, v, 1 - v) / SSR_EDGE_FADE;
      return { u, v, weight: Math.max(0, Math.min(1, edge)) };
    }
  }
  return null;
};

/**
 * The shader twin. Needs `frame` (viewProj, proj) and the capture bound at
 * `ssrColour` / `ssrDepth`; `ssrHit(p, r)` returns (rgb, weight).
 */
export const WATER_SSR_WGSL = /* wgsl */ `
const SSR_STEPS: u32 = ${SSR_STEPS}u;
const SSR_FIRST_STEP_M: f32 = ${SSR_FIRST_STEP_M.toFixed(3)};
const SSR_GROWTH: f32 = ${SSR_GROWTH.toFixed(3)};
const SSR_THICKNESS_M: f32 = ${SSR_THICKNESS_M.toFixed(3)};
const SSR_EDGE_FADE: f32 = ${SSR_EDGE_FADE.toFixed(3)};
const SSR_ORIGIN_GAP_M: f32 = ${SSR_ORIGIN_GAP_M.toFixed(3)};
const SSR_MARCH_END_M: f32 = ${SSR_MARCH_END_M.toFixed(3)};
const SSR_SIDE_EDGE_FADE: f32 = ${SSR_SIDE_EDGE_FADE.toFixed(3)};

fn ssrEdge(uv: vec2<f32>) -> f32 {
  let side = select(SSR_EDGE_FADE, SSR_SIDE_EDGE_FADE, WATER_SSR_SIDES);
  return clamp(min(min(uv.x, 1.0 - uv.x) / side, min(uv.y, 1.0 - uv.y) / SSR_EDGE_FADE), 0.0, 1.0);
}
fn ssrLinearDepth(ndcDepth: f32) -> f32 {
  return frame.proj[3][2] / (ndcDepth + frame.proj[2][2]);
}
fn ssrFade(behind: f32, t: f32) -> f32 {
  return (1.0 - smoothstep(SSR_THICKNESS_M * 0.4, SSR_THICKNESS_M, behind))
    * (1.0 - smoothstep(SSR_MARCH_END_M * 0.5, SSR_MARCH_END_M, t));
}
// Bilinear read of the capture at uv: a nearest texel stair-stepped the
// edge of every reflected bank (#1615).
fn ssrColourAt(uv: vec2<f32>, size: vec2<f32>) -> vec3<f32> {
  let f = clamp(uv * size - 0.5, vec2<f32>(0.0), size - 1.0);
  let i0 = vec2<i32>(floor(f));
  let i1 = min(i0 + vec2<i32>(1), vec2<i32>(size) - 1);
  let w = fract(f);
  let a = mix(textureLoad(ssrColour, i0, 0).rgb, textureLoad(ssrColour, vec2<i32>(i1.x, i0.y), 0).rgb, w.x);
  let b = mix(textureLoad(ssrColour, vec2<i32>(i0.x, i1.y), 0).rgb, textureLoad(ssrColour, i1, 0).rgb, w.x);
  return mix(a, b, w.y);
}
fn ssrBehind(q: vec3<f32>, size: vec2<f32>) -> vec4<f32> {
  // (u, v, metres behind the depth buffer, on screen ? 1 : 0)
  let c = frame.viewProj * vec4<f32>(q, 1.0);
  if (c.w <= 1e-4) { return vec4<f32>(0.0); }
  let ndc = c.xyz / c.w;
  if (abs(ndc.x) > 1.0 || abs(ndc.y) > 1.0 || ndc.z > 1.0) { return vec4<f32>(0.0); }
  let uv = vec2<f32>(ndc.x * 0.5 + 0.5, 0.5 - ndc.y * 0.5);
  let px = vec2<i32>(clamp(uv * size, vec2<f32>(0.0), size - 1.0));
  let behind = ssrLinearDepth(ndc.z) - ssrLinearDepth(textureLoad(ssrDepth, px, 0).r);
  return vec4<f32>(uv, behind, 1.0);
}
fn ssrHit(p: vec3<f32>, r: vec3<f32>) -> vec4<f32> {
  let size = vec2<f32>(textureDimensions(ssrDepth));
  var t = 0.0;
  var step = SSR_FIRST_STEP_M;
  var prevT = 0.0;
  var prevBehind = -SSR_ORIGIN_GAP_M;
  for (var i = 0u; i < SSR_STEPS; i = i + 1u) {
    t = t + step;
    step = step * SSR_GROWTH;
    let s = ssrBehind(p + r * t, size);
    if (s.w < 0.5) { break; }
    if (s.z > 0.0 && prevBehind <= 0.0) {
      // #1615 FR1 — the crossing between this step and the last, not the step.
      let f = select(0.0, -prevBehind / (s.z - prevBehind), prevBehind < 0.0);
      let tHit = mix(prevT, t, f);
      var at = ssrBehind(p + r * tHit, size);
      if (at.w < 0.5) { at = s; }
      // FR2 — judged by how far behind the depth buffer the crossing lies
      // (~0 on a surface, large behind a thin object), faded, not cut.
      let thick = abs(at.z);
      if (thick < SSR_THICKNESS_M) {
        let edge = ssrEdge(at.xy);
        let w = clamp(edge, 0.0, 1.0) * ssrFade(thick, tHit);
        return vec4<f32>(ssrColourAt(at.xy, size), w);
      }
    }
    prevT = t;
    prevBehind = s.z;
  }
  return vec4<f32>(0.0);
}
const SSR_TIGHT_PER_STEP: f32 = ${SSR_TIGHT_PER_STEP.toFixed(3)};
const SSR_REACH_FADE_FROM: f32 = ${SSR_REACH_FADE_FROM.toFixed(3)};
const SSR_TIGHT_MIN_M: f32 = ${SSR_TIGHT_MIN_M.toFixed(3)};
const SSR_STEP_PER_M: f32 = ${SSR_STEP_PER_M.toFixed(3)};
fn ssrFirstStep(camDist: f32) -> f32 {
  return SSR_FIRST_STEP_M + camDist * SSR_STEP_PER_M;
}
// \`water-reflections\` — \`ssrHit\` with a slab of twice the step (\`ssrTightThickness\`),
// from a first step that grows with the water's distance (\`ssrFirstStep\`).
fn ssrHitTight(p: vec3<f32>, r: vec3<f32>, firstStep: f32) -> vec4<f32> {
  let size = vec2<f32>(textureDimensions(ssrDepth));
  var t = 0.0;
  var step = firstStep;
  for (var i = 0u; i < SSR_STEPS; i = i + 1u) {
    t = t + step;
    let c = frame.viewProj * vec4<f32>(p + r * t, 1.0);
    if (c.w <= 1e-4) { break; }
    let ndc = c.xyz / c.w;
    if (abs(ndc.x) > 1.0 || abs(ndc.y) > 1.0 || ndc.z > 1.0) { break; }
    let uv = vec2<f32>(ndc.x * 0.5 + 0.5, 0.5 - ndc.y * 0.5);
    let px = vec2<i32>(clamp(uv * size, vec2<f32>(0.0), size - 1.0));
    let behind = ssrLinearDepth(ndc.z) - ssrLinearDepth(textureLoad(ssrDepth, px, 0).r);
    if (behind > 0.0 && behind < max(step * SSR_TIGHT_PER_STEP, SSR_TIGHT_MIN_M)) {
      let edge = ssrEdge(uv);
      let w = clamp(edge, 0.0, 1.0) * select(1.0 - f32(i) / f32(SSR_STEPS), 1.0 - smoothstep(SSR_REACH_FADE_FROM, 1.0, f32(i + 1u) / f32(SSR_STEPS)), WATER_SSR_REACH);
      return vec4<f32>(textureLoad(ssrColour, px, 0).rgb, w);
    }
    step = step * SSR_GROWTH;
  }
  return vec4<f32>(0.0);
}
const SSR_PROBE_MAX_M: f32 = ${SSR_PROBE_MAX_M.toFixed(3)};
// \`water-ssr-contact\` — samples within the tight march's first step (\`ssrProbe\`).
fn ssrProbe(p: vec3<f32>, r: vec3<f32>, firstStep: f32) -> vec4<f32> {
  let size = vec2<f32>(textureDimensions(ssrDepth));
  let slab = max(firstStep * 0.2 * SSR_TIGHT_PER_STEP, SSR_TIGHT_MIN_M);
  for (var i = 1u; i <= ${SSR_PROBE_FRACTIONS.length}u; i = i + 1u) {
    let t = firstStep * 0.2 * f32(i);
    let c = frame.viewProj * vec4<f32>(p + r * t, 1.0);
    if (c.w <= 1e-4) { break; }
    let ndc = c.xyz / c.w;
    if (abs(ndc.x) > 1.0 || abs(ndc.y) > 1.0 || ndc.z > 1.0) { break; }
    let uv = vec2<f32>(ndc.x * 0.5 + 0.5, 0.5 - ndc.y * 0.5);
    let px = vec2<i32>(clamp(uv * size, vec2<f32>(0.0), size - 1.0));
    let behind = ssrLinearDepth(ndc.z) - ssrLinearDepth(textureLoad(ssrDepth, px, 0).r);
    if (behind > 0.0 && behind < slab) {
      let edge = ssrEdge(uv);
      return vec4<f32>(textureLoad(ssrColour, px, 0).rgb, clamp(edge, 0.0, 1.0));
    }
  }
  return vec4<f32>(0.0);
}
`;
