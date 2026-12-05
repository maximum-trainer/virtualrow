/**
 * Merge a GLB model's primitives into the single vertex/index/colour set the
 * scenery-mesh pass draws per instance.
 *
 * The GLB kit is flat-colour PBR (one `baseColor` per primitive, no textures).
 * glTF splits a model into one primitive per material — trunk vs leaves, walls
 * vs roof vs windows — so a faithful render needs each primitive's own colour.
 * The engine draws a model as one instanced mesh, so we bake the per-primitive
 * colour into a per-VERTEX colour attribute here rather than carrying a single
 * uniform colour (which collapsed every part to primitive-0's colour and made
 * buildings/landform read as one pale block).
 */

import type { GlbPrimitive, GlbTextureRef } from '../../scenery/glbLoader';
import {
  LEAF_CODE_DECIDUOUS,
  LEAF_CODE_EVERGREEN,
  crownColour,
  isLeafColour,
} from '../../scenery/vegetationPalette';

export interface MergedSceneryMesh {
  /** Interleaved vec3, all primitives concatenated. */
  positions: Float32Array;
  /** Interleaved vec3, matching `positions`. */
  normals: Float32Array;
  /** Indices offset per primitive by its vertex base. */
  indices: Uint16Array | Uint32Array;
  /** vec4 per vertex: the owning primitive's `baseColor`. */
  colors: Float32Array;
  /**
   * #846 FR5 — vec3 per vertex: TEXCOORD_0 and 1 where the primitive samples
   * the model's albedo texture, (0, 0, 0) where it keeps its flat colour.
   */
  uvs: Float32Array;
  /** #846 FR5, D4-a — the model's albedo (and normal) image, from its first textured primitive. */
  albedo?: GlbTextureRef;
  normalMap?: GlbTextureRef;
  /**
   * #1040 FR1 — one scalar per vertex of baked ambient occlusion in [0, 1]
   * (1.0 = fully open). Primitives that do not carry `ao` default to 1.0,
   * so a merged mesh built from an unbaked kit rung renders identically
   * to the pre-#1040 behaviour. The scenery mesh pass binds this to vertex
   * slot 4; the shader applies `color *= mix(1.0, ao, aoStrength)`.
   */
  ao: Float32Array;
}

/**
 * #847 FR3, FR5 / #1040 FR3 — a kit tree's colours: each leaf vertex takes
 * its species' crown colour at a display-referred brightness (see
 * {@link crownColour}) and is flagged in the third UV lane (2 deciduous,
 * 3 evergreen) so the shader jitters and seasons it. Trunks (and any other
 * non-leaf vertex) keep their authored linear albedo unchanged.
 *
 * #1040 FR3 retired the per-vertex `VEGETATION_ALBEDO_GAIN` (3.5×) that used
 * to lift trunks here: the whole scene is now lifted into ACES's useful
 * range by a single pre-tonemap `SCENE_EXPOSURE` multiply in the composite
 * (postFxMath.ts), so a trunk's authored linear brown reaches the same
 * pre-ACES value through the scene exposure rather than a CPU multiply, and
 * the lift reaches every tier instead of tier-E vegetation alone. Leaves
 * stay put because `CROWN_LUMINANCE` was divided by the same factor. Pure.
 */
export const vegetationLook = (
  colors: Float32Array,
  uvs: Float32Array,
  evergreen: boolean,
): { colors: Float32Array; uvs: Float32Array } => {
  const outColors = new Float32Array(colors);
  const outUvs = new Float32Array(uvs);
  const code = evergreen ? LEAF_CODE_EVERGREEN : LEAF_CODE_DECIDUOUS;
  for (let v = 0; v * 4 + 3 < colors.length; v += 1) {
    const c: [number, number, number] = [colors[v * 4], colors[v * 4 + 1], colors[v * 4 + 2]];
    if (!isLeafColour(c)) continue; // trunk / non-leaf: authored albedo, lifted by the scene exposure
    outColors.set(crownColour(c), v * 4);
    outColors[v * 4 + 3] = colors[v * 4 + 3];
    outUvs[v * 3 + 2] = code;
  }
  return { colors: outColors, uvs: outUvs };
};

export const mergeSceneryPrimitives = (
  primitives: readonly GlbPrimitive[],
): MergedSceneryMesh => {
  let posTotal = 0;
  let nrmTotal = 0;
  let idxTotal = 0;
  for (const p of primitives) {
    posTotal += p.positions.length;
    nrmTotal += p.normals.length;
    idxTotal += p.indices.length;
  }
  const vertexCount = posTotal / 3;

  const positions = new Float32Array(posTotal);
  const normals = new Float32Array(nrmTotal);
  const colors = new Float32Array(vertexCount * 4);
  const uvs = new Float32Array(vertexCount * 3);
  // #1040 FR1 — default each vertex to AO = 1.0 (no occlusion); primitives
  // that carry a baked `_AO` attribute overwrite their slice below.
  const ao = new Float32Array(vertexCount);
  ao.fill(1);
  const textured = primitives.find((p) => p.baseColorTexture && p.uvs);
  // 16-bit indices overflow once the merged model passes 65 536 vertices, so
  // widen if any primitive already needs 32-bit or the merged count demands it.
  const needs32 =
    vertexCount > 65535 || primitives.some((p) => p.indices instanceof Uint32Array);
  const indices = needs32 ? new Uint32Array(idxTotal) : new Uint16Array(idxTotal);

  let pOff = 0;
  let nOff = 0;
  let iOff = 0;
  let cOff = 0;
  let vertBase = 0;
  for (const p of primitives) {
    positions.set(p.positions, pOff);
    normals.set(p.normals, nOff);
    for (let i = 0; i < p.indices.length; i += 1) indices[iOff + i] = p.indices[i] + vertBase;
    const primVerts = p.positions.length / 3;
    // A primitive samples the texture when it points at the model's one
    // albedo image (D4-a: one albedo slot a kit entry).
    if (p.uvs && p.baseColorTexture && textured && sameImage(p.baseColorTexture, textured.baseColorTexture!)) {
      for (let v = 0; v < primVerts; v += 1) {
        uvs[(vertBase + v) * 3] = p.uvs[v * 2];
        uvs[(vertBase + v) * 3 + 1] = p.uvs[v * 2 + 1];
        uvs[(vertBase + v) * 3 + 2] = 1;
      }
    }
    const [r, g, b, a] = p.baseColor;
    for (let v = 0; v < primVerts; v += 1) {
      colors[cOff] = r;
      colors[cOff + 1] = g;
      colors[cOff + 2] = b;
      colors[cOff + 3] = a;
      cOff += 4;
    }
    // #1040 FR1 — overwrite this primitive's AO slice when the GLB carries
    // a baked `_AO` attribute; otherwise the pre-filled 1.0 default holds.
    if (p.ao && p.ao.length === primVerts) {
      ao.set(p.ao, vertBase);
    }
    pOff += p.positions.length;
    nOff += p.normals.length;
    iOff += p.indices.length;
    vertBase += primVerts;
  }

  const merged: MergedSceneryMesh = { positions, normals, indices, colors, uvs, ao };
  if (textured) {
    merged.albedo = textured.baseColorTexture;
    if (textured.normalTexture) merged.normalMap = textured.normalTexture;
  }
  return merged;
};

const sameImage = (a: GlbTextureRef, b: GlbTextureRef): boolean =>
  a === b || (a.uri !== undefined && a.uri === b.uri) || (a.bytes !== undefined && a.bytes === b.bytes);
