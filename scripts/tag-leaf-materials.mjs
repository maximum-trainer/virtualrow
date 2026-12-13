#!/usr/bin/env node
/**
 * Tag every tier-e tree material as foliage or wood (#1185 FR2).
 *
 * The engine used to decide which vertices of a kit tree were leaves from
 * their colour alone (green leads red and blue by 5 %). A slightly bluer
 * needle read as bark, and the Italian cypress, one bark-named material,
 * never took the crown, jitter or season path. `build_scenery.py` now
 * writes `extras.leaf` and a `leaf:` / `bark:` / `trunk:` name on every
 * material it emits; this applies the same rule to GLBs already in the kit,
 * rewriting only the JSON chunk (no vertex moves), and leaves a material
 * that already carries `extras.leaf` alone, so a second run changes nothing.
 *
 *   node scripts/tag-leaf-materials.mjs [--dry-run]
 *
 * The rule, as `is_kit_leaf` in build_scenery.py: in a tier-e tree that is
 * not a bare winter form, a textured (`bark:`) material is wood, a flat
 * colour in {@link KIT_WOOD_HEX} is wood, every other flat colour is leaf.
 * Ground cover and reeds (no bark family) are not trees and are left as
 * they are.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TIER_E = path.join(ROOT, 'public', 'assets', 'scenery', 'tier-e');

/** Flat colours that are wood in a tier-e tree: `KIT_WOOD_HEX` in build_scenery.py. */
export const KIT_WOOD_HEX = ['#5A4A3A', '#4A423A', '#060604'];

/** Tier-e kit ids that are not trees: no crown to tag (`KIT_TREE_BARK` maps them to None and they have no bark). */
export const NON_TREE_IDS = ['e11-reed-bed-clump', 'e13-mown-bank-grass', 'e14-autumn-leaf-litter'];

/** The kit id of a file name, without its rung suffix. */
export const kitIdOf = (file) => path.basename(file).replace(/(\.lod1|\.lod0_hq|\.far)?\.glb$/, '');

/** #1185 FR2 — is material `name` (as build_scenery names them) foliage in model `id`? */
export const isKitLeaf = (id, name) => {
  if (NON_TREE_IDS.includes(id) || id.includes('bare-winter')) return false;
  if (!name || name.startsWith('bark:') || name.startsWith('trunk:')) return false;
  if (name.startsWith('leaf:')) return true;
  const hex = name.startsWith('flat:') ? name.slice(5).toUpperCase() : null;
  return hex !== null && !KIT_WOOD_HEX.includes(hex);
};

const JSON_CHUNK = 0x4e4f534a;

/** Read a GLB's JSON chunk and the bytes after it. */
export const splitGlb = (bytes) => {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (dv.getUint32(0, true) !== 0x46546c67) throw new Error('not a GLB');
  const jsonLen = dv.getUint32(12, true);
  if (dv.getUint32(16, true) !== JSON_CHUNK) throw new Error('first chunk is not JSON');
  const json = JSON.parse(new TextDecoder().decode(bytes.subarray(20, 20 + jsonLen)));
  return { json, rest: bytes.subarray(20 + jsonLen) };
};

/** Write a GLB from its JSON and the chunks after it, padding the JSON to 4 bytes with spaces. */
export const joinGlb = (json, rest) => {
  let text = Buffer.from(JSON.stringify(json), 'utf8');
  const pad = (4 - (text.length % 4)) % 4;
  if (pad) text = Buffer.concat([text, Buffer.alloc(pad, 0x20)]);
  const header = Buffer.alloc(20);
  header.writeUInt32LE(0x46546c67, 0);
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(20 + text.length + rest.length, 8);
  header.writeUInt32LE(text.length, 12);
  header.writeUInt32LE(JSON_CHUNK, 16);
  return Buffer.concat([header, text, Buffer.from(rest)]);
};

/** Tag one GLB's materials; returns the new bytes, or null when nothing changed. */
export const tagGlb = (id, bytes) => {
  const { json, rest } = splitGlb(bytes);
  let changed = false;
  for (const material of json.materials ?? []) {
    if (NON_TREE_IDS.includes(id) || typeof material.extras?.leaf === 'boolean') continue;
    const leaf = isKitLeaf(id, material.name);
    material.extras = { ...material.extras, leaf };
    if (material.name?.startsWith('flat:')) material.name = `${leaf ? 'leaf' : 'trunk'}:${material.name.slice(5)}`;
    changed = true;
  }
  return changed ? joinGlb(json, rest) : null;
};

const main = () => {
  const dryRun = process.argv.includes('--dry-run');
  let tagged = 0;
  for (const name of fs.readdirSync(TIER_E).filter((f) => f.endsWith('.glb')).sort()) {
    const file = path.join(TIER_E, name);
    const out = tagGlb(kitIdOf(name), new Uint8Array(fs.readFileSync(file)));
    if (!out) continue;
    tagged += 1;
    if (!dryRun) fs.writeFileSync(file, out);
  }
  console.log(`tag-leaf-materials: ${tagged} GLB(s) ${dryRun ? 'would be ' : ''}tagged`);
};

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
