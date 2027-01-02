/**
 * Scenery GLB decode worker.
 *
 * The ride loop streams tier-E / tier-D kit models in as the boat approaches.
 * Fetching the bytes is already async, but decoding the GLB (meshopt + index
 * / vertex readers) and merging its primitives into the engine's single
 * position/normal/colour/index buffers is pure CPU work that used to run on
 * the main thread. On a tier-E tree that took long enough to drop a frame
 * every ~15 s as new chunks came into view. This worker runs that pipeline
 * off-thread and transfers the result back as detached ArrayBuffers, so the
 * main thread only pays for `createBuffer` / `writeBuffer`.
 */

import { LAMP_IDS } from './streetStyles';
import { loadGlb, type GlbModel, type GlbTextureRef } from './glbLoader';
import { markLampGlass, markRoofEaves, markWallEaves, markWindowPanes, mergeSceneryPrimitives, tierFLook, vegetationLook, type MergedSceneryMesh } from '../renderer/engine/sceneryMeshBuffers';
import { regrassColours } from './bridgeRamps';
import { EVERGREEN_KIT_IDS } from './vegetationPalette';
import { BARK_TEXTURE_MEAN, barkFamilyFor } from './barkMaterials';

/** `bark-natural` — the mean of the kit tree's bark texture, when it has one. */
const barkMeanFor = (kitId: string): readonly [number, number, number] | undefined => {
  const family = barkFamilyFor(kitId);
  return family ? BARK_TEXTURE_MEAN[family] : undefined;
};

/** #1132 — which tone-aware pass a scenery GLB goes through on decode. */
/** `-tone` is the `species-tone` flag's crowns, on either trunk. */
export type VegetationLook = 'vegetation' | 'vegetation-bark' | 'vegetation-tone' | 'vegetation-bark-tone';
/** `vegetation-bark` is `vegetation` with the `bark-natural` flag's trunks. */
/** `turf` is the `ramp-turf` flag's bridge embankment, regrassed. */
export type SceneryLook = 'none' | VegetationLook | TierFLook | 'turf';
/** The tier-F look, with `card-ground` and `card-core-shade` as they are set. */
export type TierFLook = 'tier-f' | 'tier-f-ground' | 'tier-f-core' | 'tier-f-ground-core';
const TIER_F_LOOKS: readonly string[] = ['tier-f', 'tier-f-ground', 'tier-f-core', 'tier-f-ground-core'];

export interface GlbDecodeRequest {
  type: 'decode';
  requestId: number;
  id: string;
  url: string;
  /** #1132 — which per-tier tone-aware colour pass to run on the merged mesh. */
  look: SceneryLook;
}

export interface GlbDecodeOk {
  type: 'ok';
  requestId: number;
  id: string;
  positions: ArrayBufferLike;
  normals: ArrayBufferLike;
  indices: ArrayBufferLike;
  indicesIs32: boolean;
  colors: ArrayBufferLike;
  baseColor: [number, number, number, number];
  /** #846 FR5 — vec3 per vertex (u, v, textured). */
  uvs: ArrayBufferLike;
  /** #1040 FR1 — the baked per-vertex AO (1 = open); 1 everywhere a GLB has none. */
  ao?: ArrayBufferLike;
  albedo?: GlbTextureRef;
  normalMap?: GlbTextureRef;
}

export interface GlbDecodeErr {
  type: 'err';
  requestId: number;
  id: string;
  message: string;
}

/**
 * #729 FR4 — decode a whole model, primitives kept apart, for the scull:
 * its oars and crew articulate, so it is not merged like scenery.
 */
export interface GlbModelRequest {
  type: 'decode-model';
  requestId: number;
  url: string;
  preserveNodeTransforms: boolean;
}

export interface GlbModelOk {
  type: 'model-ok';
  requestId: number;
  model: GlbModel;
}

export type GlbDecodeResponse = GlbDecodeOk | GlbDecodeErr | GlbModelOk;

/** Shared by the worker and the inline fallback (#729 FR4). */
export const decodeModelGlb = (bytes: Uint8Array, preserveNodeTransforms: boolean): Promise<GlbModel> =>
  loadGlb(bytes, { preserveNodeTransforms });

/** Every distinct buffer behind a model's typed arrays, for a transfer list. */
export const modelTransferables = (model: GlbModel): ArrayBuffer[] => {
  const buffers = new Set<ArrayBuffer>();
  for (const p of model.primitives) {
    for (const a of [p.positions, p.normals, p.indices, p.nodeWorldMatrix, p.pivotWorldMatrix]) {
      if (a && a.buffer instanceof ArrayBuffer) buffers.add(a.buffer);
    }
  }
  return [...buffers];
};

/**
 * Pure helper so the inline fallback and the worker share the same pipeline.
 * Returns the merged mesh + the primitive-0 base colour. The caller is
 * responsible for transferring / registering the buffers.
 */
/**
 * The kit id behind a decode id: `.lod1` and `.lod0_hq` rungs share their
 * model's species. #1185 — the HQ rung used to miss the evergreen list, so a
 * close-up pine thinned like an oak in winter.
 */
export const kitBaseId = (id: string): string => id.replace(/\.(lod1|lod0_hq|far)$/, '');

/**
 * The colours and texcoords a look gives a merged model.
 * #847 FR3/FR5 — tier-e trees: species crowns flagged for the shader,
 * trunks lifted by the old gain (replacing the blanket 3.5x on leaves).
 * #1132 — tier-f distant landscape: leaves take the same crownColour as
 * tier-e, stone/scree gets a milder TIER_F_ROCK_GAIN so the hills stop
 * reading as a blotchy, ACES-crushed halftone against the sky.
 */
const tonedLook = (merged: MergedSceneryMesh, look: SceneryLook, id: string): { colors: Float32Array; uvs: Float32Array } =>
  look === 'vegetation' || look === 'vegetation-bark' || look === 'vegetation-tone' || look === 'vegetation-bark-tone'
    ? vegetationLook(merged.colors, merged.uvs, EVERGREEN_KIT_IDS.includes(kitBaseId(id)), merged.leafRoles, look.startsWith('vegetation-bark'), barkMeanFor(kitBaseId(id)), look.endsWith('-tone'))
    : look === 'turf'
      ? { colors: regrassColours(merged.colors), uvs: merged.uvs }
      : TIER_F_LOOKS.includes(look)
      ? tierFLook(merged.colors, merged.uvs, merged.leafRoles, EVERGREEN_KIT_IDS.includes(kitBaseId(id)), look.includes('-ground'), look.endsWith('-core'))
      : { colors: merged.colors, uvs: merged.uvs };

export const decodeSceneryGlb = async (
  bytes: Uint8Array,
  look: SceneryLook,
  /** The kit id (its `.lod1` / `.lod0_hq` suffix ignored): picks evergreen crowns (#847 FR4). */
  id = '',
): Promise<{
  positions: Float32Array;
  normals: Float32Array;
  indices: Uint16Array | Uint32Array;
  colors: Float32Array;
  baseColor: [number, number, number, number];
  uvs: Float32Array;
  /** #1040 FR1 — the baked per-vertex AO (1 = open). */
  ao: Float32Array;
  albedo?: GlbTextureRef;
  normalMap?: GlbTextureRef;
}> => {
  const model = await loadGlb(bytes);
  const merged = mergeSceneryPrimitives(model.primitives);
  const toned = tonedLook(merged, look, id);
  // `glass-variety` — a building's panes each get an id the shader can hash
  // (read only under the flag; vegetation and landscape have no glass).
  if (look === 'none') {
    markWindowPanes(merged);
    // `eave-cornices` — a building's walls marked with their depth below the eave.
    markWallEaves(merged);
    // `roof-eaves` — its pitched slopes marked with their height above the eave.
    markRoofEaves(merged);
  }
  // `town-furniture` — the lamps' glass lights at dusk.
  if (LAMP_IDS.has(kitBaseId(id))) markLampGlass(merged.colors, toned.uvs);
  const colors = toned.colors;
  const baseColor = (model.primitives[0]?.baseColor ?? [1, 1, 1, 1]) as [
    number,
    number,
    number,
    number,
  ];
  return {
    positions: merged.positions,
    normals: merged.normals,
    indices: merged.indices,
    colors,
    baseColor,
    uvs: toned.uvs,
    ao: merged.ao,
    ...(merged.albedo ? { albedo: merged.albedo } : {}),
    ...(merged.normalMap ? { normalMap: merged.normalMap } : {}),
  };
};

/**
 * The worker's reply to a decode, and the buffers it transfers (each once):
 * every array the main thread rebuilds, the baked AO included (#1040 FR1 —
 * it was merged and then left behind, so no kit AO ever reached the GPU).
 */
export const decodeOkPayload = (
  requestId: number,
  id: string,
  decoded: Awaited<ReturnType<typeof decodeSceneryGlb>>,
): { payload: GlbDecodeOk; transfers: ArrayBuffer[] } => {
  const transfers: ArrayBuffer[] = [];
  const add = (b: ArrayBufferLike): void => {
    if (b instanceof ArrayBuffer && !transfers.includes(b)) transfers.push(b);
  };
  for (const a of [decoded.positions, decoded.normals, decoded.indices, decoded.colors, decoded.uvs, decoded.ao]) add(a.buffer);
  const payload: GlbDecodeOk = {
    type: 'ok',
    requestId,
    id,
    positions: decoded.positions.buffer,
    normals: decoded.normals.buffer,
    indices: decoded.indices.buffer,
    indicesIs32: decoded.indices instanceof Uint32Array,
    colors: decoded.colors.buffer,
    baseColor: decoded.baseColor,
    uvs: decoded.uvs.buffer,
    ao: decoded.ao.buffer,
    ...(decoded.albedo ? { albedo: decoded.albedo } : {}),
    ...(decoded.normalMap ? { normalMap: decoded.normalMap } : {}),
  };
  return { payload, transfers };
};

// The branch below runs only inside a Worker. Guard the registration so the
// module can also be imported from the main thread (the inline fallback does
// that) without hijacking the host's `onmessage`. `self.importScripts` exists
// in Dedicated/SharedWorker scopes but not on `window`, so it is a reliable
// cheap test. We keep `self` typed loosely to avoid pulling the `WebWorker`
// lib into every file that transitively imports this module.
interface WorkerScope {
  importScripts?: unknown;
  postMessage(data: unknown, transfer?: ArrayBuffer[]): void;
  addEventListener(type: 'message', handler: (event: MessageEvent) => void): void;
}
const workerScope = typeof self !== 'undefined' ? (self as unknown as WorkerScope) : null;
const isWorkerScope =
  workerScope !== null &&
  typeof workerScope.importScripts !== 'undefined' &&
  typeof workerScope.postMessage === 'function' &&
  typeof window === 'undefined';

if (isWorkerScope && workerScope) {
  workerScope.addEventListener('message', (event: MessageEvent) => {
    const modelReq = event.data as GlbModelRequest | undefined;
    if (modelReq?.type === 'decode-model') {
      void (async () => {
        try {
          const res = await fetch(modelReq.url);
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          const model = await decodeModelGlb(new Uint8Array(await res.arrayBuffer()), modelReq.preserveNodeTransforms);
          const payload: GlbModelOk = { type: 'model-ok', requestId: modelReq.requestId, model };
          workerScope.postMessage(payload, modelTransferables(model));
        } catch (err) {
          const payload: GlbDecodeErr = {
            type: 'err',
            requestId: modelReq.requestId,
            id: modelReq.url,
            message: err instanceof Error ? err.message : String(err),
          };
          workerScope.postMessage(payload);
        }
      })();
      return;
    }
    const req = event.data as GlbDecodeRequest | undefined;
    if (!req || req.type !== 'decode') return;
    void (async () => {
      try {
        const res = await fetch(req.url);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const bytes = new Uint8Array(await res.arrayBuffer());
        const decoded = await decodeSceneryGlb(bytes, req.look, req.id);
        const { payload, transfers } = decodeOkPayload(req.requestId, req.id, decoded);
        workerScope.postMessage(payload, transfers);
      } catch (err) {
        const payload: GlbDecodeErr = {
          type: 'err',
          requestId: req.requestId,
          id: req.id,
          message: err instanceof Error ? err.message : String(err),
        };
        workerScope.postMessage(payload);
      }
    })();
  });
}
