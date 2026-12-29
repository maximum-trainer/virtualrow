#!/usr/bin/env node
/**
 * The puppet crews' and the coach's light rungs, `<name>.lod1.glb`, for the
 * tiers below high: the same nodes, names and colours, so every choice in the
 * picker shows there too, on fewer triangles than the first crews have.
 *
 *   node scripts/build-light-boats.mjs [--out <dir>]
 *
 * Made from the shipped models (run it after `compress-scenery.mjs`). Each
 * part gives up whatever moves its surface less than `ERROR_M`.
 */
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { dequantize, meshopt, prune, quantize, simplifyPrimitive, weld } from '@gltf-transform/functions';
import { MeshoptDecoder, MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const BOATS = path.join(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), 'public', 'assets', 'boat');
/** How far a surface may move, metres, by part: first match counts. */
const ERROR_M = [
  [/^Head_(Eyes|Mouth)|^Hair_Brows/, 0.0009],
  [/^Head_|^Hat_|^Hair_/, 0.0025],
  // A band and the cloth under it lie 2 mm apart: looser than that, the shirt breaks through its stripe.
  [/^(Torso_|Pelvis|Jacket_Belt)|_Trim$|_Sleeve$/, 0.0007],
  [/^(Megaphone_|Jacket_)/, 0.0022],
  [/Hand_Wood$/, 0.004],
  // Paint on the hull, and the hull under it: the same.
  [/^Launch_(Hull|Stripe|Boot|Strake)/, 0.0008],
  [/^Launch_Name/, 0.0022],
  [/^Launch_(Engine|Ring)/, 0.0032],
  [/^Launch_/, 0.006],
  [/^(Hull|Deck|Splashboard)/, 0.0025],
  [/(Oar_|Rig_)/, 0.003],
  [/./, 0.0035],
];

const trianglesOf = (document) =>
  document.getRoot().listMeshes().flatMap((m) => m.listPrimitives()).reduce((n, p) => n + p.getIndices().getCount() / 3, 0);

const main = async () => {
  const at = process.argv.indexOf('--out');
  const out = at > 0 ? process.argv[at + 1] : BOATS;
  await Promise.all([MeshoptDecoder.ready, MeshoptEncoder.ready, MeshoptSimplifier.ready]);
  const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder, 'meshopt.encoder': MeshoptEncoder });
  for (const file of fs.readdirSync(BOATS).filter((f) => /^(scull-puppet|coach-launch)-\w+\.glb$/.test(f)).sort()) {
    const document = await io.read(path.join(BOATS, file));
    const before = trianglesOf(document);
    await document.transform(dequantize(), weld());
    for (const node of document.getRoot().listNodes()) {
      const mesh = node.getMesh();
      if (!mesh) continue;
      const metres = Math.max(...node.getWorldScale());
      const error = ERROR_M.find(([part]) => part.test(node.getName()))[1];
      for (const primitive of mesh.listPrimitives()) {
        const position = primitive.getAttribute('POSITION');
        const [lo, hi] = [position.getMin([]), position.getMax([])];
        const extent = Math.max(...lo.map((q, k) => hi[k] - q)) * metres;
        simplifyPrimitive(primitive, { simplifier: MeshoptSimplifier, ratio: 0, error: Math.min(error / extent, 0.25) });
      }
    }
    await document.transform(prune(), quantize(), meshopt({ encoder: MeshoptEncoder }));
    const bytes = await io.writeBinary(document);
    const name = file.replace(/\.glb$/, '.lod1.glb');
    fs.writeFileSync(path.join(out, name), bytes);
    console.log(`${name}: ${before} -> ${trianglesOf(document)} triangles, ${Math.round(bytes.byteLength / 1024)} KB`);
  }
};

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
