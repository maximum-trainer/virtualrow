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

import { PANE_ID_BUCKETS, PANE_V_PAD } from '../../scenery/windowDetail';
import type { GlbPrimitive, GlbTextureRef } from '../../scenery/glbLoader';
import {
  LEAF_CARD_CODE_OFFSET,
  LEAF_CARD_MARK,
  LEAF_CODE_DECIDUOUS,
  LEAF_CODE_EVERGREEN,
  barkColour, crownColour, speciesLuminance,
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
  albedo?: GlbTextureRef | undefined;
  normalMap?: GlbTextureRef;
  /**
   * #1040 FR1 — one scalar per vertex of baked ambient occlusion in [0, 1]
   * (1.0 = fully open). Primitives that do not carry `ao` default to 1.0,
   * so a merged mesh built from an unbaked kit rung renders identically
   * to the pre-#1040 behaviour. The scenery mesh pass binds this to vertex
   * slot 4; the shader applies `color *= mix(1.0, ao, aoStrength)`.
   */
  ao: Float32Array;
  /**
   * #1185 FR2 — one byte per vertex: what its primitive's material was
   * tagged by the asset pipeline. {@link LEAF_ROLE_LEAF}, {@link LEAF_ROLE_WOOD},
   * or {@link LEAF_ROLE_UNKNOWN} where it says neither.
   */
  leafRoles: Uint8Array;
}

export const LEAF_ROLE_UNKNOWN = 0;
export const LEAF_ROLE_LEAF = 1;
export const LEAF_ROLE_WOOD = 2;
/** `card-ground` — a card model's kept kit ground: untagged, ground under the flag. */
export const LEAF_ROLE_CARD_GROUND = 3;
/** `card-core-shade` — a card strip's solid core: a leaf, shaded under the flag. */
export const LEAF_ROLE_CARD_CORE = 4;
/**
 * `card-core-shade` — the core's share of a crown's brightness. Lifted to
 * crown brightness like any leaf, the core matched the cards, which their
 * baked AO then darkened: a strip seen near read as light domes under dark
 * blotches, a canopy lit from inside.
 */
export const CARD_CORE_SHADE = 0.45;

/**
 * #1185 FR2 — is vertex `v` foliage? The pipeline's tag when there is one;
 * the authored colour only for a material it did not tag.
 */
const isLeafVertex = (roles: Uint8Array | undefined, v: number, c: readonly [number, number, number], cardGround = false): boolean => {
  const role = roles?.[v] ?? LEAF_ROLE_UNKNOWN;
  if (role === LEAF_ROLE_LEAF || role === LEAF_ROLE_CARD_CORE) return true;
  if (role === LEAF_ROLE_WOOD) return false;
  if (role === LEAF_ROLE_CARD_GROUND && cardGround) return false;
  return isLeafColour(c);
};

/**
 * Brightness gain applied to the tier-E vegetation GLBs' albedos.
 *
 * The kit's tree/ground-cover GLBs carry physically-correct LINEAR base
 * colours (leaf ≈ [0.05, 0.15, 0.03], trunk ≈ [0.10, 0.07, 0.04]). The scene
 * renders to an HDR target and the composite's ACES tone-map has a shallow
 * slope near zero, so those low linear values are crushed toward black — a
 * sunlit GLB oak leaf lands around g ≈ 0.21 and a shadowed one near g ≈ 0.06,
 * so the detailed kit trees read as dark muddy blobs next to the procedural
 * flora, whose palettes are authored ~6–10× brighter (crown ≈ [0.42, 0.60,
 * 0.30]) and tone-map to a clear green. Lifting the vegetation albedos into
 * the same effective range makes the two tree systems match: green leaves +
 * brown trunks instead of near-black.
 *
 * Scoped to tier-E (vegetation/ground-cover) only — buildings (tier-D) carry
 * a mix of already-bright surfaces (clapboard walls ≈ 0.78–0.91) that a
 * blanket gain would blow out.
 */
export const VEGETATION_ALBEDO_GAIN = 3.5;

/**
 * #1132 — brightness lift applied to tier-F distant-landscape GLBs' non-leaf
 * vertices (rock, scree, ridge, skyline-strip). Mirrors the tier-E problem:
 * the kit authored physically-correct linear albedos for stone and soil
 * (around 0.05–0.20) that ACES tone-mapping crushes to a muddy, blotchy
 * read against the sky. A milder gain than tier-E's 3.5× is used because
 * tier-F mixes in bright surfaces (snowcap, white walls on far villages)
 * that would otherwise clip. Leaf-coloured vertices on tier-F treelines
 * take the same `crownColour` treatment as tier-E instead, so a hillside-
 * wooded GLB reads consistently with the near trees.
 */
export const TIER_F_ROCK_GAIN = 1.8;

/**
 * Scale a merged mesh's per-vertex RGB by `gain`, leaving alpha untouched.
 * Pure — returns a new buffer so callers can keep the raw colours for the
 * depth/shadow path. Values may exceed 1; the HDR target carries them and the
 * tone-map brings them back into range.
 */
export const scaleMeshColors = (colors: Float32Array, gain: number): Float32Array => {
  const out = new Float32Array(colors.length);
  for (let i = 0; i + 3 < colors.length; i += 4) {
    out[i] = colors[i]! * gain;
    out[i + 1] = colors[i + 1]! * gain;
    out[i + 2] = colors[i + 2]! * gain;
    out[i + 3] = colors[i + 3]!;
  }
  return out;
};

/** The third-UV-lane code of a textured vertex (`sceneryMesh.wgsl`: uv.z 1). */
export const BARK_TEXTURED_MARK = 1;

/** {@link barkColour}, divided by its texture's mean when the vertex is textured. Pure. */
export const barkNaturalColour = (
  authored: readonly [number, number, number],
  textureMean: readonly [number, number, number] | undefined,
): [number, number, number] => {
  const bark = barkColour(authored);
  if (!textureMean) return bark;
  return [bark[0] / Math.max(textureMean[0], 0.02), bark[1] / Math.max(textureMean[1], 0.02), bark[2] / Math.max(textureMean[2], 0.02)];
};

/** {@link scaleMeshColors} with a gain per channel, alpha untouched. Pure. */
export const scaleMeshChannels = (colors: Float32Array, gain: readonly [number, number, number]): Float32Array => {
  const out = new Float32Array(colors.length);
  for (let i = 0; i + 3 < colors.length; i += 4) {
    out[i] = colors[i]! * gain[0];
    out[i + 1] = colors[i + 1]! * gain[1];
    out[i + 2] = colors[i + 2]! * gain[2];
    out[i + 3] = colors[i + 3]!;
  }
  return out;
};

/**
 * #847 FR3, FR5 — a kit tree's colours: each leaf vertex takes its species'
 * crown colour at a display-referred brightness and is flagged in the third
 * UV lane (2 deciduous, 3 evergreen) so the shader jitters and seasons it;
 * the trunk keeps the old {@link VEGETATION_ALBEDO_GAIN}. Pure.
 */
export const vegetationLook = (
  colors: Float32Array,
  uvs: Float32Array,
  evergreen: boolean,
  roles?: Uint8Array,
  /** `bark-natural` — wood-tagged vertices take {@link barkColour}, not the 3.5× lift. */
  barkNatural = false,
  /**
   * `bark-natural` — the linear mean of the trunk's bark texture: a textured
   * wood vertex (uv.z 1) divides by it, so texel × colour averages the bark.
   */
  barkTextureMean?: readonly [number, number, number],
  /** `species-tone` — crowns as dark or light as their species ({@link speciesLuminance}). */
  speciesTone = false,
): { colors: Float32Array; uvs: Float32Array } => {
  const outColors = new Float32Array(colors.length);
  const outUvs = new Float32Array(uvs);
  const code = evergreen ? LEAF_CODE_EVERGREEN : LEAF_CODE_DECIDUOUS;
  for (let v = 0; v * 4 + 3 < colors.length; v += 1) {
    const c: [number, number, number] = [colors[v * 4]!, colors[v * 4 + 1]!, colors[v * 4 + 2]!];
    const leaf = isLeafVertex(roles, v, c);
    const out = leaf
      ? speciesTone ? crownColour(c, speciesLuminance(c)) : crownColour(c)
      : barkNatural && roles?.[v] === LEAF_ROLE_WOOD
        ? barkNaturalColour(c, uvs[v * 3 + 2] === BARK_TEXTURED_MARK ? barkTextureMean : undefined)
        : [c[0] * VEGETATION_ALBEDO_GAIN, c[1] * VEGETATION_ALBEDO_GAIN, c[2] * VEGETATION_ALBEDO_GAIN];
    outColors.set(out, v * 4);
    outColors[v * 4 + 3] = colors[v * 4 + 3]!;
    if (leaf) outUvs[v * 3 + 2] = uvs[v * 3 + 2] === LEAF_CARD_MARK ? code + LEAF_CARD_CODE_OFFSET : code;
  }
  return { colors: outColors, uvs: outUvs };
};

/**
 * #1132 — tier-F distant-landscape look: leaf vertices (treelines, wooded
 * hillsides) take the {@link crownColour} treatment so they read like the
 * near trees; non-leaf vertices (stone, scree, snowcap) get
 * {@link TIER_F_ROCK_GAIN}. The leaf vertices are also tagged
 * `LEAF_CODE_DECIDUOUS` in the third UV lane so the vegetation shader
 * applies its seasonal jitter and rim-light paths, keeping foliage look
 * continuous across the LOD seam between tier-E and tier-F. An evergreen
 * model (the reed margin) takes `LEAF_CODE_EVERGREEN`, and a leaf card keeps
 * its card code, as in {@link vegetationLook}. Pure.
 */
export const tierFLook = (
  colors: Float32Array,
  uvs: Float32Array,
  roles?: Uint8Array,
  evergreen = false,
  /**
   * `card-ground` — a card model's kept ground (the reed fringe's sedge mat)
   * is ground: lit and dried as the bank's grass, not lifted and seasoned as
   * a crown (a lime strip at every waterline the fringe lines).
   */
  cardGround = false,
  /** `card-core-shade` — a card strip's core darker than its cards ({@link CARD_CORE_SHADE}). */
  coreShade = false,
): { colors: Float32Array; uvs: Float32Array } => {
  const outColors = new Float32Array(colors.length);
  const outUvs = new Float32Array(uvs);
  const code = evergreen ? LEAF_CODE_EVERGREEN : LEAF_CODE_DECIDUOUS;
  for (let v = 0; v * 4 + 3 < colors.length; v += 1) {
    const c: [number, number, number] = [colors[v * 4]!, colors[v * 4 + 1]!, colors[v * 4 + 2]!];
    const leaf = isLeafVertex(roles, v, c, cardGround);
    const crown = leaf ? crownColour(c) : null;
    const k = coreShade && roles?.[v] === LEAF_ROLE_CARD_CORE ? CARD_CORE_SHADE : 1;
    const out = crown ? [crown[0] * k, crown[1] * k, crown[2] * k] : [c[0] * TIER_F_ROCK_GAIN, c[1] * TIER_F_ROCK_GAIN, c[2] * TIER_F_ROCK_GAIN];
    outColors.set(out, v * 4);
    outColors[v * 4 + 3] = colors[v * 4 + 3]!;
    // `foliage-cards` — a card leaf (the reed margin) stays a card.
    if (leaf) outUvs[v * 3 + 2] = uvs[v * 3 + 2] === LEAF_CARD_MARK ? code + LEAF_CARD_CODE_OFFSET : code;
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
  const leafRoles = new Uint8Array(vertexCount);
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
    for (let i = 0; i < p.indices.length; i += 1) indices[iOff + i] = p.indices[i]! + vertBase;
    const primVerts = p.positions.length / 3;
    // A primitive samples the texture when it points at the model's one
    // albedo image (D4-a: one albedo slot a kit entry).
    if (p.uvs && p.baseColorTexture && textured && sameImage(p.baseColorTexture, textured.baseColorTexture!)) {
      for (let v = 0; v < primVerts; v += 1) {
        uvs[(vertBase + v) * 3] = p.uvs[v * 2]!;
        uvs[(vertBase + v) * 3 + 1] = p.uvs[v * 2 + 1]!;
        uvs[(vertBase + v) * 3 + 2] = p.leafCard ? LEAF_CARD_MARK : 1;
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
    if (p.leafRole) {
      leafRoles.fill(p.leafRole === 'leaf' ? (p.cardCore === true ? LEAF_ROLE_CARD_CORE : LEAF_ROLE_LEAF) : LEAF_ROLE_WOOD, vertBase, vertBase + primVerts);
    } else if (p.cardGround === true) {
      leafRoles.fill(LEAF_ROLE_CARD_GROUND, vertBase, vertBase + primVerts);
    }
    pOff += p.positions.length;
    nOff += p.normals.length;
    iOff += p.indices.length;
    vertBase += primVerts;
  }

  const merged: MergedSceneryMesh = { positions, normals, indices, colors, uvs, ao, leafRoles };
  if (textured) {
    merged.albedo = textured.baseColorTexture;
    if (textured.normalTexture) merged.normalMap = textured.normalTexture;
  }
  return merged;
};

const sameImage = (a: GlbTextureRef, b: GlbTextureRef): boolean =>
  a === b || (a.uri !== undefined && a.uri === b.uri) || (a.bytes !== undefined && a.bytes === b.bytes);

/**
 * The CPU twin of `sceneryMesh.wgsl`'s `isWindow`: the kit's sentinel glass
 * (`OSM_COM_GLAZE`, linear 0.014 / 0.065 / 0.392) and no other kit colour.
 */
export const isKitWindowColour = (r: number, g: number, b: number): boolean => b > 0.3 && b > g * 4.5 && b > r * 10;

export { PANE_ID_BUCKETS, PANE_V_PAD };

/** A pane's id in (0, 1) from its packed `uv.y` (`window-detail`, see `scenery/windowDetail.ts`). */
export const paneIdOf = (uvY: number): number => (Math.floor(uvY) + 0.5) / PANE_ID_BUCKETS;

/** A pane's height coordinate (0 bottom, 1 top) from its packed `uv.y`. */
export const paneVOf = (uvY: number): number => (uvY - Math.floor(uvY) - PANE_V_PAD) / (1 - 2 * PANE_V_PAD);

/**
 * `glass-variety` / `window-detail` — numbers each window pane of a kit
 * model: the vertices of the kit's sentinel glass joined through the
 * triangles they share, so a pane's face is one group. Each group's id is a
 * value hashed from its centre, so a rung that repeats the window repeats its
 * id; the shader hashes it with the instance's seed (`sceneryMesh.wgsl`).
 *
 * Each vertex also gets where it sits on its pane: `u` along the wall
 * (`uv.x`) and `v` up it (packed with the id in `uv.y`, `paneIdOf` /
 * `paneVOf`), from the pane's own plane, so the decoded scale or a quantized
 * rung does not matter. A pane that faces up or down (a skylight) gets one
 * `u` for all its corners: the shader reads no span and draws it plain.
 * Flat vertices only (`uv.z` 0): a textured one keeps its (u, v). In place.
 */
export const markWindowPanes = (mesh: MarkableMesh): void => {
  const count = mesh.positions.length / 3;
  const uf = vertexUnionFind(count);
  const triangleNormals = joinPaneTriangles(mesh, uf);
  const groups = collectPaneGroups(mesh, count, uf.find, foldGroupNormals(mesh, triangleNormals, uf.find));
  writePaneMarks(mesh, count, uf.find, groups);
};

/** The fields `markWindowPanes`, `markWallEaves` and `markRoofEaves` read and write. */
type MarkableMesh = Pick<MergedSceneryMesh, 'positions' | 'indices' | 'colors' | 'uvs'>;

type Vec3 = [number, number, number];

/** A union-find over a mesh's vertices: `parent` is written by the caller's unions, `find` compresses paths. */
interface VertexUnionFind {
  parent: Int32Array;
  find: (v: number) => number;
}

const vertexUnionFind = (count: number): VertexUnionFind => {
  const parent = new Int32Array(count).map((_, i) => i);
  const find = (v: number): number => {
    let r = v;
    while (parent[r]! !== r) r = parent[r]!;
    let c = v;
    while (parent[c]! !== r) {
      const next = parent[c]!;
      parent[c] = r;
      c = next;
    }
    return r;
  };
  return { parent, find };
};

/** The cross product of a triangle's edges (a→b) × (a→c): its normal, twice its area long. */
const triangleCross = (pos: Float32Array, a: number, b: number, c: number): Vec3 => {
  const e1 = [pos[b * 3]! - pos[a * 3]!, pos[b * 3 + 1]! - pos[a * 3 + 1]!, pos[b * 3 + 2]! - pos[a * 3 + 2]!];
  const e2 = [pos[c * 3]! - pos[a * 3]!, pos[c * 3 + 1]! - pos[a * 3 + 1]!, pos[c * 3 + 2]! - pos[a * 3 + 2]!];
  return [e1[1]! * e2[2]! - e1[2]! * e2[1]!, e1[2]! * e2[0]! - e1[0]! * e2[2]!, e1[0]! * e2[1]! - e1[1]! * e2[0]!];
};

/** A flat (untextured) vertex in the kit's sentinel glass. */
const isPaneVertex = (mesh: MarkableMesh, v: number): boolean =>
  mesh.uvs[v * 3 + 2] === 0 && isKitWindowColour(mesh.colors[v * 4]!, mesh.colors[v * 4 + 1]!, mesh.colors[v * 4 + 2]!);

/**
 * Joins the vertices of each triangle that starts on a pane vertex into one
 * group, and returns each such triangle's normal (area-weighted), by its
 * first index's offset.
 */
const joinPaneTriangles = (mesh: MarkableMesh, { parent, find }: VertexUnionFind): Map<number, Vec3> => {
  const normals = new Map<number, Vec3>();
  for (let t = 0; t + 2 < mesh.indices.length; t += 3) {
    const a = mesh.indices[t]!;
    if (!isPaneVertex(mesh, a)) continue;
    const b = mesh.indices[t + 1]!;
    const c = mesh.indices[t + 2]!;
    const ra = find(a);
    parent[find(b)] = ra;
    parent[find(c)] = ra;
    normals.set(t, triangleCross(mesh.positions, a, b, c));
  }
  return normals;
};

/** Sums the per-triangle normals into their final group roots. */
const foldGroupNormals = (mesh: MarkableMesh, normals: Map<number, Vec3>, find: (v: number) => number): Map<number, Vec3> => {
  const groupNormal = new Map<number, Vec3>();
  for (const [t, n] of normals) {
    const r = find(mesh.indices[t]!);
    const acc = groupNormal.get(r) ?? [0, 0, 0];
    acc[0] += n[0];
    acc[1] += n[1];
    acc[2] += n[2];
    groupNormal.set(r, acc);
  }
  return groupNormal;
};

/** A pane: its vertices' summed centre and count, its wall's horizontal, and its span along and up it. */
interface PaneGroup { sum: [number, number, number, number]; hx: number; hz: number; flat: boolean; min: [number, number]; max: [number, number] }

/** An empty pane facing `normal`: flat when it faces up or down (a skylight). */
const newPaneGroup = ([nx, ny, nz]: Vec3): PaneGroup => {
  const len = Math.hypot(nx, ny, nz);
  const flat = len === 0 || Math.abs(ny) > 0.7 * len;
  // The wall's horizontal: up × n, in the xz plane.
  const hl = Math.hypot(nx, nz) || 1;
  return { sum: [0, 0, 0, 0], hx: nz / hl, hz: -nx / hl, flat, min: [Infinity, Infinity], max: [-Infinity, -Infinity] };
};

/** Every pane group with its centre and its span along and up its wall. */
const collectPaneGroups = (mesh: MarkableMesh, count: number, find: (v: number) => number, groupNormal: Map<number, Vec3>): Map<number, PaneGroup> => {
  const pos = mesh.positions;
  const groups = new Map<number, PaneGroup>();
  for (let v = 0; v < count; v += 1) {
    if (!isPaneVertex(mesh, v)) continue;
    const r = find(v);
    let g = groups.get(r);
    if (!g) {
      g = newPaneGroup(groupNormal.get(r) ?? [0, 0, 0]);
      groups.set(r, g);
    }
    const x = pos[v * 3]!;
    const y = pos[v * 3 + 1]!;
    const z = pos[v * 3 + 2]!;
    g.sum[0] += x;
    g.sum[1] += y;
    g.sum[2] += z;
    g.sum[3] += 1;
    const along = x * g.hx + z * g.hz;
    g.min[0] = Math.min(g.min[0], along);
    g.max[0] = Math.max(g.max[0], along);
    g.min[1] = Math.min(g.min[1], y);
    g.max[1] = Math.max(g.max[1], y);
  }
  return groups;
};

/** A pane's id bucket, hashed from its centre. */
const paneIdBucket = ([x, y, z, n]: [number, number, number, number]): number => {
  const h = Math.sin((x / n) * 12.9898 + (y / n) * 78.233 + (z / n) * 37.719) * 43758.5453;
  return Math.min(PANE_ID_BUCKETS - 1, Math.floor((h - Math.floor(h)) * PANE_ID_BUCKETS));
};

/** Writes each pane vertex's `u` along its pane and its id and `v` packed in `uv.y`. */
const writePaneMarks = (mesh: MarkableMesh, count: number, find: (v: number) => number, groups: Map<number, PaneGroup>): void => {
  const pos = mesh.positions;
  for (let v = 0; v < count; v += 1) {
    if (!isPaneVertex(mesh, v)) continue;
    const g = groups.get(find(v))!;
    const id = paneIdBucket(g.sum);
    const spanU = g.max[0] - g.min[0];
    const spanV = g.max[1] - g.min[1];
    const along = pos[v * 3]! * g.hx + pos[v * 3 + 2]! * g.hz;
    const u = g.flat || spanU <= 0 ? 0.5 : (along - g.min[0]) / spanU;
    const vv = g.flat || spanV <= 0 ? 0.5 : (pos[v * 3 + 1]! - g.min[1]) / spanV;
    mesh.uvs[v * 3] = u;
    mesh.uvs[v * 3 + 1] = id + PANE_V_PAD + vv * (1 - 2 * PANE_V_PAD);
  }
};

/** `uv.x` on a roof-slope vertex `markRoofEaves` marked (no texcoord takes it). */
export const ROOF_EAVE_MARK = -9;

/**
 * `roof-eaves` — marks each vertex of a building's pitched roof slopes (a
 * model with kit glass) with its height above its own slope's eave line:
 * `uv.x` `ROOF_EAVE_MARK`, `uv.y` the height in model units. A slope is the
 * flat, unglazed, upward triangles between 17 and 72 degrees from the
 * vertical's normal in one plane; its eave is its lowest vertex. The shader
 * draws the fascia and gutter along it, so a roof reads as a roof with an
 * edge, not a sheet. A vertex a wall marked keeps the wall's mark. In place.
 */
export const markRoofEaves = (mesh: MarkableMesh): void => {
  const count = mesh.positions.length / 3;
  const pos = mesh.positions;
  const flat = (v: number): boolean => mesh.uvs[v * 3 + 2] === 0;
  const glass = (v: number): boolean => isKitWindowColour(mesh.colors[v * 4]!, mesh.colors[v * 4 + 1]!, mesh.colors[v * 4 + 2]!);
  let hasGlass = false;
  for (let v = 0; v < count && !hasGlass; v += 1) hasGlass = flat(v) && glass(v);
  if (!hasGlass) return;
  let lo = Infinity;
  let hi = -Infinity;
  for (let i = 0; i < pos.length; i += 1) {
    lo = Math.min(lo, pos[i]!);
    hi = Math.max(hi, pos[i]!);
  }
  const q = Math.max((hi - lo) * 0.01, 1e-6);
  const planes = new Map<string, { low: number; verts: Set<number> }>();
  for (let t = 0; t + 2 < mesh.indices.length; t += 3) {
    const a = mesh.indices[t]!;
    const b = mesh.indices[t + 1]!;
    const c = mesh.indices[t + 2]!;
    if (!flat(a) || !flat(b) || !flat(c) || glass(a) || glass(b) || glass(c)) continue;
    const e1 = [pos[b * 3]! - pos[a * 3]!, pos[b * 3 + 1]! - pos[a * 3 + 1]!, pos[b * 3 + 2]! - pos[a * 3 + 2]!];
    const e2 = [pos[c * 3]! - pos[a * 3]!, pos[c * 3 + 1]! - pos[a * 3 + 1]!, pos[c * 3 + 2]! - pos[a * 3 + 2]!];
    const nx = e1[1]! * e2[2]! - e1[2]! * e2[1]!;
    const ny = e1[2]! * e2[0]! - e1[0]! * e2[2]!;
    const nz = e1[0]! * e2[1]! - e1[1]! * e2[0]!;
    const len = Math.hypot(nx, ny, nz);
    if (len === 0 || ny < 0.3 * len || ny > 0.95 * len) continue;
    const ux = nx / len;
    const uy = ny / len;
    const uz = nz / len;
    const key = `${Math.round(Math.atan2(uz, ux) * (72 / Math.PI))}:${Math.round(uy * 40)}:${Math.round((ux * pos[a * 3]! + uy * pos[a * 3 + 1]! + uz * pos[a * 3 + 2]!) / q)}`;
    let plane = planes.get(key);
    if (!plane) {
      plane = { low: Infinity, verts: new Set<number>() };
      planes.set(key, plane);
    }
    for (const v of [a, b, c]) {
      plane.verts.add(v);
      plane.low = Math.min(plane.low, pos[v * 3 + 1]!);
    }
  }
  for (const { low, verts } of planes.values()) {
    for (const v of verts) {
      if (mesh.uvs[v * 3] === WALL_EAVE_MARK) continue;
      mesh.uvs[v * 3] = ROOF_EAVE_MARK;
      mesh.uvs[v * 3 + 1] = pos[v * 3 + 1]! - low;
    }
  }
};

/**
 * `eave-cornices` — marks each wall vertex of a building (a model with kit
 * glass) with how far below its wall's eave it is: `uv.x` `WALL_EAVE_MARK` and
 * `uv.y` the eave's height less the vertex's, in model units. A wall is the
 * flat, unglazed triangles facing sideways in one plane (an office facade's
 * strips between its window rows are one wall); its eave is the top of its two vertical ends (the left- and rightmost
 * vertices along it), so a gable end reads its eaves, not its ridge, and its
 * apex goes negative. Linear over a flat wall, so the shader gets the exact
 * depth below the eave from the interpolated value. In place.
 */
/**
 * `uv.x` on a wall vertex `markWallEaves` marked. A plain wall can keep the
 * texture coordinates its GLB shipped with (any value in [0, 1] and beyond),
 * so the mark is a value no texcoord takes; the shader tests
 * `abs(uv.x - WALL_EAVE_MARK) < 0.5`.
 */
export const WALL_EAVE_MARK = -7;

export const markWallEaves = (mesh: MarkableMesh): void => {
  const count = mesh.positions.length / 3;
  if (!hasFlatGlass(mesh, count)) return;
  const { lo, hi } = coordinateRange(mesh.positions);
  // Planes are told apart to a hundredth of the model's size.
  const q = Math.max((hi - lo) * 0.01, 1e-6);
  const scan = scanWallFaces(mesh, count, q);
  // A small board standing proud of the wall (a shutter, a porch post, a
  // door) is no wall: under 1.2 m wide and 3 m tall, it keeps no bands. A
  // bay's side, as narrow but storeys tall, does. The kit is authored in
  // millimetres (a mesh in metres is never 300 units across).
  const metre = hi - lo > 300 ? 1000 : 1;
  const spans = pieceSpans(mesh, scan);
  const board = (v: number): boolean => isBoardPiece(spans.get(scan.find(v))!, metre);
  raiseWallTops(scan, pieceEnds(mesh, scan, spans), board);
  lowerToMansardCurbs(mesh, scan, 4 * q);
  writeWallMarks(mesh, scan, board);
};

const isFlatVertex = (mesh: MarkableMesh, v: number): boolean => mesh.uvs[v * 3 + 2] === 0;

const isGlassVertex = (mesh: MarkableMesh, v: number): boolean =>
  isKitWindowColour(mesh.colors[v * 4]!, mesh.colors[v * 4 + 1]!, mesh.colors[v * 4 + 2]!);

/** Whether any flat vertex is kit glass: a building, not a tree or a lamp. */
const hasFlatGlass = (mesh: MarkableMesh, count: number): boolean => {
  let hasGlass = false;
  for (let v = 0; v < count && !hasGlass; v += 1) hasGlass = isFlatVertex(mesh, v) && isGlassVertex(mesh, v);
  return hasGlass;
};

/** The smallest and largest coordinate on any axis. */
const coordinateRange = (pos: Float32Array): { lo: number; hi: number } => {
  let lo = Infinity;
  let hi = -Infinity;
  for (let i = 0; i < pos.length; i += 1) {
    lo = Math.min(lo, pos[i]!);
    hi = Math.max(hi, pos[i]!);
  }
  return { lo, hi };
};

/** A wall plane: its horizontal (hx, hz), outward normal (ux, uz) and offset, its span along it, the tops at both ends, its foot and its mansard curb. */
interface Wall { hx: number; hz: number; ux: number; uz: number; off: number; min: number; max: number; topMin: number; topMax: number; low: number; curb: number }

/**
 * The wall faces of a mesh: the planes, each wall vertex's plane, the
 * sloped roof faces (by first index offset, for a mansard's curb), and the
 * connected pieces of the wall faces (vertices joined by a triangle): a
 * board is told by its own piece, not by the plane it may share with the
 * frames and shutters across the facade.
 */
interface WallScan {
  walls: Map<string, Wall>;
  wallOf: (Wall | undefined)[];
  roofs: number[];
  find: (v: number) => number;
}

/** How far along its wall a vertex sits. */
const alongWall = (pos: Float32Array, v: number, w: Wall): number => pos[v * 3]! * w.hx + pos[v * 3 + 2]! * w.hz;

/** A flat, unglazed triangle. */
const isPlainTriangle = (mesh: MarkableMesh, a: number, b: number, c: number): boolean =>
  isFlatVertex(mesh, a) && isFlatVertex(mesh, b) && isFlatVertex(mesh, c) && !isGlassVertex(mesh, a) && !isGlassVertex(mesh, b) && !isGlassVertex(mesh, c);

/** The wall plane a sideways face with normal (nx, nz) through vertex `a` lies in, made on first sight. */
const wallPlaneFor = (walls: Map<string, Wall>, pos: Float32Array, a: number, nx: number, nz: number, q: number): Wall => {
  const hl = Math.hypot(nx, nz);
  const ux = nx / hl;
  const uz = nz / hl;
  const key = `${Math.round(Math.atan2(uz, ux) * (72 / Math.PI))}:${Math.round((ux * pos[a * 3]! + uz * pos[a * 3 + 2]!) / q)}`;
  let w = walls.get(key);
  if (!w) {
    w = { hx: uz, hz: -ux, ux, uz, off: ux * pos[a * 3]! + uz * pos[a * 3 + 2]!, min: Infinity, max: -Infinity, topMin: -Infinity, topMax: -Infinity, low: Infinity, curb: Infinity };
    walls.set(key, w);
  }
  return w;
};

/** Sorts each plain triangle into a wall plane or a sloped roof face, joining each wall triangle's vertices into one piece. */
const scanWallFaces = (mesh: MarkableMesh, count: number, q: number): WallScan => {
  const pos = mesh.positions;
  const roofs: number[] = [];
  const walls = new Map<string, Wall>();
  const wallOf = new Array<Wall | undefined>(count);
  const { parent, find } = vertexUnionFind(count);
  for (let t = 0; t + 2 < mesh.indices.length; t += 3) {
    const a = mesh.indices[t]!;
    const b = mesh.indices[t + 1]!;
    const c = mesh.indices[t + 2]!;
    if (!isPlainTriangle(mesh, a, b, c)) continue;
    const [nx, ny, nz] = triangleCross(pos, a, b, c);
    const len = Math.hypot(nx, ny, nz);
    if (len === 0) continue;
    if (Math.abs(ny) > 0.3 * len) {
      // A flat face (a hood's or sill's top or underside, a flat roof) is no
      // mansard slope: only a sloped face may be a curb.
      if (Math.abs(ny) < 0.95 * len) roofs.push(t);
      continue;
    }
    const w = wallPlaneFor(walls, pos, a, nx, nz, q);
    parent[find(b)] = find(a);
    parent[find(c)] = find(a);
    for (const v of [a, b, c]) {
      wallOf[v] = w;
      const h = alongWall(pos, v, w);
      w.min = Math.min(w.min, h);
      w.max = Math.max(w.max, h);
      w.low = Math.min(w.low, pos[v * 3 + 1]!);
    }
  }
  return { walls, wallOf, roofs, find };
};

/** A piece's span along its wall and its height: [min along, max along, min y, max y]. */
type PieceSpan = [number, number, number, number];

/** Per piece (by its root vertex): its span along its wall and its height. */
const pieceSpans = (mesh: MarkableMesh, { wallOf, find }: WallScan): Map<number, PieceSpan> => {
  const pos = mesh.positions;
  const span = new Map<number, PieceSpan>();
  for (let v = 0; v < wallOf.length; v += 1) {
    const w = wallOf[v];
    if (!w) continue;
    const r = find(v);
    const h = alongWall(pos, v, w);
    const y = pos[v * 3 + 1]!;
    const s = span.get(r);
    if (s) {
      s[0] = Math.min(s[0], h);
      s[1] = Math.max(s[1], h);
      s[2] = Math.min(s[2], y);
      s[3] = Math.max(s[3], y);
    } else span.set(r, [h, h, y, y]);
  }
  return span;
};

/**
 * A board (under 1.2 m wide and 3 m tall) or a band (a string course, a
 * sign band, a canopy's fascia: under 0.8 m tall however wide): no wall,
 * and its top no eave.
 */
const isBoardPiece = (s: PieceSpan, metre: number): boolean =>
  (s[1] - s[0] < 1.2 * metre && s[3] - s[2] < 3 * metre) || s[3] - s[2] < 0.8 * metre;

/** Per piece: its tops at its own two ends (a gable's at its eaves, not its apex). */
const pieceEnds = (mesh: MarkableMesh, { wallOf, find }: WallScan, spans: Map<number, PieceSpan>): Map<number, [number, number]> => {
  const pos = mesh.positions;
  const ends = new Map<number, [number, number]>();
  for (let v = 0; v < wallOf.length; v += 1) {
    const w = wallOf[v];
    if (!w) continue;
    const r = find(v);
    const s = spans.get(r)!;
    const eps = 0.02 * (s[1] - s[0]) + 1e-6;
    const h = alongWall(pos, v, w);
    const y = pos[v * 3 + 1]!;
    const e = ends.get(r) ?? [-Infinity, -Infinity];
    if (h - s[0] <= eps) e[0] = Math.max(e[0], y);
    if (s[1] - h <= eps) e[1] = Math.max(e[1], y);
    ends.set(r, e);
  }
  return ends;
};

/**
 * A plane's eave is the highest of its pieces' ends (boards and bands left
 * out): a wide ground floor under a narrower upper storey has the upper
 * storey's eave, though the ground floor stands at the plane's ends.
 */
const raiseWallTops = ({ wallOf, find }: WallScan, ends: Map<number, [number, number]>, board: (v: number) => boolean): void => {
  for (let v = 0; v < wallOf.length; v += 1) {
    const w = wallOf[v];
    if (!w || board(v)) continue;
    const e = ends.get(find(v))!;
    w.topMin = Math.max(w.topMin, e[0]);
    w.topMax = Math.max(w.topMax, e[1]);
  }
};

/** Whether a roof face's lowest vertices (at `bottom`) lie within `near` of wall `w`'s plane and span. */
const roofMeetsWall = (pos: Float32Array, vs: number[], bottom: number, w: Wall, near: number): boolean =>
  vs.some((v) => {
    if (pos[v * 3 + 1]! > bottom + 1e-6) return false;
    const x = pos[v * 3]!;
    const z = pos[v * 3 + 2]!;
    const h = x * w.hx + z * w.hz;
    return Math.abs(w.ux * x + w.uz * z - w.off) <= near && h >= w.min - near && h <= w.max + near;
  });

/**
 * A mansard's wall runs up behind its roof: the eave is where the roof
 * starts, its lowest edge near the wall's plane, along it, in the wall's
 * upper third (a porch roof leaning on it lower down is not the eave).
 */
const lowerToMansardCurbs = (mesh: MarkableMesh, { roofs, walls }: WallScan, near: number): void => {
  const pos = mesh.positions;
  for (const t of roofs) {
    const vs = [mesh.indices[t]!, mesh.indices[t + 1]!, mesh.indices[t + 2]!];
    const bottom = Math.min(...vs.map((v) => pos[v * 3 + 1]!));
    for (const w of walls.values()) {
      const top = Math.max(w.topMin, w.topMax);
      if (bottom >= top || bottom < w.low + (2 / 3) * (top - w.low)) continue;
      if (roofMeetsWall(pos, vs, bottom, w, near)) w.curb = Math.min(w.curb, bottom);
    }
  }
};

/** Writes each wall vertex's mark and its depth below its wall's eave (or curb). */
const writeWallMarks = (mesh: MarkableMesh, { wallOf }: WallScan, board: (v: number) => boolean): void => {
  for (let v = 0; v < wallOf.length; v += 1) {
    const w = wallOf[v];
    if (!w || board(v)) continue;
    mesh.uvs[v * 3] = WALL_EAVE_MARK;
    mesh.uvs[v * 3 + 1] = Math.min(Math.max(w.topMin, w.topMax), w.curb) - mesh.positions[v * 3 + 1]!;
  }
};

/** `town-furniture` — the uv.z code of a lamp post's lantern glass (the dusk glow lights it). */
export const LAMP_GLASS_CODE = -1;
/** The kit's `LANTERN` (#D8D4CC), linear. */
const LANTERN_LINEAR = [0.6867, 0.6584, 0.6038] as const;

/**
 * `town-furniture` — codes a lamp post's lantern glass (`LANTERN`, within 2 %
 * a channel) `LAMP_GLASS_CODE` in uv.z, so the shader lights it at dusk with
 * the hour's window glow. Flat vertices only (uv.z 0). In place. The decoder
 * runs it on the lamp post alone: the colour is shared with other kit models.
 */
export const markLampGlass = (colors: Float32Array, uvs: Float32Array): void => {
  const near = (v: number, k: number) => Math.abs(v - k) <= 0.02 * k;
  for (let v = 0; v * 3 + 2 < uvs.length; v += 1) {
    if (uvs[v * 3 + 2] !== 0) continue;
    if (near(colors[v * 4]!, LANTERN_LINEAR[0]) && near(colors[v * 4 + 1]!, LANTERN_LINEAR[1]) && near(colors[v * 4 + 2]!, LANTERN_LINEAR[2])) {
      uvs[v * 3 + 2] = LAMP_GLASS_CODE;
    }
  }
};
