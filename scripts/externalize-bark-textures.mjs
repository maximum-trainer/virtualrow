#!/usr/bin/env node
/**
 * #916 FR1 — restore the external bark KTX2 reference on tier-E tree GLBs.
 *
 * `compress-scenery.mjs` reads each GLB through `gltf-transform`'s NodeIO,
 * which resolves `images[].uri` against the file's folder and inlines the
 * bytes into a bufferView when it writes the compressed GLB back out. That
 * gives every one of the 12 trunk-bearing tier-E trees a private copy of
 * the ~74 kB bark KTX2 — 900 kB of duplicate payload, before LODs.
 *
 * This script runs after `compress-scenery.mjs` for the tier-E folder and,
 * for each kit tree whose bark family is known, points the image back at
 * the shared `public/assets/flora/bark/<family>.ktx2`, then drops the now
 * unused bufferView from the buffer so the GLB only carries the geometry
 * it actually needs.
 *
 * Bark families mirror KIT_TREE_BARK in src/lib/scenery/barkMaterials.ts.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TIER_E_DIR = path.join(ROOT, 'public', 'assets', 'scenery', 'tier-e');

const KIT_TREE_BARK = {
  'e01-london-plane': 'deciduous',
  'e02-weeping-willow': 'deciduous',
  'e03-lombardy-poplar': 'deciduous',
  'e04-english-oak': 'deciduous',
  'e05-red-maple': 'deciduous',
  'e06-white-birch': 'birch',
  'e07-eastern-white-pine': 'coniferous',
  'e08-scots-pine': 'coniferous',
  'e09-alder-scrub': 'deciduous',
  'e10-italian-cypress': 'coniferous',
  'e12-pollarded-willow': 'deciduous',
  'e15-palm': 'palm',
  // #891 Wave 1 — six more deciduous and three evergreen species (D1-b).
  'e16-european-beech': 'deciduous',
  'e17-horse-chestnut': 'deciduous',
  'e18-lime-linden': 'deciduous',
  'e19-silver-birch': 'birch',
  'e20-field-maple': 'deciduous',
  'e24-american-sycamore': 'deciduous',
  // #891 §1 — autumn-palette variants share the summer twin's bark KTX2.
  'e01-london-plane-autumn': 'deciduous',
  'e02-weeping-willow-autumn': 'deciduous',
  'e03-lombardy-poplar-autumn': 'deciduous',
  'e04-english-oak-autumn': 'deciduous',
  'e05-red-maple-autumn': 'deciduous',
  'e06-white-birch-autumn': 'birch',
  'e09-alder-scrub-autumn': 'deciduous',
  'e16-european-beech-autumn': 'deciduous',
  'e17-horse-chestnut-autumn': 'deciduous',
  'e18-lime-linden-autumn': 'deciduous',
  'e19-silver-birch-autumn': 'birch',
  'e20-field-maple-autumn': 'deciduous',
  'e24-american-sycamore-autumn': 'deciduous',
  'e22-weeping-willow-bare-winter': 'deciduous',
  'e27-live-oak': 'deciduous',
  'e32-rain-tree': 'deciduous',
  'e34-river-red-gum': 'deciduous',
  'e35-japanese-zelkova': 'deciduous',
  'e36-umbrella-thorn': 'deciduous',
  'e33-douglas-fir': 'coniferous',
  'e37-norway-spruce': 'coniferous',
  'e38-bald-cypress': 'coniferous',
  'e28-mediterranean-stone-pine': 'coniferous',
  'e29-olive': 'deciduous',
};

const GLB_MAGIC = 0x46546c67;
const JSON_CHUNK = 0x4e4f534a;
const BIN_CHUNK = 0x004e4942;

const align4 = (n) => (n % 4 === 0 ? n : n + (4 - (n % 4)));

/** Parse a GLB file into { json, bin } (Uint8Array). */
const readGlb = (buf) => {
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  if (dv.getUint32(0, true) !== GLB_MAGIC) throw new Error('not a GLB');
  const jsonLen = dv.getUint32(12, true);
  const jsonType = dv.getUint32(16, true);
  if (jsonType !== JSON_CHUNK) throw new Error('no JSON chunk');
  const json = JSON.parse(new TextDecoder().decode(buf.subarray(20, 20 + jsonLen)));
  let bin = new Uint8Array(0);
  const binOffset = 20 + jsonLen;
  if (binOffset < buf.byteLength) {
    const binLen = dv.getUint32(binOffset, true);
    const binType = dv.getUint32(binOffset + 4, true);
    if (binType === BIN_CHUNK) bin = buf.subarray(binOffset + 8, binOffset + 8 + binLen);
  }
  return { json, bin };
};

/** Pack JSON + BIN back into a GLB. */
const writeGlb = (json, bin) => {
  const jsonBytes = new TextEncoder().encode(JSON.stringify(json));
  const jsonPadded = align4(jsonBytes.length);
  const binPadded = align4(bin.length);
  const total = 12 + 8 + jsonPadded + 8 + binPadded;
  const out = new Uint8Array(total);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, GLB_MAGIC, true);
  dv.setUint32(4, 2, true);
  dv.setUint32(8, total, true);
  dv.setUint32(12, jsonPadded, true);
  dv.setUint32(16, JSON_CHUNK, true);
  out.set(jsonBytes, 20);
  for (let i = jsonBytes.length; i < jsonPadded; i += 1) out[20 + i] = 0x20; // space
  const binOff = 20 + jsonPadded;
  dv.setUint32(binOff, binPadded, true);
  dv.setUint32(binOff + 4, BIN_CHUNK, true);
  out.set(bin, binOff + 8);
  // bin trailing pad is already zero
  return out;
};

/**
 * Drop a bufferView from the glTF, compact the bin blob, and renumber every
 * accessor / image / meshopt extension that referenced a later bufferView.
 * Returns the new { json, bin }.
 */
const dropBufferView = (json, bin, drop) => {
  const bv = json.bufferViews[drop];
  if (!bv) throw new Error(`no bufferView ${drop}`);
  // meshopt-compressed bufferViews store their bytes in the extension's
  // sub-byteOffset/byteLength; plain ones use the top-level fields.
  const meshopt = bv.extensions?.EXT_meshopt_compression;
  const start = meshopt?.byteOffset ?? bv.byteOffset ?? 0;
  const len = meshopt?.byteLength ?? bv.byteLength ?? 0;
  const paddedLen = align4(len);
  const newBin = new Uint8Array(bin.length - paddedLen);
  newBin.set(bin.subarray(0, start));
  newBin.set(bin.subarray(start + paddedLen), start);

  const bvCount = json.bufferViews.length;
  const indexMap = new Array(bvCount);
  for (let i = 0, j = 0; i < bvCount; i += 1) {
    if (i === drop) continue;
    indexMap[i] = j;
    j += 1;
  }
  const renumber = (i) => indexMap[i];

  const newBvs = json.bufferViews.filter((_, i) => i !== drop).map((old) => {
    const next = { ...old };
    const nextOff = old.byteOffset ?? 0;
    if (nextOff > start) next.byteOffset = nextOff - paddedLen;
    const extMeshopt = old.extensions?.EXT_meshopt_compression;
    if (extMeshopt?.byteOffset !== undefined && extMeshopt.byteOffset > start) {
      next.extensions = {
        ...old.extensions,
        EXT_meshopt_compression: { ...extMeshopt, byteOffset: extMeshopt.byteOffset - paddedLen },
      };
    }
    return next;
  });
  json.bufferViews = newBvs;
  if (json.buffers?.[0]) json.buffers[0].byteLength = newBin.length;

  // Renumber accessors and images that referenced a bufferView.
  for (const acc of json.accessors ?? []) {
    if (acc.bufferView !== undefined) acc.bufferView = renumber(acc.bufferView);
  }
  for (const img of json.images ?? []) {
    if (img.bufferView !== undefined) img.bufferView = renumber(img.bufferView);
  }
  return { json, bin: newBin };
};

const externalize = (file) => {
  const id = path.basename(file, '.glb').replace(/\.lod1$/, '');
  const family = KIT_TREE_BARK[id];
  if (!family) return { changed: false, reason: 'no bark family' };
  const buf = fs.readFileSync(file);
  let { json, bin } = readGlb(buf);
  const images = json.images ?? [];
  let changed = false;
  for (const image of images) {
    if (image.mimeType !== 'image/ktx2') continue;
    if (image.bufferView === undefined) continue;
    const drop = image.bufferView;
    delete image.bufferView;
    image.uri = `../../flora/bark/${family}.ktx2`;
    ({ json, bin } = dropBufferView(json, bin, drop));
    changed = true;
  }
  if (!changed) return { changed: false, reason: 'already external' };
  const out = writeGlb(json, bin);
  fs.writeFileSync(file, out);
  return { changed: true, from: buf.byteLength, to: out.byteLength };
};

export const externaliseTierEBark = ({ quiet = false } = {}) => {
  if (!fs.existsSync(TIER_E_DIR)) throw new Error(`missing ${TIER_E_DIR}`);
  const files = fs
    .readdirSync(TIER_E_DIR)
    .filter((f) => f.endsWith('.glb'))
    .sort()
    .map((f) => path.join(TIER_E_DIR, f));

  let externalised = 0;
  let before = 0;
  let after = 0;
  for (const file of files) {
    const bytesBefore = fs.statSync(file).size;
    before += bytesBefore;
    const res = externalize(file);
    const bytesAfter = fs.statSync(file).size;
    after += bytesAfter;
    const id = path.basename(file, '.glb');
    if (res.changed) {
      externalised += 1;
      if (!quiet) {
        const saved = ((1 - bytesAfter / bytesBefore) * 100).toFixed(0);
        console.log(`${id.padEnd(34)} ${String(bytesBefore).padStart(8)} -> ${String(bytesAfter).padStart(8)}  ${saved.padStart(3)}%`);
      }
    } else if (!quiet) {
      console.log(`${id.padEnd(34)} ${String(bytesBefore).padStart(8)}  (${res.reason})`);
    }
  }
  if (!quiet) {
    const mb = (n) => (n / 1024 / 1024).toFixed(2);
    console.log(`\n${files.length} files, ${externalised} externalised.  ${mb(before)} MB -> ${mb(after)} MB.`);
  }
  return { files: files.length, externalised, before, after };
};

if (import.meta.url === `file://${process.argv[1].replace(/\\/g, '/')}` || process.argv[1].endsWith('externalize-bark-textures.mjs')) {
  externaliseTierEBark();
}
