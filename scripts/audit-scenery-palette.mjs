#!/usr/bin/env node
// #1132 — audit every authored kit colour so docs/art-direction.md and the
// ΔE lint have the true universe of baseColorFactor values across
// public/assets/scenery/** and public/assets/boat/**. Reads only the GLB JSON
// chunk (no binary); emits one row per unique colour with its usage count.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

const ROOT = new URL('..', import.meta.url).pathname;
const ROOTS = ['public/assets/scenery', 'public/assets/boat'].map((p) => join(ROOT, p));

/** @returns {string[]} */
const walk = (dir) => {
  const out = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    const s = statSync(p);
    if (s.isDirectory()) out.push(...walk(p));
    else if (p.endsWith('.glb')) out.push(p);
  }
  return out;
};

/** Parse the JSON chunk of a GLB and return its glTF document. */
const readGltfJson = (bytes) => {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (dv.getUint32(0, true) !== 0x46546c67) throw new Error('not a GLB');
  const jsonLen = dv.getUint32(12, true);
  const jsonBytes = bytes.subarray(20, 20 + jsonLen);
  return JSON.parse(new TextDecoder().decode(jsonBytes));
};

const srgbToLinear = (c) => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
const linearToSrgb = (c) => (c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055);
const srgbU8 = ([r, g, b]) =>
  [r, g, b].map((v) => Math.max(0, Math.min(255, Math.round(linearToSrgb(Math.max(0, Math.min(1, v))) * 255))));

const files = ROOTS.filter((r) => {
  try {
    return statSync(r).isDirectory();
  } catch {
    return false;
  }
}).flatMap(walk);

/** Map<linearHex, { count, examples: Set<string> }> */
const seen = new Map();
let withoutFactor = 0;
for (const file of files) {
  const bytes = readFileSync(file);
  let doc;
  try {
    doc = readGltfJson(bytes);
  } catch {
    continue;
  }
  const materials = doc.materials ?? [];
  for (const m of materials) {
    const pbr = m.pbrMetallicRoughness ?? {};
    const factor = pbr.baseColorFactor;
    if (!Array.isArray(factor) || factor.length < 3) {
      withoutFactor++;
      continue;
    }
    const linear = factor.slice(0, 3);
    const key = linear.map((v) => v.toFixed(4)).join(',');
    const entry = seen.get(key) ?? { count: 0, examples: new Set(), linear, metallic: pbr.metallicFactor ?? 1, roughness: pbr.roughnessFactor ?? 1 };
    entry.count++;
    entry.examples.add(relative(ROOT, file).split(sep).slice(0, 4).join('/'));
    seen.set(key, entry);
  }
}

const rows = [...seen.values()].sort((a, b) => b.count - a.count);
console.log(`files: ${files.length}  unique baseColorFactor values: ${rows.length}  materials without factor: ${withoutFactor}`);
console.log('linear r,g,b              srgb-hex  count  metal  rough  tier-examples');
for (const r of rows) {
  const [sr, sg, sb] = srgbU8(r.linear);
  const hex = '#' + [sr, sg, sb].map((v) => v.toString(16).padStart(2, '0')).join('');
  const tiers = new Set();
  for (const ex of r.examples) {
    const m = /scenery\/([^/]+)/.exec(ex) ?? /boat/.exec(ex);
    if (m) tiers.add(m[1] ?? 'boat');
  }
  const [lr, lg, lb] = r.linear;
  console.log(
    `${lr.toFixed(3)} ${lg.toFixed(3)} ${lb.toFixed(3)}   ${hex}   ${String(r.count).padStart(4, ' ')}  ${r.metallic.toFixed(2)}   ${r.roughness.toFixed(2)}   ${[...tiers].join(',')}`,
  );
}
