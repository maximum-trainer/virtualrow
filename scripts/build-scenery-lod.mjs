#!/usr/bin/env node
/**
 * Emit an LOD1 beside every heavy scenery model (#727 VP-09 FR4).
 *
 * A model above `LOD_MIN_TRIANGLES` gets `<id>.lod1.glb` next to it with at
 * most `LOD_MAX_SHARE` of its triangles, which the engine draws for
 * instances beyond 120 m. Built from the shipped (already compressed) GLB:
 * the kit's source of truth is `scripts/build_scenery.py`, and LOD0 is what
 * the rower sees up close, so LOD1 only has to look like LOD0 from afar.
 *
 *   node scripts/build-scenery-lod.mjs [--dry-run] [--only=<id prefix>]
 *     [--root=<folder under public/assets>] [--authored=<dir>] [--authored-only]
 *
 * Simplification is tried at a rising error until the triangle share is met
 * with the bounding box held within 2%; a model that cannot get there keeps
 * no LOD1 (the engine then draws LOD0 at every distance) and is named in the
 * output. Boats are left alone: they are only ever seen close.
 */
import { NodeIO, getBounds } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { dequantize, join, meshopt, prune, quantize, simplify, weld } from '@gltf-transform/functions';
import { MeshoptDecoder, MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { bakeDocumentOcclusion } from './bake-scenery-ao.mjs';
import { externaliseTierEBark } from './externalize-bark-textures.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SCENERY = path.join(ROOT, 'public', 'assets', 'scenery');

/** Models above this many triangles get an LOD1 (#727 FR4). */
export const LOD_MIN_TRIANGLES = 1500;
/**
 * The bank-side figures are built from parts (head, torso, two arms, thighs
 * and shins), each under 1,500 triangles, so a whole figure drew ~7,700 at
 * every distance: 7-10 % of the kit's triangles on the phone shots (tri5).
 * Their parts get an LOD1 from 600; `lod-by-size` then switches a limb early.
 */
export const LOD_MIN_TRIANGLES_FIGURE = 600;
/** Parked cars stand by the dozen, about 1,000 triangles each, most of them a hundred metres off. */
export const LOD_MIN_TRIANGLES_CAR = 800;
/** The triangle count above which a model gets an LOD1. */
export const lodMinTrianglesFor = (id) => {
  if (/^w\d\d-figure-/.test(id)) return LOD_MIN_TRIANGLES_FIGURE;
  return /^s\d\d-(car|van)-/.test(id) ? LOD_MIN_TRIANGLES_CAR : LOD_MIN_TRIANGLES;
};
/** LOD1 keeps at most this share of LOD0's triangles. */
export const LOD_MAX_SHARE = 0.35;
/** Bounding box movement LOD1 may show, as a share of the largest extent. */
const BOUNDS_TOLERANCE = 0.02;
/** Simplifier error bounds tried in turn, smallest first. */
const ERRORS = [0.01, 0.03, 0.06, 0.1];
const LOD_SUFFIX = '.lod1.glb';
/**
 * Where a model's LOD1 comes from when it is authored, not simplified:
 * `<id>.glb` here, written by `build_scenery.py --lod lod1`. A woodland
 * block is sixteen trees up close and one canopy from afar, which no
 * simplifier arrives at.
 */
const AUTHORED_LOD1 = path.join(ROOT, 'assets-src', 'scenery', 'lod1');
/** The size cap `sceneryKitGates.test.ts` holds an LOD1 to (#891 AC2). */
const LOD1_MAX_BYTES = 150 * 1024;

const trianglesIn = (document) =>
  document
    .getRoot()
    .listMeshes()
    .flatMap((mesh) => mesh.listPrimitives())
    .reduce((total, primitive) => {
      const indices = primitive.getIndices();
      const count = indices ? indices.getCount() : (primitive.getAttribute('POSITION')?.getCount() ?? 0);
      return total + Math.floor(count / 3);
    }, 0);

const boxOf = (document) => {
  const { min, max } = getBounds(document.getRoot().getDefaultScene() ?? document.getRoot().listScenes()[0]);
  return [...min, ...max];
};

const boxDrift = (before, after) => {
  const span = Math.max(...[0, 1, 2].map((axis) => Math.abs(before[axis + 3] - before[axis])), 1e-6);
  return Math.max(...before.map((value, i) => Math.abs(value - after[i]) / span));
};

const modelsUnder = (dir) =>
  fs
    .readdirSync(dir, { recursive: true })
    .map((entry) => path.join(dir, entry.toString()))
    // #1015: the LOD builder runs on main-rung GLBs only. `.lod1.glb` is
    // its own output; `.lod0_hq.glb` (#973) is the near-cone HQ rung,
    // which has no LOD1 variant — including it here produced orphan
    // `*.lod0_hq.lod1.glb` files that failed `sceneryKitGates` (see
    // #1014 for the cleanup; this filter is the upstream fix).
    .filter((file) => file.endsWith('.glb') && !file.endsWith(LOD_SUFFIX) && !file.endsWith('.lod0_hq.glb') && !file.endsWith('.far.glb'))
    .sort();

async function main() {
  const dryRun = process.argv.includes('--dry-run');
  // `--only=<id prefix>`: rebuild just those models' LOD1s, leaving the rest of the kit's files untouched.
  const only = process.argv.find((a) => a.startsWith('--only='))?.slice('--only='.length);
  // `osm-lod1` — the building sets outside the kit (`--root=buildings/facades`,
  // `--root=buildings/terraces`) take their authored LOD1s from their own
  // build (`--authored=<dir>`); `--authored-only` leaves every model without
  // one untouched, so a set's other rungs are never simplified or removed.
  const rootArg = process.argv.find((a) => a.startsWith('--root='))?.slice('--root='.length);
  const authoredDir = process.argv.find((a) => a.startsWith('--authored='))?.slice('--authored='.length) ?? AUTHORED_LOD1;
  const authoredOnly = process.argv.includes('--authored-only');
  const root = rootArg ? path.join(ROOT, 'public', 'assets', rootArg) : SCENERY;
  await MeshoptDecoder.ready;
  await MeshoptEncoder.ready;
  await MeshoptSimplifier.ready;
  const io = new NodeIO()
    .registerExtensions(ALL_EXTENSIONS)
    .registerDependencies({ 'meshopt.decoder': MeshoptDecoder, 'meshopt.encoder': MeshoptEncoder });

  const kept = [];
  const declined = [];
  for (const file of modelsUnder(root)) {
    const id = path.basename(file, '.glb');
    if (only && !id.startsWith(only)) continue;
    const lodFile = file.replace(/\.glb$/, LOD_SUFFIX);
    const authored = path.join(authoredDir, `${id}.glb`);
    if (authoredOnly && !fs.existsSync(authored)) continue;
    if (fs.existsSync(authored)) {
      const document = await io.read(authored);
      // Authored outside the kit, so it has not been through the occlusion bake.
      bakeDocumentOcclusion(document);
      await document.transform(weld(), join(), prune(), quantize({ quantizeGeneric: 8 }), meshopt({ encoder: MeshoptEncoder }));
      const bytes = await io.writeBinary(document);
      if (!dryRun) fs.writeFileSync(lodFile, bytes);
      kept.push(id);
      console.log(`${id.padEnd(34)} authored ${String(trianglesIn(document)).padStart(6)} tris  ${bytes.byteLength} B`);
      continue;
    }
    const source = await io.read(file);
    const triangles = trianglesIn(source);
    if (triangles <= lodMinTrianglesFor(id)) {
      if (fs.existsSync(lodFile) && !dryRun) fs.rmSync(lodFile);
      continue;
    }
    const bounds = boxOf(source);

    // Tried as the model stands first. A CAD model has one primitive a
    // face, and on a few (a lattice windmotor) their accessors outweigh the
    // geometry and put the LOD1 over its size cap; only those are tried
    // again with the faces of a material joined into one primitive.
    let made = null;
    let bytes = null;
    for (const joined of [false, true]) {
      made = null;
      for (const error of ERRORS) {
        const document = await io.read(file);
        await document.transform(
          dequantize(),
          weld(),
          simplify({ simplifier: MeshoptSimplifier, ratio: LOD_MAX_SHARE * 0.9, error }),
          prune(),
          // After simplifying, so the join changes how the model is stored
          // and not which triangles it keeps.
          ...(joined ? [join()] : []),
        );
        const share = trianglesIn(document) / triangles;
        const drift = boxDrift(bounds, boxOf(document));
        if (share <= LOD_MAX_SHARE && drift <= BOUNDS_TOLERANCE) {
          made = { document, share, drift, error };
          break;
        }
      }
      if (!made) break;
      // Baked occlusion (`_AO`) is a byte a vertex; the default would widen it to 16 bits.
      await made.document.transform(quantize({ quantizeGeneric: 8 }), meshopt({ encoder: MeshoptEncoder }));
      bytes = await io.writeBinary(made.document);
      if (bytes.byteLength <= LOD1_MAX_BYTES) break;
    }
    if (!made || !bytes) {
      declined.push(id);
      if (fs.existsSync(lodFile) && !dryRun) fs.rmSync(lodFile);
      continue;
    }
    if (!dryRun) fs.writeFileSync(lodFile, bytes);
    kept.push(id);
    console.log(
      `${id.padEnd(34)} ${String(triangles).padStart(6)} -> ${String(trianglesIn(made.document)).padStart(6)} tris (${(made.share * 100).toFixed(0)}%, error ${made.error}, drift ${(made.drift * 100).toFixed(1)}%)  ${bytes.byteLength} B`,
    );
  }
  console.log(`\n${kept.length} LOD1 models written.${declined.length ? ` No LOD1 for: ${declined.join(', ')}` : ''}`);

  // #916 FR1 — LOD1s go through NodeIO too, which re-inlines the bark bytes.
  if (!dryRun && !only && !rootArg && !authoredOnly) {
    console.log('\nExternalising tier-E bark textures:');
    externaliseTierEBark();
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
