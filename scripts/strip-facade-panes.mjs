#!/usr/bin/env node
// `kit-facades` (docs/graphics-roadmap.md): drop the faces of each facade
// window pane that a rower can never see.
//
// `SCENERY_FACADES=1 scripts/build_scenery.py` glazes the back and sides of
// the OSM-building kit with panes that stand 20 cm proud of the wall
// (`facade_windows` in `scenery_kit/tier_d_osm.py`). CadQuery makes each one
// a closed box: 12 triangles, whose back lies against the wall and whose
// 20 cm sides are slivers. Only the outward face draws the window, so this
// keeps those 2 triangles and drops the other 10. The large apartment block
// goes from 4,104 glaze triangles to 1,854.
//
// A pane is recognised by its shape alone: a closed 12-triangle box,
// PANE_DEPTH_MM deep across the wall. The kit's own street-front panes
// (80 mm) and every other part are left as they are, and a pane already
// stripped is no longer a closed box, so running this twice changes nothing.
//
//   node scripts/strip-facade-panes.mjs [dir]   (default public/assets/buildings/facades)

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** GLASS_PROUD + 40 in `tier_d_osm.py`: how deep a facade pane box is. */
export const PANE_DEPTH_MM = 240;
const DEPTH_TOLERANCE_MM = 20;
/** Wider than this across the wall, or it is not a window. */
const MIN_PANE_SPAN_MM = 300;

const faceNormal = (positions, [a, b, c]) => {
  const pa = positions[a];
  const pb = positions[b];
  const pc = positions[c];
  const u = [pb[0] - pa[0], pb[1] - pa[1], pb[2] - pa[2]];
  const w = [pc[0] - pa[0], pc[1] - pa[1], pc[2] - pa[2]];
  const n = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]];
  const len = Math.hypot(n[0], n[1], n[2]) || 1;
  return [n[0] / len, n[1] / len, n[2] / len];
};

/**
 * The triangles to keep, by index into `triangles`: all of them, except that
 * of each facade pane box only its outward face survives. `positions` are
 * world-space (y up, millimetres), `centre` the building's centre: a pane's
 * outward side is the one facing away from it.
 */
export const paneTrianglesToKeep = (positions, triangles, centre) => {
  // Connected parts: vertices joined by triangles and by equal positions (the
  // exporter splits a box's corners per face, for flat normals).
  const parent = positions.map((_, i) => i);
  const find = (i) => {
    while (parent[i] !== i) {
      parent[i] = parent[parent[i]];
      i = parent[i];
    }
    return i;
  };
  const join = (a, b) => {
    parent[find(a)] = find(b);
  };
  const seen = new Map();
  positions.forEach((p, i) => {
    const key = p.map((v) => Math.round(v)).join(',');
    const other = seen.get(key);
    if (other === undefined) seen.set(key, i);
    else join(i, other);
  });
  for (const [a, b, c] of triangles) {
    join(a, b);
    join(b, c);
  }
  const parts = new Map();
  triangles.forEach((t, i) => {
    const root = find(t[0]);
    const list = parts.get(root);
    if (list) list.push(i);
    else parts.set(root, [i]);
  });

  const keep = [];
  for (const ids of parts.values()) {
    const lo = [Infinity, Infinity, Infinity];
    const hi = [-Infinity, -Infinity, -Infinity];
    for (const i of ids) {
      for (const v of triangles[i]) {
        for (let k = 0; k < 3; k++) {
          lo[k] = Math.min(lo[k], positions[v][k]);
          hi[k] = Math.max(hi[k], positions[v][k]);
        }
      }
    }
    const extent = hi.map((v, k) => v - lo[k]);
    // Across the wall is x or z; the other horizontal axis runs along it.
    const across = [0, 2].find(
      (k) => Math.abs(extent[k] - PANE_DEPTH_MM) < DEPTH_TOLERANCE_MM && extent[2 - k] > MIN_PANE_SPAN_MM,
    );
    if (ids.length !== 12 || across === undefined) {
      keep.push(...ids);
      continue;
    }
    const outward = Math.sign((lo[across] + hi[across]) / 2 - centre[across]);
    for (const i of ids) {
      if (faceNormal(positions, triangles[i])[across] * outward > 0.9) keep.push(i);
    }
  }
  return keep.sort((a, b) => a - b);
};

const isGlaze = (material) => {
  const c = material?.getBaseColorFactor();
  return Boolean(c && c[2] > 0.3 && c[0] < 0.05 && c[1] < 0.1);
};

const transform = (m, p) => [
  m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12],
  m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13],
  m[2] * p[0] + m[6] * p[1] + m[10] * p[2] + m[14],
];

async function main() {
  const dir = process.argv[2] ?? path.join('public', 'assets', 'buildings', 'facades');
  const { Logger, NodeIO } = await import('@gltf-transform/core');
  const { ALL_EXTENSIONS } = await import('@gltf-transform/extensions');
  const { meshopt } = await import('@gltf-transform/functions');
  const { MeshoptDecoder, MeshoptEncoder } = await import('meshoptimizer');
  await MeshoptDecoder.ready;
  await MeshoptEncoder.ready;
  const io = new NodeIO()
    .registerExtensions(ALL_EXTENSIONS)
    .registerDependencies({ 'meshopt.decoder': MeshoptDecoder, 'meshopt.encoder': MeshoptEncoder });

  let before = 0;
  let after = 0;
  for (const name of fs.readdirSync(dir).filter((f) => f.endsWith('.glb')).sort()) {
    const file = path.join(dir, name);
    const document = await io.read(file);
    document.setLogger(new Logger(Logger.Verbosity.WARN));
    const primitives = [];
    for (const node of document.getRoot().listNodes()) {
      const mesh = node.getMesh();
      if (!mesh) continue;
      const matrix = node.getWorldMatrix();
      for (const primitive of mesh.listPrimitives()) {
        const attribute = primitive.getAttribute('POSITION');
        const positions = [];
        const element = [];
        for (let i = 0; i < attribute.getCount(); i++) positions.push(transform(matrix, attribute.getElement(i, element)));
        primitives.push({ primitive, positions });
      }
    }
    const lo = [Infinity, Infinity, Infinity];
    const hi = [-Infinity, -Infinity, -Infinity];
    for (const { positions } of primitives) {
      for (const p of positions) {
        for (let k = 0; k < 3; k++) {
          lo[k] = Math.min(lo[k], p[k]);
          hi[k] = Math.max(hi[k], p[k]);
        }
      }
    }
    const centre = lo.map((v, k) => (v + hi[k]) / 2);

    let changed = false;
    for (const { primitive, positions } of primitives) {
      const indices = primitive.getIndices();
      if (!isGlaze(primitive.getMaterial()) || !indices) continue;
      const triangles = [];
      for (let i = 0; i < indices.getCount(); i += 3) {
        triangles.push([indices.getScalar(i), indices.getScalar(i + 1), indices.getScalar(i + 2)]);
      }
      const keep = paneTrianglesToKeep(positions, triangles, centre);
      before += triangles.length;
      after += keep.length;
      if (keep.length === triangles.length) continue;
      indices.setArray(new Uint32Array(keep.flatMap((i) => triangles[i])));
      changed = true;
    }
    if (!changed) continue;
    await document.transform(meshopt({ encoder: MeshoptEncoder }));
    fs.writeFileSync(file, await io.writeBinary(document));
    console.log(`  ${name}`);
  }
  console.log(`Glaze triangles: ${before} -> ${after}.`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error);
    process.exit(1);
  });
}
