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
  LEAF_CARD_CODE_OFFSET,
  LEAF_CARD_MARK,
  LEAF_CODE_DECIDUOUS,
  LEAF_CODE_EVERGREEN,
  barkColour, crownColour,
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
): { colors: Float32Array; uvs: Float32Array } => {
  const outColors = new Float32Array(colors.length);
  const outUvs = new Float32Array(uvs);
  const code = evergreen ? LEAF_CODE_EVERGREEN : LEAF_CODE_DECIDUOUS;
  for (let v = 0; v * 4 + 3 < colors.length; v += 1) {
    const c: [number, number, number] = [colors[v * 4]!, colors[v * 4 + 1]!, colors[v * 4 + 2]!];
    const leaf = isLeafVertex(roles, v, c);
    const out = leaf
      ? crownColour(c)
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

/**
 * `glass-variety` — numbers each window pane of a kit model: the vertices of
 * the kit's sentinel glass joined through the triangles they share, so a
 * pane's face is one group. Each group's `uv.x` is a value in (0, 1) hashed
 * from its centre, so a rung that repeats the window repeats its id; the
 * shader hashes it with the instance's seed (`sceneryMesh.wgsl`). Flat
 * vertices only (`uv.z` 0): a textured one keeps its (u, v). In place.
 */
export const markWindowPanes = (mesh: Pick<MergedSceneryMesh, 'positions' | 'indices' | 'colors' | 'uvs'>): void => {
  const count = mesh.positions.length / 3;
  const isPane = (v: number): boolean =>
    mesh.uvs[v * 3 + 2] === 0 && isKitWindowColour(mesh.colors[v * 4]!, mesh.colors[v * 4 + 1]!, mesh.colors[v * 4 + 2]!);
  const parent = new Int32Array(count).map((_, i) => i);
  const find = (v: number): number => {
    let r = v;
    while (parent[r] !== r) r = parent[r]!;
    while (parent[v] !== r) {
      const next = parent[v]!;
      parent[v] = r;
      v = next;
    }
    return r;
  };
  for (let t = 0; t + 2 < mesh.indices.length; t += 3) {
    const a = mesh.indices[t]!;
    if (!isPane(a)) continue;
    const ra = find(a);
    parent[find(mesh.indices[t + 1]!)] = ra;
    parent[find(mesh.indices[t + 2]!)] = ra;
  }
  const sums = new Map<number, [number, number, number, number]>();
  for (let v = 0; v < count; v += 1) {
    if (!isPane(v)) continue;
    const r = find(v);
    const acc = sums.get(r) ?? [0, 0, 0, 0];
    acc[0] += mesh.positions[v * 3]!;
    acc[1] += mesh.positions[v * 3 + 1]!;
    acc[2] += mesh.positions[v * 3 + 2]!;
    acc[3] += 1;
    sums.set(r, acc);
  }
  for (let v = 0; v < count; v += 1) {
    if (!isPane(v)) continue;
    const [x, y, z, n] = sums.get(find(v))!;
    const h = Math.sin((x / n) * 12.9898 + (y / n) * 78.233 + (z / n) * 37.719) * 43758.5453;
    mesh.uvs[v * 3] = Math.min(0.999, Math.max(0.001, h - Math.floor(h)));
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
