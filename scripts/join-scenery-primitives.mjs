#!/usr/bin/env node
/**
 * Join each kit mesh's primitives that share a material (download budget).
 *
 * CadQuery writes a primitive per B-rep face, and each costs accessors,
 * buffer views and JSON: the fern clump shipped 55 KB for 96 triangles, and
 * the kit's LOD0 rung was 12.9 MB, 40 % of it this overhead.
 * `compress-scenery.mjs` joins a LOD0 only above 256 primitives. The engine
 * merges per node at load (#1187), so joined primitives draw exactly as the
 * separate ones did; this runs over the shipped files (every rung; the kit,
 * `backdrop/` and `buildings/`) after
 * the rest of `build:assets` and joins within each mesh, keeping named
 * meshes and nodes (`keepMeshes`, `keepNamed`) as the boat kit does.
 * Quantisation can give two primitives of one mesh different component
 * types, which `join` will not merge, so they are dequantised first and
 * quantised again, as compress-scenery does, before the meshopt encode. Idempotent: a file whose
 * primitives are already joined is left as it is.
 *
 *   node scripts/join-scenery-primitives.mjs            # the whole kit
 *   node scripts/join-scenery-primitives.mjs --dry-run  # report only
 *
 * `sceneryJoinedPrimitives.test.ts` holds the shipped kit to it.
 */
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { dequantize, join, meshopt, prune, quantize } from '@gltf-transform/functions';
import { MeshoptDecoder, MeshoptEncoder } from 'meshoptimizer';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { externaliseTierEBark } from './externalize-bark-textures.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
/** The kit, the flagged rebuilds served beside it, and the OSM-building builds. */
export const JOIN_ROOTS = ['scenery', 'backdrop', 'buildings'].map((dir) => path.join(ROOT, 'public', 'assets', dir));

const glbsUnder = (dir) =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    return e.isDirectory() ? glbsUnder(p) : p.endsWith('.glb') ? [p] : [];
  });

/** The key primitives must share to be one draw: material, mode, attributes, indexing. */
export const joinKey = (document, primitive) =>
  [
    document.getRoot().listMaterials().indexOf(primitive.getMaterial()),
    primitive.getMode(),
    primitive.listSemantics().sort().join(','),
    primitive.getIndices() ? 'indexed' : 'flat',
  ].join('|');

/** Whether any mesh carries two primitives with one join key. */
export const hasJoinable = (document) =>
  document.getRoot().listMeshes().some((mesh) => {
    const keys = mesh.listPrimitives().map((p) => joinKey(document, p));
    return new Set(keys).size < keys.length;
  });

const primitivesIn = (document) =>
  document.getRoot().listMeshes().reduce((n, mesh) => n + mesh.listPrimitives().length, 0);

async function main() {
  const dryRun = process.argv.includes('--dry-run');
  await MeshoptDecoder.ready;
  await MeshoptEncoder.ready;
  const io = new NodeIO()
    .registerExtensions(ALL_EXTENSIONS)
    .registerDependencies({ 'meshopt.decoder': MeshoptDecoder, 'meshopt.encoder': MeshoptEncoder });
  let joined = 0;
  for (const file of JOIN_ROOTS.flatMap(glbsUnder)) {
    const size = fs.statSync(file).size;
    const document = await io.read(file);
    if (!hasJoinable(document)) continue;
    const primitives = primitivesIn(document);
    await document.transform(dequantize(), join({ keepMeshes: true, keepNamed: true }), prune(), quantize(), meshopt({ encoder: MeshoptEncoder }));
    const bytes = await io.writeBinary(document);
    if (!dryRun) fs.writeFileSync(file, bytes);
    joined += 1;
    console.log(`${path.relative(path.join(ROOT, 'public', 'assets'), file).padEnd(52)} ${String(primitives).padStart(5)} -> ${String(primitivesIn(document)).padStart(4)} prims  ${size} -> ${bytes.byteLength} B`);
  }
  // Writing a GLB embeds the tier-E bark textures it references; move them
  // back out to the shared files, as compress-scenery does.
  if (!dryRun && joined > 0) externaliseTierEBark({ quiet: true });
  console.log(`${joined} files joined (sizes before the bark is externalised again)`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
