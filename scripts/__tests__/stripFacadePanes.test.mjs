import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { PANE_DEPTH_MM, paneTrianglesToKeep } from '../strip-facade-panes.mjs';

/**
 * A closed box, 12 triangles wound outward, in the kit's millimetres
 * (y is up, as in glTF).
 */
const boxMesh = (centre, size, base = 0) => {
  const [cx, cy, cz] = centre;
  const [hx, hy, hz] = size.map((s) => s / 2);
  const positions = [];
  for (const sx of [-1, 1]) for (const sy of [-1, 1]) for (const sz of [-1, 1]) positions.push([cx + sx * hx, cy + sy * hy, cz + sz * hz]);
  // Corner index: sx*4 + sy*2 + sz, with s ∈ {0, 1}.
  const quads = [
    [0, 1, 3, 2], // -x
    [4, 6, 7, 5], // +x
    [0, 4, 5, 1], // -y
    [2, 3, 7, 6], // +y
    [0, 2, 6, 4], // -z
    [1, 5, 7, 3], // +z
  ];
  const triangles = quads.flatMap(([a, b, c, d]) => [
    [a + base, b + base, c + base],
    [a + base, c + base, d + base],
  ]);
  return { positions, triangles };
};

const normalOf = (positions, [a, b, c]) => {
  const u = positions[b].map((v, k) => v - positions[a][k]);
  const w = positions[c].map((v, k) => v - positions[a][k]);
  const n = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]];
  const len = Math.hypot(...n);
  return n.map((v) => v / len);
};

describe('strip-facade-panes (kit-facades)', () => {
  it('keeps only the outward face of a pane standing proud of a wall', () => {
    // A pane on the +z wall of a building centred on the origin.
    const pane = boxMesh([0, 3000, 5000], [1300, 1700, PANE_DEPTH_MM]);
    const keep = paneTrianglesToKeep(pane.positions, pane.triangles, [0, 0, 0]);
    expect(keep).toHaveLength(2);
    for (const i of keep) expect(normalOf(pane.positions, pane.triangles[i])[2]).toBeCloseTo(1);
  });

  it('finds the outward side on the far wall and on a side wall too', () => {
    const back = boxMesh([0, 3000, -5000], [1300, 1700, PANE_DEPTH_MM]);
    const side = boxMesh([-4000, 3000, 0], [PANE_DEPTH_MM, 1700, 1300], 8);
    const positions = [...back.positions, ...side.positions];
    const triangles = [...back.triangles, ...side.triangles];
    const keep = paneTrianglesToKeep(positions, triangles, [0, 0, 0]);
    expect(keep).toHaveLength(4);
    const normals = keep.map((i) => normalOf(positions, triangles[i]));
    expect(normals.filter((n) => n[2] < -0.99)).toHaveLength(2);
    expect(normals.filter((n) => n[0] < -0.99)).toHaveLength(2);
  });

  it('leaves alone anything that is not a facade pane: a thin street-front pane, an open shape', () => {
    const street = boxMesh([0, 3000, 5000], [1300, 1700, 80]);
    const keepStreet = paneTrianglesToKeep(street.positions, street.triangles, [0, 0, 0]);
    expect(keepStreet).toHaveLength(12);
    const open = boxMesh([0, 3000, 5000], [1300, 1700, PANE_DEPTH_MM]);
    const keepOpen = paneTrianglesToKeep(open.positions, open.triangles.slice(0, 10), [0, 0, 0]);
    expect(keepOpen).toHaveLength(10);
  });

  it('is idempotent: a stripped pane is left as it is', () => {
    const pane = boxMesh([0, 3000, 5000], [1300, 1700, PANE_DEPTH_MM]);
    const once = paneTrianglesToKeep(pane.positions, pane.triangles, [0, 0, 0]).map((i) => pane.triangles[i]);
    expect(paneTrianglesToKeep(pane.positions, once, [0, 0, 0])).toEqual([0, 1]);
  });

  it('has been run over the shipped facade set: no hidden pane faces left', () => {
    const here = path.dirname(fileURLToPath(import.meta.url));
    const file = path.join(here, '..', '..', 'public', 'assets', 'buildings', 'facades', 'd-osm-apartments-large.glb');
    const bytes = fs.readFileSync(file);
    const json = JSON.parse(bytes.subarray(20, 20 + bytes.readUInt32LE(12)).toString('utf8'));
    const glaze = json.materials.findIndex((m) => {
      const c = m.pbrMetallicRoughness?.baseColorFactor;
      return c && c[2] > 0.3 && c[0] < 0.05 && c[1] < 0.1;
    });
    const triangles = json.meshes
      .flatMap((m) => m.primitives)
      .filter((p) => p.material === glaze)
      .reduce((sum, p) => sum + json.accessors[p.indices].count / 3, 0);
    // 225 panes of 12 triangles were 4,104 glaze triangles; each keeps 2.
    expect(triangles).toBe(1854);
  });
});
