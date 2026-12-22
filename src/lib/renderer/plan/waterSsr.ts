/**
 * #894 FR4 — partial screen-space reflections on the water, extra-high only.
 *
 * Before the water draws, `waterSsrCapture` copies what is already on
 * screen (sky, bank, OSM buildings, sprite flora) and its depth. The water
 * fragment then walks its reflected ray through the scene in a handful of
 * growing steps; the first step that lands behind what the depth buffer
 * holds, within a thickness, is the reflected point, and its colour stands
 * in for the sky's along that ray. One depth-comparison bounce, no
 * refinement: a bank or a building appears upside down in the water,
 * fading where the ray leaves the screen or runs far. Kit models and the
 * boat draw after the water and are not reflected (the "partial").
 *
 * `ssrMarch` is the CPU twin of `WATER_SSR_WGSL`'s `ssrHit`, for tests.
 */
import type { Mat4 } from '../math/mat4';

type Vec3 = readonly [number, number, number];

/** Steps along the reflected ray. */
export const SSR_STEPS = 20;
/** Metres the first step reaches; each step is {@link SSR_GROWTH} times the last. */
export const SSR_FIRST_STEP_M = 0.6;
export const SSR_GROWTH = 1.22;
/** How far behind the depth buffer a step may land and still count as a hit, metres. */
export const SSR_THICKNESS_M = 6;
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
const smoothstep = (lo: number, hi: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - lo) / (hi - lo)));
  return t * t * (3 - 2 * t);
};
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

const mulPoint = (m: Mat4, p: Vec3): [number, number, number, number] => [
  m[0]! * p[0] + m[4]! * p[1] + m[8]! * p[2] + m[12]!,
  m[1]! * p[0] + m[5]! * p[1] + m[9]! * p[2] + m[13]!,
  m[2]! * p[0] + m[6]! * p[1] + m[10]! * p[2] + m[14]!,
  m[3]! * p[0] + m[7]! * p[1] + m[11]! * p[2] + m[15]!,
];

/** Distance in front of the camera for an NDC depth, with WebGPU's 0..1 depth and `proj` (column-major). */
export const linearDepth = (proj: Mat4, ndcDepth: number): number => proj[14]! / (ndcDepth + proj[10]!);

/**
 * March from `origin` along unit `dir`. `sceneDepth(u, v)` is the NDC depth
 * the capture holds at screen (u, v) (0..1, v down). Returns the screen
 * point hit and its weight (edge and distance fade), or null.
 */
export const ssrMarch = (
  origin: Vec3,
  dir: Vec3,
  viewProj: Mat4,
  proj: Mat4,
  sceneDepth: (u: number, v: number) => number,
  /** The slab behind the depth buffer that counts as a hit, by step length. */
  thickness: (step: number) => number = () => SSR_THICKNESS_M,
  /** The first step, metres (`ssrFirstStep` for the tight march). */
  firstStep: number = SSR_FIRST_STEP_M,
): { u: number; v: number; weight: number } | null => {
  for (let i = 0; i < SSR_STEPS; i += 1) {
    const t = ssrStepDistance(i, firstStep);
    const step = t - (i > 0 ? ssrStepDistance(i - 1, firstStep) : 0);
    const q: Vec3 = [origin[0] + dir[0] * t, origin[1] + dir[1] * t, origin[2] + dir[2] * t];
    const c = mulPoint(viewProj, q);
    if (c[3] <= 1e-4) return null;
    const ndc = [c[0] / c[3], c[1] / c[3], c[2] / c[3]];
    if (Math.abs(ndc[0]!) > 1 || Math.abs(ndc[1]!) > 1 || ndc[2]! > 1) return null;
    const u = ndc[0]! * 0.5 + 0.5;
    const v = 0.5 - ndc[1]! * 0.5;
    const behind = linearDepth(proj, ndc[2]!) - linearDepth(proj, sceneDepth(u, v));
    if (behind > 0 && behind < thickness(step)) {
      const edge = Math.min(u, 1 - u, v, 1 - v) / SSR_EDGE_FADE;
      const weight = Math.max(0, Math.min(1, edge)) * (1 - i / SSR_STEPS);
      return { u, v, weight };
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
const SSR_SIDE_EDGE_FADE: f32 = ${SSR_SIDE_EDGE_FADE.toFixed(3)};

fn ssrEdge(uv: vec2<f32>) -> f32 {
  let side = select(SSR_EDGE_FADE, SSR_SIDE_EDGE_FADE, WATER_SSR_SIDES);
  return clamp(min(min(uv.x, 1.0 - uv.x) / side, min(uv.y, 1.0 - uv.y) / SSR_EDGE_FADE), 0.0, 1.0);
}
fn ssrLinearDepth(ndcDepth: f32) -> f32 {
  return frame.proj[3][2] / (ndcDepth + frame.proj[2][2]);
}
fn ssrHit(p: vec3<f32>, r: vec3<f32>) -> vec4<f32> {
  let size = vec2<f32>(textureDimensions(ssrDepth));
  var t = 0.0;
  var step = SSR_FIRST_STEP_M;
  for (var i = 0u; i < SSR_STEPS; i = i + 1u) {
    t = t + step;
    step = step * SSR_GROWTH;
    let c = frame.viewProj * vec4<f32>(p + r * t, 1.0);
    if (c.w <= 1e-4) { break; }
    let ndc = c.xyz / c.w;
    if (abs(ndc.x) > 1.0 || abs(ndc.y) > 1.0 || ndc.z > 1.0) { break; }
    let uv = vec2<f32>(ndc.x * 0.5 + 0.5, 0.5 - ndc.y * 0.5);
    let px = vec2<i32>(clamp(uv * size, vec2<f32>(0.0), size - 1.0));
    let behind = ssrLinearDepth(ndc.z) - ssrLinearDepth(textureLoad(ssrDepth, px, 0).r);
    if (behind > 0.0 && behind < SSR_THICKNESS_M) {
      let edge = ssrEdge(uv);
      let w = clamp(edge, 0.0, 1.0) * (1.0 - f32(i) / f32(SSR_STEPS));
      return vec4<f32>(textureLoad(ssrColour, px, 0).rgb, w);
    }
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
