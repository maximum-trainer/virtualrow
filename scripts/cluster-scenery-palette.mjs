#!/usr/bin/env node
// #1132 FR2 — greedy cluster every authored baseColorFactor into a per-biome
// palette of ≤24 swatches with cluster radius ΔE ≤ 3 (CIE76 on Lab). Emits
// a `public/assets/scenery/palette.json` the ΔE lint reads.
//
// Biome = kit tier (tier-a, tier-b, …, tier-r, tier-d-osm, boat). A kit's
// biome is picked from its file path. The cluster seed is the most-used
// colour in that biome; successive seeds are the farthest unassigned colour,
// so one swatch is never a near-duplicate of another.
import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { ROLE_CAPPED_BIOMES } from './snap-scenery-palette.mjs';

const ROOT = new URL('..', import.meta.url).pathname;
const SCENERY = join(ROOT, 'public/assets/scenery');
const BOAT = join(ROOT, 'public/assets/boat');

const walk = (dir) => {
  const out = [];
  for (const n of readdirSync(dir)) {
    const p = join(dir, n);
    const s = statSync(p);
    if (s.isDirectory()) out.push(...walk(p));
    else if (p.endsWith('.glb')) out.push(p);
  }
  return out;
};

const readGltfJson = (bytes) => {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (dv.getUint32(0, true) !== 0x46546c67) return null;
  const len = dv.getUint32(12, true);
  return JSON.parse(new TextDecoder().decode(bytes.subarray(20, 20 + len)));
};

const linearToSrgb = (c) => (c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055);

// Linear-rgb → CIE Lab (D65). The engine stores material colour in linear
// space, so we convert that directly (no extra sRGB EOTF).
const rgbLinearToLab = ([r, g, b]) => {
  const X = r * 0.4124564 + g * 0.3575761 + b * 0.1804375;
  const Y = r * 0.2126729 + g * 0.7151522 + b * 0.072175;
  const Z = r * 0.0193339 + g * 0.119192 + b * 0.9503041;
  const f = (t) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  const fx = f(X / 0.95047);
  const fy = f(Y / 1.0);
  const fz = f(Z / 1.08883);
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
};

const deltaE76 = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

/** Biome a GLB path belongs to. */
const biomeOf = (path) => {
  const rel = relative(ROOT, path).replace(/\\/g, '/');
  if (rel.startsWith('public/assets/boat')) return 'boat';
  const m = /scenery\/([^/]+)\//.exec(rel);
  return m ? m[1] : 'scenery';
};

/** Map<biome, { colour: [r,g,b], count: number }[]> */
const byBiome = new Map();
const files = [...walk(SCENERY), ...walk(BOAT)];
for (const file of files) {
  const doc = readGltfJson(readFileSync(file));
  if (!doc) continue;
  const biome = biomeOf(file);
  const rows = byBiome.get(biome) ?? [];
  for (const m of doc.materials ?? []) {
    const f = m.pbrMetallicRoughness?.baseColorFactor;
    if (!Array.isArray(f) || f.length < 3) continue;
    const colour = [f[0], f[1], f[2]].map((v) => Math.max(0, Math.min(1, v)));
    const existing = rows.find((r) => r.colour.every((c, i) => c === colour[i]));
    if (existing) existing.count++;
    else rows.push({ colour, count: 1 });
  }
  byBiome.set(biome, rows);
}

const MAX_SWATCHES = 24;
const DELTA_E = 3;

/** Greedy cover: pick seeds from most-used colours; absorb anything within ΔE 3. */
const cluster = (rows) => {
  const ranked = [...rows].sort((a, b) => b.count - a.count);
  const labs = ranked.map((r) => ({ ...r, lab: rgbLinearToLab(r.colour) }));
  const swatches = [];
  const assign = new Map();
  for (const point of labs) {
    let best = -1;
    let bestD = Infinity;
    for (let i = 0; i < swatches.length; i++) {
      const d = deltaE76(swatches[i].lab, point.lab);
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    }
    if (best >= 0 && bestD <= DELTA_E) {
      swatches[best].count += point.count;
      assign.set(point, best);
    } else {
      swatches.push({ colour: point.colour, lab: point.lab, count: point.count });
      assign.set(point, swatches.length - 1);
    }
  }
  // Sort swatches by usage so the palette reads most-used first.
  const order = swatches
    .map((_, i) => i)
    .sort((a, b) => swatches[b].count - swatches[a].count);
  return order.map((i) => ({
    linear: swatches[i].colour.map((v) => Number(v.toFixed(4))),
    srgbHex:
      '#' +
      swatches[i].colour
        .map((v) => Math.round(linearToSrgb(v) * 255).toString(16).padStart(2, '0'))
        .join(''),
    uses: swatches[i].count,
  }));
};

const palette = { generatedAt: new Date().toISOString().slice(0, 10), deltaE: DELTA_E, maxPerBiome: MAX_SWATCHES, biomes: {} };
let overflow = false;
for (const [biome, rows] of [...byBiome.entries()].sort()) {
  const swatches = cluster(rows);
  palette.biomes[biome] = { swatchCount: swatches.length, materialCount: rows.reduce((a, r) => a + r.count, 0), swatches };
  // tier-e is capped by role, not count (maintainer, 12-12): report, don't fail.
  if (swatches.length > MAX_SWATCHES && ROLE_CAPPED_BIOMES.includes(biome)) {
    console.log(`${biome}: ${swatches.length} swatches (capped by role, not count)`);
  } else if (swatches.length > MAX_SWATCHES) {
    console.warn(`${biome}: ${swatches.length} swatches (over ${MAX_SWATCHES})`);
    overflow = true;
  } else {
    console.log(`${biome}: ${swatches.length} swatches (${palette.biomes[biome].materialCount} materials)`);
  }
}

const out = join(SCENERY, 'palette.json');
writeFileSync(out, JSON.stringify(palette, null, 2) + '\n');
console.log(`wrote ${relative(ROOT, out)}`);
if (overflow) process.exitCode = 1;
