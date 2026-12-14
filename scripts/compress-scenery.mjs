#!/usr/bin/env node
/**
 * Compress the GLB kit in place (issue #332).
 *
 * `public/assets/scenery` held 130 uncompressed GLBs at 51 MB, plus 5.7 MB of
 * sculls, and every model a route names was fetched whole. None of it is
 * hand-modelled: `scripts/build_scenery.py` generates the kit from cadquery, so
 * the uncompressed GLB is an intermediate, not a source. That is why this
 * writes back in place - the source of truth is the Python, and keeping a
 * second 51 MB copy in the repo to protect a derivative would cost more than
 * it saves.
 *
 *   node scripts/compress-scenery.mjs [--force] [--dry-run]
 *
 * `--force` re-compresses models that already carry EXT_meshopt_compression.
 * Without it they are skipped, because simplifying an already-simplified mesh
 * compounds the error: two passes at ratio 0.6 leave 36% of the triangles.
 *
 * Simplification is attempted and then checked: any model whose bounding box
 * moves by more than 2% is rebuilt without it, so a mesh that cannot survive
 * decimation still gets quantisation and meshopt rather than being skipped or
 * silently deformed.
 */
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { dedup, prune, weld, join, simplify, quantize, meshopt } from '@gltf-transform/functions';
import { getBounds } from '@gltf-transform/core';
import { MeshoptDecoder, MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { externaliseTierEBark } from './externalize-bark-textures.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const REPORT = path.join(ROOT, 'assets-src', 'scenery', 'compression-report.json');

/** Everything shipped as a GLB, scenery kit and boats alike. */
export const GLB_ROOTS = [
  path.join('public', 'assets', 'scenery'),
  path.join('public', 'assets', 'boat'),
];

/** Bounding box movement a model may show before simplification is rejected. */
const BOUNDS_TOLERANCE = 0.02;

const glbsUnder = (dir) => {
  const absolute = path.join(ROOT, dir);
  if (!fs.existsSync(absolute)) return [];
  return fs
    .readdirSync(absolute, { recursive: true })
    .map((entry) => path.join(absolute, entry.toString()))
    // #727 FR4 — LOD1s are made from the compressed model, never re-compressed.
    // #1184 FR1 — far rungs are baked tiny and left as they are.
    .filter((file) => file.toLowerCase().endsWith('.glb') && !file.toLowerCase().endsWith('.lod1.glb') && !file.toLowerCase().endsWith('.far.glb'))
    .sort();
};

const boxOf = (document) => {
  const { min, max } = getBounds(document.getRoot().getDefaultScene() ?? document.getRoot().listScenes()[0]);
  return [...min, ...max];
};

/** The largest relative movement of any bounding box corner. */
const boxDrift = (before, after) => {
  const span = Math.max(
    ...[0, 1, 2].map((axis) => Math.abs(before[axis + 3] - before[axis])),
    1e-6,
  );
  return Math.max(...before.map((value, i) => Math.abs(value - after[i]) / span));
};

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

/**
 * The most triangles one HQ scenery model may ship. CAD tessellation at the
 * HQ tolerance turns a model made of many small curved parts (a treeline
 * strip, a shingle scatter, a boat rack) into several hundred thousand
 * triangles, and a handful of those inside 40 m is a whole frame budget.
 * Above the ceiling the HQ rung is decimated down to it; the authored
 * detail parts are faceted prisms and survive. Boats are exempt.
 */
const HQ_TRIANGLE_CEILING = 32_000;
/**
 * A LOD0 with more primitives than this is joined per material before it is
 * simplified. CadQuery writes a primitive per B-rep face, and a large
 * hand-built landmark (the Weeks Footbridge, ~1,300 faces) is then mostly
 * accessor overhead: its file came out four times its HQ rung. The engine
 * merges per node at load (#1187), so nothing it draws changes.
 */
const LOD0_JOIN_PRIMITIVES = 256;
const primitivesIn = (document) =>
  document.getRoot().listMeshes().reduce((n, mesh) => n + mesh.listPrimitives().length, 0);

const isCompressed = (document) =>
  document
    .getRoot()
    .listExtensionsUsed()
    .some((extension) => extension.extensionName === 'EXT_meshopt_compression');

async function main() {
  const force = process.argv.includes('--force');
  const dryRun = process.argv.includes('--dry-run');

  await MeshoptDecoder.ready;
  await MeshoptEncoder.ready;
  await MeshoptSimplifier.ready;

  const io = new NodeIO()
    .registerExtensions(ALL_EXTENSIONS)
    .registerDependencies({ 'meshopt.decoder': MeshoptDecoder, 'meshopt.encoder': MeshoptEncoder });

  const files = GLB_ROOTS.flatMap(glbsUnder);
  if (files.length === 0) throw new Error('No GLBs found — is this the repository root?');

  const report = fs.existsSync(REPORT) ? JSON.parse(fs.readFileSync(REPORT, 'utf8')) : { models: {} };
  let before = 0;
  let after = 0;
  let skipped = 0;

  for (const file of files) {
    const id = path.basename(file, '.glb');
    const bytesBefore = fs.statSync(file).size;
    const document = await io.read(file);

    const previous = report.models[id];
    const isHq = file.toLowerCase().endsWith('.lod0_hq.glb');
    const isBoat = file.includes(path.join('assets', 'boat'));
    const capped = isHq && !isBoat;
    // Never below the LOD0 it replaces: the HQ rung must be the richer one.
    const lod0File = file.replace(/.lod0_hq.glb$/i, '.glb');
    const ceiling =
      capped && fs.existsSync(lod0File)
        ? Math.max(HQ_TRIANGLE_CEILING, Math.ceil(trianglesIn(await io.read(lod0File)) * 1.1))
        : HQ_TRIANGLE_CEILING;
    // The simplifier stops near its target, not on it, and on some models
    // well short of it, so a file it has already been over is left alone.
    const overCeiling = capped && !previous?.hqCapped && trianglesIn(document) > ceiling * 1.05;

    if (isCompressed(document) && !force && !overCeiling) {
      before += bytesBefore;
      after += bytesBefore;
      skipped += 1;
      continue;
    }

    // An HQ file brought back under the ceiling is already compressed, so
    // what it was before compression is in the report, not in the file.
    const recompress = isCompressed(document) && previous;
    const original = {
      bytes: recompress ? previous.bytesBefore : bytesBefore,
      triangles: recompress ? previous.trianglesBefore : trianglesIn(document),
      bounds: recompress ? previous.bounds : boxOf(document),
    };

    // #973 FR1 — the HQ near-rung is authored for silhouette detail, so the
    // meshopt simplify pass is skipped on `.lod0_hq.glb`; it still earns the
    // dedup + prune + weld + quantize + meshopt savings, just not the 40%
    // triangle decimation the LOD0 budget relies on.
    let hqCapped = previous?.hqCapped === true;

    // Simplify first, then measure: a model that cannot take it is rebuilt
    // from the file rather than from a document already decimated in place.
    if (isHq) {
      // CadQuery writes one primitive per face. A detailed HQ model has a
      // few thousand, and their accessors outweigh the geometry, so faces
      // that share a material are joined into one primitive first.
      await document.transform(dedup(), prune(), join(), weld());
      const triangles = trianglesIn(document);
      if (capped && triangles > ceiling) {
        await document.transform(
          simplify({ simplifier: MeshoptSimplifier, ratio: ceiling / triangles, error: 0.004 }),
        );
        hqCapped = true;
      }
    } else {
      await document.transform(
        dedup(),
        prune(),
        // #1142 — CadQuery writes a primitive per B-rep face, and each costs
        // accessors and JSON: a hatchet blade's 14 faces were ~6 KB a blade.
        // A boat's primitives that share a material are joined within their
        // own mesh (named nodes and meshes kept), so the node tree the engine
        // animates is unchanged; it merges per node at load anyway (#1187).
        ...(isBoat
          ? [join({ keepMeshes: true, keepNamed: true })]
          : primitivesIn(document) > LOD0_JOIN_PRIMITIVES ? [join()] : []),
        weld(),
        simplify({ simplifier: MeshoptSimplifier, ratio: 0.6, error: 0.001 }),
      );
    }

    let drift = boxDrift(original.bounds, boxOf(document));
    let simplified = !isHq;
    let output = document;

    if (!isHq && drift > BOUNDS_TOLERANCE) {
      output = await io.read(file);
      await output.transform(dedup(), prune());
      simplified = false;
      drift = boxDrift(original.bounds, boxOf(output));
    }

    await output.transform(quantize(), meshopt({ encoder: MeshoptEncoder }));

    const bytes = await io.writeBinary(output);
    if (!dryRun) fs.writeFileSync(file, bytes);

    report.models[id] = {
      path: path.relative(ROOT, file).split(path.sep).join('/'),
      bytesBefore: original.bytes,
      bytesAfter: bytes.byteLength,
      trianglesBefore: original.triangles,
      trianglesAfter: trianglesIn(output),
      // The bounds the model had before anything touched it — what
      // `glbBounds.test.ts` holds the shipped file to.
      bounds: original.bounds,
      simplified,
      ...(hqCapped ? { hqCapped: true } : {}),
      boundsDrift: Number(drift.toFixed(5)),
    };

    before += original.bytes;
    after += bytes.byteLength;
    const saved = ((1 - bytes.byteLength / original.bytes) * 100).toFixed(0);
    console.log(
      `${id.padEnd(34)} ${String(original.bytes).padStart(8)} -> ${String(bytes.byteLength).padStart(8)}  ${saved.padStart(3)}%${simplified ? '' : '  (kept full detail)'}`,
    );
  }

  if (!dryRun) {
    fs.mkdirSync(path.dirname(REPORT), { recursive: true });
    fs.writeFileSync(REPORT, `${JSON.stringify(report, null, 2)}\n`);
  }

  const mb = (n) => (n / 1024 / 1024).toFixed(2);
  console.log(
    `\n${files.length} models, ${skipped} already compressed. ${mb(before)} MB -> ${mb(after)} MB.`,
  );

  // #916 FR1 — NodeIO resolves tier-E trees' external bark KTX2 and inlines
  // the bytes into each GLB when it writes it back out. Point them back at
  // the shared files so one copy serves every tree.
  if (!dryRun) {
    console.log('\nExternalising tier-E bark textures:');
    externaliseTierEBark();
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
