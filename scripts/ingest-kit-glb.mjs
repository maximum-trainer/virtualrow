#!/usr/bin/env node
/**
 * Phase 5 (docs/graphics-roadmap.md) — bring an external GLB into the
 * scenery kit: a CC0 library model (Poly Haven, Quaternius, Kenney), our
 * own photogrammetry, or an image-to-3D result for a one-off landmark.
 *
 *   node scripts/ingest-kit-glb.mjs <input.glb> --id b20-boathouse-thames \
 *     --tier tier-b --licence CC0-1.0 --source <url> [--author <name>] \
 *     [--up y|z] [--height-m 9.5] [--yaw-deg 90] [--tris 8000] [--hq-tris 60000]
 *
 * It writes what `build_scenery.py` writes for a CAD model, so the rest of
 * the pipeline takes it unchanged:
 *
 *   - `public/assets/scenery/<tier>/<id>.glb` (at most `--tris` triangles)
 *     and `<id>.lod0_hq.glb` (at most `--hq-tris`): millimetres, Y up,
 *     centred on x and z, standing on y = 0, one node per source mesh;
 *   - flat materials (`mat_0`, `mat_1`, …): a texture or vertex colour is
 *     folded into the base colour (its mean, in linear light), metalness is
 *     made binary and a dielectric's roughness held in [0.4, 1], as the art
 *     direction asks (docs/art-direction.md); no UVs, tangents, skins or
 *     extensions are kept;
 *   - `assets-src/scenery/licences/<id>.json`: where it came from, under
 *     which licence, its author, and the source file's sha256.
 *
 * Then, as for a CAD model: `compress-scenery.mjs` (quantise, meshopt, the
 * `.lod1` rung), `bake-scenery-ao.mjs`, `snap-scenery-palette.mjs` (the
 * biome's ≤24 colours) and `generate-scenery-manifest.mjs`, and the id
 * added to `SceneryModelId` (`src/lib/scenery/courseFurniture.ts`) and to
 * the profile that places it.
 *
 * Only licences that let the kit ship in a public repository are taken;
 * CC-BY needs its author, for the credit.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { dequantize, getBounds, prune, simplify, transformMesh, weld } from '@gltf-transform/functions';
import { MeshoptDecoder, MeshoptSimplifier } from 'meshoptimizer';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export const ALLOWED_LICENCES = ['CC0-1.0', 'CC-BY-4.0', 'MIT', 'own-work'];
const NEEDS_AUTHOR = new Set(['CC-BY-4.0', 'MIT']);
/** A kit id: tier letter, two digits, a kebab-case name (`b05-quay-wall-stone`). */
const KIT_ID = /^[a-z]\d{2}-[a-z0-9]+(?:-[a-z0-9]+)*$/;

const io = async () => {
  await MeshoptDecoder.ready;
  return new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder });
};

/** The art direction's material rules: metalness binary, a dielectric's roughness in [0.4, 1]. */
export const kitMaterial = ({ metallic, roughness }) => {
  const metal = metallic >= 0.5 ? 1 : 0;
  const rough = Math.min(1, Math.max(metal === 1 ? 0 : 0.4, roughness));
  return { metallic: metal, roughness: rough };
};

const srgbToLinear = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);

/** The mean of an sRGB image, in linear light, weighted by its alpha. */
const meanLinear = async (image) => {
  const { data, info } = await sharp(Buffer.from(image)).resize(64, 64, { fit: 'fill' }).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const sum = [0, 0, 0];
  let weight = 0;
  for (let i = 0; i < info.width * info.height; i += 1) {
    const a = data[i * 4 + 3] / 255;
    for (let k = 0; k < 3; k += 1) sum[k] += srgbToLinear(data[i * 4 + k] / 255) * a;
    weight += a;
  }
  return weight > 0 ? sum.map((s) => s / weight) : [1, 1, 1];
};

const meanAttribute = (accessor) => {
  const sum = [0, 0, 0];
  const v = [];
  const n = accessor.getCount();
  for (let i = 0; i < n; i += 1) {
    accessor.getElement(i, v);
    for (let k = 0; k < 3; k += 1) sum[k] += v[k];
  }
  return n > 0 ? sum.map((s) => s / n) : [1, 1, 1];
};

/** Smooth vertex normals for a primitive that has none. */
const addNormals = (doc, prim) => {
  const pos = prim.getAttribute('POSITION');
  const count = pos.getCount();
  const normals = new Float32Array(count * 3);
  const indices = prim.getIndices();
  const index = (i) => (indices ? indices.getScalar(i) : i);
  const triCount = (indices ? indices.getCount() : count) / 3;
  const a = [], b = [], c = [];
  for (let t = 0; t < triCount; t += 1) {
    const ia = index(t * 3), ib = index(t * 3 + 1), ic = index(t * 3 + 2);
    pos.getElement(ia, a); pos.getElement(ib, b); pos.getElement(ic, c);
    const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const w = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const n = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]];
    for (const i of [ia, ib, ic]) for (let k = 0; k < 3; k += 1) normals[i * 3 + k] += n[k];
  }
  for (let i = 0; i < count; i += 1) {
    const l = Math.hypot(normals[i * 3], normals[i * 3 + 1], normals[i * 3 + 2]) || 1;
    for (let k = 0; k < 3; k += 1) normals[i * 3 + k] /= l;
  }
  prim.setAttribute('NORMAL', doc.createAccessor().setType('VEC3').setArray(normals).setBuffer(pos.getBuffer()));
};

const rotationFor = (up, yawDeg) => {
  // Column-major mat4. Z up → Y up: (x, y, z) → (x, z, −y).
  const zUp = up === 'z' ? [1, 0, 0, 0, 0, 0, -1, 0, 0, 1, 0, 0, 0, 0, 0, 1] : [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  const t = (yawDeg * Math.PI) / 180;
  const yaw = [Math.cos(t), 0, -Math.sin(t), 0, 0, 1, 0, 0, Math.sin(t), 0, Math.cos(t), 0, 0, 0, 0, 1];
  return multiply(yaw, zUp);
};

const multiply = (a, b) => {
  const out = new Array(16).fill(0);
  for (let c = 0; c < 4; c += 1) for (let r = 0; r < 4; r += 1) for (let k = 0; k < 4; k += 1) out[c * 4 + r] += a[k * 4 + r] * b[c * 4 + k];
  return out;
};

const scaleTranslate = (s, tx, ty, tz) => [s, 0, 0, 0, 0, s, 0, 0, 0, 0, s, 0, tx, ty, tz, 1];

const triangles = (doc) =>
  doc.getRoot().listMeshes().flatMap((m) => m.listPrimitives()).reduce((n, p) => n + (p.getIndices()?.getCount() ?? p.getAttribute('POSITION').getCount()) / 3, 0);

const reduceTo = async (doc, maxTris) => {
  const tris = triangles(doc);
  if (tris <= maxTris) return;
  await MeshoptSimplifier.ready;
  await doc.transform(weld(), simplify({ simplifier: MeshoptSimplifier, ratio: maxTris / tris, error: 0.02 }));
};

/** Normalise the source document in place: one node per mesh, mm, Y up, centred, on y = 0, flat kit materials. */
const normalise = async (doc, { up, yawDeg, heightM }) => {
  const root = doc.getRoot();
  await doc.transform(dequantize());
  for (const anim of root.listAnimations()) anim.dispose();
  for (const skin of root.listSkins()) skin.dispose();
  const scene = root.getDefaultScene() ?? root.listScenes()[0];
  // Bake every mesh node's world transform (and the axis fix) into its
  // vertices; a mesh used twice is copied so each placement keeps its own.
  const axes = rotationFor(up, yawDeg);
  const baked = [];
  const seen = new Set();
  scene.traverse((node) => {
    const mesh = node.getMesh();
    if (!mesh) return;
    const own = seen.has(mesh) ? mesh.clone() : mesh;
    seen.add(mesh);
    baked.push({ name: node.getName(), mesh: own, matrix: multiply(axes, node.getWorldMatrix()) });
  });
  for (const node of root.listNodes()) node.dispose();
  for (const { name, mesh, matrix } of baked) {
    transformMesh(mesh, matrix);
    scene.addChild(doc.createNode(name).setMesh(mesh));
  }
  // Metres (glTF's unit) → the kit's millimetres, or to a stated height.
  const { min, max } = getBounds(scene);
  const scale = heightM ? (heightM * 1000) / Math.max(max[1] - min[1], 1e-9) : 1000;
  const fit = scaleTranslate(scale, -scale * (min[0] + max[0]) / 2, -scale * min[1], -scale * (min[2] + max[2]) / 2);
  for (const node of scene.listChildren()) transformMesh(node.getMesh(), fit);

  // Flat materials: the texture's or vertex colours' mean folded into the factor.
  const means = new Map();
  for (const mat of root.listMaterials()) {
    const tex = mat.getBaseColorTexture();
    means.set(mat, tex?.getImage() ? await meanLinear(tex.getImage()) : [1, 1, 1]);
  }
  let n = 0;
  const kitMats = new Map();
  for (const mesh of root.listMeshes()) {
    for (const prim of mesh.listPrimitives()) {
      const src = prim.getMaterial();
      const colour = prim.getAttribute('COLOR_0') ? meanAttribute(prim.getAttribute('COLOR_0')) : null;
      const key = `${src ? root.listMaterials().indexOf(src) : -1}:${colour ? colour.map((c) => c.toFixed(3)).join(',') : ''}`;
      if (!kitMats.has(key)) {
        const factor = src?.getBaseColorFactor() ?? [1, 1, 1, 1];
        const mean = src ? means.get(src) : [1, 1, 1];
        const rgb = [0, 1, 2].map((k) => factor[k] * mean[k] * (colour ? colour[k] : 1));
        const { metallic, roughness } = kitMaterial({ metallic: src?.getMetallicFactor() ?? 0, roughness: src?.getRoughnessFactor() ?? 1 });
        kitMats.set(key, doc.createMaterial(`mat_${n++}`).setBaseColorFactor([...rgb, 1]).setMetallicFactor(metallic).setRoughnessFactor(roughness).setDoubleSided(src?.getDoubleSided() ?? false));
      }
      prim.setMaterial(kitMats.get(key));
      for (const semantic of prim.listSemantics()) {
        if (semantic !== 'POSITION' && semantic !== 'NORMAL') prim.setAttribute(semantic, null);
      }
      for (const target of prim.listTargets()) target.dispose();
      if (!prim.getAttribute('NORMAL')) addNormals(doc, prim);
    }
  }
  const keep = new Set(kitMats.values());
  for (const mat of root.listMaterials()) if (!keep.has(mat)) mat.dispose();
  for (const tex of root.listTextures()) tex.dispose();
  for (const ext of root.listExtensionsUsed()) ext.dispose();
  await doc.transform(prune());
};

export const ingestKitGlb = async ({
  input, id, tier, licence, source, author, up = 'y', yawDeg = 0, heightM, tris = 8000, hqTris = 60000, outRoot = ROOT,
}) => {
  if (!KIT_ID.test(id ?? '')) throw new Error(`"${id}" is not a kit id (tier letter, two digits, kebab-case name)`);
  if (!fs.existsSync(path.join(ROOT, 'public', 'assets', 'scenery', tier ?? '')) || !/^tier-[a-z0-9-]+$/.test(tier ?? '')) {
    throw new Error(`"${tier}" is not a kit tier folder under public/assets/scenery`);
  }
  if (!ALLOWED_LICENCES.includes(licence)) throw new Error(`licence "${licence}" is not one the kit can ship (${ALLOWED_LICENCES.join(', ')})`);
  if (!source) throw new Error('a source (URL or description of where the model came from) is required');
  if (NEEDS_AUTHOR.has(licence) && !author) throw new Error(`${licence} needs its author named, for the credit`);
  if (up !== 'y' && up !== 'z') throw new Error(`up must be y or z, not "${up}"`);

  const bytes = fs.readFileSync(input);
  const reader = await io();
  const outDir = path.join(outRoot, 'public', 'assets', 'scenery', tier);
  fs.mkdirSync(outDir, { recursive: true });
  const written = {};
  for (const [rung, budget] of [['hq', hqTris], ['glb', tris]]) {
    const doc = await reader.readBinary(new Uint8Array(bytes));
    await normalise(doc, { up, yawDeg, heightM });
    await reduceTo(doc, budget);
    const file = path.join(outDir, rung === 'hq' ? `${id}.lod0_hq.glb` : `${id}.glb`);
    await reader.write(file, doc);
    written[rung] = file;
  }
  const recordDir = path.join(outRoot, 'assets-src', 'scenery', 'licences');
  fs.mkdirSync(recordDir, { recursive: true });
  const record = path.join(recordDir, `${id}.json`);
  fs.writeFileSync(record, `${JSON.stringify({
    id, tier, licence, source, ...(author ? { author } : {}), up, yawDeg, ...(heightM ? { heightM } : {}),
    sourceFile: path.basename(input), sha256: crypto.createHash('sha256').update(bytes).digest('hex'),
  }, null, 2)}\n`);
  return { glb: written.glb, hq: written.hq, record };
};

const arg = (name) => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
};

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const input = process.argv[2];
  if (!input || input.startsWith('--')) {
    console.error('usage: node scripts/ingest-kit-glb.mjs <input.glb> --id <kit-id> --tier <tier-x> --licence <id> --source <url> [--author <name>] [--up y|z] [--height-m <m>] [--yaw-deg <deg>] [--tris <n>] [--hq-tris <n>]');
    process.exit(2);
  }
  const num = (v) => (v === undefined ? undefined : Number(v));
  ingestKitGlb({
    input, id: arg('id'), tier: arg('tier'), licence: arg('licence'), source: arg('source'), author: arg('author'),
    up: arg('up') ?? 'y', yawDeg: num(arg('yaw-deg')) ?? 0, heightM: num(arg('height-m')),
    tris: num(arg('tris')) ?? 8000, hqTris: num(arg('hq-tris')) ?? 60000,
  }).then(
    (out) => console.log(`${path.relative(ROOT, out.glb)}\n${path.relative(ROOT, out.hq)}\n${path.relative(ROOT, out.record)}\nnext: compress-scenery, bake-scenery-ao, snap-scenery-palette, generate-scenery-manifest; add the id to SceneryModelId`),
    (e) => { console.error(e.message); process.exit(1); },
  );
}
