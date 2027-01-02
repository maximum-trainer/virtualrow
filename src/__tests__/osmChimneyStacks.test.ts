import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { NodeIO, type Document } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { MeshoptDecoder } from 'meshoptimizer';

/**
 * The OSM houses' chimneys (`_chimney` in `scripts/scenery_kit/tier_d_osm.py`)
 * were 600-900 mm square boxes running from the wall top to as much as 3 m
 * above where they left the roof, and the placement stretches a house 1.5-2x
 * across: from the water they read as big blocks, one of the cues that made
 * the houses look like old computer graphics (2027-01-01). A stack is now
 * about 450 x 550 mm (550 x 700 for a big masonry one; a party-wall stack is
 * long and thin), stands about a metre out of the roof where it leaves it,
 * still rises from inside the roof so it never floats, and carries a thin
 * cap a little wider than the stack so it reads as a chimney.
 */
const ROOT = path.resolve(__dirname, '..', '..');
const DIRS = ['scenery/tier-d-osm', 'buildings/facades', 'buildings/terraces'].map((dir) => path.join(ROOT, 'public/assets', dir));
/** `CHIM` (#8C4A38) in linear light, as the GLB stores it. The mills' brick
 * (`MILL_BRK`) is the same colour: the industrial models are left out. */
const CHIM = [0.2623, 0.0685, 0.0395];

type V = [number, number, number];
type Tri = [V, V, V];

const triangles = (document: Document): { chim: Tri[]; rest: Tri[]; extent: number } => {
  const chim: Tri[] = [];
  const rest: Tri[] = [];
  let lo = Infinity;
  let hi = -Infinity;
  for (const node of document.getRoot().listNodes()) {
    const mesh = node.getMesh();
    if (!mesh) continue;
    const m = node.getWorldMatrix();
    for (const primitive of mesh.listPrimitives()) {
      const position = primitive.getAttribute('POSITION');
      if (!position) continue;
      const colour = primitive.getMaterial()?.getBaseColorFactor() ?? [1, 1, 1, 1];
      const isChim = CHIM.every((v, i) => Math.abs(v - (colour[i] ?? 0)) < 0.01);
      const indices = primitive.getIndices();
      const count = indices ? indices.getCount() : position.getCount();
      const at = (k: number): V => {
        const [x = 0, y = 0, z = 0] = position.getElement(indices ? indices.getScalar(k) : k, []);
        return [m[0] * x + m[4] * y + m[8] * z + m[12], m[1] * x + m[5] * y + m[9] * z + m[13], m[2] * x + m[6] * y + m[10] * z + m[14]];
      };
      for (let t = 0; t + 2 < count; t += 3) {
        const tri: Tri = [at(t), at(t + 1), at(t + 2)];
        for (const v of tri) {
          lo = Math.min(lo, v[0]);
          hi = Math.max(hi, v[0]);
        }
        (isChim ? chim : rest).push(tri);
      }
    }
  }
  return { chim, rest, extent: hi - lo };
};

type Box = { x0: number; x1: number; z0: number; z1: number };
const boxOf = (vs: V[]): Box => ({
  x0: Math.min(...vs.map((v) => v[0])), x1: Math.max(...vs.map((v) => v[0])),
  z0: Math.min(...vs.map((v) => v[2])), z1: Math.max(...vs.map((v) => v[2])),
});

/** The chimney triangles grouped into stacks: those whose plan boxes touch. */
const stacks = (chim: Tri[], gap: number): Tri[][] => {
  const parent = chim.map((_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i]!)));
  const boxes = chim.map((t) => boxOf(t));
  for (let i = 0; i < chim.length; i++) {
    for (let j = i + 1; j < chim.length; j++) {
      const a = boxes[i]!;
      const b = boxes[j]!;
      if (a.x0 <= b.x1 + gap && b.x0 <= a.x1 + gap && a.z0 <= b.z1 + gap && b.z0 <= a.z1 + gap) parent[find(i)] = find(j);
    }
  }
  const groups = new Map<number, Tri[]>();
  chim.forEach((t, i) => {
    const k = find(i);
    groups.set(k, [...(groups.get(k) ?? []), t]);
  });
  return [...groups.values()];
};

/** The highest surface of `rest` straight below (x, z) and under `ceiling`, or -Infinity. */
const surfaceBelow = (rest: Tri[], x: number, z: number, ceiling: number): number => {
  let best = -Infinity;
  for (const [a, b, c] of rest) {
    const d = (b[2] - c[2]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[2] - c[2]);
    if (Math.abs(d) < 1e-9) continue;
    const l1 = ((b[2] - c[2]) * (x - c[0]) + (c[0] - b[0]) * (z - c[2])) / d;
    const l2 = ((c[2] - a[2]) * (x - c[0]) + (a[0] - c[0]) * (z - c[2])) / d;
    const l3 = 1 - l1 - l2;
    if (l1 < -1e-6 || l2 < -1e-6 || l3 < -1e-6) continue;
    const y = l1 * a[1] + l2 * b[1] + l3 * c[1];
    if (y < ceiling && y > best) best = y;
  }
  return best;
};

describe('the OSM houses\' chimneys', () => {
  it('are slim capped stacks about a metre out of the roof', { timeout: 600_000 }, async () => {
    await MeshoptDecoder.ready;
    const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder });
    const wrong: string[] = [];
    let checked = 0;
    for (const dir of DIRS) {
      for (const name of fs.readdirSync(dir).filter((f) => /^d-osm-.*\.(lod0_hq\.)?glb$/.test(f) && !/\.(far|lod1)\.glb$/.test(f) && !f.startsWith('d-osm-industrial-'))) {
        const { chim, rest, extent } = triangles(await io.read(path.join(dir, name)));
        if (chim.length === 0) continue;
        const mm = extent > 100 ? 1 : 0.001; // the kit is in mm, a few files in m
        for (const stack of stacks(chim, 50 * mm)) {
          checked += 1;
          const vs = stack.flat();
          const top = Math.max(...vs.map((v) => v[1]));
          const bottom = Math.min(...vs.map((v) => v[1]));
          const body = boxOf(stack.filter((t) => t.every((v) => v[1] < top - 150 * mm)).flat());
          const cap = boxOf(vs.filter((v) => v[1] > top - 40 * mm));
          const sx = (body.x1 - body.x0) / mm;
          const sz = (body.z1 - body.z0) / mm;
          const short = Math.min(sx, sz);
          const long = Math.max(sx, sz);
          const id = `${path.basename(dir)}/${name} @${Math.round(((body.x0 + body.x1) / 2) / mm)},${Math.round(((body.z0 + body.z1) / 2) / mm)}`;
          if (!(short <= 600 && (long <= 750 || (long <= 1500 && long >= 2 * short)))) wrong.push(`${id}: stack ${Math.round(sx)} x ${Math.round(sz)} mm`);
          const lip = Math.min(cap.x1 - cap.x0 - (body.x1 - body.x0), cap.z1 - cap.z0 - (body.z1 - body.z0)) / mm;
          if (lip < 80) wrong.push(`${id}: no cap (${Math.round(lip)} mm wider than the stack)`);
          const e = 10 * mm;
          const roofs = [[body.x0 + e, body.z0 + e], [body.x1 - e, body.z0 + e], [body.x0 + e, body.z1 - e], [body.x1 - e, body.z1 - e],
            [(body.x0 + body.x1) / 2, (body.z0 + body.z1) / 2]].map(([x, z]) => surfaceBelow(rest, x!, z!, top));
          const roof = Math.max(...roofs);
          const rise = (top - roof) / mm;
          if (rise > 1150 || rise < 500) wrong.push(`${id}: ${Math.round(rise)} mm above the roof`);
          if (bottom > Math.min(...roofs) + e) wrong.push(`${id}: floats ${Math.round((bottom - Math.min(...roofs)) / mm)} mm above the roof`);
        }
      }
    }
    expect(checked).toBeGreaterThanOrEqual(300);
    expect(wrong).toEqual([]);
  });
});
