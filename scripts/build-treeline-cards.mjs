#!/usr/bin/env node
/**
 * `treeline-cards` (docs/graphics-roadmap.md) — the distant treeline strip
 * (`f45-treeline-strip`) as leaf cards over solid cores.
 *
 * Near the start of a wide basin the strip stands 50-70 m from the water,
 * where the ellipsoid wood edge (`kit-treeline`, removed) read as topiary, and more
 * ellipsoids only make a lumpier wall (roadmap, "Lobed treeline crowns").
 * Here each crown and each understorey mound is a low-poly core in the
 * kit's shade green, wrapped in alpha-tested broadleaf cards from the
 * shared atlas (`public/assets/flora/leaf-cards.png`) in three kit greens,
 * so the edge breaks up into leaves against the sky.
 *
 * Same envelope as the kit strip (about 100 x 6 x 15 m, millimetres, Y up,
 * X along the strip), every rung within the kit rung's own triangle count.
 * Written to `public/assets/backdrop/treeline-cards/`, outside the kit, so
 * `build:assets` leaves it alone.
 *
 *   node scripts/build-treeline-cards.mjs
 *
 * Deterministic: one seed.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Document, NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { meshopt, quantize, weld } from '@gltf-transform/functions';
import { MeshoptDecoder, MeshoptEncoder } from 'meshoptimizer';
import { cardMesh, crownAo, rng } from './tree-cards/treeGen.mjs';
import { LEAF_TILES } from './tree-cards/leafAtlas.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'public', 'assets', 'backdrop', 'treeline-cards');
const ID = 'f45-treeline-strip';
/** The shared leaf atlas, relative to the GLB's own URL. */
const ATLAS_URI = '../../flora/leaf-cards.png';

/** The kit rungs' triangle counts (manifest), each rung's ceiling. */
export const RUNGS = {
  '': { triangles: 35102, coreSegments: 8, coreRings: 6 },
  '.lod1': { triangles: 11041, coreSegments: 6, coreRings: 4 },
  '.lod0_hq': { triangles: 38612, coreSegments: 8, coreRings: 6 },
};

const HALF_LENGTH = 48.5;
const HALF_DEPTH = 3.0;
/** Kit greens (scripts/scenery_kit/palette.py: CANOPY, TREELINE, HEDGE, SHADOW). */
const GREENS = ['#3A5E3A', '#3A5238', '#3E6B32'];
const SHADE = '#26402A';

const srgbToLinear = (hex) =>
  [0, 2, 4].map((i) => {
    const c = parseInt(hex.slice(1 + i, 3 + i), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });

/**
 * The strip's crowns and mounds, metres: `{ centre, radii }` with radii
 * (along, up, depth). The kit recipe's layout (`_f45_natural`): crowns of
 * mixed size at uneven spacing reaching down into an understorey of
 * half-buried mounds.
 */
export const stripShapes = (seed = 145, { emergent = 0.15, tall = 14.5, top: [top0, top1] = [8.5, 13.0], gap = 0 } = {}) => {
  const r = rng(seed);
  const u = (a, b) => a + (b - a) * r();
  const shapes = [];
  for (let x = -HALF_LENGTH; x < HALF_LENGTH; ) {
    const rx = u(2.6, 4.3);
    const rd = u(2.0, 2.7);
    // `treeline-variants`: a gap in the canopy down to the understorey.
    if (gap > 0 && r() < gap) {
      x += u(0.9, 1.4) * rx;
      continue;
    }
    const top = r() < emergent ? tall : u(top0, top1);
    const ry = Math.max(u(3.0, 4.8), (top - 4.0) / 2);
    const z = (r() * 2 - 1) * (HALF_DEPTH - rd);
    shapes.push({ kind: 'crown', centre: [x, top - ry, z], radii: [rx, ry, rd] });
    x += u(0.7, 1.15) * rx;
  }
  for (let x = -HALF_LENGTH + 2; x < HALF_LENGTH - 2; ) {
    const rx = u(3.5, 5.5);
    const ry = u(2.0, 3.0);
    const rd = u(2.2, 2.8);
    const z = (r() * 2 - 1) * (HALF_DEPTH - rd);
    shapes.push({ kind: 'mound', centre: [x, ry * 0.4, z], radii: [rx, ry, rd] });
    x += u(1.3, 1.8) * rx;
  }
  return shapes;
};

/** A low-poly ellipsoid, cut at the ground: `{ positions, normals, indices }`. */
export const coreMesh = (shapes, segments, rings, shrink) => {
  const positions = [];
  const normals = [];
  const indices = [];
  for (const { centre, radii } of shapes) {
    const base = positions.length / 3;
    for (let i = 0; i <= rings; i += 1) {
      const phi = (i / rings) * Math.PI;
      for (let j = 0; j < segments; j += 1) {
        const th = (j / segments) * Math.PI * 2;
        const d = [Math.sin(phi) * Math.cos(th), Math.cos(phi), Math.sin(phi) * Math.sin(th)];
        const p = d.map((v, k) => centre[k] + v * radii[k] * shrink);
        p[1] = Math.max(0, p[1]);
        positions.push(...p);
        const n = d.map((v, k) => v / radii[k]);
        const len = Math.hypot(...n) || 1;
        normals.push(...n.map((v) => v / len));
      }
    }
    for (let i = 0; i < rings; i += 1) {
      for (let j = 0; j < segments; j += 1) {
        const a = base + i * segments + j;
        const b = base + i * segments + ((j + 1) % segments);
        const c = a + segments;
        const d = b + segments;
        if (i > 0) indices.push(a, b, c);
        if (i < rings - 1) indices.push(b, d, c);
      }
    }
  }
  return { positions: new Float32Array(positions), normals: new Float32Array(normals), indices: new Uint32Array(indices) };
};

export const coreTriangles = (shapes, segments, rings) => shapes.length * segments * 2 * (rings - 1);

const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a) => {
  const l = Math.hypot(...a) || 1;
  return a.map((v) => v / l);
};

/** An ellipsoid's approximate surface area (Knud Thomsen). */
const area = ([a, b, c]) => {
  const p = 1.6075;
  return 4 * Math.PI * (((a * b) ** p + (a * c) ** p + (b * c) ** p) / 3) ** (1 / p);
};

/**
 * `count` cards over the shapes' shells, shared by surface area: each in
 * the outer fifth of its shape, facing out with a random tilt and spin,
 * above the ground. The card's edge covers its share of the shell about
 * twice over, so the core shows only through gaps.
 */
export const shellCards = (shapes, count, seed = 7) => {
  const r = rng(seed);
  const areas = shapes.map((s) => area(s.radii));
  const total = areas.reduce((a, b) => a + b, 0);
  const cards = [];
  shapes.forEach((shape, k) => {
    const n = Math.max(4, Math.round((count * areas[k]) / total));
    const edge = Math.sqrt((areas[k] / n) * 2.2);
    for (let i = 0; i < n && cards.length < count; i += 1) {
      // A direction on the sphere, mapped onto the shell.
      const zc = r() * 2 - 1;
      const th = r() * Math.PI * 2;
      const s = Math.sqrt(1 - zc * zc);
      const d = [s * Math.cos(th), zc, s * Math.sin(th)];
      const depth = 0.82 + r() * 0.2;
      const centre = d.map((v, j) => shape.centre[j] + v * shape.radii[j] * depth);
      if (centre[1] < edge * 0.3) continue;
      const normal = norm([d[0] / shape.radii[0], d[1] / shape.radii[1] + 0.25, d[2] / shape.radii[2]]);
      const facing = norm(normal.map((v) => v + (r() - 0.5) * 1.2));
      const right0 = norm(cross(facing, Math.abs(facing[1]) > 0.95 ? [1, 0, 0] : [0, 1, 0]));
      const up0 = norm(cross(right0, facing));
      const spin = r() * Math.PI * 2;
      const right = right0.map((v, j) => v * Math.cos(spin) + up0[j] * Math.sin(spin));
      const up = up0.map((v, j) => v * Math.cos(spin) - right0[j] * Math.sin(spin));
      cards.push({
        centre,
        // Darker at the crown's foot, like the card trees (crownAo).
        ao: crownAo(shape, centre),
        size: edge * (0.75 + r() * 0.5),
        normal,
        right,
        up,
        tile: LEAF_TILES.broadleaf[Math.floor(r() * LEAF_TILES.broadleaf.length)],
        flip: r() < 0.5,
      });
    }
  });
  return cards;
};

/** Triangles a card costs: a double-sided quad. */
export const CARD_TRIANGLES = 4;

const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({
  'meshopt.decoder': MeshoptDecoder,
  'meshopt.encoder': MeshoptEncoder,
});

const readJson = (glb) => {
  const len = glb.readUInt32LE(12);
  return JSON.parse(glb.subarray(20, 20 + len).toString('utf8'));
};

const withJson = (glb, json) => {
  const oldLen = glb.readUInt32LE(12);
  let text = Buffer.from(JSON.stringify(json), 'utf8');
  const pad = (4 - (text.length % 4)) % 4;
  text = Buffer.concat([text, Buffer.alloc(pad, 0x20)]);
  const rest = glb.subarray(20 + oldLen);
  const header = Buffer.alloc(20);
  header.writeUInt32LE(0x46546c67, 0);
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(20 + text.length + rest.length, 8);
  header.writeUInt32LE(text.length, 12);
  header.writeUInt32LE(0x4e4f534a, 16);
  return Buffer.concat([header, text, rest]);
};

const mm = (a) => Float32Array.from(a, (v) => v * 1000);

/**
 * One rung: `shapes` as low-poly cores in `shade`, the `cardShapes` (all of
 * `shapes` when omitted) wrapped in leaf cards in `greens`, within
 * `rung.triangles`. Shared by the woodhill (build-woodhill-cards.mjs).
 */
export const buildCardRung = async (rung, { id, shapes, cardShapes = shapes, greens, shade: shadeHex, cardSeed = 7 }) => {
  const coreTris = coreTriangles(shapes, rung.coreSegments, rung.coreRings);
  const cards = shellCards(cardShapes, Math.floor((rung.triangles - coreTris) / CARD_TRIANGLES), cardSeed);
  const doc = new Document();
  const buffer = doc.createBuffer();
  const mesh = doc.createMesh(id);
  const accessor = (type, array) => doc.createAccessor().setType(type).setArray(array).setBuffer(buffer);
  const core = coreMesh(shapes, rung.coreSegments, rung.coreRings, 0.8);
  const shade = doc.createMaterial('leaf:core').setBaseColorFactor([...srgbToLinear(shadeHex), 1]).setMetallicFactor(0).setRoughnessFactor(0.9);
  shade.setExtras({ leaf: true });
  mesh.addPrimitive(
    doc
      .createPrimitive()
      .setAttribute('POSITION', accessor('VEC3', mm(core.positions)))
      .setAttribute('NORMAL', accessor('VEC3', core.normals))
      .setIndices(accessor('SCALAR', core.indices))
      .setMaterial(shade),
  );
  // Each card takes one of the three greens.
  const groups = greens.map(() => []);
  cards.forEach((card, i) => groups[((i * 2654435761) >>> 0) % groups.length].push(card));
  greens.forEach((hex, k) => {
    if (groups[k].length === 0) return;
    const geom = cardMesh(groups[k]);
    const mat = doc
      .createMaterial(`leaf:treeline-${k}`)
      .setBaseColorFactor([...srgbToLinear(hex), 1])
      .setMetallicFactor(0)
      .setRoughnessFactor(0.8)
      .setAlphaMode('MASK')
      .setAlphaCutoff(0.5);
    mat.setExtras({ leaf: true, card: true });
    mesh.addPrimitive(
      doc
        .createPrimitive()
        .setAttribute('POSITION', accessor('VEC3', mm(geom.positions)))
        .setAttribute('NORMAL', accessor('VEC3', geom.normals))
        .setAttribute('TEXCOORD_0', accessor('VEC2', geom.uvs))
        .setAttribute('_AO', accessor('SCALAR', geom.ao).setNormalized(true))
        .setIndices(accessor('SCALAR', geom.indices))
        .setMaterial(mat),
    );
  });
  doc.createScene().addChild(doc.createNode(id).setMesh(mesh));
  await doc.transform(weld(), quantize({ pattern: /^(POSITION|NORMAL)$/ }), meshopt({ encoder: MeshoptEncoder }));
  const glb = Buffer.from(await io.writeBinary(doc));
  const json = readJson(glb);
  json.images = [{ uri: ATLAS_URI, mimeType: 'image/png' }];
  json.samplers = [{ magFilter: 9729, minFilter: 9987, wrapS: 33071, wrapT: 33071 }];
  json.textures = [{ sampler: 0, source: 0 }];
  for (const m of json.materials) if (m.extras?.card) m.pbrMetallicRoughness.baseColorTexture = { index: 0 };
  return { bytes: withJson(glb, json), cards: cards.length, triangles: coreTris + cards.length * CARD_TRIANGLES };
};

/**
 * `treeline-variants` — two more strips beside the first, so a far shore is
 * not one 100 m run repeated: a taller, raggeder wood edge with more
 * emergent crowns, and a lower one with gaps down to the understorey.
 * Same extent, rungs and greens.
 */
export const STRIP_VARIANTS = {
  [ID]: { seed: 145, cardSeed: 7, shape: {} },
  [`${ID}-b`]: { seed: 245, cardSeed: 17, shape: { emergent: 0.32, tall: 15.5, top: [9.5, 14.0] } },
  [`${ID}-c`]: { seed: 345, cardSeed: 27, shape: { emergent: 0.05, top: [6.5, 10.5], gap: 0.14 } },
};

const buildRung = (rung, id = ID) => {
  const v = STRIP_VARIANTS[id];
  return buildCardRung(rung, { id, shapes: stripShapes(v.seed, v.shape), greens: GREENS, shade: SHADE, cardSeed: v.cardSeed });
};

const main = async () => {
  await MeshoptEncoder.ready;
  await MeshoptDecoder.ready;
  fs.mkdirSync(OUT, { recursive: true });
  for (const id of Object.keys(STRIP_VARIANTS)) {
    for (const [suffix, rung] of Object.entries(RUNGS)) {
      const { bytes, cards, triangles } = await buildRung(rung, id);
      fs.writeFileSync(path.join(OUT, `${id}${suffix}.glb`), bytes);
      console.log(`${id}${suffix}`.padEnd(32), `${cards} cards`.padStart(12), `${triangles} tris`.padStart(12), `${bytes.length} B`);
    }
  }
};

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
