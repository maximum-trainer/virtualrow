/// <reference types="@webgpu/types" />

/**
 * Instanced static-mesh scenery pass. Owns a registry of GLB-loaded meshes
 * and draws each one as `instances[i]` × its baked local-space vertices.
 * One pipeline, one bind group layout; each registered mesh gets its own
 * per-mesh bind group (base colour uniform + instance storage buffer) and
 * its own vertex + index buffers. Follows the `boat.ts` static-mesh pattern.
 */

import type { FrameContext, Pass } from '../engine/frameGraph';
import type { GraphicsFeatureFlags } from '../../scene/graphicsFeatures';
import type { Mat4 } from '../math/mat4';
import sceneryMeshWgsl from './sceneryMesh.wgsl?raw';
import { KIT_MATERIAL_WGSL } from '../../scenery/buildingMaterials';
import { REGIONAL_MULTIPLIER_WGSL } from '../../scenery/regionalBuildings';
import { KIT_WEATHERING_WGSL } from '../../scenery/kitWeathering';
import { ROCK_SURFACE_WGSL } from '../../scenery/rockSurface';
import { SEASONAL_GROUND_WGSL, VEGETATION_WGSL } from '../../scenery/vegetationPalette';
import { BLADE_PATTERN_WGSL } from '../../domain/bladePattern';
import type { ShadowResources } from './bank';
import {
  AERIAL_FOG_WGSL,
  HORIZON_HAZE_WGSL,
  KIT_GRASS_WGSL,
  lightingBindingWgsl,
  SAMPLE_SHADOW_WGSL,
  SHADOW_UNIFORMS_WGSL,
  SKY_COLOUR_WGSL,
} from '../engine/shaderSnippets';
import { defaultLightingUniformBuffer } from '../engine/uniforms';
import { spanInside } from '../plan/boatLod';
import { buildCellLayout, frustumPlanes, maxScale, meshRadius, visibleRuns, type CellLayout } from '../plan/instanceCells';
import { ALWAYS_REVEALED, packRevealUniform, SCENERY_REVEAL_UNIFORM_BYTES } from './sceneryReveal';
import { SCENERY_SWAY_WGSL, SWAY_KIND_CODE, swayKindFor, type SwayKind } from '../plan/sceneryWind';
import { WATER_STATE_PARAMS } from '../../domain/waterState';
import { createCasterHistory, unionBox } from '../plan/casterHistory';
import { cardAlphaToCoverage, createSceneryMeshPipelines } from './sceneryMeshPipelines';

export { cardsDepthPrepass } from './sceneryMeshPipelines';
import { sceneMultisample } from '../engine/msaa';

/**
 * #1146 FR1 — bytes of a mesh's uniform at group 1 binding 2: the #726
 * reveal vec4 then the motion vec4 (`MeshParams` in the WGSL).
 */
export const SCENERY_MESH_PARAMS_BYTES = SCENERY_REVEAL_UNIFORM_BYTES + 16;

/**
 * Pack a mesh's {reveal, motion} uniform. `motion.x` is the sway kind's code;
 * `motion.y..z` (#1184 FR1) the metres over which a far rung dithers IN,
 * complementary to its near rung dithering out (0, 0 for none); `motion.w` 1
 * for a mesh that moves every frame, which is never the ground's grass.
 */
export const packMeshParams = (
  revealAt: number,
  drawDistance: number,
  sway: SwayKind,
  fadeIn: readonly [number, number] = [0, 0],
  moves = false,
): Float32Array<ArrayBuffer> => {
  const out = new Float32Array(new ArrayBuffer(SCENERY_MESH_PARAMS_BYTES));
  packRevealUniform(revealAt, out.subarray(0, 4), drawDistance);
  out[4] = SWAY_KIND_CODE[sway];
  out[5] = fadeIn[0];
  out[6] = fadeIn[1];
  out[7] = moves ? 1 : 0;
  return out;
};


/**
 * One instance record: a mat4 model, a tint vec4, an effect vec4
 * (#728 VP-10, #713 D3a) and a paint vec4 (#1142 FR3: blade pattern code
 * and two packed sRGB colours), 28 floats = 112 B. Mirrors
 * `SceneryInstance` in `sceneryMesh.wgsl` and `sceneryMeshDepth.wgsl`.
 */
export { isKitWindowColour } from '../engine/sceneryMeshBuffers';

export const SCENERY_INSTANCE_BYTES = 112;
const FLOATS_PER_INSTANCE = SCENERY_INSTANCE_BYTES / 4;

/**
 * How one instance of a mesh is drawn, beyond its transform (#728 FR2,
 * #713 D3a). Every field defaults to "as authored": no tint, opaque, no
 * rim, sun-shaded.
 */
export interface SceneryInstanceStyle {
  readonly model: Mat4;
  /** rgb, and how far (0..1) the authored colour moves towards it. */
  readonly tint?: readonly [number, number, number, number];
  /** Below 1 the instance is drawn in the translucent pass, after every opaque one. */
  readonly alpha?: number;
  /** Strength of a fresnel rim highlight. */
  readonly rim?: number;
  /** 0 sun-shaded, 1 flat: the tint holds its brightness in any light. */
  readonly flat?: number;
  /** Share (0..1) of the distance haze it takes; 1, the default, is all of it. */
  readonly haze?: number;
  /**
   * #1142 FR3 — a scull's blade paint: [pattern code (0 none), base sRGB
   * packed, accent sRGB packed, 0]. Read only by blade vertices (uv.z 4).
   */
  readonly paint?: readonly [number, number, number, number] | undefined;
}

export type SceneryInstance = Mat4 | SceneryInstanceStyle;

const isStyled = (i: SceneryInstance): i is SceneryInstanceStyle => !ArrayBuffer.isView(i);

export interface SceneryMeshInput {
  /** Stable id so the registry can be queried + instance buffers updated by id. */
  id: string;
  positions: Float32Array; // interleaved vec3
  normals: Float32Array;   // interleaved vec3
  indices: Uint16Array | Uint32Array;
  /** Fallback colour used for every vertex when `colors` is omitted. */
  baseColor: [number, number, number, number];
  /**
   * Per-vertex colour (vec4 each, matching `positions`). glTF splits a model
   * into one primitive per material, so this carries each primitive's own
   * `baseColor` baked per vertex — otherwise the whole mesh would render in a
   * single colour. Omit it for a genuinely single-colour mesh (e.g. one boat
   * primitive); the pass then fills every vertex with `baseColor`.
   */
  colors?: Float32Array;
  /**
   * #846 FR5 — vec3 per vertex: TEXCOORD_0 and 1 where the vertex samples the
   * mesh's albedo texture (`setAlbedo`), 0 where it keeps its flat colour.
   * Omit for a flat-colour mesh.
   */
  uvs?: Float32Array;
  /**
   * #1040 FR1 — baked ambient occlusion, one scalar in [0, 1] per vertex.
   * Omit for a mesh whose source GLB is not yet AO-baked; the pass fills
   * every vertex with 1.0 (no occlusion) so lighting is unchanged.
   */
  ao?: Float32Array;
  /** #846 FR5 — the mesh samples an albedo texture: it keeps LOD0 (and the texture) at range. */
  textured?: boolean;
  /** Upper bound on the per-mesh instance count, so the buffer is allocated once. */
  maxInstances: number;
  /**
   * #688 — whether this mesh should drop into the shadow-depth cascade.
   * Defaults to `true`. Set `false` for small, shadow-neutral props
   * (buoys, flagpoles, distance markers, bank railings) so their
   * geometry doesn't inflate the shadow-pass triangle count every
   * cascade for a shadow nobody can see anyway. The lit colour pass
   * draws them exactly the same regardless.
   */
  castsShadow?: boolean;
  /**
   * #1187 FR3 — a mesh whose instances move every frame (the scull, the
   * ghost, the fleet). The shadow stage draws it into the atlas every frame;
   * every other caster is static and drawn once into the static shadow cache.
   */
  dynamic?: boolean;
  /**
   * `boat-lod` — test each instance of a moving mesh against the view and each
   * cascade, and draw only the span that reaches in. For a model whose
   * instances lie far apart along the course.
   */
  cullInstances?: boolean;
  /** `boat-lod` — a model that only casts: in every cascade, never in the picture. */
  shadowOnly?: boolean;
  /**
   * #726 FR3 — frame time (seconds, `frame.time`) the model became
   * available. Its instances fade in over `SCENERY_REVEAL_SECONDS` from
   * then. Omit it for a mesh that should draw fully from its first frame
   * (the boat, the crew, models placed before the ride starts).
   */
  revealAt?: number;
  /**
   * #736 — draw this mesh's instances from slot `index` of a shared buffer
   * reserved with `reserveInstanceGroup`, so a model made of many primitives
   * (the scull) uploads all its matrices in one write per frame.
   */
  instanceGroup?: { name: string; index: number };
  /**
   * #727 FR1 — bin the instances into ground cells this many metres across
   * and draw only the cells in view (and, for shadows, inside each
   * cascade). For static route scenery; the scull, re-posed every frame,
   * leaves it off.
   */
  cullCellMetres?: number;
  /**
   * #725 FR7 — metres from the camera beyond which this mesh is not drawn
   * (cells further away are skipped, and the shader fades it out before).
   * 0 or absent draws it at any distance.
   */
  drawDistanceMetres?: number;
  /**
   * `governor-detail` — small ground detail (`DETAIL_DRAW_METRES`): the
   * governor may draw it to a share of `drawDistanceMetres`
   * (`setDetailDistanceScale`), its far rung taking over from there.
   */
  detail?: boolean;
  /**
   * #1358 — how far from each instance's pivot (before scale) the LOD splits
   * measure; omitted, the model's bounding radius. A long bridge passes 0 so
   * its 120 m handover is 120 m from its centre, not from its far-reaching box.
   */
  lodReachMetres?: number;
  /** #725 FR7 — metres from the camera beyond which it casts no shadow; 0 or absent for no limit. */
  shadowDistanceMetres?: number;
  /**
   * #1146 FR1 — how the mesh moves in the wind. Omitted, the kit id picks
   * it (`swayKindFor`): reeds and grass sway whole, flags flutter, and
   * every other mesh sways only the vertices the decoder flagged as leaves.
   */
  sway?: SwayKind;
  /**
   * `lod-by-size` — where this model's LOD1 takes over, metres; omitted,
   * {@link SCENERY_LOD1_METRES}. A small model reads as far at less.
   */
  lod1Metres?: number;
  /**
   * #727 FR4 — the model's LOD1, drawn (and cast) for the cells further
   * than {@link SCENERY_LOD1_METRES} from the eye. Same instances, lighter
   * geometry. Only used with `cullCellMetres`, once `setView` has an eye.
   */
  lod1?: {
    positions: Float32Array;
    normals: Float32Array;
    indices: Uint16Array | Uint32Array;
    colors?: Float32Array;
    /** #847 FR3 — the LOD1's leaf codes, as `uvs`. */
    uvs?: Float32Array;
    /** #1040 FR1 — per-vertex AO; optional. */
    ao?: Float32Array;
  };
  /**
   * #973 FR1/FR5 — the model's HQ near-rung, drawn for cells inside
   * {@link SCENERY_LOD0_HQ_METRES} on `extra-high` (#1015). rideScene
   * omits it for lower tiers so it is never decoded there. Only used
   * with `cullCellMetres` and alongside `lod1` (the three-rung ladder).
   */
  lod0_hq?: {
    positions: Float32Array;
    normals: Float32Array;
    indices: Uint16Array | Uint32Array;
    colors?: Float32Array;
    uvs?: Float32Array;
    /** #1040 FR1 — per-vertex AO; optional. */
    ao?: Float32Array;
  };
  /**
   * Whether the HQ rung also casts shadows inside 40 m. Defaults to true
   * (#973 FR5). False casts those cells from LOD0, so a tier can draw HQ
   * without paying for it a second time in every shadow cascade.
   */
  hqCastsShadow?: boolean;
  /**
   * #1184 FR1 — a kit tree's far rung (`<id>.far.glb`), drawn for the cells
   * between `far.startMetres` and `far.drawMetres` from the eye: it dithers
   * in where the mesh dithers out and out at its own limit. Casts no shadow.
   * Only used with `cullCellMetres`.
   */
  far?: {
    positions: Float32Array;
    normals: Float32Array;
    indices: Uint16Array | Uint32Array;
    colors?: Float32Array;
    uvs?: Float32Array;
    startMetres: number;
    drawMetres: number;
  };
}

/** #727 FR4 — horizontal metres from the eye beyond which a cell draws LOD1. */
export const SCENERY_LOD1_METRES = 120;

/** #973 FR1 — horizontal metres from the eye inside which a cell draws HQ. */
export const SCENERY_LOD0_HQ_METRES = 40;

/**
 * #1040 FR1 — default AO strength, multiplied into the shading term as
 * `shade *= mix(1.0, ao, AO_STRENGTH)`. 0 disables the effect (the
 * pre-#1040 look); 1 applies the baked AO at full strength. The 0.75
 * default lands dark cavities noticeably darker without crushing
 * mid-tones once the kit rungs are re-baked with `--bake-ao`.
 */
export const AO_STRENGTH_DEFAULT = 0.75;

/** `foliage-cards` — whether a (u, v, code) buffer holds a leaf card (code 6 or 7). */
const hasLeafCards = (uvs: Float32Array): boolean => {
  for (let i = 2; i < uvs.length; i += 3) if (uvs[i]! > 5.5) return true;
  return false;
};

/** One level of detail's vertex and index buffers. */
interface MeshGeometry {
  positionBuffer: GPUBuffer;
  normalBuffer: GPUBuffer;
  colorBuffer: GPUBuffer;
  /** #846 FR5 — per-vertex (u, v, textured); null draws from the shared zero buffer. */
  uvBuffer: GPUBuffer | null;
  /** #1040 FR1 — per-vertex scalar AO; null draws from the shared 1.0-fill default. */
  aoBuffer: GPUBuffer | null;
  /** `foliage-cards` — some vertex is a leaf card (uv.z 6, 7). */
  hasCards: boolean;
  vertexCount: number;
  colorByteLength: number;
  indexBuffer: GPUBuffer;
  indexFormat: 'uint16' | 'uint32';
  indexCount: number;
  /** GPU bytes held. */
  bytes: number;
}

/** #1184 FR1 — a registered far rung. */
interface FarRung {
  geometry: MeshGeometry;
  revealBuffer: GPUBuffer;
  bindGroup: GPUBindGroup;
  startMetres: number;
  drawMetres: number;
  runs: Uint32Array;
  /** `governor-detail` — the authored start, and the params last written (fade-in in [5..6]). */
  baseStartMetres: number;
  params: Float32Array<ArrayBuffer>;
}

/** #727 — per-mesh culling state: the cell layout and a scratch run list. */
interface MeshCull {
  cellMetres: number;
  /** #725 FR7 — horizontal draw limit from the eye, 0 for none. */
  drawDistance: number;
  /** #725 FR7 — horizontal shadow-casting limit from the eye, 0 for none. */
  shadowDistance: number;
  /** The model's reach from its pivot, before instance scale. */
  radius: number;
  /** #1358 — the reach LOD splits measure from, before scale; null for `radius`. */
  lodReach: number | null;
  layout: CellLayout | null;
  runs: Uint32Array;
  /** #727 FR4 — scratch runs for the LOD1 side of a split. */
  farRuns: Uint32Array;
}

/** #736 — one GPU buffer shared by several meshes, uploaded in one write. */
interface InstanceGroup {
  buffer: GPUBuffer;
  staging: Float32Array;
  /** Bytes between one mesh's slot and the next (storage-offset aligned). */
  strideBytes: number;
  slots: number;
  maxInstances: number;
  dirty: boolean;
  /** #1149 — the byte span `setInstances` touched since the last flush. */
  dirtyStart: number;
  dirtyEnd: number;
}

interface RegisteredMesh {
  id: string;
  /** `lod-by-size` — where its LOD1 takes over, metres. */
  lod1Metres: number;
  /** #1149 — the LOD0's bounding radius about its origin, for caster boxes. */
  casterRadius: number;
  /** #1149 — world box of the current instances, padded by radius × scale; null with none. */
  casterBox: Float32Array | null;
  positionBuffer: GPUBuffer;
  normalBuffer: GPUBuffer;
  colorBuffer: GPUBuffer;
  uvBuffer: GPUBuffer | null;
  /** #1040 FR1 — the LOD0's AO buffer, or null when the mesh inherits the shared default. */
  aoBuffer: GPUBuffer | null;
  /** `foliage-cards` — the LOD0 has leaf cards (its rungs carry their own flag). */
  hasCards: boolean;
  vertexCount: number;
  /** #846 FR5 — the albedo texture bound, or null for the shared white one. */
  albedo: GPUTexture | null;
  /** The bind-group entries other than the albedo, kept to rebuild on `setAlbedo`. */
  meshEntries: GPUBindGroupEntry[];
  colorByteLength: number;
  indexBuffer: GPUBuffer;
  indexFormat: 'uint16' | 'uint32';
  indexCount: number;
  instanceBuffer: GPUBuffer;
  /** #736 — byte range of `instanceBuffer` this mesh reads; the whole buffer unless grouped. */
  instanceOffset: number;
  instanceSize: number;
  /** #736 — set when the instances live in a shared group buffer. */
  group: InstanceGroup | null;
  /** #726 FR3 — {revealTime, fadeSeconds, visibility, pad}. */
  revealBuffer: GPUBuffer;
  maxInstances: number;
  instanceCount: number;
  /** #728 — per instance, whether it draws in the translucent pass. */
  translucent: Uint8Array;
  /** #726 FR4 — CPU staging for the instance buffer: one write per `setInstances`. */
  staging: Float32Array;
  translucentCount: number;
  bindGroup: GPUBindGroup;
  translucentBindGroup: GPUBindGroup;
  /** #688 — included in the shadow-depth iteration; defaults to true. */
  castsShadow: boolean;
  /** #1187 FR3 — moves every frame; never in the static shadow cache. */
  dynamic: boolean;
  cullInstances: boolean;
  shadowOnly: boolean;
  /** #727 — null for a mesh drawn whole every frame. */
  cull: MeshCull | null;
  /** #727 FR4 — the LOD1 geometry, or null. */
  lod1: MeshGeometry | null;
  /** #973 FR5 — the HQ near-rung geometry, or null (only `high` / `extra-high`). */
  lod0_hq: MeshGeometry | null;
  /** False casts the HQ cells' shadows from LOD0. */
  hqCastsShadow: boolean;
  /** #973 — pre-sized runs buffer for the HQ near slice (0..40 m). */
  hqRuns: Uint32Array;
  /** #1184 FR1 — the far tree rung, its own params/bind group and runs, or null. */
  far: FarRung | null;
  /** `governor-detail` — ground detail's authored distance and the params last written; null for other meshes. */
  detail: { baseDrawMetres: number; params: Float32Array<ArrayBuffer> } | null;
  /** #727 FR5 — GPU bytes this mesh holds (not counting a shared group buffer). */
  bytes: number;
}

/**
 * Snapshot of a registered mesh's GPU buffers + instance state, as the
 * shadow stage needs it to render depth-only (#591-fu P1c). Keeping this
 * read-only so the shadow stage can borrow buffers without reaching into
 * the lit pass's internals.
 */
export interface SceneryMeshSnapshot {
  readonly id: string;
  readonly positionBuffer: GPUBuffer;
  /** #1600 — the lit vertex streams, for the horizon panorama's bake. */
  readonly normalBuffer: GPUBuffer;
  readonly colorBuffer: GPUBuffer;
  readonly indexBuffer: GPUBuffer;
  readonly indexFormat: 'uint16' | 'uint32';
  readonly indexCount: number;
  readonly instanceBuffer: GPUBuffer;
  /** #736 — byte range of `instanceBuffer` holding this mesh's instances. */
  readonly instanceOffset: number;
  readonly instanceSize: number;
  readonly instanceCount: number;
  /** #688 — whether this mesh opts into the shadow-depth cascade. */
  readonly castsShadow: boolean;
  /** #846 FR5 — this rung's (u, v, code) buffer; null when it has none. */
  readonly uvBuffer: GPUBuffer | null;
  /**
   * `foliage-cards` — the albedo to cut leaf cards out of the shadow map
   * with; null for a mesh without cards, or before its atlas has loaded.
   */
  readonly cutoutTexture: GPUTexture | null;
}

/** #737 VP-19 FR2 — what the lit mesh pass drew this frame. */
export interface SceneryMeshFrameStats {
  draws: number;
  instances: number;
  triangles: number;
  /** #727 FR5 — meshes registered (resident) this frame, and the GPU bytes they hold. */
  residentMeshes: number;
  residentBytes: number;
  /** #1184 FR1/FR6 — far-rung tree instances drawn this frame. */
  farInstances: number;
}

/** #1187 FR3 — which shadow casters to visit: all, the static ones (cached), or the dynamic ones (every frame). */
export type ShadowCasterKind = 'all' | 'static' | 'dynamic';

export interface SceneryMeshPass extends Pass {
  /** #737 FR2 — this frame's counts, reset at the start of every `encode`. */
  readonly stats: SceneryMeshFrameStats;
  register(input: SceneryMeshInput): void;
  /**
   * Write `instances.length` instance records for `id`; clamps to the
   * registered maxInstances. A bare mat4 draws as authored; a styled
   * instance carries its own tint, opacity and rim (#728, #713 D3a).
   */
  setInstances(id: string, instances: readonly SceneryInstance[]): void;
  /**
   * #736 — reserve a shared instance buffer of `slots` meshes, each up to
   * `maxInstances`, for meshes registered with `instanceGroup`. Their
   * `setInstances` calls fill a CPU staging copy; `flushInstanceGroups`
   * (also run at the start of `encode`) uploads each changed group in one
   * write. Reserving an existing name is a no-op.
   */
  reserveInstanceGroup(name: string, slots: number, maxInstances: number): void;
  /** #736 — upload every group changed since the last flush, one write each. */
  flushInstanceGroups(): void;
  /**
   * Overwrite the per-vertex colour buffer for an already-registered mesh
   * (#578 FR2). The length must match the mesh's vertex count × 4; a
   * mismatch is a no-op so a stale call cannot corrupt the GPU buffer.
   * Used by the per-athlete rower-appearance seam to re-tint a scull
   * primitive without reallocating or re-registering.
   */
  writeColors(id: string, colors: Float32Array): void;
  /**
   * #846 FR5 — bind `texture` as the mesh's albedo (the vertices flagged in
   * its `uvs` multiply their colour by it); null goes back to flat colour.
   * The pass does not own the texture.
   */
  setAlbedo(id: string, texture: GPUTexture | null): void;
  /**
   * `water-reflections` — draw the translucent instances in
   * {@link translucentPass} instead of at the end of this pass, so this pass
   * can run before the water (which would cover blended draws).
   */
  setTranslucentDeferred(on: boolean): void;
  /** The deferred translucent draws; idle unless `setTranslucentDeferred(true)`. */
  readonly translucentPass: Pass;
  /** #847 FR4 — switch the season the kit trees' crowns are drawn in. */
  setSeason(season: number): void;
  /** `governor-detail` — draw ground detail (`detail` meshes) to this share of its distance, 1 for all of it. */
  setDetailDistanceScale(scale: number): void;
  /**
   * #846 FR9 / #890 FR3 — brightness the d-osm kit's window fragments
   * emit on top of their shaded colour. The frame conditions pick it
   * (`windowGlowForHour`): 0 at midday, up to ~1.3 at dusk. A pass
   * detects a window fragment by the kit's sentinel blue baked into the
   * GLB material (`isKitWindowColour`).
   */
  setWindowGlow(glow: number): void;
  /** #1146 FR1 — the water state's wind strength, 0..1, for the sway. */
  setWindStrength(wind: number): void;
  readonly windStrength: number;
  readonly meshCount: number;
  /**
   * Iterate every registered mesh with a non-zero instance count. The
   * lit scenery pass uses this; the shadow stage uses
   * `forEachActiveShadowCaster` instead so shadow-neutral props are
   * skipped. Callback-based so the pass keeps buffer ownership and
   * callers can't accidentally mutate state.
   */
  forEachActiveMesh(cb: (snapshot: SceneryMeshSnapshot) => void): void;
  /**
   * #688 — like `forEachActiveMesh`, but skips meshes registered with
   * `castsShadow: false`. The shadow stage runs its own depth-only
   * pipeline over this subset so small props (buoys, flagpoles,
   * distance markers) don't inflate the per-cascade raster cost for
   * shadows nobody can see.
   */
  forEachActiveShadowCaster(cb: (snapshot: SceneryMeshSnapshot) => void): void;
  /**
   * #734 FR4 — hand the pass the shadow atlas to receive from. A no-op on a
   * pass created without `receiveShadows`.
   */
  setShadow(shadow: ShadowResources): void;
  /**
   * #727 FR1 — the camera's view-projection for this frame. Culled meshes
   * draw only their cells inside it; until it is set they draw whole.
   */
  setView(viewProj: Mat4, eye?: ArrayLike<number>): void;
  /**
   * #727 FR2 — like `forEachActiveShadowCaster`, with the runs of each
   * mesh's instances inside `viewProj` (a cascade's light projection):
   * `runs` holds `runCount` `(firstInstance, count)` pairs. A mesh with no
   * instance inside is skipped.
   */
  forEachShadowCasterIn(
    viewProj: Mat4,
    cb: (snapshot: SceneryMeshSnapshot, runs: Uint32Array, runCount: number) => void,
    which?: ShadowCasterKind,
    only?: ReadonlySet<string>,
  ): void;
  /**
   * #1187 FR3 — bumped whenever a static shadow caster is registered,
   * dropped or given new instances: the static shadow cache is stale.
   */
  readonly staticCasterVersion: number;
  /**
   * #1149 — whether any static caster change after `version` happened where
   * `touches` says it matters. Each change is visited with the world box it
   * spans (`[minX, minY, minZ, maxX, maxY, maxZ]`), or null when unknown; a
   * `version` older than the kept history counts as changed. Lets the static
   * shadow cache keep a cascade a far-off change cannot reach.
   */
  staticCastersChangedSince(version: number, touches: (box: Float32Array | null) => boolean): boolean;
  /**
   * #1149 — when every static caster change after `version` that `touches`
   * reaches is a mesh getting its first instances, the ids of those meshes:
   * a cached static tile only needs them drawn on top (depth only grows
   * nearer). Null when any reaching change moved or dropped casters, or the
   * history no longer reaches back to `version`: the tile must be redrawn.
   */
  staticCasterAddsSince(version: number, touches: (box: Float32Array | null) => boolean): string[] | null;
  /**
   * #727 FR3 — drop a mesh and free its GPU buffers; it can be registered
   * again later. Meshes in an instance group cannot be dropped.
   */
  unregister(id: string): boolean;
  /** Whether this pass samples the shadow atlas. */
  readonly receivesShadows: boolean;
}

export interface CreateSceneryMeshPassOptions {
  device: GPUDevice;
  format: GPUTextureFormat;
  frameUniforms: GPUBuffer;
  /** #725 FR6 — the conditions block, for the shared fog's horizon colour; midday when absent. */
  lightingUniforms?: GPUBuffer;
  /**
   * #734 FR4 — sample the cascaded shadow atlas (medium and up). The atlas
   * comes later, through `setShadow`; until then the pass draws nothing.
   */
  receiveShadows?: boolean;
  /** #847 FR4 — the season index (`seasonIndex`): 0 spring, 1 summer (default), 2 autumn, 3 winter. */
  season?: number;
  /** `ground-climate` — the route's summer dryness (0..1), packed into the season's fraction (× 0.4). */
  dryness?: number;
  /**
   * Graphics-overhaul flags (docs/graphics-roadmap.md). `sky-ibl` and
   * `scenery-pbr` compile into the shader as constants; omitted = all off.
   */
  graphics?: GraphicsFeatureFlags | undefined;
}

/** The WGSL constants the graphics-overhaul flags compile to in `sceneryMesh.wgsl`. */
export const sceneryFeatureWgsl = (graphics: GraphicsFeatureFlags | undefined, sampleCount = 1): string =>
  `const SKY_IBL: bool = ${graphics?.['sky-ibl'] === true};\n` +
  `const SCENERY_PBR: bool = ${graphics?.['scenery-pbr'] === true};\n` +
  `const CARD_A2C: bool = ${cardAlphaToCoverage(graphics, sampleCount)};\n` +
  `const KIT_GRASS: bool = ${graphics?.['bank-detail'] === true};\n` +
  // `taa` — the fade dither moves with the jitter (`ditherNoise`).
  `const TEMPORAL_DITHER: bool = ${graphics?.taa === true};\n` +
  `const GLASS_VARIETY: bool = ${graphics?.['glass-variety'] === true};\n` +
  `const KIT_WEATHERING: bool = ${graphics?.['kit-weathering'] === true};\n` +
  `const GROUND_CLIMATE: bool = ${graphics?.['ground-climate'] === true};\n` +
  // `canopy-depth` — leaves square their baked AO: the crown's shell stays lit, its inside goes into shade.
  `const CANOPY_DEPTH: bool = ${graphics?.['canopy-depth'] === true};\n` +
  // `kit-ground-season` — the kit grass takes the bank's seasonal ground tint.
  `const KIT_GROUND_SEASON: bool = ${graphics?.['kit-ground-season'] === true};\n` +
  // `winter-bare` — fewer winter leaf cells near the camera, darkened to twigs.
  `const WINTER_BARE: bool = ${graphics?.['winter-bare'] === true};\n` +
  // `terrain-cliffs` — the kit's rock takes the rock surface (`rockSurface.ts`).
  `const ROCK_SURFACE: bool = ${graphics?.['terrain-cliffs'] === true};\n`;

/** The scenery pass's bind group for the shadow atlas; 0 and 1 are frame and mesh. */
export const SCENERY_SHADOW_GROUP = 2 as const;

/**
 * Metres a receiving point moves along its normal before the atlas lookup,
 * so a mesh does not shadow its own lit faces (acne).
 */
export const SCENERY_SHADOW_NORMAL_OFFSET_M = 0.08;

/** The WGSL prepended to `sceneryMesh.wgsl`: `sceneryShadow(worldPos, viewZ, n)`. */
export const sceneryShadowWgsl = (receive: boolean): string =>
  receive
    ? SHADOW_UNIFORMS_WGSL.replaceAll('@group(1)', `@group(${SCENERY_SHADOW_GROUP})`) +
      SAMPLE_SHADOW_WGSL +
      `
fn sceneryShadow(worldPos: vec3<f32>, viewZ: f32, n: vec3<f32>) -> f32 {
  return sampleShadow(worldPos + n * ${SCENERY_SHADOW_NORMAL_OFFSET_M.toFixed(3)}, viewZ);
}
`
    : `
fn sceneryShadow(worldPos: vec3<f32>, viewZ: f32, n: vec3<f32>) -> f32 {
  return 1.0;
}
`;

export const createSceneryMeshPass = async ({
  device,
  format,
  frameUniforms,
  lightingUniforms: liveLighting,
  receiveShadows = false,
  season = 1,
  dryness = 0,
  graphics,
}: CreateSceneryMeshPassOptions): Promise<SceneryMeshPass> => {
  const lightingUniforms = liveLighting ?? defaultLightingUniformBuffer(device);
  // #847 FR4 + #846 FR9 / #890 FR3 + #1040 FR1 —
  // (season, windowGlow, aoStrength, 0). `windowGlow` drives the dusk
  // window emission on d-osm kit buildings. `aoStrength` is the mix factor
  // used by the shader as `shade *= mix(1.0, ao, aoStrength)`; a vertex
  // whose source GLB lacks a baked `_AO` reads 1.0 from the shared default
  // buffer, so this is a no-op until the kit rungs are re-baked.
  // #1146 FR1 — w: the wind strength; a pass starts in Flat's breeze.
  // `ground-climate` — x = season + dryness × 0.4: readers round the
  // season with u32(x + 0.5), so the fraction never moves it.
  const dryFraction = Math.min(1, Math.max(0, Number.isFinite(dryness) ? dryness : 0)) * 0.4;
  const vegetationUniform = new Float32Array([season + dryFraction, 0, AO_STRENGTH_DEFAULT, WATER_STATE_PARAMS.flat.windStrength]);
  const vegetationBuffer = device.createBuffer({
    label: 'sceneryMesh-vegetation',
    size: 16,
    usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
  });
  device.queue.writeBuffer(vegetationBuffer, 0, vegetationUniform as BufferSource);
  const module = device.createShaderModule({
    label: 'sceneryMesh',
    // #725 FR6 — the shared aerial fog, in the sky's horizon colour.
    code: sceneryFeatureWgsl(graphics, sceneMultisample(device).count ?? 1) + sceneryShadowWgsl(receiveShadows) + lightingBindingWgsl(1) + SKY_COLOUR_WGSL + AERIAL_FOG_WGSL + HORIZON_HAZE_WGSL + VEGETATION_WGSL + SEASONAL_GROUND_WGSL + ROCK_SURFACE_WGSL + SCENERY_SWAY_WGSL + BLADE_PATTERN_WGSL + KIT_MATERIAL_WGSL + REGIONAL_MULTIPLIER_WGSL + KIT_WEATHERING_WGSL + KIT_GRASS_WGSL + sceneryMeshWgsl,
  });
  const { pipeline, cutoutPipeline, cardsLitPipeline, translucentPipeline } = await createSceneryMeshPipelines(
    device,
    module,
    format,
    graphics,
    receiveShadows,
  );

  const frameLayout = pipeline.getBindGroupLayout(0);
  const meshLayout = pipeline.getBindGroupLayout(1);
  const frameBind = device.createBindGroup({
    label: 'sceneryMesh-frame',
    layout: frameLayout,
    entries: [
      { binding: 0, resource: { buffer: frameUniforms } },
      { binding: 1, resource: { buffer: lightingUniforms } },
      { binding: 2, resource: { buffer: vegetationBuffer } },
    ],
  });
  // `layout: 'auto'` gives each pipeline its own (equal) layouts, so the
  // translucent draws need bind groups made against its layouts.
  const translucentFrameBind = device.createBindGroup({
    label: 'sceneryMesh-translucent-frame',
    layout: translucentPipeline.getBindGroupLayout(0),
    entries: [
      { binding: 0, resource: { buffer: frameUniforms } },
      { binding: 1, resource: { buffer: lightingUniforms } },
      { binding: 2, resource: { buffer: vegetationBuffer } },
    ],
  });
  const translucentMeshLayout = translucentPipeline.getBindGroupLayout(1);
  // #846 FR5 — what a flat-colour mesh binds: a 1×1 white albedo, and a
  // zero (u, v, textured) buffer grown to the largest such mesh.
  const whiteTexture = device.createTexture({
    label: 'sceneryMesh-white',
    size: { width: 1, height: 1 },
    format: 'rgba8unorm-srgb',
    usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
  });
  device.queue.writeTexture?.({ texture: whiteTexture }, new Uint8Array([255, 255, 255, 255]), { bytesPerRow: 4 }, { width: 1, height: 1 });
  const whiteView = whiteTexture.createView();
  const albedoSampler = device.createSampler({
    label: 'sceneryMesh-albedo',
    magFilter: 'linear',
    minFilter: 'linear',
    mipmapFilter: 'linear',
    addressModeU: 'repeat',
    addressModeV: 'repeat',
  });
  let zeroUv: { buffer: GPUBuffer; vertices: number } | null = null;
  const zeroUvFor = (vertices: number): GPUBuffer => {
    if (!zeroUv || zeroUv.vertices < vertices) {
      zeroUv?.buffer.destroy();
      const size = Math.max(16, vertices * 12);
      zeroUv = {
        buffer: device.createBuffer({ label: 'sceneryMesh-uv-zero', size, usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST }),
        vertices,
      };
    }
    return zeroUv.buffer;
  };
  // #1040 FR1 — shared 1.0-filled AO buffer for meshes whose GLB does not
  // carry a baked `_AO` attribute. The buffer must be re-uploaded whenever
  // it grows, because `createBuffer` initial contents are zero; without the
  // write a slot-4 read would clamp `shade` to black via `mix(1.0, 0, k)`.
  let oneAo: { buffer: GPUBuffer; vertices: number } | null = null;
  const oneAoFor = (vertices: number): GPUBuffer => {
    if (!oneAo || oneAo.vertices < vertices) {
      oneAo?.buffer.destroy();
      const count = Math.max(4, vertices);
      const size = count * 4;
      const buffer = device.createBuffer({ label: 'sceneryMesh-ao-one', size, usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST });
      const data = new Float32Array(count);
      data.fill(1);
      device.queue.writeBuffer(buffer, 0, data as BufferSource);
      oneAo = { buffer, vertices: count };
    }
    return oneAo.buffer;
  };
  const meshBindGroups = (
    id: string,
    entries: GPUBindGroupEntry[],
    albedo: GPUTexture | null,
  ): { bindGroup: GPUBindGroup; translucentBindGroup: GPUBindGroup } => {
    const all = [...entries, { binding: 3, resource: albedo ? albedo.createView() : whiteView }];
    return {
      bindGroup: device.createBindGroup({ label: `sceneryMesh:${id}-bg`, layout: meshLayout, entries: all }),
      translucentBindGroup: device.createBindGroup({ label: `sceneryMesh:${id}-translucent-bg`, layout: translucentMeshLayout, entries: all }),
    };
  };

  const registry = new Map<string, RegisteredMesh>();
  /** `governor-detail` — the share of its draw distance ground detail is drawn to. */
  let detailScale = 1;
  const groups = new Map<string, InstanceGroup>();
  // A storage binding's offset must be a multiple of this (256 on every adapter today).
  const offsetAlignment = device.limits?.minStorageBufferOffsetAlignment || 256;

  const reserveInstanceGroup = (name: string, slots: number, maxInstances: number): void => {
    if (groups.has(name)) return;
    const perMesh = Math.max(1, maxInstances) * SCENERY_INSTANCE_BYTES;
    const strideBytes = Math.ceil(perMesh / offsetAlignment) * offsetAlignment;
    const count = Math.max(1, slots);
    groups.set(name, {
      buffer: device.createBuffer({
        label: `sceneryMesh:${name}-inst`,
        size: count * strideBytes,
        usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
      }),
      staging: new Float32Array((count * strideBytes) / 4),
      strideBytes,
      slots: count,
      maxInstances: Math.max(1, maxInstances),
      dirty: false,
      dirtyStart: Infinity,
      dirtyEnd: 0,
    });
  };

  const flushInstanceGroups = (): void => {
    for (const group of groups.values()) {
      if (!group.dirty) continue;
      group.dirty = false;
      const start = Number.isFinite(group.dirtyStart) ? group.dirtyStart : 0;
      const end = group.dirtyEnd > start ? Math.min(group.dirtyEnd, group.staging.byteLength) : group.staging.byteLength;
      group.dirtyStart = Infinity;
      group.dirtyEnd = 0;
      device.queue.writeBuffer(group.buffer, start, group.staging.subarray(start / 4, end / 4) as BufferSource);
    }
  };

  /** Vertex and index buffers for one level of detail. */
  const createGeometry = (
    label: string,
    positions: Float32Array,
    normals: Float32Array,
    indices: Uint16Array | Uint32Array,
    baseColor: [number, number, number, number],
    suppliedColors: Float32Array | undefined,
    uvs?: Float32Array,
    ao?: Float32Array,
  ): MeshGeometry => {
    const positionBuffer = device.createBuffer({
      label: `${label}-pos`,
      size: positions.byteLength,
      usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST,
    });
    device.queue.writeBuffer(positionBuffer, 0, positions as BufferSource);
    const normalBuffer = device.createBuffer({
      label: `${label}-nrm`,
      size: normals.byteLength,
      usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST,
    });
    device.queue.writeBuffer(normalBuffer, 0, normals as BufferSource);
    const vertexCount = positions.length / 3;
    // Per-vertex colour: use the supplied buffer when it matches the vertex
    // count, otherwise fill every vertex with the single `baseColor`.
    let colors = suppliedColors;
    if (!colors || colors.length !== vertexCount * 4) {
      colors = new Float32Array(vertexCount * 4);
      const [r, g, b, a] = baseColor;
      for (let v = 0; v < vertexCount; v += 1) {
        colors[v * 4] = r;
        colors[v * 4 + 1] = g;
        colors[v * 4 + 2] = b;
        colors[v * 4 + 3] = a;
      }
    }
    const colorBuffer = device.createBuffer({
      label: `${label}-col`,
      size: Math.max(16, colors.byteLength),
      usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST,
    });
    device.queue.writeBuffer(colorBuffer, 0, colors as BufferSource);
    // `queue.writeBuffer` rejects a size that is not a multiple of 4, which
    // leaves the buffer zero-filled and the primitive invisible. A uint16
    // index list with an odd count (any odd triangle count) is 2 bytes
    // short, so pad it with one unused index; `indexCount` keeps the real
    // count so the pad is never drawn (#672).
    const indexData =
      indices.byteLength % 4 === 0
        ? indices
        : (() => {
            const padded = new Uint16Array(indices.length + 1);
            padded.set(indices);
            return padded;
          })();
    const indexBuffer = device.createBuffer({
      label: `${label}-idx`,
      size: indexData.byteLength,
      usage: GPUBufferUsage.INDEX | GPUBufferUsage.COPY_DST,
    });
    device.queue.writeBuffer(indexBuffer, 0, indexData as BufferSource);
    // #846 FR5 — a textured mesh carries its own UVs; the rest share zeros.
    let uvBuffer: GPUBuffer | null = null;
    if (uvs && uvs.length === vertexCount * 3) {
      uvBuffer = device.createBuffer({ label: `${label}-uv`, size: Math.max(16, uvs.byteLength), usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST });
      device.queue.writeBuffer(uvBuffer, 0, uvs as BufferSource);
    } else {
      zeroUvFor(vertexCount);
    }
    // #1040 FR1 — meshes whose source GLB carries a baked `_AO` upload
    // their own buffer; the rest share the 1.0-filled default (no change
    // in shading).
    let aoBuffer: GPUBuffer | null = null;
    if (ao && ao.length === vertexCount) {
      aoBuffer = device.createBuffer({ label: `${label}-ao`, size: Math.max(16, ao.byteLength), usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST });
      device.queue.writeBuffer(aoBuffer, 0, ao as BufferSource);
    } else {
      oneAoFor(vertexCount);
    }
    return {
      positionBuffer,
      normalBuffer,
      colorBuffer,
      uvBuffer,
      aoBuffer,
      hasCards: uvBuffer !== null && hasLeafCards(uvs!),
      vertexCount,
      colorByteLength: colors.byteLength,
      indexBuffer,
      indexFormat: indices instanceof Uint32Array ? 'uint32' : 'uint16',
      indexCount: indices.length,
      bytes:
        positions.byteLength +
        normals.byteLength +
        colors.byteLength +
        indexData.byteLength +
        (uvBuffer ? uvs!.byteLength : 0) +
        (aoBuffer ? ao!.byteLength : 0),
    };
  };

  // #1187 FR3 / #1149 — which static casters changed where (`casterHistory.ts`).
  const casters = createCasterHistory();
  /** World box of `instances` (translation ± radius × scale), or null for none. */
  const instancesBox = (instances: readonly SceneryInstance[], count: number, radius: number): Float32Array | null => {
    if (count === 0) return null;
    const box = new Float32Array([Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity]);
    for (let i = 0; i < count; i += 1) {
      const inst = instances[i];
      if (inst === undefined) continue;
      const m = isStyled(inst) ? inst.model : inst;
      const r = radius * maxScale(m) + 1;
      const x = m[12] ?? 0, y = m[13] ?? 0, z = m[14] ?? 0;
      if (x - r < box[0]!) box[0] = x - r;
      if (y - r < box[1]!) box[1] = y - r;
      if (z - r < box[2]!) box[2] = z - r;
      if (x + r > box[3]!) box[3] = x + r;
      if (y + r > box[4]!) box[4] = y + r;
      if (z + r > box[5]!) box[5] = z + r;
    }
    return box;
  };

  const register = (input: SceneryMeshInput): void => {
    if (registry.has(input.id)) return;
    const lod0 = createGeometry(
      `sceneryMesh:${input.id}`,
      input.positions,
      input.normals,
      input.indices,
      input.baseColor,
      input.colors,
      input.uvs,
      input.ao,
    );
    const { positionBuffer, normalBuffer, colorBuffer, indexBuffer } = lod0;
    const rungGeometry = (name: string, g: NonNullable<SceneryMeshInput['lod1']>): MeshGeometry =>
      createGeometry(`sceneryMesh:${input.id}-${name}`, g.positions, g.normals, g.indices, input.baseColor, g.colors, g.uvs, g.ao);
    // #846 FR5 — a textured model keeps its LOD0 (and texture) at range.
    const lod1 = input.lod1 && input.cullCellMetres && !input.textured ? rungGeometry('lod1', input.lod1) : null;
    // #973 FR5 — the HQ near-rung is built only when rideScene provided one
    // (gated on tier high / extra-high and manifest availability).
    const lod0_hq = input.lod0_hq && input.cullCellMetres ? rungGeometry('lod0_hq', input.lod0_hq) : null;
    const group = input.instanceGroup ? groups.get(input.instanceGroup.name) ?? null : null;
    const slotIndex = input.instanceGroup?.index ?? 0;
    if (input.instanceGroup && (!group || slotIndex < 0 || slotIndex >= group.slots)) {
      throw new Error(`sceneryMesh: ${input.id} has no slot ${slotIndex} in group "${input.instanceGroup.name}"`);
    }
    const maxInstances = group ? group.maxInstances : Math.max(1, input.maxInstances);
    const instanceSize = maxInstances * SCENERY_INSTANCE_BYTES;
    const instanceOffset = group ? slotIndex * group.strideBytes : 0;
    const instanceBuffer = group
      ? group.buffer
      : device.createBuffer({
          label: `sceneryMesh:${input.id}-inst`,
          size: instanceSize,
          usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
        });
    const revealBuffer = device.createBuffer({
      label: `sceneryMesh:${input.id}-reveal`,
      size: SCENERY_MESH_PARAMS_BYTES,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    const nearParams = packMeshParams(input.revealAt ?? ALWAYS_REVEALED, input.drawDistanceMetres ?? 0, input.sway ?? swayKindFor(input.id), undefined, input.dynamic === true);
    device.queue.writeBuffer(revealBuffer, 0, nearParams);
    const meshEntries: GPUBindGroupEntry[] = [
      { binding: 1, resource: { buffer: instanceBuffer, offset: instanceOffset, size: instanceSize } },
      { binding: 2, resource: { buffer: revealBuffer } },
      { binding: 4, resource: albedoSampler },
    ];
    const { bindGroup, translucentBindGroup } = meshBindGroups(input.id, meshEntries, null);
    // #1184 FR1 — the far rung shares the instances, with its own fade.
    let far: FarRung | null = null;
    if (input.far && input.cullCellMetres && !group && input.far.drawMetres > input.far.startMetres) {
      const geometry = createGeometry(
        `sceneryMesh:${input.id}-far`,
        input.far.positions,
        input.far.normals,
        input.far.indices,
        input.baseColor,
        input.far.colors,
        input.far.uvs,
        undefined,
      );
      const farReveal = device.createBuffer({
        label: `sceneryMesh:${input.id}-far-reveal`,
        size: SCENERY_MESH_PARAMS_BYTES,
        usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
      });
      const farParams = packMeshParams(input.revealAt ?? ALWAYS_REVEALED, input.far.drawMetres, 'none', [
        input.far.startMetres,
        input.drawDistanceMetres ?? input.far.startMetres,
      ]);
      device.queue.writeBuffer(farReveal, 0, farParams);
      far = {
        baseStartMetres: input.far.startMetres,
        params: farParams,
        geometry,
        revealBuffer: farReveal,
        bindGroup: meshBindGroups(`${input.id}-far`, [meshEntries[0]!, { binding: 2, resource: { buffer: farReveal } }, meshEntries[2]!], null).bindGroup,
        startMetres: input.far.startMetres,
        drawMetres: input.far.drawMetres,
        runs: new Uint32Array(0),
      };
    }
    registry.set(input.id, {
      id: input.id,
      positionBuffer,
      normalBuffer,
      colorBuffer,
      uvBuffer: lod0.uvBuffer,
      aoBuffer: lod0.aoBuffer,
      hasCards: lod0.hasCards,
      vertexCount: lod0.vertexCount,
      albedo: null,
      meshEntries,
      colorByteLength: lod0.colorByteLength,
      indexBuffer,
      indexFormat: lod0.indexFormat,
      indexCount: lod0.indexCount,
      instanceBuffer,
      instanceOffset,
      instanceSize,
      group,
      revealBuffer,
      maxInstances,
      instanceCount: 0,
      translucent: new Uint8Array(maxInstances),
      staging: group
        ? group.staging.subarray(instanceOffset / 4, instanceOffset / 4 + maxInstances * FLOATS_PER_INSTANCE)
        : new Float32Array(maxInstances * FLOATS_PER_INSTANCE),
      translucentCount: 0,
      bindGroup,
      translucentBindGroup,
      castsShadow: input.castsShadow ?? true,
      dynamic: input.dynamic === true,
      cullInstances: input.cullInstances === true,
      shadowOnly: input.shadowOnly === true,
      lod1Metres: input.lod1Metres ?? SCENERY_LOD1_METRES,
      casterRadius: meshRadius(input.positions),
      casterBox: null,
      cull:
        input.cullCellMetres && !group
          ? { cellMetres: input.cullCellMetres, drawDistance: Math.max(0, input.drawDistanceMetres ?? 0), shadowDistance: Math.max(0, input.shadowDistanceMetres ?? 0), radius: meshRadius(input.positions), lodReach: input.lodReachMetres ?? null, layout: null, runs: new Uint32Array(0), farRuns: new Uint32Array(0) }
          : null,
      lod1,
      lod0_hq,
      hqCastsShadow: input.hqCastsShadow ?? true,
      hqRuns: new Uint32Array(0),
      far,
      detail: input.detail === true && (input.drawDistanceMetres ?? 0) > 0
        ? { baseDrawMetres: input.drawDistanceMetres ?? 0, params: nearParams }
        : null,
      bytes:
        lod0.bytes + (lod1?.bytes ?? 0) + (lod0_hq?.bytes ?? 0) + (group ? 0 : instanceSize) + SCENERY_MESH_PARAMS_BYTES +
        (far ? far.geometry.bytes + SCENERY_MESH_PARAMS_BYTES : 0),
    });
    const registered = registry.get(input.id);
    if (registered) {
      residentBytes += registered.bytes;
      if (detailScale !== 1) applyDetailScale(registered);
    }
    // #1149 — a mesh with no instances yet casts nothing: no cache change.
  };

  /**
   * `governor-detail` — draw a detail mesh to `detailScale` of its distance:
   * its cull limit, its fade-out, and its far rung's band and fade-in, so the
   * far rung takes over where the mesh now fades.
   */
  const applyDetailScale = (mesh: RegisteredMesh): void => {
    const detail = mesh.detail;
    if (!detail) return;
    const drawMetres = detail.baseDrawMetres * detailScale;
    if (mesh.cull) mesh.cull.drawDistance = drawMetres;
    detail.params[3] = drawMetres;
    device.queue.writeBuffer(mesh.revealBuffer, 0, detail.params);
    const far = mesh.far;
    if (far) {
      far.startMetres = far.baseStartMetres * detailScale;
      far.params[5] = far.startMetres;
      far.params[6] = drawMetres;
      device.queue.writeBuffer(far.revealBuffer, 0, far.params);
    }
  };
  const setDetailDistanceScale = (scale: number): void => {
    const next = Number.isFinite(scale) ? Math.min(1, Math.max(0, scale)) : 1;
    if (next === detailScale) return;
    detailScale = next;
    for (const mesh of registry.values()) applyDetailScale(mesh);
  };

  const setAlbedo = (id: string, texture: GPUTexture | null): void => {
    const mesh = registry.get(id);
    if (!mesh || mesh.albedo === texture) return;
    mesh.albedo = texture;
    const groups = meshBindGroups(id, mesh.meshEntries, texture);
    mesh.bindGroup = groups.bindGroup;
    mesh.translucentBindGroup = groups.translucentBindGroup;
  };

  const writeColors = (id: string, colors: Float32Array): void => {
    const mesh = registry.get(id);
    if (!mesh) return;
    if (colors.byteLength !== mesh.colorByteLength) return;
    device.queue.writeBuffer(mesh.colorBuffer, 0, colors as BufferSource);
  };

  const setInstances = (id: string, instances: readonly SceneryInstance[]): void => {
    const mesh = registry.get(id);
    if (!mesh) return;
    const count = Math.min(instances.length, mesh.maxInstances);
    // #1149 — nothing before, nothing now: the scull's unused crew sends an
    // empty list for each of its nodes every frame.
    if (count === 0 && mesh.instanceCount === 0) return;
    if (mesh.castsShadow && !mesh.dynamic) {
      // #1149 — where the casters were and where they are now.
      const box = instancesBox(instances, count, mesh.casterRadius);
      const firstCasters = mesh.casterBox === null;
      const changed = unionBox(mesh.casterBox, box);
      mesh.casterBox = box;
      if (changed) casters.note(mesh, changed, firstCasters ? id : null);
    }
    const previousCount = mesh.instanceCount;
    mesh.instanceCount = count;
    mesh.translucentCount = 0;
    // #727 FR1 — a culled mesh stores its instances cell by cell.
    let order: Uint32Array | null = null;
    if (mesh.cull) {
      const positions = new Float32Array(count * 3);
      const radii = new Float32Array(count);
      const lodReach = mesh.cull.lodReach;
      const lodRadii = lodReach !== null ? new Float32Array(count) : undefined;
      for (let i = 0; i < count; i += 1) {
        const inst = instances[i];
        const m = isStyled(inst!) ? inst.model : inst;
        positions[i * 3] = m![12]!;
        positions[i * 3 + 1] = m![13]!;
        positions[i * 3 + 2] = m![14]!;
        radii[i] = mesh.cull.radius * maxScale(m!);
        if (lodRadii && lodReach !== null) lodRadii[i] = lodReach * maxScale(m!);
      }
      mesh.cull.layout = buildCellLayout(positions, radii, mesh.cull.cellMetres, lodRadii);
      mesh.cull.runs = new Uint32Array(mesh.cull.layout.cells.length * 2);
      mesh.cull.farRuns = new Uint32Array(mesh.cull.layout.cells.length * 2);
      if (mesh.lod0_hq) mesh.hqRuns = new Uint32Array(mesh.cull.layout.cells.length * 2);
      if (mesh.far) mesh.far.runs = new Uint32Array(mesh.cull.layout.cells.length * 2);
      order = mesh.cull.layout.order;
    }
    for (let i = 0; i < count; i += 1) {
      const inst = instances[(order ? order[i] : i)!];
      const o = i * FLOATS_PER_INSTANCE;
      // #1149 — written in place, no per-instance subarray.
      const slot = mesh.staging;
      slot.fill(0, o, o + FLOATS_PER_INSTANCE);
      if (isStyled(inst!)) {
        slot.set(inst.model, o);
        if (inst.tint) slot.set(inst.tint, o + 16);
        const alpha = inst.alpha ?? 1;
        slot[o + 20] = alpha;
        slot[o + 21] = inst.rim ?? 0;
        slot[o + 22] = inst.flat ?? 0;
        slot[o + 23] = inst.haze ?? 1;
        if (inst.paint) slot.set(inst.paint, o + 24);
        mesh.translucent[i] = alpha < 1 ? 1 : 0;
      } else {
        slot.set(inst!, o);
        slot[o + 20] = 1;
        slot[o + 23] = 1;
        mesh.translucent[i] = 0;
      }
      mesh.translucentCount += mesh.translucent[i]!;
    }
    // #736 — a grouped mesh goes up with the rest of its group.
    if (mesh.group) {
      const group = mesh.group;
      group.dirty = true;
      // #1149 — only the span the frame touched goes up, not the whole group.
      const start = mesh.instanceOffset;
      const end = start + Math.max(count, previousCount) * SCENERY_INSTANCE_BYTES;
      if (start < group.dirtyStart) group.dirtyStart = start;
      if (end > group.dirtyEnd) group.dirtyEnd = end;
      return;
    }
    // #726 FR4 — one contiguous write for the whole list, not one per instance.
    if (count > 0) {
      device.queue.writeBuffer(
        mesh.instanceBuffer,
        0,
        mesh.staging.subarray(0, count * FLOATS_PER_INSTANCE) as BufferSource,
      );
    }
  };

  let residentBytes = 0;
  const stats: SceneryMeshFrameStats = { draws: 0, instances: 0, triangles: 0, residentMeshes: 0, residentBytes: 0, farInstances: 0 };
  // #727 FR1 — this frame's view frustum, once `setView` has been called.
  const viewPlanes = new Float32Array(24);
  let viewSet = false;
  const cascadePlanes = new Float32Array(24);
  // #725 FR7 — the eye, for meshes with a draw distance.
  const nearLimit: { x: number; z: number; maxDistance: number; minDistance?: number | undefined; lodBox?: boolean; minFromFarthest?: boolean } = { x: 0, z: 0, maxDistance: 0 };
  let eyeSet = false;
  const wholeRun = new Uint32Array(2);
  const runResult: { runs: Uint32Array; count: number } = { runs: wholeRun, count: 0 };
  /** #727 FR4 — whether this frame splits `mesh` into LOD0 near and LOD1 far. */
  const splitsLod = (mesh: RegisteredMesh): boolean => !!mesh.lod1 && !!mesh.cull?.layout && eyeSet;
  /** #973 FR5 — whether this frame also splits the near half into HQ (<40 m) and LOD0 (40..120 m). */
  const splitsHq = (mesh: RegisteredMesh): boolean => !!mesh.lod0_hq && !!mesh.cull?.layout && eyeSet;
  /**
   * Runs of `mesh` to draw inside `planes`; the whole list when it is not
   * culled. `side` picks:
   *   - 'near-hq' → cells inside {@link SCENERY_LOD0_HQ_METRES} (HQ geometry).
   *   - 'near'    → cells in [HQ cutoff, 120 m) when HQ is present, else [0, 120).
   *   - 'far'     → cells beyond 120 m (LOD1 geometry).
   *   - 'all'     → the whole in-view list.
   */
  const runsIn = (
    mesh: RegisteredMesh,
    planes: Float32Array | null,
    forShadow = false,
    side: 'all' | 'near' | 'far' | 'near-hq' | 'far-rung' = 'all',
  ): { runs: Uint32Array; count: number } => {
    if (!mesh.cull?.layout || !planes) {
      wholeRun[0] = 0;
      wholeRun[1] = mesh.instanceCount;
      runResult.runs = wholeRun;
      runResult.count = 1;
      if (mesh.cullInstances && planes) {
        runResult.count = spanInside(mesh.staging, FLOATS_PER_INSTANCE, mesh.instanceCount, mesh.casterRadius, planes, wholeRun) ? 1 : 0;
      }
      return runResult;
    }
    // #1184 FR1 — the far rung's own band, from where the mesh starts to fade.
    if (side === 'far-rung') {
      if (!mesh.far || !eyeSet) {
        runResult.count = 0;
        return runResult;
      }
      runResult.runs = mesh.far.runs;
      nearLimit.maxDistance = mesh.far.drawMetres;
      nearLimit.minDistance = mesh.far.startMetres;
      // The near rung fades per pixel: every cell reaching into the band.
      nearLimit.minFromFarthest = true;
      runResult.count = visibleRuns(mesh.cull.layout, planes, runResult.runs, nearLimit);
      nearLimit.minDistance = undefined;
      nearLimit.minFromFarthest = false;
      return runResult;
    }
    const limit = eyeSet ? (forShadow ? mesh.cull.shadowDistance : mesh.cull.drawDistance) : 0;
    runResult.runs =
      side === 'far' ? mesh.cull.farRuns : side === 'near-hq' ? mesh.hqRuns : mesh.cull.runs;
    const hqSplit = splitsHq(mesh);
    // #1358 — the rung sides of a split measure from the LOD box.
    nearLimit.lodBox = side !== 'all';
    if (side === 'near-hq') {
      nearLimit.maxDistance = limit > 0 ? Math.min(limit, SCENERY_LOD0_HQ_METRES) : SCENERY_LOD0_HQ_METRES;
      nearLimit.minDistance = undefined;
    } else if (side === 'near') {
      nearLimit.maxDistance = limit > 0 ? Math.min(limit, mesh.lod1Metres) : mesh.lod1Metres;
      nearLimit.minDistance = hqSplit ? SCENERY_LOD0_HQ_METRES : undefined;
    } else if (side === 'far') {
      if (limit > 0 && limit <= mesh.lod1Metres) {
        runResult.count = 0;
        return runResult;
      }
      nearLimit.maxDistance = limit;
      nearLimit.minDistance = mesh.lod1Metres;
    } else {
      nearLimit.maxDistance = limit;
      nearLimit.minDistance = undefined;
    }
    runResult.count = visibleRuns(mesh.cull.layout, planes, runResult.runs, nearLimit);
    nearLimit.minDistance = undefined;
    nearLimit.lodBox = false;
    return runResult;
  };
  // One reused snapshot object, so the per-cascade walk allocates nothing.
  // `water-reflections` — the translucent draws move to `translucentPass`,
  // after the water, when the opaque kit draws ahead of the SSR capture.
  let deferTranslucent = false;
  /**
   * Bind a mesh's vertex, index and group-1 buffers, skipping a buffer
   * already in its slot (#1149: the shared zero-UV / one-AO defaults, mostly).
   */
  // #1149 — vertex and index bindings persist across draws and pipeline
  // changes inside a pass, so a buffer already bound in its slot (the shared
  // zero-UV / one-AO defaults, mostly) is not bound again. One binder for the
  // pass's life, reset per render pass: the frame builds no closures (#736).
  type MeshBind = (mesh: Omit<MeshGeometry, 'bytes' | 'colorByteLength' | 'indexCount'>, bindGroup: GPUBindGroup) => void;
  const meshBinder = (() => {
    let pass: GPURenderPassEncoder | null = null;
    const boundVertex: (GPUBuffer | null)[] = [null, null, null, null, null];
    let boundIndex: GPUBuffer | null = null;
    let boundFormat: GPUIndexFormat | null = null;
    const bindVertex = (p: GPURenderPassEncoder, slot: number, buffer: GPUBuffer): void => {
      if (boundVertex[slot] === buffer) return;
      boundVertex[slot] = buffer;
      p.setVertexBuffer(slot, buffer);
    };
    const bind: MeshBind = (mesh, bindGroup) => {
      const p = pass;
      if (!p) return;
      p.setBindGroup(1, bindGroup);
      bindVertex(p, 0, mesh.positionBuffer);
      bindVertex(p, 1, mesh.normalBuffer);
      bindVertex(p, 2, mesh.colorBuffer);
      bindVertex(p, 3, mesh.uvBuffer ?? zeroUvFor(mesh.vertexCount));
      // #1040 FR1 — scalar AO; meshes without a baked `_AO` share the
      // 1.0-filled default so lighting is unchanged for unbaked rungs.
      bindVertex(p, 4, mesh.aoBuffer ?? oneAoFor(mesh.vertexCount));
      if (boundIndex !== mesh.indexBuffer || boundFormat !== mesh.indexFormat) {
        boundIndex = mesh.indexBuffer;
        boundFormat = mesh.indexFormat;
        p.setIndexBuffer(mesh.indexBuffer, mesh.indexFormat);
      }
    };
    /** Start binding into `p`: nothing is taken as bound in a new render pass. */
    return (p: GPURenderPassEncoder): MeshBind => {
      pass = p;
      boundVertex.fill(null);
      boundIndex = null;
      boundFormat = null;
      return bind;
    };
  })();
  /** `foliage-cards` — a card mesh drawn by the depth pre-pass (and lit after it), not the main loop. */
  const prepassed = (mesh: RegisteredMesh): boolean =>
    cutoutPipeline !== null && mesh.hasCards && mesh.translucentCount === 0 && mesh.instanceCount > 0;
  const setFrame = (pass: GPURenderPassEncoder, p: GPURenderPipeline): void => {
    pass.setPipeline(p);
    pass.setBindGroup(0, frameBind);
    if (shadowBind) pass.setBindGroup(SCENERY_SHADOW_GROUP, shadowBind);
  };
  /** #728 FR2 — the translucent instances (the race ghost), blended over what is drawn. */
  const encodeTranslucent = (pass: GPURenderPassEncoder, bindMesh: MeshBind): void => {
    pass.setPipeline(translucentPipeline);
    pass.setBindGroup(0, translucentFrameBind);
    if (translucentShadowBind) pass.setBindGroup(SCENERY_SHADOW_GROUP, translucentShadowBind);
    for (const mesh of registry.values()) {
      if (mesh.instanceCount === 0 || mesh.translucentCount === 0) continue;
      bindMesh(mesh, mesh.translucentBindGroup);
      drawRuns(pass, mesh, 1);
    }
  };
  const shadowSnapshot = {} as { -readonly [K in keyof SceneryMeshSnapshot]: SceneryMeshSnapshot[K] };
  const snapshotOf = (mesh: RegisteredMesh, lod: MeshGeometry | null = null): SceneryMeshSnapshot => {
    shadowSnapshot.id = mesh.id;
    shadowSnapshot.positionBuffer = lod ? lod.positionBuffer : mesh.positionBuffer;
    shadowSnapshot.normalBuffer = lod ? lod.normalBuffer : mesh.normalBuffer;
    shadowSnapshot.colorBuffer = lod ? lod.colorBuffer : mesh.colorBuffer;
    shadowSnapshot.indexBuffer = lod ? lod.indexBuffer : mesh.indexBuffer;
    shadowSnapshot.indexFormat = lod ? lod.indexFormat : mesh.indexFormat;
    shadowSnapshot.indexCount = lod ? lod.indexCount : mesh.indexCount;
    shadowSnapshot.instanceBuffer = mesh.instanceBuffer;
    shadowSnapshot.instanceOffset = mesh.instanceOffset;
    shadowSnapshot.instanceSize = mesh.instanceSize;
    shadowSnapshot.instanceCount = mesh.instanceCount;
    shadowSnapshot.castsShadow = mesh.castsShadow;
    const geometry = lod ?? mesh;
    shadowSnapshot.uvBuffer = geometry.uvBuffer;
    shadowSnapshot.cutoutTexture = geometry.hasCards && geometry.uvBuffer ? mesh.albedo : null;
    return shadowSnapshot;
  };
  // Every buffer a rung owns; the shared zero-UV / unit-AO fallbacks are
  // never stored on a rung, so they outlive any one mesh.
  const destroyGeometry = (g: MeshGeometry): void => {
    g.positionBuffer.destroy();
    g.normalBuffer.destroy();
    g.colorBuffer.destroy();
    g.uvBuffer?.destroy();
    g.aoBuffer?.destroy();
    g.indexBuffer.destroy();
  };
  const destroyMesh = (mesh: RegisteredMesh): void => {
    destroyGeometry(mesh);
    if (!mesh.group) mesh.instanceBuffer.destroy();
    mesh.revealBuffer.destroy();
    if (mesh.lod1) destroyGeometry(mesh.lod1);
    if (mesh.lod0_hq) destroyGeometry(mesh.lod0_hq);
    if (mesh.far) {
      destroyGeometry(mesh.far.geometry);
      mesh.far.revealBuffer.destroy();
    }
  };
  const draw = (
    pass: GPURenderPassEncoder,
    mesh: Pick<RegisteredMesh, 'indexCount'>,
    count: number,
    first = 0,
  ): void => {
    pass.drawIndexed(mesh.indexCount, count, 0, 0, first);
    stats.draws += 1;
    stats.instances += count;
    stats.triangles += Math.floor(mesh.indexCount / 3) * count;
  };

  /** #1184 FR1 — draw a tree's far rung over its own band (no shadow, no translucency). */
  const drawFarRung = (
    pass: GPURenderPassEncoder,
    mesh: RegisteredMesh,
    bindMesh: (geometry: Omit<MeshGeometry, 'bytes' | 'colorByteLength' | 'indexCount'>, bindGroup: GPUBindGroup) => void,
  ): void => {
    if (!mesh.far || !mesh.cull?.layout) return;
    const band = runsIn(mesh, viewPlanes, false, 'far-rung');
    if (band.count === 0) return;
    bindMesh(mesh.far.geometry, mesh.far.bindGroup);
    for (let r = 0; r < band.count; r += 1) {
      const count = band.runs[r * 2 + 1]!;
      draw(pass, mesh.far.geometry, count, band.runs[r * 2]);
      stats.farInstances += count;
    }
  };

  /**
   * A mesh with no translucent instance: its LOD rungs over the cells in
   * view. The `foliage-cards` pre-pass and the lit pass both draw through
   * this, so their depths match draw for draw.
   */
  const drawOpaque = (
    pass: GPURenderPassEncoder,
    mesh: RegisteredMesh,
    bindMesh: (geometry: Omit<MeshGeometry, 'bytes' | 'colorByteLength' | 'indexCount'>, bindGroup: GPUBindGroup) => void,
  ): void => {
    if (viewSet && splitsLod(mesh)) {
      // #973 FR5 — HQ for < 40 m on high / extra-high (when present).
      if (splitsHq(mesh)) {
        const hq = runsIn(mesh, viewPlanes, false, 'near-hq');
        if (hq.count > 0) {
          bindMesh(mesh.lod0_hq!, mesh.bindGroup);
          for (let r = 0; r < hq.count; r += 1) draw(pass, mesh.lod0_hq!, hq.runs[r * 2 + 1]!, hq.runs[r * 2]);
        }
      }
      // #727 FR4 — LOD0 for the near cells, LOD1 for the far ones.
      const near = runsIn(mesh, viewPlanes, false, 'near');
      if (near.count > 0) {
        bindMesh(mesh, mesh.bindGroup);
        for (let r = 0; r < near.count; r += 1) draw(pass, mesh, near.runs[r * 2 + 1]!, near.runs[r * 2]);
      }
      const far = runsIn(mesh, viewPlanes, false, 'far');
      if (far.count > 0) {
        bindMesh(mesh.lod1!, mesh.bindGroup);
        for (let r = 0; r < far.count; r += 1) draw(pass, mesh.lod1!, far.runs[r * 2 + 1]!, far.runs[r * 2]);
      }
      drawFarRung(pass, mesh, bindMesh);
      return;
    }
    // #727 FR1 — only the cells in view.
    const { runs, count } = runsIn(mesh, viewSet ? viewPlanes : null);
    if (count > 0) {
      bindMesh(mesh, mesh.bindGroup);
      for (let r = 0; r < count; r += 1) draw(pass, mesh, runs[r * 2 + 1]!, runs[r * 2]);
    }
    if (viewSet) drawFarRung(pass, mesh, bindMesh);
  };

  /** Draw each run of instances whose translucent flag equals `want`. */
  const drawRuns = (pass: GPURenderPassEncoder, mesh: RegisteredMesh, want: 0 | 1): void => {
    const span = mesh.cullInstances && viewSet ? runsIn(mesh, viewPlanes) : null;
    if (span?.count === 0) return;
    let i = span?.runs[0] ?? 0;
    const end = span ? i + (span.runs[1] ?? 0) : mesh.instanceCount;
    while (i < end) {
      if (mesh.translucent[i] !== want) { i += 1; continue; }
      const first = i;
      while (i < end && mesh.translucent[i] === want) i += 1;
      draw(pass, mesh, i - first, first);
    }
  };

  // #734 FR4 — one shadow bind group per pipeline (`layout: 'auto'`).
  let shadowBind: GPUBindGroup | null = null;
  let translucentShadowBind: GPUBindGroup | null = null;
  const setShadow = (shadow: ShadowResources): void => {
    if (!receiveShadows) return;
    const entries: GPUBindGroupEntry[] = [
      { binding: 0, resource: { buffer: shadow.uniforms } },
      { binding: 1, resource: shadow.atlasView },
      { binding: 2, resource: shadow.cmpSampler },
    ];
    shadowBind = device.createBindGroup({
      label: 'sceneryMesh-shadow',
      layout: pipeline.getBindGroupLayout(SCENERY_SHADOW_GROUP),
      entries,
    });
    translucentShadowBind = device.createBindGroup({
      label: 'sceneryMesh-translucent-shadow',
      layout: translucentPipeline.getBindGroupLayout(SCENERY_SHADOW_GROUP),
      entries,
    });
  };

  let disposed = false;
  return {
    name: 'sceneryMesh',
    stats,
    setShadow,
    receivesShadows: receiveShadows,
    setView(viewProj: Mat4, eye?: ArrayLike<number>) {
      frustumPlanes(viewProj, viewPlanes);
      viewSet = true;
      if (eye) {
        nearLimit.x = eye[0]!;
        nearLimit.z = eye[2]!;
        eyeSet = true;
      }
    },
    forEachShadowCasterIn(viewProj, cb, which = 'all', only) {
      frustumPlanes(viewProj, cascadePlanes);
      for (const mesh of registry.values()) {
        if (mesh.instanceCount === 0 || !mesh.castsShadow) continue;
        if (only && !only.has(mesh.id)) continue;
        if (which !== 'all' && mesh.dynamic !== (which === 'dynamic')) continue;
        if (splitsLod(mesh)) {
          // #973 FR5 — HQ casters cover the innermost 40 m when the mesh has one.
          if (splitsHq(mesh)) {
            const hq = runsIn(mesh, cascadePlanes, true, 'near-hq');
            if (hq.count > 0) cb(snapshotOf(mesh, mesh.hqCastsShadow ? mesh.lod0_hq : null), hq.runs, hq.count);
          }
          // #727 FR4 — the far cells cast from LOD1.
          const near = runsIn(mesh, cascadePlanes, true, 'near');
          if (near.count > 0) cb(snapshotOf(mesh), near.runs, near.count);
          const far = runsIn(mesh, cascadePlanes, true, 'far');
          if (far.count > 0) cb(snapshotOf(mesh, mesh.lod1), far.runs, far.count);
          continue;
        }
        const { runs, count } = runsIn(mesh, cascadePlanes, true);
        if (count === 0) continue;
        cb(snapshotOf(mesh), runs, count);
      }
    },
    get staticCasterVersion() {
      return casters.version;
    },
    staticCastersChangedSince: (version, touches) => casters.changedSince(version, touches),
    staticCasterAddsSince: (version, touches) => casters.addsSince(version, touches),
    unregister(id: string) {
      const mesh = registry.get(id);
      if (!mesh || mesh.group) return false;
      if (mesh.casterBox) casters.note(mesh, mesh.casterBox);
      destroyMesh(mesh);
      residentBytes -= mesh.bytes;
      registry.delete(id);
      return true;
    },
    register,
    setInstances,
    setDetailDistanceScale,
    reserveInstanceGroup,
    flushInstanceGroups,
    writeColors,
    setAlbedo,
    setSeason(next: number) {
      if (vegetationUniform[0] === next + dryFraction) return;
      vegetationUniform[0] = next + dryFraction;
      device.queue.writeBuffer(vegetationBuffer, 0, vegetationUniform as BufferSource);
    },
    setWindStrength(wind: number) {
      const clamped = Math.min(1, Math.max(0, Number.isFinite(wind) ? wind : 0));
      if (vegetationUniform[3] === clamped) return;
      vegetationUniform[3] = clamped;
      device.queue.writeBuffer(vegetationBuffer, 0, vegetationUniform as BufferSource);
    },
    get windStrength() { return vegetationUniform[3] ?? 0; },
    setWindowGlow(glow: number) {
      const clamped = Math.max(0, glow);
      if (vegetationUniform[1] === clamped) return;
      vegetationUniform[1] = clamped;
      device.queue.writeBuffer(vegetationBuffer, 0, vegetationUniform as BufferSource);
    },
    get meshCount() { return registry.size; },
    forEachActiveMesh(cb) {
      for (const mesh of registry.values()) {
        if (mesh.instanceCount === 0 || mesh.shadowOnly) continue;
        // A fresh record: these callers may keep it past the callback.
        cb({ ...snapshotOf(mesh) });
      }
    },
    forEachActiveShadowCaster(cb) {
      for (const mesh of registry.values()) {
        if (mesh.instanceCount === 0) continue;
        if (!mesh.castsShadow) continue;
        // A fresh record: these callers may keep it past the callback.
        cb({ ...snapshotOf(mesh) });
      }
    },
    encode(ctx: FrameContext) {
      stats.draws = 0;
      stats.instances = 0;
      stats.farInstances = 0;
      stats.triangles = 0;
      stats.residentMeshes = registry.size;
      stats.residentBytes = residentBytes;
      if (disposed || registry.size === 0) return;
      flushInstanceGroups();
      if (receiveShadows && !shadowBind) return;
      let anyVisible = false;
      for (const mesh of registry.values()) {
        if (mesh.instanceCount > 0) { anyVisible = true; break; }
      }
      if (!anyVisible) return;
      const pass = ctx.encoder.beginRenderPass({
        label: 'sceneryMesh',
        colorAttachments: [{ view: ctx.swapView, loadOp: 'load', storeOp: 'store' }],
        depthStencilAttachment: {
          view: ctx.depthView,
          depthLoadOp: 'load',
          depthStoreOp: 'store',
        },
      });
      pass.setPipeline(pipeline);
      pass.setBindGroup(0, frameBind);
      if (shadowBind) pass.setBindGroup(SCENERY_SHADOW_GROUP, shadowBind);
      let translucentMeshes = 0;
      // #1149 — at 4x CPU these binds were the largest self time of the low-tier frame.
      const bindMesh = meshBinder(pass);
      if (cutoutPipeline) {
        // The pre-pass draws exactly what the lit pass will; its draws are
        // not counted twice in the frame's stats.
        const { draws, instances, farInstances, triangles } = stats;
        setFrame(pass, cutoutPipeline);
        for (const mesh of registry.values()) if (prepassed(mesh)) drawOpaque(pass, mesh, bindMesh);
        stats.draws = draws;
        stats.instances = instances;
        stats.farInstances = farInstances;
        stats.triangles = triangles;
        setFrame(pass, pipeline);
      }
      for (const mesh of registry.values()) {
        if (mesh.instanceCount === 0 || mesh.shadowOnly) continue;
        if (mesh.translucentCount > 0) translucentMeshes += 1;
        if (mesh.translucentCount === mesh.instanceCount) continue;
        if (prepassed(mesh)) continue;
        if (mesh.translucentCount === 0) {
          drawOpaque(pass, mesh, bindMesh);
          continue;
        }
        bindMesh(mesh, mesh.bindGroup);
        drawRuns(pass, mesh, 0);
      }
      if (cardsLitPipeline) {
        setFrame(pass, cardsLitPipeline);
        for (const mesh of registry.values()) if (prepassed(mesh)) drawOpaque(pass, mesh, bindMesh);
        setFrame(pass, pipeline);
      }
      // #728 FR2 — translucent instances last, over everything opaque
      // this pass drew (or in `translucentPass`, after the water).
      if (translucentMeshes > 0 && !deferTranslucent) encodeTranslucent(pass, bindMesh);
      pass.end();
    },
    setTranslucentDeferred(on: boolean) {
      deferTranslucent = on;
    },
    translucentPass: {
      name: 'sceneryMesh-translucent',
      encode(ctx: FrameContext) {
        if (!deferTranslucent || disposed) return;
        if (receiveShadows && !shadowBind) return;
        let any = false;
        for (const mesh of registry.values()) {
          if (mesh.instanceCount > 0 && mesh.translucentCount > 0) { any = true; break; }
        }
        if (!any) return;
        const pass = ctx.encoder.beginRenderPass({
          label: 'sceneryMesh-translucent',
          colorAttachments: [{ view: ctx.swapView, loadOp: 'load', storeOp: 'store' }],
          depthStencilAttachment: { view: ctx.depthView, depthLoadOp: 'load', depthStoreOp: 'store' },
        });
        encodeTranslucent(pass, meshBinder(pass));
        pass.end();
      },
      // The scenery pass owns everything it draws with.
      dispose() {},
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const mesh of registry.values()) destroyMesh(mesh);
      registry.clear();
      residentBytes = 0;
      for (const group of groups.values()) group.buffer.destroy();
      groups.clear();
      whiteTexture.destroy();
      vegetationBuffer.destroy();
      zeroUv?.buffer.destroy();
      zeroUv = null;
      oneAo?.buffer.destroy();
      oneAo = null;
      if (!liveLighting) lightingUniforms.destroy();
    },
  };
};
