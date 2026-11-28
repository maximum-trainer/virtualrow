/**
 * OSM building extrusion GPU plan (#566 FR1 / D1-b; #623 D3-a kept as a
 * deliberate stylisation).
 *
 * One pool per route holds every building's instance data as four f32 slots:
 *   `(x, z, height, bitcast<f32>(packedPaletteIndex))`
 *
 * The vertex shader uses `vertex_index` + `instance_index` to synthesise a
 * unit-box prism (two triangles per side × four sides + roof + floor) at
 * (`x`, 0, `z`) with the per-instance height. Keeping the vertex buffer the
 * same twelve-triangle prism for every building keeps the pass to one
 * `drawIndexed` call per route, matching the P3 pool model (#566 D2-a).
 *
 * #623 D3-a — this pass is **kept** at runtime extrusion rather than swapped
 * for a GLB kit because an OSM dataset can carry thousands of buildings per
 * route; a per-footprint GLB would need its own authored model for every
 * region, which is out of scope here. If a generic OSM building kit arrives
 * (filed as a #623 D3-b follow-up), swap this to `sceneryMeshPass` instanced
 * draws. Until then the prism is **not** a placeholder; it is the OSM
 * extrusion by design, exempt from the "no runtime triangles for scene
 * objects that have an authored kit entry" rule in CLAUDE.md.
 *
 * The fourth lane carries a packed index into a palette of base/wall/roof
 * colour trios (D3-a): three variants for each of the three mapped OSM
 * profiles (`residential`, `commercial`, `industrial`) and a `fallback`
 * grey, chosen per building by `buildingPaletteFor` (#846 FR3, FR8). A `BuildingSpec`'s coordinates are world
 * metres and are left to the caller to compute from OSM footprints or a
 * procedural generator.
 */

/// <reference types="@webgpu/types" />

import { buildingIdFor, buildingPaletteFor } from '../../scenery/buildingPalette';
import { packBuildingLook } from '../../scenery/buildingMaterials';

export const BUILDINGS_FLOATS_PER_INSTANCE = 4;

/** Build-time palette index. The WGSL side keeps the same ordering. */
export type BuildingProfile = 'residential' | 'commercial' | 'industrial' | 'fallback';

/**
 * Zero-indexed palette slot. Exported so the extrusion step can hand the
 * right lookup to a `BuildingSpec` without a string in the hot path.
 */
export const BUILDING_PROFILE_INDEX: Record<BuildingProfile, number> = {
  residential: 0,
  commercial: 1,
  industrial: 2,
  fallback: 3,
};

export interface BuildingSpec {
  /** World X of the footprint centre. */
  x: number;
  /** World Z of the footprint centre. */
  z: number;
  /** Half-width along X in metres (so the prism spans `x ± halfWidth`). */
  halfWidth: number;
  /** Half-depth along Z. */
  halfDepth: number;
  /** Height in metres from `y = 0` upward. */
  height: number;
  /** Palette index — defaults to `fallback` if omitted or out of range. */
  profile?: BuildingProfile;
  /**
   * #846 FR8 — a stable id (an OSM `@id` where the source has one) choosing
   * the building's palette variant. Absent, the footprint centre keys it.
   */
  id?: number;
}

export interface BuildingPlan {
  /** `vec4<f32>` per instance (x, z, height, bitcast(paletteIndex)). */
  instances: Float32Array;
  instanceCount: number;
  /** Pre-computed metres² of building footprint for the memory-bound AC. */
  footprintM2: number;
}

/**
 * Pack a list of specs into one tightly-interleaved instance buffer that
 * the WGSL side can read as `array<vec4<f32>>`. The fourth lane carries
 * the palette index as a `u32` bit pattern — WGSL unbitcasts on read.
 */
export const packBuildings = (specs: readonly BuildingSpec[]): BuildingPlan => {
  const n = specs.length;
  const instances = new Float32Array(n * BUILDINGS_FLOATS_PER_INSTANCE);
  const meta32 = new Uint32Array(instances.buffer);
  let footprintM2 = 0;
  for (let i = 0; i < n; i += 1) {
    const s = specs[i];
    instances[i * 4 + 0] = s.x;
    // Fourth-lane sibling of the width — pack half-width into the first
    // slot of a `vec2<f32>` keyed by `instance_index` on the GPU side via
    // the dedicated `sizesBuffer` below. Keeping the position vec4
    // position-only means the shadow pass can read the same binding.
    instances[i * 4 + 1] = s.z;
    instances[i * 4 + 2] = Math.max(0, s.height);
    // #846 FR3/FR8 — the palette slot, `profile * 3 + variant` (the shader
    // reads the window profile back as `slot / 3`), with the facade and roof
    // tile bits above it.
    const profile: BuildingProfile =
      s.profile !== undefined && s.profile in BUILDING_PROFILE_INDEX ? s.profile : 'fallback';
    const id = buildingIdFor(s);
    meta32[i * 4 + 3] = packBuildingLook(buildingPaletteFor(id, profile), id);
    footprintM2 += Math.max(0, s.halfWidth * 2) * Math.max(0, s.halfDepth * 2);
  }
  return { instances, instanceCount: n, footprintM2 };
};

/**
 * Companion sizes buffer: `vec2<f32>` per instance (halfWidth, halfDepth).
 * Kept separate from `instances` so the depth pass can share the same
 * position + size bindings without reading an extra palette index.
 */
export const packBuildingSizes = (specs: readonly BuildingSpec[]): Float32Array => {
  const out = new Float32Array(specs.length * 2);
  for (let i = 0; i < specs.length; i += 1) {
    out[i * 2 + 0] = Math.max(0.1, specs[i].halfWidth);
    out[i * 2 + 1] = Math.max(0.1, specs[i].halfDepth);
  }
  return out;
};

export interface BuildingPool {
  /** `vec4<f32>` interleaved `(x, z, height, bitcast(paletteIndex))`. */
  centresBuffer: GPUBuffer;
  /** `vec2<f32>` per instance `(halfWidth, halfDepth)`. */
  sizesBuffer: GPUBuffer;
  instanceCount: number;
  footprintM2: number;
  dispose(): void;
}

export const createBuildingPool = (
  device: GPUDevice,
  specs: readonly BuildingSpec[],
): BuildingPool => {
  const plan = packBuildings(specs);
  const sizes = packBuildingSizes(specs);
  const centresBuffer = device.createBuffer({
    label: 'buildings-centres',
    size: Math.max(16, plan.instances.byteLength),
    usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
  });
  if (plan.instances.byteLength > 0) {
    device.queue.writeBuffer(centresBuffer, 0, plan.instances as BufferSource);
  }
  const sizesBuffer = device.createBuffer({
    label: 'buildings-sizes',
    size: Math.max(16, sizes.byteLength),
    usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
  });
  if (sizes.byteLength > 0) {
    device.queue.writeBuffer(sizesBuffer, 0, sizes as BufferSource);
  }
  let disposed = false;
  return {
    centresBuffer,
    sizesBuffer,
    instanceCount: plan.instanceCount,
    footprintM2: plan.footprintM2,
    dispose() {
      if (disposed) return;
      disposed = true;
      centresBuffer.destroy();
      sizesBuffer.destroy();
    },
  };
};

/**
 * #712 FR6 — trim a flat `BuildingSpec[]` down to at most
 * `maxBuildingsPerSegment` entries per `segmentLengthMetres` segment of the
 * route. The input order is preserved for the kept entries (which keeps
 * the output deterministic) and the first N per segment win, so a layer
 * that pushed procedural facades first and real OSM footprints after
 * keeps the procedural look when the cap bites and the OSM extras
 * overflow.
 *
 * The segment index for a spec is `Math.floor(|z| / segmentLengthMetres)`:
 * buildings are placed in scene metres along -Z, so a segment is a
 * `segmentLengthMetres`-wide slab in Z. Rough, intentionally — the cap is
 * a soft budget to keep FR10 gpuMs honest on a dense `small-city`
 * segment, not a precise geographic placement.
 *
 * `maxBuildingsPerSegment <= 0` returns an empty list, matching the basic
 * tier which also has `drawBuildings: false` as its primary gate. A
 * negative segment length is clamped to 1 to keep the divide safe.
 */
export const applyMaxBuildingsPerSegment = (
  specs: readonly BuildingSpec[],
  maxBuildingsPerSegment: number,
  segmentLengthMetres: number,
): BuildingSpec[] => {
  if (maxBuildingsPerSegment <= 0) return [];
  if (!Number.isFinite(maxBuildingsPerSegment)) return [...specs];
  const bucket = Math.max(1, segmentLengthMetres);
  const perSegment = new Map<number, number>();
  const kept: BuildingSpec[] = [];
  for (const spec of specs) {
    const seg = Math.floor(Math.abs(spec.z) / bucket);
    const count = perSegment.get(seg) ?? 0;
    if (count >= maxBuildingsPerSegment) continue;
    perSegment.set(seg, count + 1);
    kept.push(spec);
  }
  return kept;
};

/**
 * #765 FR2 — keep the buildings a rower would notice: rank every spec by its
 * apparent size from the nearest course point (height x width / distance)
 * and keep the top `perKm` for each kilometre of course, counted over the
 * whole route, so a 60 m tower at 900 m beats a row of sheds at the bank.
 * Kept specs keep their input order. `perKm <= 0` keeps none.
 */
export const rankBuildingsByVisibility = (
  specs: readonly BuildingSpec[],
  course: ReadonlyArray<readonly [number, number]>,
  perKm: number,
): BuildingSpec[] => {
  if (perKm <= 0 || specs.length === 0) return [];
  let lengthM = 0;
  for (let k = 1; k < course.length; k += 1) {
    lengthM += Math.hypot(course[k][0] - course[k - 1][0], course[k][1] - course[k - 1][1]);
  }
  const budget = Math.max(1, Math.round((perKm * Math.max(lengthM, 1000)) / 1000));
  if (specs.length <= budget) return [...specs];
  const distanceTo = (x: number, z: number): number => {
    let best = Infinity;
    for (let k = 0; k < course.length; k += 1) {
      const [x0, z0] = course[k];
      const [x1, z1] = course[Math.min(k + 1, course.length - 1)];
      const dx = x1 - x0;
      const dz = z1 - z0;
      const len2 = dx * dx + dz * dz;
      const t = len2 > 0 ? Math.max(0, Math.min(1, ((x - x0) * dx + (z - z0) * dz) / len2)) : 0;
      best = Math.min(best, Math.hypot(x - x0 - t * dx, z - z0 - t * dz));
    }
    return best;
  };
  const ranked = specs.map((spec, index) => ({
    index,
    apparent: (spec.height * 2 * Math.max(spec.halfWidth, spec.halfDepth)) / Math.max(1, distanceTo(spec.x, spec.z)),
  }));
  ranked.sort((a, b) => b.apparent - a.apparent || a.index - b.index);
  const keep = new Set(ranked.slice(0, budget).map((r) => r.index));
  return specs.filter((_, index) => keep.has(index));
};

/**
 * Deterministic smoke-page helper: lay `count` buildings on both banks of
 * a canned straight-line route, alternating profiles so the palette gets
 * exercised. Mirrors the shape of `buildSmokeFoliagePools` from #555 so
 * the engine smoke pages read alike.
 */
export const buildSmokeBuildings = (opts: {
  count: number;
  spacingMetres?: number;
  lateralOffset?: number;
  heightMetres?: number;
}): BuildingSpec[] => {
  const spacing = opts.spacingMetres ?? 20;
  const lateral = opts.lateralOffset ?? 18;
  const defaultHeight = opts.heightMetres ?? 8;
  const PROFILES: BuildingProfile[] = ['residential', 'commercial', 'industrial', 'fallback'];
  const specs: BuildingSpec[] = [];
  for (let i = 0; i < opts.count; i += 1) {
    const side = (i & 1) === 0 ? -1 : 1;
    const x = side * (lateral + (i % 3) * 1.5);
    const z = -i * spacing;
    const halfWidth = 3 + (i % 4) * 0.4;
    const halfDepth = 3 + ((i * 2) % 4) * 0.3;
    const height = defaultHeight + ((i * 7) % 11) * 0.5;
    specs.push({
      x,
      z,
      halfWidth,
      halfDepth,
      height,
      profile: PROFILES[i % PROFILES.length],
    });
  }
  return specs;
};
