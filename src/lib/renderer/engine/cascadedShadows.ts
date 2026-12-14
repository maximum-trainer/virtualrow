/**
 * Cascaded Shadow Maps — three-free port of three-csm's practical-split core
 * (#559 FR2). Builds per-cascade view-projection matrices + split depths
 * from the camera's near / far and a world-space light direction.
 *
 * The three side uses `CSM` from `three/examples/jsm/csm/CSM.js`; this port
 * keeps the pieces the renderer needs: the practical-split formula (mix of
 * uniform and logarithmic), the view-space-AABB-to-light-space fit, and
 * texel-grid stabilisation so sliding the camera doesn't shimmer the
 * cascades. Everything runs on `Mat4` from `../math/mat4` — no three import
 * under `src/lib/renderer/` (ESLint rule from P2 enforces).
 */

import { mat4, mat4Identity, mat4LookAt, mat4Multiply } from '../math/mat4';
import type { Mat4 } from '../math/mat4';
import type { Vec3 } from '../math/vec3';

export interface CascadedShadowsConfig {
  /** Number of cascades (2..4). */
  cascades: number;
  /** Camera near / far clip. */
  near: number;
  far: number;
  /** Camera vertical FOV in radians (used to build the view frustum). */
  fovY: number;
  /** Aspect ratio (width/height). */
  aspect: number;
  /** World-space camera position. */
  camPos: Vec3;
  /** World-space camera forward (points into the scene). */
  camForward: Vec3;
  /** World-space camera up. */
  camUp: Vec3;
  /**
   * World-space light direction — points *from* the light *toward* the
   * scene (same convention as `cascadedShadowsCore.ts`).
   */
  lightDirection: Vec3;
  /**
   * `practical`-blend lambda (0..1). 0 = uniform splits, 1 = logarithmic
   * splits; three-csm uses `mode: 'practical'` which maps to ~0.5.
   */
  lambda?: number;
  /**
   * Resolution (texels) of one cascade tile on the atlas; used for the
   * texel-grid snap that stabilises cascades across camera motion.
   */
  tileTexels: number;
}

export interface CascadeData {
  /** Per-cascade light view-projection matrix (col-major). */
  viewProj: Mat4;
  /** Half-side of the cascade's orthographic volume in world units. */
  radius: number;
  /** #1187 FR3 — world-space centre of the slice's bounding sphere (before the texel snap). */
  centre: Vec3;
}

export interface ComputedCascades {
  /** Up to 4 cascades, filled from index 0; indices ≥ cascades are zeroed. */
  cascades: CascadeData[];
  /**
   * Split depths in view space. `splits[i]` is the far distance of
   * cascade `i`; `splits[cascades-1]` is the shadow range's far clip.
   * Monotonically increasing (asserted by `cascadedShadows.test.ts`).
   */
  splits: Float32Array;
}

const EPSILON = 1e-6;

const normalize3 = (out: Vec3, v: Vec3): Vec3 => {
  const l = Math.hypot(v[0]!, v[1]!, v[2]!) || 1;
  out[0] = v[0]! / l;
  out[1] = v[1]! / l;
  out[2] = v[2]! / l;
  return out;
};

const cross3 = (out: Vec3, a: Vec3, b: Vec3): Vec3 => {
  const ax = a[0], ay = a[1], az = a[2];
  const bx = b[0], by = b[1], bz = b[2];
  out[0] = ay! * bz! - az! * by!;
  out[1] = az! * bx! - ax! * bz!;
  out[2] = ax! * by! - ay! * bx!;
  return out;
};

/**
 * Practical split: mix uniform (`near + (far-near) * i/N`) and logarithmic
 * (`near * (far/near)^(i/N)`) at `lambda`. Returns `cascades` far distances
 * ending at `far`.
 */
export const practicalSplits = (
  near: number,
  far: number,
  cascades: number,
  lambda = 0.5,
  target?: Float32Array,
): Float32Array => {
  const out = target && target.length === cascades ? target : new Float32Array(cascades);
  for (let i = 1; i <= cascades; i++) {
    const p = i / cascades;
    const logSplit = near * Math.pow(far / near, p);
    const uniformSplit = near + (far - near) * p;
    out[i - 1] = lambda * logSplit + (1 - lambda) * uniformSplit;
  }
  return out;
};

/**
 * Build an orthographic matrix (left/right/bottom/top/near/far). Column
 * major — matches `mat4Perspective`'s convention so WGSL reads it unchanged.
 *
 * Depth maps to WebGPU's clip range [0, 1] (near -> 0, far -> 1), not GL's
 * [-1, 1]. With the GL form WebGPU clips everything in the near half of the
 * light volume out of the shadow map, and `sampleShadow`'s matching GL remap
 * made every caster left in the far half shadow itself.
 */
const mat4Ortho = (
  out: Mat4,
  left: number,
  right: number,
  bottom: number,
  top: number,
  near: number,
  far: number,
): Mat4 => {
  const dx = right - left || EPSILON;
  const dy = top - bottom || EPSILON;
  const dz = far - near || EPSILON;
  out.fill(0);
  out[0] = 2 / dx;
  out[5] = 2 / dy;
  out[10] = -1 / dz;
  out[12] = -(right + left) / dx;
  out[13] = -(top + bottom) / dy;
  out[14] = -near / dz;
  out[15] = 1;
  return out;
};

const emptyCascade = (): CascadeData => ({
  viewProj: mat4Identity(mat4()),
  radius: 0,
  centre: new Float32Array(3) as Vec3,
});

/** #736 — scratch shared by every `computeCascades` call; nothing outlives one. */
const scratch = {
  lightDir: new Float32Array(3) as Vec3,
  tmpUp: new Float32Array(3) as Vec3,
  lightRight: new Float32Array(3) as Vec3,
  lightUp: new Float32Array(3) as Vec3,
  camForward: new Float32Array(3) as Vec3,
  camRight: new Float32Array(3) as Vec3,
  camUp: new Float32Array(3) as Vec3,
  eye: new Float32Array(3) as Vec3,
  centre: new Float32Array(3) as Vec3,
  corners: Array.from({ length: 8 }, () => new Float32Array(3) as Vec3),
  lightView: mat4(),
  lightProj: mat4(),
};

/** World-space frustum corner at camera-space (fx, fy, fz), using the scratch basis. */
const setCorner = (c: Vec3, camPos: Vec3, fx: number, fy: number, fz: number): void => {
  const { camRight, camUp, camForward } = scratch;
  c[0] = camPos[0]! + camRight[0]! * fx + camUp[0]! * fy + camForward[0]! * fz;
  c[1] = camPos[1]! + camRight[1]! * fx + camUp[1]! * fy + camForward[1]! * fz;
  c[2] = camPos[2]! + camRight[2]! * fx + camUp[2]! * fy + camForward[2]! * fz;
};

/**
 * The light's orthographic view-projection around a sphere: looking along
 * `lightDir` (unit) from `radius + 10` up-light of `centre`, texel-snapped to a
 * `tileTexels` grid so adjacent frames align. The volume runs 50 m past the
 * sphere so a caster or receiver just outside it still lands in the map.
 */
const fitLightOrtho = (
  out: Mat4,
  centre: Vec3,
  radius: number,
  lightDir: Vec3,
  lightUp: Vec3,
  tileTexels: number,
): Mat4 => {
  const cxw = centre[0], cyw = centre[1], czw = centre[2];
  const texelsPerUnit = tileTexels / (2 * radius);
  scratch.eye[0] = cxw! - lightDir[0]! * (radius + 10);
  scratch.eye[1] = cyw! - lightDir[1]! * (radius + 10);
  scratch.eye[2] = czw! - lightDir[2]! * (radius + 10);
  scratch.centre[0] = cxw!;
  scratch.centre[1] = cyw!;
  scratch.centre[2] = czw!;
  const lightView = mat4Identity(scratch.lightView);
  mat4LookAt(lightView, scratch.eye, scratch.centre, lightUp);
  // Snap origin to texel grid in light view space.
  const originLightX = lightView[0]! * cxw! + lightView[4]! * cyw! + lightView[8]! * czw! + lightView[12]!;
  const originLightY = lightView[1]! * cxw! + lightView[5]! * cyw! + lightView[9]! * czw! + lightView[13]!;
  const snappedX = Math.round(originLightX * texelsPerUnit) / texelsPerUnit;
  const snappedY = Math.round(originLightY * texelsPerUnit) / texelsPerUnit;
  lightView[12]! += snappedX - originLightX;
  lightView[13]! += snappedY - originLightY;

  const lightProj = mat4Identity(scratch.lightProj);
  // The eye sits `radius + 10` up-light of the centre, so the sphere spans
  // view depths 10 .. 2*radius + 10.
  mat4Ortho(lightProj, -radius, radius, -radius, radius, 0, 2 * radius + 60);
  return mat4Multiply(mat4Identity(out), lightProj, lightView);
};

/** The light basis for `lightDirection`, in the shared scratch. */
const lightBasis = (lightDirection: ArrayLike<number>): void => {
  const { lightDir, tmpUp, lightRight, lightUp } = scratch;
  lightDir[0] = lightDirection[0] ?? 0;
  lightDir[1] = lightDirection[1] ?? 0;
  lightDir[2] = lightDirection[2] ?? 0;
  normalize3(lightDir, lightDir);
  tmpUp[0] = 0;
  tmpUp[1] = Math.abs(lightDir[1]) > 0.95 ? 0 : 1;
  tmpUp[2] = Math.abs(lightDir[1]) > 0.95 ? 1 : 0;
  cross3(lightRight, lightDir, tmpUp);
  normalize3(lightRight, lightRight);
  cross3(lightUp, lightRight, lightDir);
  normalize3(lightUp, lightUp);
};

/**
 * #1187 FR3 — the static shadow cache. Static casters (bank, kit scenery) are
 * drawn into a cascade once, with the cascade widened by this fraction of its
 * radius, and reused while the slice the camera needs still fits inside: a
 * boat held still never redraws them, a moving one only when it nears the
 * cached edge. The price is this much softer shadow per cascade.
 */
export const STATIC_CACHE_MARGIN = 0.15;

/** One cascade's cached static draw: the sphere and light it was drawn for. */
export interface StaticCascadeCache {
  valid: boolean;
  readonly centre: Vec3;
  radius: number;
  readonly lightDir: Vec3;
  /** The static casters' version when drawn (`SceneryMeshPass.staticCasterVersion`). */
  version: number;
  readonly viewProj: Mat4;
}

export const createStaticCascadeCache = (): StaticCascadeCache => ({
  valid: false,
  centre: new Float32Array(3) as Vec3,
  radius: 0,
  lightDir: new Float32Array(3) as Vec3,
  version: -1,
  viewProj: mat4Identity(mat4()),
});

/** Cosine of the sun moving under ~0.25° — conditions changes, not float noise. */
const SAME_LIGHT_COS = 0.99999;

/**
 * Whether `cache` still covers the slice `need` (a computed cascade) under
 * `lightDirection` with the static casters at `version`, and is no more than
 * twice the margin wider than it.
 */
export const staticCacheHolds = (
  cache: StaticCascadeCache,
  need: Pick<CascadeData, 'centre' | 'radius'>,
  lightDirection: ArrayLike<number>,
  version: number,
): boolean => {
  if (!cache.valid || cache.version !== version) return false;
  const lx = lightDirection[0] ?? 0, ly = lightDirection[1] ?? 0, lz = lightDirection[2] ?? 0;
  const ll = Math.hypot(lx, ly, lz) || 1;
  const cos = (lx * cache.lightDir[0]! + ly * cache.lightDir[1]! + lz * cache.lightDir[2]!) / ll;
  if (cos < SAME_LIGHT_COS) return false;
  // A slice that has shrunk well inside the cache (a first frame fitted on a
  // wider view) refits, or every texel stays that much coarser for good.
  if (cache.radius > need.radius * (1 + 2 * STATIC_CACHE_MARGIN)) return false;
  const d = Math.hypot(need.centre[0]! - cache.centre[0]!, need.centre[1]! - cache.centre[1]!, need.centre[2]! - cache.centre[2]!);
  return d + need.radius <= cache.radius;
};

/** Padding, in metres, for texel snapping of the cached cascade's light box. */
const COVER_PAD_M = 2;

/**
 * #1149 — whether a static caster change inside world box `box`
 * (`[minX, minY, minZ, maxX, maxY, maxZ]`) can draw into `cache`. The cached
 * cascade draws only what falls inside its light-space square (centre ±
 * radius across the light), so a box whose projection across the light
 * misses that square cannot change it, however near or far along the light.
 * An invalid cache is redrawn anyway, so it "covers" everything.
 */
export const staticCacheCovers = (cache: StaticCascadeCache, box: ArrayLike<number>): boolean => {
  if (!cache.valid) return true;
  lightBasis(cache.lightDir);
  const { lightRight, lightUp } = scratch;
  const r = cache.radius + COVER_PAD_M;
  let minR = Infinity, maxR = -Infinity, minU = Infinity, maxU = -Infinity;
  for (let corner = 0; corner < 8; corner += 1) {
    const x = (corner & 1 ? box[3] : box[0]) ?? 0;
    const y = (corner & 2 ? box[4] : box[1]) ?? 0;
    const z = (corner & 4 ? box[5] : box[2]) ?? 0;
    const dx = x - cache.centre[0]!, dy = y - cache.centre[1]!, dz = z - cache.centre[2]!;
    const pr = dx * lightRight[0]! + dy * lightRight[1]! + dz * lightRight[2]!;
    const pu = dx * lightUp[0]! + dy * lightUp[1]! + dz * lightUp[2]!;
    if (pr < minR) minR = pr;
    if (pr > maxR) maxR = pr;
    if (pu < minU) minU = pu;
    if (pu > maxU) maxU = pu;
  }
  return maxR >= -r && minR <= r && maxU >= -r && minU <= r;
};

/** Re-centre `cache` on `need`, widened by {@link STATIC_CACHE_MARGIN}, and fit its matrix. */
export const refitStaticCascadeCache = (
  cache: StaticCascadeCache,
  need: Pick<CascadeData, 'centre' | 'radius'>,
  lightDirection: ArrayLike<number>,
  version: number,
  tileTexels: number,
): StaticCascadeCache => {
  lightBasis(lightDirection);
  cache.centre[0] = need.centre[0]!;
  cache.centre[1] = need.centre[1]!;
  cache.centre[2] = need.centre[2]!;
  cache.radius = Math.ceil(need.radius * (1 + STATIC_CACHE_MARGIN) * 16) / 16;
  cache.lightDir[0] = scratch.lightDir[0]!;
  cache.lightDir[1] = scratch.lightDir[1]!;
  cache.lightDir[2] = scratch.lightDir[2]!;
  cache.version = version;
  cache.valid = true;
  fitLightOrtho(cache.viewProj, cache.centre, cache.radius, scratch.lightDir, scratch.lightUp, tileTexels);
  return cache;
};

/** A result `computeCascades` can fill in place, frame after frame (#736). */
export const createComputedCascades = (): ComputedCascades => ({
  cascades: Array.from({ length: 4 }, emptyCascade),
  splits: new Float32Array(0),
});

/**
 * Compute `cascades` light view-projection matrices + their split far
 * depths. Each cascade fits an orthographic volume around the view
 * frustum's slice from `splits[i-1]` to `splits[i]` and texel-snaps the
 * origin for stability.
 *
 * Pass `target` (from `createComputedCascades`) to fill it in place instead
 * of allocating a new result; the per-frame shadow path does (#736).
 */
export const computeCascades = (
  config: CascadedShadowsConfig,
  target?: ComputedCascades,
): ComputedCascades => {
  const cascades = Math.max(1, Math.min(4, Math.floor(config.cascades)));
  const splits = practicalSplits(
    config.near,
    config.far,
    cascades,
    config.lambda ?? 0.5,
    target?.splits,
  );

  // Light basis — look *along* `lightDirection` from a point above the
  // camera. Build a stable right/up pair avoiding colinearity with
  // (0, 1, 0).
  const { lightDir, tmpUp, lightRight, lightUp, camForward, camRight, camUp, corners } = scratch;
  lightDir[0] = config.lightDirection[0]!;
  lightDir[1] = config.lightDirection[1]!;
  lightDir[2] = config.lightDirection[2]!;
  normalize3(lightDir, lightDir);

  if (Math.abs(lightDir[1]!) > 0.95) {
    tmpUp[0] = 0;
    tmpUp[1] = 0;
    tmpUp[2] = 1;
  } else {
    tmpUp[0] = 0;
    tmpUp[1] = 1;
    tmpUp[2] = 0;
  }
  cross3(lightRight, lightDir, tmpUp);
  normalize3(lightRight, lightRight);
  cross3(lightUp, lightRight, lightDir);
  normalize3(lightUp, lightUp);

  // Camera basis.
  normalize3(camForward, config.camForward);
  cross3(camRight, camForward, config.camUp);
  normalize3(camRight, camRight);
  cross3(camUp, camRight, camForward);
  normalize3(camUp, camUp);

  const halfFovTan = Math.tan(config.fovY / 2);
  const camPos = config.camPos;

  const out: CascadeData[] = target?.cascades ?? [];
  let prevSplit = config.near;

  for (let i = 0; i < 4; i++) {
    const dst = out[i] ?? (out[i] = emptyCascade());
    if (i >= cascades) {
      mat4Identity(dst.viewProj);
      dst.radius = 0;
      continue;
    }
    const splitNear = prevSplit;
    const splitFar = splits[i];
    prevSplit = splitFar!;

    // Frustum corners in world space for this slice.
    const yn = halfFovTan * splitNear;
    const xn = yn * config.aspect;
    const yf = halfFovTan * splitFar!;
    const xf = yf * config.aspect;
    // 8 corners: near TL/TR/BR/BL, far TL/TR/BR/BL.
    setCorner(corners[0]!, camPos, -xn, yn, splitNear);
    setCorner(corners[1]!, camPos, xn, yn, splitNear);
    setCorner(corners[2]!, camPos, xn, -yn, splitNear);
    setCorner(corners[3]!, camPos, -xn, -yn, splitNear);
    setCorner(corners[4]!, camPos, -xf, yf, splitFar!);
    setCorner(corners[5]!, camPos, xf, yf, splitFar!);
    setCorner(corners[6]!, camPos, xf, -yf, splitFar!);
    setCorner(corners[7]!, camPos, -xf, -yf, splitFar!);

    // Centroid for a stable light-view origin.
    let cxw = 0, cyw = 0, czw = 0;
    for (const c of corners) {
      cxw += c[0]!;
      cyw += c[1]!;
      czw += c[2]!;
    }
    cxw /= 8;
    cyw /= 8;
    czw /= 8;

    // Bounding sphere radius (keeps the cascade stable under camera rotation).
    let radius = 0;
    for (const c of corners) {
      const dx = c[0]! - cxw;
      const dy = c[1]! - cyw;
      const dz = c[2]! - czw;
      const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
      if (d > radius) radius = d;
    }
    radius = Math.ceil(radius * 16) / 16;
    dst.centre[0] = cxw;
    dst.centre[1] = cyw;
    dst.centre[2] = czw;
    fitLightOrtho(dst.viewProj, dst.centre, radius, lightDir, lightUp, config.tileTexels);
    dst.radius = radius;
  }
  out.length = 4;

  if (target) {
    target.splits = splits;
    return target;
  }
  return { cascades: out, splits };
};

/**
 * #727 FR2 — how often cascade `index` of `count` is redrawn, in frames.
 * The nearest cascade holds the boat and what the rower looks at, so it
 * redraws every frame. Further out a boat moves well under a texel in a few
 * frames, so with the tier's `farCascadeCadence` on (below extra-high) the farthest redraws every 4th frame and the
 * ones between every 2nd: [1, 2] with two cascades (basic, low), [1, 2, 4]
 * with three (medium, high), [1, 1, 2, 4] with four. The lit passes keep
 * sampling a held cascade with the matrix it was drawn with, so a held tile
 * is never misread, only up to three frames old.
 */
export const cascadeRefreshInterval = (index: number, count: number, cadence: boolean): number => {
  if (!cadence || index === 0) return 1;
  if (index === count - 1) return count >= 3 ? 4 : 2;
  return count >= 4 && index === 1 ? 1 : 2;
};

/**
 * Whether cascade `index` is redrawn on `frame`. Offset by the index, so the
 * 2nd-frame and 4th-frame cascades never land on the same frame.
 */
export const cascadeDue = (index: number, count: number, frame: number, cadence: boolean): boolean =>
  (frame + index) % cascadeRefreshInterval(index, count, cadence) === 0;
