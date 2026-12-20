#!/usr/bin/env node
/**
 * Blind A/B page from a lab run (roadmap phase 7, docs/graphics-quality-lab.md).
 *
 *   node scripts/gfx-quality/ab.mjs <runDir> <variantA> <variantB> [--seed <n>]
 *
 * Writes <runDir>/ab-<seed>/index.html (no variant in the path) with every shot both variants
 * captured. The frames are copied under neutral names (01-l.png, 01-r.png),
 * so neither the page text nor a filename gives the variant away until the
 * result is shown. Open the page in a browser; nothing is uploaded.
 */
import fs from 'node:fs';
import path from 'node:path';
import { blindPairs, renderAbHtml } from './abModel.mjs';

const [runDir, a, b, ...rest] = process.argv.slice(2);
if (!runDir || !a || !b) {
  console.error('usage: ab.mjs <runDir> <variantA> <variantB> [--seed <n>]');
  process.exit(2);
}
const seedAt = rest.indexOf('--seed');
const seed = seedAt >= 0 ? Number(rest[seedAt + 1]) : Date.now() % 2 ** 31;

const pngs = (variant) => new Set(
  fs.readdirSync(path.join(runDir, variant)).filter((f) => f.endsWith('.png')).map((f) => f.slice(0, -4)),
);
const inA = pngs(a);
const shots = [...pngs(b)].filter((s) => inA.has(s)).sort();
if (shots.length === 0) {
  console.error(`no shot captured in both ${a} and ${b}`);
  process.exit(1);
}

const pairs = blindPairs(shots, a, b, seed);
const out = path.join(runDir, `ab-${seed}`);
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });
const names = new Map();
pairs.forEach((p, i) => {
  const n = String(i + 1).padStart(2, '0');
  for (const side of ['left', 'right']) {
    const file = `${n}-${side[0]}.png`;
    fs.copyFileSync(path.join(runDir, p[side], `${p.shot}.png`), path.join(out, file));
    names.set(`${p[side]}/${p.shot}`, file);
  }
});
fs.writeFileSync(
  path.join(out, 'index.html'),
  renderAbHtml({ title: `${shots.length} shots`, pairs, imagePath: (v, s) => names.get(`${v}/${s}`) }),
);
console.log(`${path.join(out, 'index.html')} (${shots.length} pairs, seed ${seed})`);
