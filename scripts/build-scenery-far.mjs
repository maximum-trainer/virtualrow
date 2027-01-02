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
import { deltaE76, rgbLinearToLab } from './snap-scenery-palette.mjs';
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

/**
 * `scrub-far` — the alder scrub is named scrub but stands 7 m across: past
 * 250 m it dissolved into a screen door of dots with no rung to take over
 * (reports/gfx/dot5). It gets a far rung like a tree.
 */
export const FAR_SCRUB_RE = /^e09-alder-scrub/;

/** Whether kit `id` (a main-rung file's id) gets a far rung. */
export const wantsFarRung = (id) =>
  /^e\d\d-/.test(id) &&
  (FAR_SCRUB_RE.test(id) || !/reed|grass|litter|scrub/.test(id)) &&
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
  'backdrop/treeline-cards/f45-treeline-strip',
  'scenery/tier-f/f45-treeline-strip',
  // `treeline-variants` — the card strip's other two (scripts/build-treeline-cards.mjs).
  'backdrop/treeline-cards/f45-treeline-strip-b',
  'backdrop/treeline-cards/f45-treeline-strip-c',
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

/**
 * `treeline-ridge`: how many stations the ridge has along its strip, about 2 m
 * apart on the 100 m strip. A fixed count, so every folder's strip (a few
 * metres longer or shorter) gets the same triangles as the kit's.
 */
export const STRIP_RIDGE_STATIONS = 50;
/** And the file it is written to, beside the strip's `.far.glb`. */
export const RIDGE_SUFFIX = '.far-ridge.glb';

/**
 * `treeline-ridge` (docs/graphics-roadmap.md) — a treeline strip's far rung as
 * one wood edge, not a row of crowns. `stripCrowns` fits a crown to the box of
 * each 8 m bin, so every crown came out as wide as the bin and about as tall
 * as the strip: from the water, past 400 m, a row of identical gumdrops on
 * every horizon. Here each of `stations` along it takes the height of the
 * tallest leaf near it and the depth the leaves fill there, and a rounded
 * section (ground, shoulder, crest, shoulder, ground) is lofted through the
 * stations, so the top follows the real crowns' rise and fall without a gap.
 * `points` are `[x, y, z]` mm, y up; `groundY` the strip's foot. Returns the
 * mesh, smooth normals, about 8 triangles a station. Pure.
 */
export const stripRidge = (points, groundY, stations = STRIP_RIDGE_STATIONS) => {
  if (points.length === 0) return null;
  let minX = Infinity;
  let maxX = -Infinity;
  for (const p of points) {
    minX = Math.min(minX, p[0]);
    maxX = Math.max(maxX, p[0]);
  }
  const step = (maxX - minX) / (stations - 1);
  const tops = new Array(stations).fill(-Infinity);
  const zLo = new Array(stations).fill(Infinity);
  const zHi = new Array(stations).fill(-Infinity);
  for (const p of points) {
    const k = (p[0] - minX) / (step || 1);
    for (const i of [Math.floor(k), Math.ceil(k)]) {
      if (i < 0 || i >= stations || Math.abs(k - i) > 1) continue;
      tops[i] = Math.max(tops[i], p[1]);
      zLo[i] = Math.min(zLo[i], p[2]);
      zHi[i] = Math.max(zHi[i], p[2]);
    }
  }
  // A station no leaf reached takes its neighbours' (a gap in the strip stays low, not open).
  for (let i = 0; i < stations; i += 1) {
    if (tops[i] > -Infinity) continue;
    const near = [tops[i - 1], tops[i + 1]].filter((t) => t !== undefined && t > -Infinity);
    tops[i] = near.length ? Math.min(...near) : groundY;
    zLo[i] = Number.isFinite(zLo[i - 1]) ? zLo[i - 1] : -1000;
    zHi[i] = Number.isFinite(zHi[i - 1]) ? zHi[i - 1] : 1000;
  }
  const positions = [];
  for (let i = 0; i < stations; i += 1) {
    const x = minX + i * step;
    const top = Math.max(tops[i], groundY + 1);
    const lo = zLo[i];
    const hi = Math.max(zHi[i], lo + 1);
    const shoulder = groundY + (top - groundY) * 0.72;
    const inset = (hi - lo) * 0.18;
    positions.push(x, groundY, lo, x, shoulder, lo + inset, x, top, (lo + hi) / 2, x, shoulder, hi - inset, x, groundY, hi);
  }
  const indices = [];
  for (let i = 0; i + 1 < stations; i += 1) {
    for (let j = 0; j < 4; j += 1) {
      const a = i * 5 + j;
      const b = (i + 1) * 5 + j;
      indices.push(a, b, a + 1, a + 1, b, b + 1);
    }
  }
  // End caps: a fan over each end's section.
  const last = (stations - 1) * 5;
  indices.push(0, 1, 2, 0, 2, 3, 0, 3, 4);
  indices.push(last, last + 2, last + 1, last, last + 3, last + 2, last, last + 4, last + 3);
  // Smooth normals: each vertex the sum of its faces'.
  const normals = new Array(positions.length).fill(0);
  for (let t = 0; t < indices.length; t += 3) {
    const [a, b, c] = [indices[t], indices[t + 1], indices[t + 2]];
    const u = [0, 1, 2].map((k) => positions[b * 3 + k] - positions[a * 3 + k]);
    const v = [0, 1, 2].map((k) => positions[c * 3 + k] - positions[a * 3 + k]);
    const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    for (const idx of [a, b, c]) for (let k = 0; k < 3; k += 1) normals[idx * 3 + k] += n[k];
  }
  for (let i = 0; i < normals.length; i += 3) {
    const l = Math.hypot(normals[i], normals[i + 1], normals[i + 2]) || 1;
    for (let k = 0; k < 3; k += 1) normals[i + k] /= l;
  }
  return { positions, normals, indices, tops };
};

/** `treeline-ridge` — the strip's far rung as one ridge (`stripRidge`), coloured as `buildStripFarDocument`'s. */
export const buildStripRidgeDocument = (source) => {
  const tree = readTree(source);
  const leafy = tree.leafPoints.length > 0 && tree.leafColour;
  const ridge = stripRidge(leafy ? tree.leafPoints : tree.allPoints, tree.groundY);
  if (!ridge) return null;
  const doc = new Document();
  const buffer = doc.createBuffer();
  const root = doc.createNode('far');
  doc.createScene().addChild(root);
  const mesh = doc.createMesh('far');
  root.setMesh(mesh);
  const colour = leafy ? tree.leafColour : (tree.allColour ?? [0.25, 0.35, 0.2]);
  const material = doc.createMaterial(leafy ? 'leaf:far' : 'mat_far').setBaseColorFactor([...colour, 1]).setMetallicFactor(0).setRoughnessFactor(1).setExtras({ leaf: !!leafy });
  mesh.addPrimitive(
    doc
      .createPrimitive()
      .setAttribute('POSITION', doc.createAccessor().setType('VEC3').setArray(new Float32Array(ridge.positions)).setBuffer(buffer))
      .setAttribute('NORMAL', doc.createAccessor().setType('VEC3').setArray(new Float32Array(ridge.normals)).setBuffer(buffer))
      .setIndices(doc.createAccessor().setType('SCALAR').setArray(new Uint16Array(ridge.indices)).setBuffer(buffer))
      .setMaterial(material),
  );
  bakeDocumentOcclusion(doc);
  return doc;
};

// ---------------------------------------------------------------------------
// `building-far` — the far rung of an OSM kit building
// ---------------------------------------------------------------------------

/** The folders the OSM kit buildings ship in. */
export const BUILDING_FAR_DIRS = ['scenery/tier-d-osm', 'buildings/facades', 'buildings/terraces'];

const cross = (u, v) => [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];

/**
 * A kit building's far rung from its triangles (`{ p: [a, b, c], colour }`,
 * metres): walls round its bounds from the ground to the eaves, and a roof to
 * its ridge, flat where it has none. The eaves are the lowest of the four
 * sides' tops (a gable end reaches the ridge, a long side only the eaves); a
 * ridge runs between the gables (along the longer side when there are none),
 * to the ends where they are gables, else hipped. Walls take the area-weighted mean colour of the faces that are not
 * up (glazing and all, as it blends at range), the roof that of the rest.
 * Every triangle faces out. Pure.
 */
export const buildingFarGeometry = (triangles) => {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (const t of triangles) for (const p of t.p) for (let i = 0; i < 3; i++) {
    min[i] = Math.min(min[i], p[i]);
    max[i] = Math.max(max[i], p[i]);
  }
  // The highest point on each side of the bounds.
  const eps = [0, 2].map((i) => 0.02 * (max[i] - min[i]) + 0.05);
  const sideTop = { x0: -Infinity, x1: -Infinity, z0: -Infinity, z1: -Infinity };
  for (const t of triangles) for (const p of t.p) {
    if (p[0] - min[0] <= eps[0]) sideTop.x0 = Math.max(sideTop.x0, p[1]);
    if (max[0] - p[0] <= eps[0]) sideTop.x1 = Math.max(sideTop.x1, p[1]);
    if (p[2] - min[2] <= eps[1]) sideTop.z0 = Math.max(sideTop.z0, p[1]);
    if (max[2] - p[2] <= eps[1]) sideTop.z1 = Math.max(sideTop.z1, p[1]);
  }
  const ground = min[1];
  const ridge = max[1];
  const eave = Math.min(ridge, ...Object.values(sideTop).map((v) => (Number.isFinite(v) ? v : ridge)));
  // Mean colours, by area. The roof is what faces up at the eaves or above;
  // floors, sills and steps below them are not seen from afar, and count to neither.
  const sums = { walls: [0, 0, 0, 0], roof: [0, 0, 0, 0] };
  const roofFloor = eave - 0.1 * (ridge - ground);
  for (const t of triangles) {
    const n = cross(sub(t.p[1], t.p[0]), sub(t.p[2], t.p[0]));
    const len = Math.hypot(...n);
    if (len === 0) continue;
    const up = Math.abs(n[1]) / len > 0.5;
    if (up && (t.p[0][1] + t.p[1][1] + t.p[2][1]) / 3 < roofFloor) continue;
    const s = up ? sums.roof : sums.walls;
    for (let i = 0; i < 3; i++) s[i] += t.colour[i] * len;
    s[3] += len;
  }
  const mean = (s, fallback) => (s[3] > 0 ? [s[0] / s[3], s[1] / s[3], s[2] / s[3]] : fallback);
  const wallColour = mean(sums.walls, [0.5, 0.45, 0.4]);
  const roofColour = mean(sums.roof, wallColour);
  // Faces, each wound to face away from the building's middle.
  const centre = [(min[0] + max[0]) / 2, (ground + eave) / 2, (min[2] + max[2]) / 2];
  const part = () => ({ positions: [], normals: [], indices: [] });
  const walls = part();
  const roof = part();
  const face = (g, raw) => {
    // Points that coincide (a gable's ridge band of no width) are one point.
    let pts = raw.filter((p, i) => {
      const q = raw[(i + raw.length - 1) % raw.length];
      return Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]) > 1e-6;
    });
    if (pts.length < 3) return;
    // Newell's normal: right for a polygon of any vertex count, 0 when flat.
    let n = [0, 0, 0];
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i];
      const b = pts[(i + 1) % pts.length];
      n = [n[0] + (a[1] - b[1]) * (a[2] + b[2]), n[1] + (a[2] - b[2]) * (a[0] + b[0]), n[2] + (a[0] - b[0]) * (a[1] + b[1])];
    }
    if (Math.hypot(...n) < 1e-9) return;
    const mid = pts.reduce((a, p) => [a[0] + p[0] / pts.length, a[1] + p[1] / pts.length, a[2] + p[2] / pts.length], [0, 0, 0]);
    const out = sub(mid, centre);
    if (n[0] * out[0] + n[1] * out[1] + n[2] * out[2] < 0) {
      pts = [...pts].reverse();
      n = n.map((v) => -v);
    }
    const len = Math.hypot(...n) || 1;
    const base = g.positions.length / 3;
    for (const p of pts) {
      g.positions.push(...p);
      g.normals.push(n[0] / len, n[1] / len, n[2] / len);
    }
    for (let k = 1; k + 1 < pts.length; k++) g.indices.push(base, base + k, base + k + 1);
  };
  const [x0, x1, z0, z1] = [min[0], max[0], min[2], max[2]];
  // Work in (long, short) and map back, so one recipe serves both axes. The
  // ridge runs between the gables, whichever side is longer; with gables on
  // both pairs of sides or none (hipped, flat), along the longer side.
  const mid = eave + 0.5 * (ridge - eave);
  const gableX = Math.max(sideTop.x0, sideTop.x1) > mid;
  const gableZ = Math.max(sideTop.z0, sideTop.z1) > mid;
  const alongX = gableX === gableZ ? x1 - x0 >= z1 - z0 : gableX;
  const L = alongX ? [x0, x1] : [z0, z1];
  const S = alongX ? [z0, z1] : [x0, x1];
  const top = (v) => (Number.isFinite(v) ? v : ridge);
  const endTops = alongX ? [top(sideTop.x0), top(sideTop.x1)] : [top(sideTop.z0), top(sideTop.z1)];
  // The roof across the short side: from each long side's own eaves up to the
  // band where the building reaches the ridge (a line on a gable, the whole
  // width on a flat roof, one side of it on a lean-to).
  const e = alongX ? [top(sideTop.z0), top(sideTop.z1)] : [top(sideTop.x0), top(sideTop.x1)];
  const tol = 0.03 * (ridge - ground) + 0.05;
  let rA = Infinity;
  let rB = -Infinity;
  for (const t of triangles) for (const p of t.p) {
    if (p[1] < ridge - tol) continue;
    const sv = alongX ? p[2] : p[0];
    rA = Math.min(rA, sv);
    rB = Math.max(rB, sv);
  }
  if (e[0] >= ridge - tol) rA = S[0];
  if (e[1] >= ridge - tol) rB = S[1];
  // A hipped end pulls the ridge in by the roof's run on that side.
  const run = Math.max(rA - S[0], S[1] - rB, 0);
  const gable = endTops.map((t) => t > mid || ridge - eave <= 0.5);
  const half = (L[1] - L[0]) / 2;
  const l = [gable[0] ? L[0] : L[0] + Math.min(run, half), gable[1] ? L[1] : L[1] - Math.min(run, half)];
  const at = (lv, y, sv) => (alongX ? [lv, y, sv] : [sv, y, lv]);
  const g = ground;
  // Long walls, each to its own eaves.
  face(walls, [at(L[0], g, S[0]), at(L[1], g, S[0]), at(L[1], e[0], S[0]), at(L[0], e[0], S[0])]);
  face(walls, [at(L[0], g, S[1]), at(L[1], g, S[1]), at(L[1], e[1], S[1]), at(L[0], e[1], S[1])]);
  // The two slopes and the band between them.
  face(roof, [at(L[0], e[0], S[0]), at(L[1], e[0], S[0]), at(l[1], ridge, rA), at(l[0], ridge, rA)]);
  face(roof, [at(l[0], ridge, rA), at(l[1], ridge, rA), at(l[1], ridge, rB), at(l[0], ridge, rB)]);
  face(roof, [at(L[0], e[1], S[1]), at(L[1], e[1], S[1]), at(l[1], ridge, rB), at(l[0], ridge, rB)]);
  // Each end: a gable wall up to the ridge, or a wall to the eaves and a hip.
  for (const k of [0, 1]) {
    if (gable[k]) {
      face(walls, [at(L[k], g, S[0]), at(L[k], g, S[1]), at(L[k], e[1], S[1]), at(L[k], ridge, rB), at(L[k], ridge, rA), at(L[k], e[0], S[0])]);
    } else {
      face(walls, [at(L[k], g, S[0]), at(L[k], g, S[1]), at(L[k], e[1], S[1]), at(L[k], e[0], S[0])]);
      face(roof, [at(L[k], e[0], S[0]), at(L[k], e[1], S[1]), at(l[k], ridge, rB), at(l[k], ridge, rA)]);
    }
  }
  return { walls: { ...walls, colour: wallColour }, roof: { ...roof, colour: roofColour } };
};

/** Cells across each silhouette `farFitsSilhouette` compares. */
const SILHOUETTE_CELLS = 32;
/** The overlap below which a box with a roof does not stand for a building. */
export const FAR_MIN_SILHOUETTE_IOU = 0.85;

/**
 * Whether a far rung (`buildingFarGeometry`) still looks like its building:
 * the two silhouettes, from the front (x, y) and from the side (z, y), each
 * rasterised on a 32-cell grid over the building's bounds, overlap by at
 * least `minIoU`. A tower on a podium, a church's steeple or a chimney stack
 * makes a far box with a pyramid for a roof, and fails. Pure.
 */
export const farFitsSilhouette = (triangles, far, minIoU = FAR_MIN_SILHOUETTE_IOU) => silhouetteScorer(triangles)(far) >= minIoU;

/** A far rung's triangles (`{ p }`), walls and roof. */
const farTriangleList = (far) => {
  const out = [];
  for (const g of [far.walls, far.roof]) {
    for (let t = 0; t < g.indices.length; t += 3) {
      out.push({ p: [0, 1, 2].map((k) => g.positions.slice(g.indices[t + k] * 3, g.indices[t + k] * 3 + 3)) });
    }
  }
  return out;
};

/**
 * How well far rungs match `triangles`' silhouettes: a function of a far rung
 * (`{ walls, roof }`) giving the lower of the front (x, y) and side (z, y)
 * overlaps, each rasterised on a 32-cell grid over the building's bounds
 * (`.both`: the greedy cuts' measure, below).
 * The building's own silhouettes are rasterised once. Pure.
 */
export const silhouetteScorer = (triangles) => {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (const t of triangles) for (const p of t.p) for (let i = 0; i < 3; i++) {
    min[i] = Math.min(min[i], p[i]);
    max[i] = Math.max(max[i], p[i]);
  }
  const raster = (tris, u) => {
    const cells = new Uint8Array(SILHOUETTE_CELLS * SILHOUETTE_CELLS);
    const su = (max[u] - min[u]) / SILHOUETTE_CELLS || 1;
    const sv = (max[1] - min[1]) / SILHOUETTE_CELLS || 1;
    for (const t of tris) {
      const [a, b, c] = t.p.map((p) => [(p[u] - min[u]) / su, (p[1] - min[1]) / sv]);
      const area = (b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1]);
      if (Math.abs(area) < 1e-9) continue;
      const lo = [Math.max(0, Math.floor(Math.min(a[0], b[0], c[0]))), Math.max(0, Math.floor(Math.min(a[1], b[1], c[1])))];
      const hi = [Math.min(SILHOUETTE_CELLS - 1, Math.ceil(Math.max(a[0], b[0], c[0]))), Math.min(SILHOUETTE_CELLS - 1, Math.ceil(Math.max(a[1], b[1], c[1])))];
      for (let y = lo[1]; y <= hi[1]; y++) for (let x = lo[0]; x <= hi[0]; x++) {
        const p = [x + 0.5, y + 0.5];
        const w0 = ((b[0] - p[0]) * (c[1] - p[1]) - (c[0] - p[0]) * (b[1] - p[1])) / area;
        const w1 = ((c[0] - p[0]) * (a[1] - p[1]) - (a[0] - p[0]) * (c[1] - p[1])) / area;
        if (w0 >= -1e-6 && w1 >= -1e-6 && w0 + w1 <= 1 + 1e-6) cells[y * SILHOUETTE_CELLS + x] = 1;
      }
    }
    return cells;
  };
  const own = [raster(triangles, 0), raster(triangles, 2)];
  const views = (far) => {
    const farTriangles = farTriangleList(far);
    return [0, 2].map((u, k) => {
        const a = own[k];
        const b = raster(farTriangles, u);
        let both = 0;
        let either = 0;
        for (let i = 0; i < a.length; i++) {
          both += a[i] & b[i];
          either += a[i] | b[i];
        }
        return either === 0 ? 1 : both / either;
      });
  };
  const score = (far) => Math.min(...views(far));
  /**
   * The lower view plus a tenth of both summed: what the greedy cuts raise, so
   * a cut that mends one view at a time (a tower amid a podium) still counts.
   */
  score.both = (far) => {
    const v = views(far);
    return Math.min(...v) + 0.1 * (v[0] + v[1]);
  };
  return score;
};

/** Parts' walls and roofs as one far rung, for `farFitsSilhouette`. */
const mergeParts = (parts) => {
  const merge = (key) => {
    const out = { positions: [], normals: [], indices: [] };
    for (const part of parts) {
      const g = part[key];
      const base = out.positions.length / 3;
      out.positions.push(...g.positions);
      out.normals.push(...g.normals);
      out.indices.push(...g.indices.map((i) => i + base));
    }
    return out;
  };
  return { walls: merge('walls'), roof: merge('roof') };
};

/** Triangles of a far rung part (`buildingFarGeometry`). */
const partTriangles = (geo) => (geo.walls.indices.length + geo.roof.indices.length) / 3;

/**
 * `triangles` clipped to one side of the plane `p[axis] = cut` (side 0 below,
 * 1 above), each piece fanned back into triangles with its colour; a face
 * lying in the plane goes to neither side. Pure.
 */
export const clipTriangles = (triangles, axis, cut, side) => {
  const d = (p) => (side === 0 ? cut - p[axis] : p[axis] - cut);
  const inside = (p) => d(p) >= -1e-6;
  const out = [];
  for (const t of triangles) {
    // A face on the plane (a tower's wall against the nave) belongs to neither side.
    if (!t.p.some((p) => d(p) > 1e-6)) continue;
    const ins = t.p.map(inside);
    if (ins.every(Boolean)) {
      out.push(t);
      continue;
    }
    if (!ins.some(Boolean)) continue;
    const poly = [];
    for (let i = 0; i < 3; i++) {
      const a = t.p[i];
      const b = t.p[(i + 1) % 3];
      if (ins[i]) poly.push(a);
      if (ins[i] !== ins[(i + 1) % 3]) {
        const k = (cut - a[axis]) / (b[axis] - a[axis]);
        const q = a.map((v, j) => v + (b[j] - v) * k);
        q[axis] = cut;
        poly.push(q);
      }
    }
    for (let k = 1; k + 1 < poly.length; k++) out.push({ p: [poly[0], poly[k], poly[k + 1]], colour: t.colour });
  }
  return out;
};

/**
 * Cut positions worth trying across `triangles` on `axis`: in each of 48 bins
 * inside the ends, the coordinate most vertices share there (a wall's face,
 * a tower's side), so a cut lands on an edge, not beside it. Pure.
 */
const CUT_STEPS = 48;
const cutCandidates = (triangles, axis) => {
  let lo = Infinity;
  let hi = -Infinity;
  for (const t of triangles) for (const p of t.p) {
    lo = Math.min(lo, p[axis]);
    hi = Math.max(hi, p[axis]);
  }
  const span = hi - lo;
  if (!(span > 0)) return [];
  const step = span / CUT_STEPS;
  const bins = new Map();
  for (const t of triangles) for (const p of t.p) {
    const k = Math.round((p[axis] - lo) / step);
    if (k < 2 || k > CUT_STEPS - 2) continue;
    const at = Math.round(p[axis] * 1000) / 1000;
    const counts = bins.get(k) ?? new Map();
    counts.set(at, (counts.get(at) ?? 0) + 1);
    bins.set(k, counts);
  }
  return [...bins.keys()].sort((a, b) => a - b).map((k) => {
    let best = 0;
    let bestN = -1;
    for (const [at, n] of bins.get(k)) if (n > bestN) [best, bestN] = [at, n];
    return best;
  });
};

/** The far rung's triangle budget: a church's tower takes a box of its own. */
export const FAR_MAX_TRIANGLES = 40;
export const FAR_CHURCH_MAX_TRIANGLES = 60;
/** A church boxes on until its tower stands clear of the nave, not merely fits. */
export const FAR_CHURCH_MIN_SILHOUETTE_IOU = 0.95;

/** A tower is what stands above this share of a church's height (its steeple, its belfry). */
export const TOWER_SHARE = 0.75;

/**
 * A church's tower: the footprint (`[x0, z0]` to `[x1, z1]`) of the triangles
 * that rise above `TOWER_SHARE` of its height, whole triangles so a steeple
 * counts to its foot and a tower wall to its width. Null when it fills the
 * building. Pure.
 */
export const towerFootprint = (triangles) => {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (const t of triangles) for (const p of t.p) for (let i = 0; i < 3; i++) {
    min[i] = Math.min(min[i], p[i]);
    max[i] = Math.max(max[i], p[i]);
  }
  const h = min[1] + TOWER_SHARE * (max[1] - min[1]);
  const lo = [Infinity, Infinity];
  const hi = [-Infinity, -Infinity];
  for (const t of triangles) {
    if (Math.max(t.p[0][1], t.p[1][1], t.p[2][1]) < h) continue;
    for (const p of t.p) for (const [k, i] of [[0, 0], [1, 2]]) {
      lo[k] = Math.min(lo[k], p[i]);
      hi[k] = Math.max(hi[k], p[i]);
    }
  }
  const fills = [0, 2].every((i, k) => hi[k] - lo[k] >= 0.9 * (max[i] - min[i]));
  return fills || !Number.isFinite(lo[0]) ? null : { lo, hi };
};

/**
 * A building's far rung as parts (`buildingFarGeometry` each), at most
 * `maxTriangles` in all. Whole first; then cut in two across the middle of x,
 * then of z, each half with its own walls and ridge, which draws two terrace
 * rows built back to back. A building neither fits (a porch, a turret, an L,
 * a church's tower) is cut into boxes where its silhouettes change: each step
 * clips one part in two at the cut that best raises the silhouette overlaps,
 * until it reaches `minIoU` or the budget is spent; the best
 * found stands. Null only for no triangles. Pure.
 */
export const fitBuildingFar = (triangles, maxTriangles = FAR_MAX_TRIANGLES, minIoU = FAR_MIN_SILHOUETTE_IOU, tower = false) => {
  if (triangles.length === 0) return null;
  const score = silhouetteScorer(triangles);
  const whole = buildingFarGeometry(triangles);
  if (score(whole) >= minIoU) return [whole];
  for (const axis of [0, 2]) {
    let lo = Infinity;
    let hi = -Infinity;
    for (const t of triangles) for (const p of t.p) {
      lo = Math.min(lo, p[axis]);
      hi = Math.max(hi, p[axis]);
    }
    const cut = (lo + hi) / 2;
    const halves = [[], []];
    for (const t of triangles) halves[(t.p[0][axis] + t.p[1][axis] + t.p[2][axis]) / 3 < cut ? 0 : 1].push(t);
    if (halves.some((h) => h.length === 0)) continue;
    const parts = halves.map((h) => buildingFarGeometry(h));
    if (score(mergeParts(parts)) >= minIoU) return parts;
  }
  // Greedy boxes: each part is its clipped triangles and their far geometry.
  let parts = [{ tris: triangles, geo: whole }];
  const total = (ps) => ps.reduce((n, q) => n + partTriangles(q.geo), 0);
  // A church's tower first, a box of its own: the triangles standing on its
  // footprint, the rest (nave, aisles) another. The two may overlap, as a
  // tower rises out of the nave's roof.
  const foot = tower ? towerFootprint(triangles) : null;
  if (foot) {
    const halves = [[], []];
    for (const t of triangles) {
      const c = [0, 2].map((i) => (t.p[0][i] + t.p[1][i] + t.p[2][i]) / 3);
      halves[c.every((v, k) => v >= foot.lo[k] && v <= foot.hi[k]) ? 1 : 0].push(t);
    }
    if (halves.every((h) => h.length > 0)) {
      const split = halves.map((tris) => ({ tris, geo: buildingFarGeometry(tris) }));
      if (total(split) <= maxTriangles) parts = split;
    }
  }
  const merged = (ps) => mergeParts(ps.map((q) => q.geo));
  let best = score(merged(parts));
  let bestBoth = score.both(merged(parts));
  while (best < minIoU) {
    let next = null;
    for (let i = 0; i < parts.length; i++) {
      const rest = parts.filter((_, j) => j !== i);
      const restTris = total(rest);
      for (const axis of [0, 2]) {
        for (const cut of cutCandidates(parts[i].tris, axis)) {
          const halves = [0, 1].map((side) => clipTriangles(parts[i].tris, axis, cut, side));
          if (halves.some((h) => h.length === 0)) continue;
          const split = halves.map((tris) => ({ tris, geo: buildingFarGeometry(tris) }));
          if (restTris + total(split) > maxTriangles) continue;
          const candidate = [...rest.slice(0, i), ...split, ...rest.slice(i)];
          const both = score.both(merged(candidate));
          if (both > (next?.both ?? bestBoth) + 1e-4) next = { both, parts: candidate };
        }
      }
    }
    if (!next) break;
    parts = next.parts;
    bestBoth = next.both;
    best = score(merged(parts));
  }
  return parts.map((q) => q.geo);
};

/** Every triangle of a document, in world space, with its material colour. */
const readTriangles = (doc) => {
  const out = [];
  for (const scene of doc.getRoot().listScenes()) {
    scene.traverse((node) => {
      const mesh = node.getMesh();
      if (!mesh) return;
      const m = node.getWorldMatrix();
      for (const prim of mesh.listPrimitives()) {
        const pos = prim.getAttribute('POSITION');
        if (!pos) continue;
        const colour = (prim.getMaterial()?.getBaseColorFactor() ?? [1, 1, 1, 1]).slice(0, 3);
        const el = [0, 0, 0];
        const world = (i) => {
          pos.getElement(i, el);
          return [
            m[0] * el[0] + m[4] * el[1] + m[8] * el[2] + m[12],
            m[1] * el[0] + m[5] * el[1] + m[9] * el[2] + m[13],
            m[2] * el[0] + m[6] * el[1] + m[10] * el[2] + m[14],
          ];
        };
        const idx = prim.getIndices();
        const count = idx ? idx.getCount() : pos.getCount();
        for (let t = 0; t + 2 < count; t += 3) {
          const at = (k) => (idx ? idx.getScalar(t + k) : t + k);
          out.push({ p: [world(at(0)), world(at(1)), world(at(2))], colour });
        }
      }
    });
  }
  return out;
};

/** The palette swatch nearest `colour` in Lab (#1132 FR2: a kit biome keeps to its palette). Pure. */
export const nearestSwatch = (colour, swatches) => {
  const lab = rgbLinearToLab(colour);
  let best = swatches[0] ?? colour;
  let bestD = Infinity;
  for (const s of swatches) {
    const d = deltaE76(lab, rgbLinearToLab(s));
    if (d < bestD) [best, bestD] = [s, d];
  }
  return best;
};

/**
 * A building's far-rung document (`fitBuildingFar`), each part's walls and
 * roof a material snapped onto `swatches` (the kit biome's palette); a church
 * (`church`) keeps its tower a box of its own. Null for no triangles.
 */
export const buildBuildingFarDocument = (source, swatches = [], church = false) => {
  const triangles = readTriangles(source);
  if (triangles.length === 0) return null;
  const parts = church
    ? fitBuildingFar(triangles, FAR_CHURCH_MAX_TRIANGLES, FAR_CHURCH_MIN_SILHOUETTE_IOU, true)
    : fitBuildingFar(triangles);
  if (!parts) return null;
  if (swatches.length > 0) {
    for (const geo of parts) {
      geo.walls.colour = nearestSwatch(geo.walls.colour, swatches);
      geo.roof.colour = nearestSwatch(geo.roof.colour, swatches);
    }
  }
  const doc = new Document();
  const buffer = doc.createBuffer();
  const scene = doc.createScene();
  const root = doc.createNode('far');
  scene.addChild(root);
  const mesh = doc.createMesh('far');
  root.setMesh(mesh);
  for (const [name, g] of parts.flatMap((geo, k) => [[`wall:far-${k}`, geo.walls], [`roof:far-${k}`, geo.roof]])) {
    if (g.indices.length === 0) continue;
    const material = doc.createMaterial(name).setBaseColorFactor([...g.colour, 1]).setMetallicFactor(0).setRoughnessFactor(1).setDoubleSided(true);
    mesh.addPrimitive(
      doc
        .createPrimitive()
        .setAttribute('POSITION', doc.createAccessor().setType('VEC3').setArray(new Float32Array(g.positions)).setBuffer(buffer))
        .setAttribute('NORMAL', doc.createAccessor().setType('VEC3').setArray(new Float32Array(g.normals)).setBuffer(buffer))
        .setIndices(doc.createAccessor().setType('SCALAR').setArray(new Uint16Array(g.indices)).setBuffer(buffer))
        .setMaterial(material),
    );
  }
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
  const farPaths = [];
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
  // `building-far` — every OSM kit building, from its main rung, in each folder.
  if (process.argv.includes('--buildings')) {
    const palette = JSON.parse(fs.readFileSync(path.join(ROOT, 'public', 'assets', 'scenery', 'palette.json'), 'utf8'));
    const osmSwatches = palette.biomes['tier-d-osm'].swatches.map((s) => s.linear);
    for (const dir of BUILDING_FAR_DIRS) {
      const full = path.join(ROOT, 'public', 'assets', dir);
      for (const name of fs.readdirSync(full).sort()) {
        if (!/^d-osm-.*\.glb$/.test(name) || /\.(lod1|lod0_hq|far)\.glb$/.test(name)) continue;
        const source = await io.read(path.join(full, name));
        await source.transform(dequantize());
        const far = buildBuildingFarDocument(source, osmSwatches, /church/.test(name));
        const farPath = path.join(full, name.replace(/\.glb$/, FAR_SUFFIX));
        if (!far) {
          // No triangles to box: the mesh draws at every distance.
          if (!dryRun && fs.existsSync(farPath)) fs.rmSync(farPath);
          skipped.push(name.replace(/\.glb$/, ''));
          continue;
        }
        written += 1;
        farPaths.push(`${dir}/${name.replace(/\.glb$/, '')}`);
        if (!dryRun) await io.write(farPath, far);
      }
    }
  }
  if (process.argv.includes('--buildings') && !dryRun) {
    // The streamer asks only for these (no 404 for a building that has none).
    const lines = farPaths.sort().map((p) => `  '${p}',`).join('\n');
    fs.writeFileSync(
      path.join(ROOT, 'src', 'lib', 'scenery', 'buildingFarPaths.generated.ts'),
      `// Generated by scripts/build-scenery-far.mjs --buildings. Do not edit.\n/** \`building-far\` — the OSM kit buildings (\`<folder>/<id>\`) that have a far rung. */\nexport const BUILDING_FAR_PATHS: ReadonlySet<string> = new Set<string>([\n${lines}\n]);\n`,
    );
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
      // `treeline-ridge`: for the treeline builds only; the kit folder lists its rungs in the manifest.
      const ridge = base.startsWith('backdrop/') ? buildStripRidgeDocument(source) : null;
      if (ridge && !dryRun) await io.write(path.join(ROOT, 'public', 'assets', `${base}${RIDGE_SUFFIX}`), ridge);
    }
  }
  console.log(`build-scenery-far: ${written} far rung(s) ${dryRun ? 'would be ' : ''}written; none for: ${skipped.join(', ') || 'none'}`);
};

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
