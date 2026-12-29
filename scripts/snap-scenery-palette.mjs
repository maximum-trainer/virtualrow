#!/usr/bin/env node
/**
 * #1132 FR2/FR3 — hold every kit biome to at most 24 colours.
 *
 * The maintainer's decision (12-12): the ≤24-swatch cap is a hard gate for every biome
 * except tier-e, whose trees keep their per-species leaf and bark colours and
 * are capped by role instead (leaf / bark / trunk, plus the non-tree ground
 * cover). For each capped biome this script:
 *
 *  1. collects every distinct `baseColorFactor` with its use count,
 *  2. clusters them greedily at ΔE 3 (the same cover the palette lint uses),
 *  3. merges the two nearest clusters until at most 24 remain, keeping the
 *     most-used member of each cluster as its colour, and
 *  4. rewrites each material's `baseColorFactor` to its cluster colour.
 *
 * It also applies the art-direction material rules (`docs/art-direction.md`)
 * to scenery kits: metalness is binary (a missing or fractional factor, which
 * glTF reads as metal, becomes 0 below 0.5 and 1 above) and dielectric
 * roughness sits in [0.4, 1].
 *
 * Kit models served from outside `scenery/` — the flag-gated variants under
 * `backdrop/`, the building sets under `buildings/`, the card trees under
 * `flora/tree-cards/` — get the same rules: their biome comes from the kit
 * id, tree parts (`leaf:` / `bark:` / `trunk:`) keep their colours by role as
 * tier-e's do, and every other colour more than ΔE 3 off its biome moves to
 * the nearest colour the kit itself kept in this run.
 *
 * Only the JSON chunk changes (no vertex moves), so a second run changes
 * nothing. Runs in `npm run build:assets` after the kit is regenerated, so a
 * fresh `build_scenery.py` output is snapped back onto the palette.
 *
 *   node scripts/snap-scenery-palette.mjs [--dry-run]
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { joinGlb, splitGlb } from './tag-leaf-materials.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SCENERY = path.join(ROOT, 'public', 'assets', 'scenery');
const BOAT = path.join(ROOT, 'public', 'assets', 'boat');
/** Kit models served from outside `scenery/`, held to their kit biome's rules. */
export const KIT_VARIANT_ROOTS = ['backdrop', 'buildings', 'flora/tree-cards'].map((d) => path.join(ROOT, 'public', 'assets', d));

export const MAX_SWATCHES = 24;
export const DELTA_E = 3;
/** Biomes capped by role rather than by swatch count (maintainer, 12-12). */
export const ROLE_CAPPED_BIOMES = ['tier-e'];

/** Linear RGB → CIE Lab (D65), as `cluster-scenery-palette.mjs`. */
export const rgbLinearToLab = ([r, g, b]) => {
  const X = r * 0.4124564 + g * 0.3575761 + b * 0.1804375;
  const Y = r * 0.2126729 + g * 0.7151522 + b * 0.072175;
  const Z = r * 0.0193339 + g * 0.119192 + b * 0.9503041;
  const f = (t) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  const fx = f(X / 0.95047);
  const fy = f(Y);
  const fz = f(Z / 1.08883);
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
};

export const deltaE76 = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

const keyOf = (c) => c.map((v) => v.toFixed(6)).join(',');

/**
 * Plan a biome's recolour. `rows` are `{ colour: [r,g,b], count }`, one per
 * distinct colour. Returns `Map<key, [r,g,b]>` from each colour to its
 * swatch, plus the swatch list and the largest ΔE any colour moves. Pure.
 */
export const planSnap = (rows, maxSwatches = MAX_SWATCHES, deltaE = DELTA_E) => {
  const ranked = [...rows]
    .map((r) => ({ colour: r.colour.map((v) => Math.max(0, Math.min(1, v))), count: r.count }))
    .sort((a, b) => b.count - a.count || keyOf(a.colour).localeCompare(keyOf(b.colour)));
  // Greedy ΔE cover: seed from the most-used colour.
  const clusters = [];
  for (const row of ranked) {
    const lab = rgbLinearToLab(row.colour);
    let best = -1;
    let bestD = Infinity;
    clusters.forEach((c, i) => {
      const d = deltaE76(c.lab, lab);
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    });
    if (best >= 0 && bestD <= deltaE) {
      clusters[best].members.push(row);
      clusters[best].count += row.count;
    } else {
      clusters.push({ colour: row.colour, lab, count: row.count, members: [row] });
    }
  }
  // Merge the nearest pair until the cap holds; the merged cluster keeps the
  // more-used colour, so a swatch is always an authored colour.
  while (clusters.length > maxSwatches) {
    let bi = 0;
    let bj = 1;
    let bd = Infinity;
    for (let i = 0; i < clusters.length; i++) {
      for (let j = i + 1; j < clusters.length; j++) {
        const d = deltaE76(clusters[i].lab, clusters[j].lab);
        if (d < bd) {
          bd = d;
          bi = i;
          bj = j;
        }
      }
    }
    const [keep, drop] = clusters[bi].count >= clusters[bj].count ? [clusters[bi], clusters[bj]] : [clusters[bj], clusters[bi]];
    keep.members.push(...drop.members);
    keep.count += drop.count;
    clusters.splice(clusters.indexOf(drop), 1);
  }
  const map = new Map();
  let maxShift = 0;
  for (const c of clusters) {
    for (const m of c.members) {
      map.set(keyOf(m.colour), c.colour);
      maxShift = Math.max(maxShift, deltaE76(rgbLinearToLab(m.colour), c.lab));
    }
  }
  return { map, swatches: clusters.map((c) => c.colour), maxShift };
};

/** #1132 material rules: binary metalness, dielectric roughness in [0.4, 1]. Mutates `pbr`; returns true when it changed. */
export const applyMaterialRules = (pbr) => {
  let changed = false;
  const metal = pbr.metallicFactor;
  const binary = metal === undefined ? 0 : metal >= 0.5 ? 1 : 0;
  if (metal !== binary) {
    pbr.metallicFactor = binary;
    changed = true;
  }
  if (binary === 0) {
    const rough = pbr.roughnessFactor ?? 1;
    const clamped = Math.min(1, Math.max(0.4, rough));
    if (clamped !== rough) {
      pbr.roughnessFactor = clamped;
      changed = true;
    }
  }
  return changed;
};

/** The kit biome of a model by its id (`f46-…` → tier-f, `d-osm-…` → tier-d-osm), wherever it is served from; null for no kit id. */
export const kitBiomeOf = (file) => {
  const name = path.basename(file);
  if (name.startsWith('d-osm-')) return 'tier-d-osm';
  const tier = /^([a-g])\d{2}-/.exec(name)?.[1];
  return tier ? `tier-${tier}` : null;
};

/** A tree part keeps its colour by role (maintainer, 12-12): trees keep species colours wherever they live. */
export const keepsColourByRole = (name) => typeof name === 'string' && /^(leaf|bark|trunk):/.test(name);

/** `colour` as is when within ΔE 3 of a kit colour, else the nearest kit colour. Pure. */
export const snapToKit = (colour, kit) => {
  const lab = rgbLinearToLab(colour);
  let best = null;
  let bestDe = Infinity;
  for (const k of kit) {
    const de = deltaE76(lab, rgbLinearToLab(k));
    if (de < bestDe) {
      bestDe = de;
      best = k;
    }
  }
  return best === null || bestDe <= DELTA_E ? colour : [...best];
};

const walk = (dir) => {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).sort().flatMap((n) => {
    const p = path.join(dir, n);
    if (fs.statSync(p).isDirectory()) return walk(p);
    return p.endsWith('.glb') ? [p] : [];
  });
};

/** Biome of a kit file, as the palette lint names it. */
export const biomeOf = (file) => {
  const rel = path.relative(ROOT, file).replace(/\\/g, '/');
  if (rel.startsWith('public/assets/boat')) return 'boat';
  return /scenery\/([^/]+)\//.exec(rel)?.[1] ?? 'scenery';
};

const main = () => {
  const dryRun = process.argv.includes('--dry-run');
  const files = [...walk(SCENERY), ...walk(BOAT)];
  const docs = files.map((file) => ({ file, biome: biomeOf(file), ...splitGlb(new Uint8Array(fs.readFileSync(file))) }));
  const rowsByBiome = new Map();
  for (const { biome, json } of docs) {
    if (ROLE_CAPPED_BIOMES.includes(biome)) continue;
    const rows = rowsByBiome.get(biome) ?? new Map();
    for (const m of json.materials ?? []) {
      const f = m.pbrMetallicRoughness?.baseColorFactor;
      if (!Array.isArray(f) || f.length < 3) continue;
      const colour = f.slice(0, 3).map((v) => Math.max(0, Math.min(1, v)));
      const k = keyOf(colour);
      const row = rows.get(k) ?? { colour, count: 0 };
      row.count += 1;
      rows.set(k, row);
    }
    rowsByBiome.set(biome, rows);
  }
  const plans = new Map();
  for (const [biome, rows] of [...rowsByBiome].sort()) {
    // A biome already inside the cap keeps its colours exactly.
    if (planSnap([...rows.values()], Infinity).swatches.length <= MAX_SWATCHES) continue;
    const plan = planSnap([...rows.values()]);
    {
      plans.set(biome, plan);
      console.log(`${biome}: ${rows.size} colours -> ${plan.swatches.length} swatches (max shift ΔE ${plan.maxShift.toFixed(1)})`);
    }
  }
  let written = 0;
  for (const { file, biome, json, rest } of docs) {
    let changed = false;
    const plan = plans.get(biome);
    for (const m of json.materials ?? []) {
      const pbr = m.pbrMetallicRoughness ?? (m.pbrMetallicRoughness = {});
      const f = pbr.baseColorFactor;
      if (plan && Array.isArray(f) && f.length >= 3) {
        const to = plan.map.get(keyOf(f.slice(0, 3).map((v) => Math.max(0, Math.min(1, v)))));
        if (to && to.some((v, i) => v !== f[i])) {
          pbr.baseColorFactor = [...to, f[3] ?? 1];
          changed = true;
        }
      }
      if (biome !== 'boat' && applyMaterialRules(pbr)) changed = true;
    }
    if (!changed) continue;
    written += 1;
    if (!dryRun) fs.writeFileSync(file, joinGlb(json, rest));
  }
  // The colours each biome's kit kept, after its snap: the palette the cluster step reads next.
  const kitColours = new Map();
  for (const { biome, json } of docs) {
    const list = kitColours.get(biome) ?? new Map();
    for (const m of json.materials ?? []) {
      const f = m.pbrMetallicRoughness?.baseColorFactor;
      if (Array.isArray(f) && f.length >= 3) list.set(keyOf(f.slice(0, 3)), f.slice(0, 3).map((v) => Math.max(0, Math.min(1, v))));
    }
    kitColours.set(biome, list);
  }
  for (const file of KIT_VARIANT_ROOTS.flatMap(walk)) {
    const biome = kitBiomeOf(file);
    if (!biome) continue;
    const { json, rest } = splitGlb(new Uint8Array(fs.readFileSync(file)));
    const kit = [...(kitColours.get(biome)?.values() ?? [])];
    let changed = false;
    for (const m of json.materials ?? []) {
      const pbr = m.pbrMetallicRoughness ?? (m.pbrMetallicRoughness = {});
      const f = pbr.baseColorFactor;
      if (!keepsColourByRole(m.name) && Array.isArray(f) && f.length >= 3) {
        const from = f.slice(0, 3).map((v) => Math.max(0, Math.min(1, v)));
        const to = snapToKit(from, kit);
        if (to !== from) {
          console.log(`${path.relative(ROOT, file)} ${m.name ?? ''}: ΔE ${deltaE76(rgbLinearToLab(from), rgbLinearToLab(to)).toFixed(1)} onto ${biome}`);
          pbr.baseColorFactor = [...to, f[3] ?? 1];
          changed = true;
        }
      }
      if (applyMaterialRules(pbr)) changed = true;
    }
    if (!changed) continue;
    written += 1;
    if (!dryRun) fs.writeFileSync(file, joinGlb(json, rest));
  }
  console.log(`snap-scenery-palette: ${written} GLB(s) ${dryRun ? 'would be ' : ''}rewritten`);
};

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
