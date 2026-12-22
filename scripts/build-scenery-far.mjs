#!/usr/bin/env node
/**
 * #1184 FR1 — bake a far rung beside every kit tree.
 *
 * Beyond the mesh distance (400 m) a tree draws as `<id>.far.glb`: one low
 * crown fitted to the tree's leaf vertices plus a three-sided trunk, about
 * 26 triangles in all. It is baked here from the shipped GLB, committed with
 * the kit and drawn through `sceneryMeshPass` like any other rung, so it is
 * an authored model, not a runtime billboard (CLAUDE.md, GLB-first).
 *
 *   - Broadleaf crowns are an icosahedron (20 triangles) scaled to the leaf
 *     vertices' bounds; a crown wider at the bottom than the top (a conifer)
 *     is a ten-sided cone instead (10 triangles + a 10-triangle skirt).
 *   - The crown takes the tree's vertex-weighted mean leaf colour and keeps the
 *     `leaf:` name and `extras.leaf`, so the engine's crown and season
 *     functions colour it exactly as they colour the near tree.
 *   - The trunk takes the most-used bark/trunk colour.
 *
 * Trees with no leaf material (bare winter forms), ground cover and the
 * woodland blocks (which already have an authored far form) get none.
 *
 *   node scripts/build-scenery-far.mjs [--dry-run]
 */
import { Document, NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { dequantize } from '@gltf-transform/functions';
import { MeshoptDecoder, MeshoptEncoder } from 'meshoptimizer';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { NON_TREE_IDS } from './tag-leaf-materials.mjs';
import { bakeDocumentOcclusion } from './bake-scenery-ao.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TIER_E = path.join(ROOT, 'public', 'assets', 'scenery', 'tier-e');

export const FAR_SUFFIX = '.far.glb';
/** Woodland blocks carry an authored canopy LOD1 already (#725 FR4). */
const WOODLAND_BLOCK_RE = /^e3[01]-woodland-block/;
/** A crown this much wider in its lowest third than its top third is a cone. */
export const CONE_RATIO = 1.6;

/** Whether kit `id` (a main-rung file's id) gets a far rung. */
export const wantsFarRung = (id) =>
  /^e\d\d-/.test(id) &&
  !/reed|grass|litter|scrub/.test(id) &&
  !NON_TREE_IDS.includes(id) &&
  !WOODLAND_BLOCK_RE.test(id);

/** A unit icosahedron: 12 vertices, 20 triangles. */
export const icosahedron = () => {
  const t = (1 + Math.sqrt(5)) / 2;
  const raw = [
    [-1, t, 0], [1, t, 0], [-1, -t, 0], [1, -t, 0],
    [0, -1, t], [0, 1, t], [0, -1, -t], [0, 1, -t],
    [t, 0, -1], [t, 0, 1], [-t, 0, -1], [-t, 0, 1],
  ];
  const vertices = raw.map((v) => {
    const l = Math.hypot(...v);
    return v.map((c) => c / l);
  });
  const faces = [
    [0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11],
    [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8],
    [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9],
    [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1],
  ];
  return { vertices, faces };
};

/** A unit cone (apex +1, base ring at -1, radius 1) with a closed base: `sides` + `sides` triangles. */
export const cone = (sides = 10) => {
  const vertices = [[0, 1, 0]];
  for (let i = 0; i < sides; i++) {
    const a = (i / sides) * Math.PI * 2;
    vertices.push([Math.cos(a), -1, Math.sin(a)]);
  }
  vertices.push([0, -1, 0]);
  const centre = vertices.length - 1;
  const faces = [];
  for (let i = 0; i < sides; i++) {
    const a = 1 + i;
    const b = 1 + ((i + 1) % sides);
    faces.push([0, b, a]);
    faces.push([centre, a, b]);
  }
  return { vertices, faces };
};

/**
 * Fit a far crown to leaf points `[x,y,z][]` (y up). Returns the crown's
 * centre, half extents and shape. Pure.
 */
export const fitCrown = (points, allowCone = true) => {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (const p of points) for (let i = 0; i < 3; i++) {
    min[i] = Math.min(min[i], p[i]);
    max[i] = Math.max(max[i], p[i]);
  }
  const centre = min.map((m, i) => (m + max[i]) / 2);
  const half = min.map((m, i) => (max[i] - m) / 2);
  const height = max[1] - min[1];
  const radiusIn = (lo, hi) => {
    let sum = 0;
    let n = 0;
    for (const p of points) {
      const t = height > 0 ? (p[1] - min[1]) / height : 0.5;
      if (t >= lo && t <= hi) {
        sum += Math.hypot(p[0] - centre[0], p[2] - centre[2]);
        n += 1;
      }
    }
    return n ? sum / n : 0;
  };
  const bottom = radiusIn(0, 1 / 3);
  const top = radiusIn(2 / 3, 1);
  const shape = allowCone && top > 0 && bottom / top >= CONE_RATIO ? 'cone' : 'ellipsoid';
  return { centre, half, shape, minY: min[1], taper: top > 0 ? bottom / top : 0 };
};

/** Most-used value of `[key, weight]` pairs. */
const mostUsed = (pairs) => {
  const totals = new Map();
  for (const [k, w] of pairs) totals.set(k, (totals.get(k) ?? 0) + w);
  let best = null;
  let bestW = -1;
  for (const [k, w] of totals) if (w > bestW) [best, bestW] = [k, w];
  return best;
};

/**
 * Vertex-weighted mean of `[key, weight]` colours, in linear RGB; with
 * `crown`, of the colours as the engine's `crownColour` shows them. The far
 * crown takes it, so the tree's mean colour holds across the switch (AC). Pure.
 */
/** `CROWN_LUMINANCE` in `src/lib/scenery/vegetationPalette.ts`: the engine shows every crown colour at this luminance. */
export const CROWN_LUMINANCE = 0.2;
const toCrown = (c) => {
  const lum = 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  const k = CROWN_LUMINANCE / Math.max(lum, 1e-4);
  return c.map((v) => v * k);
};

export const meanColour = (pairs, crown = false) => {
  let w = 0;
  const sum = [0, 0, 0];
  for (const [k, n] of pairs) {
    const raw = k.split(',').map(Number);
    // A crown's leaves are shown at one luminance (`crownColour`), so average
    // what the engine shows, not the authored values.
    const c = crown ? toCrown(raw) : raw;
    for (let i = 0; i < 3; i++) sum[i] += c[i] * n;
    w += n;
  }
  return w > 0 ? sum.map((v) => v / w) : null;
};

/** Read a tree's leaf points, ground and colours from a gltf-transform document. */
const readTree = (doc) => {
  const leafPoints = [];
  const allPoints = [];
  const leafColours = [];
  const woodColours = [];
  let groundY = Infinity;
  for (const scene of doc.getRoot().listScenes()) {
    scene.traverse((node) => {
      const mesh = node.getMesh();
      if (!mesh) return;
      const m = node.getWorldMatrix();
      for (const prim of mesh.listPrimitives()) {
        const pos = prim.getAttribute('POSITION');
        if (!pos) continue;
        const mat = prim.getMaterial();
        const leaf = mat?.getExtras()?.leaf === true || (mat?.getName() ?? '').startsWith('leaf:');
        const colour = (mat?.getBaseColorFactor() ?? [1, 1, 1, 1]).slice(0, 3);
        const key = colour.map((c) => c.toFixed(6)).join(',');
        const el = [0, 0, 0];
        for (let i = 0; i < pos.getCount(); i++) {
          pos.getElement(i, el);
          const w = [
            m[0] * el[0] + m[4] * el[1] + m[8] * el[2] + m[12],
            m[1] * el[0] + m[5] * el[1] + m[9] * el[2] + m[13],
            m[2] * el[0] + m[6] * el[1] + m[10] * el[2] + m[14],
          ];
          groundY = Math.min(groundY, w[1]);
          if (leaf) leafPoints.push(w);
          allPoints.push(w);
        }
        (leaf ? leafColours : woodColours).push([key, pos.getCount()]);
      }
    });
  }
  const parse = (k) => (k ? k.split(',').map(Number) : null);
  return {
    leafPoints,
    allPoints,
    groundY,
    leafColour: meanColour(leafColours, true),
    woodColour: parse(mostUsed(woodColours)),
    allColour: meanColour([...leafColours, ...woodColours]),
  };
};

/** Build the far rung's geometry: positions, normals, indices for crown and trunk. Pure. */
export const farGeometry = (crown, groundY) => {
  const unit = crown.shape === 'cone' ? cone(10) : icosahedron();
  const crownPos = [];
  const crownNrm = [];
  for (const v of unit.vertices) {
    crownPos.push(crown.centre[0] + v[0] * crown.half[0], crown.centre[1] + v[1] * crown.half[1], crown.centre[2] + v[2] * crown.half[2]);
    // Ellipsoid normal: gradient of x²/a² + …, so lighting reads as a round crown.
    const n = [v[0] / (crown.half[0] || 1), v[1] / (crown.half[1] || 1), v[2] / (crown.half[2] || 1)];
    const l = Math.hypot(...n) || 1;
    crownNrm.push(n[0] / l, n[1] / l, n[2] / l);
  }
  const crownIdx = unit.faces.flat();
  // Trunk: a three-sided prism from the ground into the crown's lower half.
  const r = Math.max(Math.min(crown.half[0], crown.half[2]) * 0.12, 1e-3);
  const top = crown.centre[1] - crown.half[1] * 0.5;
  const trunkPos = [];
  const trunkNrm = [];
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2;
    const x = crown.centre[0] + Math.cos(a) * r;
    const z = crown.centre[2] + Math.sin(a) * r;
    trunkPos.push(x, groundY, z, x, top, z);
    trunkNrm.push(Math.cos(a), 0, Math.sin(a), Math.cos(a), 0, Math.sin(a));
  }
  const trunkIdx = [];
  for (let i = 0; i < 3; i++) {
    const b0 = i * 2;
    const b1 = ((i + 1) % 3) * 2;
    trunkIdx.push(b0, b0 + 1, b1, b1, b0 + 1, b1 + 1);
  }
  return { crown: { positions: crownPos, normals: crownNrm, indices: crownIdx }, trunk: { positions: trunkPos, normals: trunkNrm, indices: trunkIdx } };
};

/** Write a far-rung document from a tree document. Returns null for a tree with no leaves. */
export const buildFarDocument = (source, id = '') => {
  const tree = readTree(source);
  if (tree.leafPoints.length === 0 || !tree.leafColour) return null;
  // A palm's drooping fronds are widest low in the crown but read as a ball.
  const crown = fitCrown(tree.leafPoints, !/palm/.test(id));
  const geo = farGeometry(crown, tree.groundY);
  const doc = new Document();
  const buffer = doc.createBuffer();
  const scene = doc.createScene();
  const root = doc.createNode('far');
  scene.addChild(root);
  const mesh = doc.createMesh('far');
  root.setMesh(mesh);
  const leafName = 'leaf:far';
  const parts = [
    [geo.crown, doc.createMaterial(leafName).setBaseColorFactor([...tree.leafColour, 1]).setMetallicFactor(0).setRoughnessFactor(1).setExtras({ leaf: true })],
    [geo.trunk, doc.createMaterial(`trunk:far`).setBaseColorFactor([...(tree.woodColour ?? [0.35, 0.29, 0.23]), 1]).setMetallicFactor(0).setRoughnessFactor(1).setExtras({ leaf: false })],
  ];
  for (const [g, material] of parts) {
    const prim = doc
      .createPrimitive()
      .setAttribute('POSITION', doc.createAccessor().setType('VEC3').setArray(new Float32Array(g.positions)).setBuffer(buffer))
      .setAttribute('NORMAL', doc.createAccessor().setType('VEC3').setArray(new Float32Array(g.normals)).setBuffer(buffer))
      .setIndices(doc.createAccessor().setType('SCALAR').setArray(new Uint16Array(g.indices)).setBuffer(buffer))
      .setMaterial(material);
    mesh.addPrimitive(prim);
  }
  // Every rung carries baked AO (#1040), so the crown shades like the near tree.
  bakeDocumentOcclusion(doc);
  return doc;
};

// ---------------------------------------------------------------------------
// `treeline-far` — the far rung of a treeline strip
// ---------------------------------------------------------------------------

/** A treeline strip's far rung: one crown per this much of its length (mm). */
export const STRIP_FAR_BIN_MM = 8000;
/** A bin with fewer points than this makes no crown. */
const STRIP_FAR_MIN_POINTS = 8;
/** The treeline strips, in every folder they ship in. */
export const STRIP_FAR_FILES = [
  'backdrop/treeline/f45-treeline-strip',
  'backdrop/treeline-cards/f45-treeline-strip',
  'scenery/tier-f/f45-treeline-strip',
];

/**
 * A strip's crowns: its points cut into `STRIP_FAR_BIN_MM` bins along its
 * length (local x), a round crown fitted to each (`fitCrown`), in order. Pure.
 */
export const stripCrowns = (points, binMm = STRIP_FAR_BIN_MM) => {
  if (points.length === 0) return [];
  let minX = Infinity;
  let maxX = -Infinity;
  for (const p of points) {
    minX = Math.min(minX, p[0]);
    maxX = Math.max(maxX, p[0]);
  }
  const bins = Math.max(1, Math.ceil((maxX - minX) / binMm - 1e-9));
  const groups = Array.from({ length: bins }, () => []);
  for (const p of points) groups[Math.min(bins - 1, Math.floor((p[0] - minX) / binMm))].push(p);
  return groups.filter((g) => g.length >= STRIP_FAR_MIN_POINTS).map((g) => fitCrown(g, false));
};

/**
 * A treeline strip's far rung: a row of crowns, no trunks (a few pixels tall
 * where it draws, the trunks are inside the row). The card strip's crowns keep
 * the `leaf:` name, so the engine colours them as it colours its leaves; the
 * plain strip's take its mean colour.
 */
export const buildStripFarDocument = (source) => {
  const tree = readTree(source);
  const leafy = tree.leafPoints.length > 0 && tree.leafColour;
  const crowns = stripCrowns(leafy ? tree.leafPoints : tree.allPoints);
  if (crowns.length === 0) return null;
  const positions = [];
  const normals = [];
  const indices = [];
  for (const crown of crowns) {
    const g = farGeometry(crown, tree.groundY).crown;
    const base = positions.length / 3;
    positions.push(...g.positions);
    normals.push(...g.normals);
    indices.push(...g.indices.map((i) => i + base));
  }
  const doc = new Document();
  const buffer = doc.createBuffer();
  const scene = doc.createScene();
  const root = doc.createNode('far');
  scene.addChild(root);
  const mesh = doc.createMesh('far');
  root.setMesh(mesh);
  const colour = leafy ? tree.leafColour : (tree.allColour ?? [0.25, 0.35, 0.2]);
  const material = doc.createMaterial(leafy ? 'leaf:far' : 'mat_far').setBaseColorFactor([...colour, 1]).setMetallicFactor(0).setRoughnessFactor(1).setExtras({ leaf: !!leafy });
  mesh.addPrimitive(
    doc
      .createPrimitive()
      .setAttribute('POSITION', doc.createAccessor().setType('VEC3').setArray(new Float32Array(positions)).setBuffer(buffer))
      .setAttribute('NORMAL', doc.createAccessor().setType('VEC3').setArray(new Float32Array(normals)).setBuffer(buffer))
      .setIndices(doc.createAccessor().setType('SCALAR').setArray(new Uint16Array(indices)).setBuffer(buffer))
      .setMaterial(material),
  );
  bakeDocumentOcclusion(doc);
  return doc;
};

const main = async () => {
  const dryRun = process.argv.includes('--dry-run');
  await MeshoptDecoder.ready;
  await MeshoptEncoder.ready;
  const io = new NodeIO()
    .registerExtensions(ALL_EXTENSIONS)
    .registerDependencies({ 'meshopt.decoder': MeshoptDecoder, 'meshopt.encoder': MeshoptEncoder });
  let written = 0;
  const skipped = [];
  for (const name of fs.readdirSync(TIER_E).sort()) {
    if (!name.endsWith('.glb') || /\.(lod1|lod0_hq|far)\.glb$/.test(name)) continue;
    const id = name.replace(/\.glb$/, '');
    if (!wantsFarRung(id)) continue;
    const source = await io.read(path.join(TIER_E, name));
    await source.transform(dequantize());
    const far = buildFarDocument(source, id);
    if (!far) {
      skipped.push(id);
      continue;
    }
    written += 1;
    // Written raw, not meshopt-encoded: on a ~26-triangle mesh the per-buffer
    // EXT_meshopt_compression headers outweigh the saving (2.5 KB -> 3.9 KB),
    // so the short-row spec exempts `.far.glb` from its compression check.
    if (!dryRun) await io.write(path.join(TIER_E, `${id}${FAR_SUFFIX}`), far);
  }
  // `treeline-far` — the treeline strips, from their LOD1, in every folder.
  if (process.argv.includes('--strips')) {
    for (const base of STRIP_FAR_FILES) {
      const source = await io.read(path.join(ROOT, 'public', 'assets', `${base}.lod1.glb`));
      await source.transform(dequantize());
      const far = buildStripFarDocument(source);
      if (!far) continue;
      written += 1;
      if (!dryRun) await io.write(path.join(ROOT, 'public', 'assets', `${base}${FAR_SUFFIX}`), far);
    }
  }
  console.log(`build-scenery-far: ${written} far rung(s) ${dryRun ? 'would be ' : ''}written; no leaves: ${skipped.join(', ') || 'none'}`);
};

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
