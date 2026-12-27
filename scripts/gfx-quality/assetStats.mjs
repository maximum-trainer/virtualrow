/**
 * What the scenery kit is made of, per tier (docs/graphics-quality-lab.md).
 *
 * Reads only each GLB's JSON chunk, so it needs no decoder and runs in a
 * second over the whole kit. The numbers track the content side of the
 * roadmap: triangle budgets, how many materials carry a texture or a normal
 * map, how many distinct flat colours the kit leans on, and the bytes a phone
 * has to download.
 */
import fs from 'node:fs';
import path from 'node:path';

const JSON_CHUNK = 0x4e4f534a;

/** The glTF JSON of a GLB buffer. */
export const parseGlbJson = (buffer) => {
  if (buffer.length < 20 || buffer.readUInt32LE(0) !== 0x46546c67) throw new Error('not a GLB');
  const length = buffer.readUInt32LE(12);
  if (buffer.readUInt32LE(16) !== JSON_CHUNK) throw new Error('GLB has no JSON chunk');
  return JSON.parse(buffer.subarray(20, 20 + length).toString('utf8').replace(/[\0 ]+$/, ''));
};

/** `e01-oak.lod1.glb` → `lod1`; a plain `e01-oak.glb` is the `base` rung. */
export const glbRung = (file) => {
  const match = /\.(lod0_hq|lod\d+|far)\.glb$/i.exec(file);
  return match ? match[1].toLowerCase() : 'base';
};

const hasTexture = (material) => {
  const pbr = material.pbrMetallicRoughness ?? {};
  return Boolean(pbr.baseColorTexture || pbr.metallicRoughnessTexture || material.normalTexture || material.occlusionTexture);
};

/** Stats for one glTF document. */
export const gltfStats = (gltf, bytes = 0) => {
  const accessors = gltf.accessors ?? [];
  let triangles = 0;
  let primitives = 0;
  let vertexColour = false;
  for (const mesh of gltf.meshes ?? []) {
    for (const prim of mesh.primitives ?? []) {
      primitives += 1;
      if ((prim.mode ?? 4) !== 4) continue;
      const count = prim.indices !== undefined ? accessors[prim.indices]?.count : accessors[prim.attributes?.POSITION]?.count;
      triangles += Math.floor((count ?? 0) / 3);
      if (prim.attributes?.COLOR_0 !== undefined) vertexColour = true;
    }
  }
  const materials = gltf.materials ?? [];
  const colours = new Set(
    materials.map((m) =>
      (m.pbrMetallicRoughness?.baseColorFactor ?? [1, 1, 1, 1])
        .slice(0, 3)
        .map((v) => Math.round(v * 255))
        .join(','),
    ),
  );
  return {
    bytes,
    triangles,
    primitives,
    materials: materials.length,
    texturedMaterials: materials.filter(hasTexture).length,
    normalMapped: materials.filter((m) => m.normalTexture).length,
    images: (gltf.images ?? []).length,
    distinctBaseColours: colours.size,
    vertexColour,
  };
};

const SUMMED = ['bytes', 'triangles', 'primitives', 'materials', 'texturedMaterials', 'normalMapped', 'images'];

/** Sum per-file stats; `files` is a list of `{ file, rung, stats }`. */
export const summarise = (files) => {
  const total = Object.fromEntries(SUMMED.map((k) => [k, 0]));
  let maxTriangles = 0;
  for (const { stats } of files) {
    for (const k of SUMMED) total[k] += stats[k];
    maxTriangles = Math.max(maxTriangles, stats.triangles);
  }
  return {
    files: files.length,
    ...total,
    texturedShare: total.materials === 0 ? 0 : total.texturedMaterials / total.materials,
    meanTriangles: files.length === 0 ? 0 : total.triangles / files.length,
    maxTriangles,
  };
};

/** Walk `root` (e.g. public/assets/scenery) and summarise each tier by rung. */
export const scanKit = (root) => {
  const tiers = {};
  for (const tier of fs.readdirSync(root).sort()) {
    const dir = path.join(root, tier);
    if (!fs.statSync(dir).isDirectory()) continue;
    const files = [];
    for (const file of fs.readdirSync(dir).sort()) {
      if (!file.endsWith('.glb')) continue;
      const buffer = fs.readFileSync(path.join(dir, file));
      try {
        files.push({ file, rung: glbRung(file), stats: gltfStats(parseGlbJson(buffer), buffer.length) });
      } catch (err) {
        files.push({ file, rung: glbRung(file), error: String(err), stats: gltfStats({}, buffer.length) });
      }
    }
    if (files.length === 0) continue;
    const rungs = {};
    for (const rung of [...new Set(files.map((f) => f.rung))].sort()) {
      rungs[rung] = summarise(files.filter((f) => f.rung === rung));
    }
    tiers[tier] = { rungs, all: summarise(files), errors: files.filter((f) => f.error).map((f) => f.file) };
  }
  return tiers;
};
