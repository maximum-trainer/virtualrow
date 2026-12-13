#!/usr/bin/env node
/**
 * Bake per-vertex ambient occlusion into the shipped scenery kit (#1040 FR1).
 *
 * The engine has read a `_AO` attribute since #1040 and darkens a vertex by
 * it, but the kit was never baked, so every model drew fully open. This
 * walks the compressed GLBs under `public/assets/scenery` and adds `_AO` to
 * every primitive that lacks one. It moves no vertex and adds no triangle,
 * so it costs nothing to draw on any tier: creases, eaves, the undersides
 * of crowns and the feet of walls simply stop being flat.
 *
 *   node scripts/bake-scenery-ao.mjs [--dry-run] [--force]
 *
 * LOD0 and the HQ rung are baked here, so a model does not change
 * brightness where the two meet. LOD1 is not: `build-scenery-lod.mjs`
 * derives it from the baked LOD0 and the attribute rides along. Run after
 * `compress-scenery.mjs` and before `build-scenery-lod.mjs`.
 *
 * Occlusion is measured against the model itself (see `aoBytes`): half of
 * every model's vertices draw exactly as before and only what is more
 * closed in than that darkens, so no model goes dark as a whole.
 *
 * A file whose primitives all carry `_AO` is left untouched, so a second
 * run changes nothing. `--force` re-bakes.
 */
import { Logger, NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { meshopt } from '@gltf-transform/functions';
import { MeshoptDecoder, MeshoptEncoder } from 'meshoptimizer';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { externaliseTierEBark } from './externalize-bark-textures.mjs';
import { aoBytes, bakeAmbientOcclusion } from './scenery-ao.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SCENERY = path.join(ROOT, 'public', 'assets', 'scenery');

/** Occluders further than this share of the model's diagonal do not count. */
const REACH_SHARE = 0.08;
/**
 * …held between these. The kit is authored in millimetres (the loader
 * scales it to metres), so this is 0.4 m to 2.5 m: a buoy still gets a
 * crease, a ridge does not go black.
 */
const REACH_MIN = 400;
const REACH_MAX = 2500;
export const AO_SAMPLES = 32;
/** The darkest a vertex bakes to. The shader mixes it in at 0.75 on top. */
export const AO_FLOOR = 0.4;
/** The share of a model's vertices that stay exactly as bright as unbaked. */
export const AO_OPEN_SHARE = 0.5;

const glbsUnder = (dir) =>
  fs
    .readdirSync(dir, { withFileTypes: true })
    .flatMap((entry) => {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) return glbsUnder(full);
      return entry.name.endsWith('.glb') && !entry.name.endsWith('.lod1.glb') && !entry.name.endsWith('.far.glb') ? [full] : [];
    })
    .sort();

/** Column-major 4x4 applied to a point (w = 1) or a direction (w = 0). */
const apply = (m, x, y, z, w) => [
  m[0] * x + m[4] * y + m[8] * z + m[12] * w,
  m[1] * x + m[5] * y + m[9] * z + m[13] * w,
  m[2] * x + m[6] * y + m[10] * z + m[14] * w,
];

/** Every primitive once, in world space, with the node that places it. */
const worldPrimitives = (document) => {
  const seen = new Set();
  const out = [];
  for (const node of document.getRoot().listNodes()) {
    const mesh = node.getMesh();
    if (!mesh) continue;
    const matrix = node.getWorldMatrix();
    for (const primitive of mesh.listPrimitives()) {
      // A mesh placed twice keeps the occlusion of its first placement.
      if (seen.has(primitive)) continue;
      seen.add(primitive);
      const position = primitive.getAttribute('POSITION');
      const normal = primitive.getAttribute('NORMAL');
      if (!position || !normal) continue;
      const count = position.getCount();
      const positions = new Float32Array(count * 3);
      const normals = new Float32Array(count * 3);
      const el = [0, 0, 0];
      for (let i = 0; i < count; i += 1) {
        position.getElement(i, el);
        positions.set(apply(matrix, el[0], el[1], el[2], 1), i * 3);
        normal.getElement(i, el);
        normals.set(apply(matrix, el[0], el[1], el[2], 0), i * 3);
      }
      const indexAccessor = primitive.getIndices();
      const indices = indexAccessor
        ? indexAccessor.getArray()
        : Uint32Array.from({ length: count }, (_, i) => i);
      out.push({ primitive, positions, normals, indices });
    }
  }
  return out;
};

/**
 * Bakes occlusion into every primitive of one model, in place. The far form
 * a model authors for itself is baked through here too, by the LOD build.
 */
export const bakeDocumentOcclusion = (document) => {
  const primitives = worldPrimitives(document);
  let triangles = 0;
  for (const p of primitives) triangles += Math.floor(p.indices.length / 3);
  const soup = new Float32Array(triangles * 9);
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  let cursor = 0;
  for (const p of primitives) {
    for (let i = 0; i + 2 < p.indices.length; i += 3) {
      for (let v = 0; v < 3; v += 1) {
        const at = p.indices[i + v] * 3;
        for (let a = 0; a < 3; a += 1) {
          const value = p.positions[at + a];
          soup[cursor] = value;
          cursor += 1;
          if (value < min[a]) min[a] = value;
          if (value > max[a]) max[a] = value;
        }
      }
    }
  }
  const diagonal = Math.hypot(max[0] - min[0], max[1] - min[1], max[2] - min[2]);
  const maxDistance = Math.min(REACH_MAX, Math.max(REACH_MIN, diagonal * REACH_SHARE));

  const buffer = document.getRoot().listBuffers()[0];
  let vertices = 0;
  for (const p of primitives) vertices += p.positions.length / 3;
  const positions = new Float32Array(vertices * 3);
  const normals = new Float32Array(vertices * 3);
  let offset = 0;
  for (const p of primitives) {
    positions.set(p.positions, offset);
    normals.set(p.normals, offset);
    offset += p.positions.length;
  }
  const bytes8 = aoBytes(bakeAmbientOcclusion({ soup, positions, normals, maxDistance, samples: AO_SAMPLES }), {
    floor: AO_FLOOR,
    quantile: AO_OPEN_SHARE,
  });
  offset = 0;
  for (const p of primitives) {
    const ao = bytes8.slice(offset, offset + p.positions.length / 3);
    offset += p.positions.length / 3;
    const previous = p.primitive.getAttribute('_AO');
    const accessor = document
      .createAccessor()
      .setType('SCALAR')
      .setArray(ao)
      .setNormalized(true)
      .setBuffer(buffer);
    p.primitive.setAttribute('_AO', accessor);
    if (previous && previous.listParents().length <= 1) previous.dispose();
  }
};

async function main() {
  const dryRun = process.argv.includes('--dry-run');
  const force = process.argv.includes('--force');
  await MeshoptDecoder.ready;
  await MeshoptEncoder.ready;
  const io = new NodeIO()
    .registerExtensions(ALL_EXTENSIONS)
    .registerDependencies({ 'meshopt.decoder': MeshoptDecoder, 'meshopt.encoder': MeshoptEncoder });

  let baked = 0;
  let skipped = 0;
  let before = 0;
  let after = 0;
  for (const file of glbsUnder(SCENERY)) {
    const size = fs.statSync(file).size;
    const document = await io.read(file);
    document.setLogger(new Logger(Logger.Verbosity.WARN));
    const primitives = worldPrimitives(document);
    // Occlusion is scaled against the whole model, so it is baked whole.
    if (!force && primitives.every(({ primitive }) => primitive.getAttribute('_AO'))) {
      skipped += 1;
      continue;
    }

    bakeDocumentOcclusion(document);

    // Laid out again for the new attribute: written as it stands, the
    // occlusion stream goes in unpacked and a small model grows by half.
    await document.transform(meshopt({ encoder: MeshoptEncoder }));
    const bytes = await io.writeBinary(document);
    if (!dryRun) fs.writeFileSync(file, bytes);
    baked += 1;
    before += size;
    after += bytes.byteLength;
  }

  // Writing a tree embeds the bark texture it shares (#846); put it back.
  if (!dryRun && baked > 0) externaliseTierEBark({ quiet: true });

  const mb = (n) => (n / 1024 / 1024).toFixed(2);
  console.log(
    `${baked} models baked, ${skipped} already carried occlusion. ${mb(before)} MB -> ${mb(after)} MB.`,
  );
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error);
    process.exit(1);
  });
}
