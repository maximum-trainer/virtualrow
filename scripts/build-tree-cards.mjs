#!/usr/bin/env node
/**
 * `foliage-cards` (docs/graphics-roadmap.md phase 2) — build leaf-card trees
 * beside the CAD kit trees.
 *
 * For each tier-e tree in `SPECIES`, reads its CAD GLB for the size and the
 * material colours (so the palette and the placement footprints hold), grows
 * a branching skeleton and clothes it in alpha-tested leaf-cluster cards
 * (`tree-cards/treeGen.mjs`), and writes every rung the CAD tree has to
 * `public/assets/flora/tree-cards/` (outside the kit, so `build:assets`
 * leaves them alone): LOD0, `.lod1`, `.lod0_hq`, and the
 * CAD `.far` rung copied as is. Also paints the shared leaf atlas
 * (`public/assets/flora/leaf-cards.png`) and writes `TREE_CARD_IDS`
 * (`src/lib/scenery/treeCardIds.ts`), which the engine loads them by.
 *
 *   node scripts/build-tree-cards.mjs            # every species
 *   node scripts/build-tree-cards.mjs e04 e16    # ids starting with these
 *
 * Deterministic: a tree's seed is its id.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { Document, NodeIO, getBounds } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { meshopt, quantize, weld } from '@gltf-transform/functions';
import { MeshoptDecoder, MeshoptEncoder } from 'meshoptimizer';
import { shapeWood, barkMesh, cardMesh, growTree } from './tree-cards/treeGen.mjs';
import { GRASS_TUFT_URI, paintGrassTuft } from './tree-cards/grassTuft.mjs';
import { PAPYRUS_URI, paintPapyrus } from './tree-cards/papyrus.mjs';
import { MEADOW_GRASS_URI, REED_STAND_URI, paintMeadowGrass, paintReedStand } from './tree-cards/standCards.mjs';
import { quadMesh, reedClump } from './tree-cards/reedGen.mjs';
import { BARK_TILES, LEAF_TILES, paintLeafAtlas, tileCoverage } from './tree-cards/leafAtlas.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TIER_E = path.join(ROOT, 'public', 'assets', 'scenery', 'tier-e');
const OUT = path.join(ROOT, 'public', 'assets', 'flora', 'tree-cards');
const ATLAS = path.join(ROOT, 'public', 'assets', 'flora', 'leaf-cards.png');
const ATLAS_URI = '../leaf-cards.png';
/** `leaf-photo` — the atlas with photographed leaves, and the sprites it is stamped from. */
const PHOTO_ATLAS = path.join(ROOT, 'public', 'assets', 'flora', 'leaf-cards-photo.png');
const LEAF_PHOTOS = path.join(ROOT, 'assets-src', 'flora', 'leaf-photos');
/** Which ambientCG sets stand for which habit: broad leaves, and the small leaves of willow, birch and olive. */
export const PHOTO_SETS = { broadleaf: ['LeafSet004', 'LeafSet014', 'LeafSet024'], small: ['LeafSet005', 'LeafSet014'] };
const IDS_TS = path.join(ROOT, 'src', 'lib', 'scenery', 'treeCardIds.ts');

const broad = LEAF_TILES.broadleaf;
const needle = LEAF_TILES.needle;
const small = LEAF_TILES.small;

/** Each species' habit; the size comes from its CAD GLB. Autumn twins share it. */
export const SPECIES = {
  'e01-london-plane': { limbs: 5, spread: 0.7, tropism: 0.12, trunkShare: 0.28, tiles: broad },
  'e02-weeping-willow': { limbs: 6, spread: 0.55, tropism: -0.42, trunkShare: 0.25, lengthRatio: 0.8, tiles: small, cardEdge: 1.4 },
  'e03-lombardy-poplar': { limbs: 14, spread: 0.3, tropism: 0.5, trunkShare: 0.08, excurrent: true, depth: 3, tiles: small, cardEdge: 2.3 },
  'e04-english-oak': { limbs: 6, spread: 0.85, tropism: 0.02, trunkShare: 0.22, trunkRadius: 0.5, tiles: broad },
  'e05-red-maple': { limbs: 5, spread: 0.6, tropism: 0.2, trunkShare: 0.25, tiles: broad },
  'e06-white-birch': { stems: 3, stemSpread: 0.35, limbs: 4, spread: 0.5, tropism: 0.1, trunkShare: 0.35, excurrent: true, tiles: small },
  'e07-eastern-white-pine': { limbs: 10, spread: 0.45, tropism: -0.05, trunkShare: 0.2, excurrent: true, depth: 3, tiles: needle },
  'e08-scots-pine': { limbs: 5, spread: 0.6, tropism: 0.15, trunkShare: 0.55, depth: 3, tiles: needle },
  'e09-alder-scrub': { stems: 5, stemSpread: 0.45, limbs: 3, spread: 0.6, tropism: 0.25, trunkShare: 0.12, depth: 3, tiles: broad },
  'e10-italian-cypress': { limbs: 14, spread: 0.2, tropism: 0.6, trunkShare: 0.04, excurrent: true, depth: 3, tiles: needle, cardEdge: 2.4 },
  'e12-pollarded-willow': { limbs: 9, spread: 0.35, tropism: 0.45, trunkShare: 0.45, trunkRadius: 0.4, depth: 3, tiles: small },
  'e16-european-beech': { limbs: 6, spread: 0.7, tropism: 0.1, trunkShare: 0.22, tiles: broad },
  'e17-horse-chestnut': { limbs: 6, spread: 0.7, tropism: 0.05, trunkShare: 0.22, tiles: broad },
  'e18-lime-linden': { limbs: 6, spread: 0.6, tropism: 0.18, trunkShare: 0.2, tiles: broad },
  'e19-silver-birch': { stems: 2, stemSpread: 0.3, limbs: 5, spread: 0.55, tropism: -0.12, trunkShare: 0.3, excurrent: true, tiles: small },
  'e20-field-maple': { limbs: 5, spread: 0.65, tropism: 0.12, trunkShare: 0.22, tiles: broad },
  'e24-american-sycamore': { limbs: 5, spread: 0.75, tropism: 0.08, trunkShare: 0.3, tiles: broad },
  'e27-live-oak': { limbs: 6, spread: 0.95, tropism: -0.05, trunkShare: 0.2, trunkRadius: 0.55, tiles: small },
  'e28-mediterranean-stone-pine': { limbs: 7, spread: 0.6, tropism: 0.35, trunkShare: 0.6, depth: 3, tiles: needle },
  // Rain tree: a short trunk forking low into many near-level limbs, a wide flat-topped dome.
  'e36-umbrella-thorn': { limbs: 5, spread: 1.0, tropism: 0.0, trunkShare: 0.3, trunkRadius: 0.35, depth: 3, tiles: small },
  'e35-japanese-zelkova': { limbs: 7, spread: 0.45, tropism: 0.35, trunkShare: 0.3, trunkRadius: 0.45, tiles: small },
  'e34-river-red-gum': { limbs: 5, spread: 0.8, tropism: 0.05, trunkShare: 0.4, trunkRadius: 0.5, depth: 3, tiles: small },
  'e32-rain-tree': { limbs: 8, spread: 1.0, tropism: -0.08, trunkShare: 0.25, trunkRadius: 0.55, tiles: broad },
  'e33-douglas-fir': { limbs: 14, spread: 0.3, tropism: -0.12, trunkShare: 0.2, excurrent: true, depth: 3, tiles: needle },
  'e37-norway-spruce': { limbs: 16, spread: 0.28, tropism: -0.18, trunkShare: 0.06, excurrent: true, depth: 3, tiles: needle },
  'e38-bald-cypress': { limbs: 7, spread: 0.8, tropism: 0.0, trunkShare: 0.55, depth: 3, tiles: needle },
  'e29-olive': { limbs: 4, spread: 0.7, tropism: 0.1, trunkShare: 0.3, trunkRadius: 0.3, depth: 3, tiles: small },
};

/** How deep a broadleaf's crown falls in between its limbs (`lobeCards`); a species missing here is smooth. */
export const LOBES = {
  'e01-london-plane': 0.42,
  'e04-english-oak': 0.45,
  'e05-red-maple': 0.32,
  'e16-european-beech': 0.34,
  'e17-horse-chestnut': 0.3,
  'e18-lime-linden': 0.32,
  'e20-field-maple': 0.32,
  'e24-american-sycamore': 0.42,
  'e27-live-oak': 0.4,
  'e29-olive': 0.4,
  'e35-japanese-zelkova': 0.35,
};

/**
 * Each species' share of leaves on its lower crown, down to its foot: without
 * it 70-90 % of a broadleaf's leaf area sat in the top two fifths, a tuft on
 * bare limbs. A species missing here carries its leaves on top by nature
 * (stone pine, thorn, rain tree, Scots pine, red gum, a pollard), is a column,
 * or is a clump whose stems already dress it lower down (birch, alder).
 */
export const FULL_CROWNS = {
  'e01-london-plane': 0.4,
  'e02-weeping-willow': 0.3,
  'e04-english-oak': 0.42,
  'e05-red-maple': 0.45,
  'e07-eastern-white-pine': 0.35,
  'e16-european-beech': 0.48,
  'e17-horse-chestnut': 0.48,
  'e18-lime-linden': 0.48,
  'e20-field-maple': 0.45,
  'e24-american-sycamore': 0.4,
  'e27-live-oak': 0.4,
  'e29-olive': 0.35,
  'e33-douglas-fir': 0.5,
  'e35-japanese-zelkova': 0.3,
  'e37-norway-spruce': 0.5,
};

const BARK_DIR = path.join(ROOT, 'public', 'assets', 'flora', 'bark');
/** The kit's bark family per species (as `src/lib/scenery/barkMaterials.ts`). */
const barkFamily = (id) =>
  /^e(06|19)-/.test(id) ? 'birch' : /^e(07|08|10|28|33|37|38)-/.test(id) ? 'coniferous' : 'deciduous';

/** Card budget and bark detail per rung. */
export const RUNGS = {
  '': { cards: 1100, minRadius: 0.03, shapedWood: true },
  '.lod1': { cards: 340, minRadius: 0.09 },
  '.lod0_hq': { cards: 2600, minRadius: 0.015, shapedWood: true },
};

/**
 * `far-cards` — the far rung (400 m to the far distance) from the same
 * skeleton: a few big cluster cards on the main limbs, so a tree keeps its
 * ragged crown past the handover instead of turning into the CAD `.far`
 * lollipop. Written beside it as `<id>.far-cards.glb`; the CAD rung stays.
 */
export const FAR_CARDS_RUNG = { cards: 56, minRadius: 0.2, maxCardOfRadius: 0.8, trunkMinRadius: 0.45, maxSides: 4 };
/** A crown over three times as tall as it is wide: its far rung stays the CAD column. */
export const isColumnar = (cad) => cad.height > 3 * (2 * cad.crownRadius);

/** r² · h of a 14 m-wide, 18 m-tall broadleaf: the crown a rung's full budget is for. */
const REFERENCE_CROWN = 7 ** 2 * 18;

const seedOf = (id) => {
  let h = 2166136261;
  for (const ch of id.replace(/-autumn$/, '')) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  return h >>> 0;
};

const readJson = (glb) => {
  const len = glb.readUInt32LE(12);
  return JSON.parse(glb.subarray(20, 20 + len).toString('utf8'));
};

const align4 = (n) => (n + 3) & ~3;

/** Replace a GLB's JSON chunk. */
const withJson = (glb, json) => {
  const oldLen = glb.readUInt32LE(12);
  const bin = glb.subarray(20 + oldLen);
  const text = Buffer.from(JSON.stringify(json), 'utf8');
  const padded = Buffer.concat([text, Buffer.alloc(align4(text.length) - text.length, 0x20)]);
  const header = Buffer.alloc(20);
  header.writeUInt32LE(0x46546c67, 0);
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(12 + 8 + padded.length + bin.length, 8);
  header.writeUInt32LE(padded.length, 12);
  header.writeUInt32LE(0x4e4f534a, 16);
  return Buffer.concat([header, padded, bin]);
};

const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({
  'meshopt.decoder': MeshoptDecoder,
  'meshopt.encoder': MeshoptEncoder,
});

/** The CAD tree's size (metres) and its material colours. */
const readCadTree = async (id) => {
  const file = path.join(TIER_E, `${id}.glb`);
  const doc = await io.read(file);
  const b = getBounds(doc.getRoot().listScenes()[0]);
  const json = readJson(fs.readFileSync(file));
  const leaves = json.materials.filter((m) => m.name?.startsWith('leaf:'));
  const bark = json.materials.find((m) => /^(bark|trunk):/.test(m.name ?? ''));
  return {
    height: b.max[1] / 1000,
    crownRadius: Math.max(b.max[0] - b.min[0], b.max[2] - b.min[2]) / 2000,
    leaves: leaves.map((m) => ({ name: m.name, colour: m.pbrMetallicRoughness.baseColorFactor })),
    bark: bark ? { name: bark.name, colour: bark.pbrMetallicRoughness.baseColorFactor } : null,
  };
};

const mm = (a) => a.map((v) => v * 1000);

/** One rung's GLB bytes. */
export const buildRung = async (id, cad, habit, rung) => {
  // Cards scale with the crown: a 17 m oak gets the rung's budget, a 4 m
  // pollard a share of it (never below 30 %).
  const crownVolume = cad.crownRadius ** 2 * cad.height;
  const budget = Math.round(rung.cards * Math.min(1, Math.max(0.3, crownVolume / REFERENCE_CROWN)));
  const shape = { ...habit, height: cad.height, crownRadius: cad.crownRadius * 0.92, cards: budget, ...(rung.maxCardOfRadius ? { maxCardOfRadius: rung.maxCardOfRadius } : {}) };
  const tree = growTree(shape, seedOf(id), budget);
  const doc = new Document();
  const buffer = doc.createBuffer();
  const mesh = doc.createMesh(id);
  const accessor = (type, array) => doc.createAccessor().setType(type).setArray(array).setBuffer(buffer);
  const addPrimitive = (geom, material) => {
    const prim = doc
      .createPrimitive()
      .setAttribute('POSITION', accessor('VEC3', new Float32Array(mm(Array.from(geom.positions)))))
      .setAttribute('NORMAL', accessor('VEC3', geom.normals))
      .setIndices(accessor('SCALAR', geom.indices))
      .setMaterial(material);
    if (geom.uvs) prim.setAttribute('TEXCOORD_0', accessor('VEC2', geom.uvs));
    // The crown's depth (\`crownAo\`), read by the engine like the kit's baked AO.
    if (geom.ao) prim.setAttribute('_AO', accessor('SCALAR', geom.ao).setNormalized(true));
    mesh.addPrimitive(prim);
  };
  if (cad.bark) {
    const bark = barkMesh(rung.shapedWood ? { ...tree, segments: shapeWood(tree.segments) } : tree, { minRadius: rung.minRadius, trunkMinRadius: rung.trunkMinRadius ?? 0, maxSides: rung.maxSides ?? Infinity, tile: BARK_TILES[barkFamily(id)], envelope: tree.envelope });
    const mat = doc.createMaterial(cad.bark.name).setBaseColorFactor(cad.bark.colour).setMetallicFactor(0).setRoughnessFactor(0.9);
    mat.setExtras({ leaf: false, atlas: true });
    addPrimitive(bark, mat);
  }
  // Each card takes one of the species' leaf colours, like the CAD crown's lobes.
  const groups = cad.leaves.map(() => []);
  tree.cards.forEach((card, i) => groups[(i * 2654435761) % groups.length >>> 0].push(card));
  cad.leaves.forEach((leaf, k) => {
    if (groups[k].length === 0) return;
    const mat = doc
      .createMaterial(leaf.name)
      .setBaseColorFactor(leaf.colour)
      .setMetallicFactor(0)
      .setRoughnessFactor(0.8)
      .setAlphaMode('MASK')
      .setAlphaCutoff(0.5);
    mat.setExtras({ leaf: true, card: true });
    addPrimitive(cardMesh(groups[k], tree.envelope), mat);
  });
  doc.createScene().addChild(doc.createNode(id).setMesh(mesh));
  await doc.transform(weld(), quantize({ pattern: /^(POSITION|NORMAL)$/ }), meshopt({ encoder: MeshoptEncoder }));
  const glb = Buffer.from(await io.writeBinary(doc));
  // The atlas lives once beside the kit, not inside every GLB.
  const json = readJson(glb);
  json.images = [{ uri: ATLAS_URI, mimeType: 'image/png' }];
  json.samplers = [{ magFilter: 9729, minFilter: 9987, wrapS: 33071, wrapT: 33071 }];
  json.textures = [{ sampler: 0, source: 0 }];
  for (const m of json.materials) {
    if (m.extras?.card || m.extras?.atlas) m.pbrMetallicRoughness.baseColorTexture = { index: 0 };
    if (m.extras?.atlas) delete m.extras.atlas;
  }
  const triangles = (tree.cards.length * 4) + 0;
  return { bytes: withJson(glb, json), cards: tree.cards.length, triangles };
};

/**
 * Reed beds as cards (the CAD clump is sixteen square straw sticks): blades
 * in a kit green, plumes in the kit's reed-head colour, per rung the CAD
 * clump has. Both are leaf cards, so they sway, cut out and take the season
 * (reeds are evergreen: they stay through winter).
 */
export const REEDS = {
  'e11-reed-bed-clump': { blade: '#5E7A46', plume: '#C8BC9A', shape: { radius: 0.55 }, rungs: { '': 8, '.lod0_hq': 14 } },
  // The bank's reed margin: an 8.4 m strip over its CAD sedge mat (kept),
  // green blades with plumes, 0.9 to 1.9 m tall.
  'f03-bank-reed-margin': {
    // No tan blades: the engine's crown colouring reads tan leaves as autumn red.
    blade: '#5E7A46',
    plume: '#C8BC9A',
    keepBelowMm: 160,
    shape: { extent: { x: [-4.0, 4.0], z: [-1.8, 2.2] }, minShare: 0.48 },
    rungs: { '': 28, '.lod0_hq': 48 },
  },
  // `regional-reeds`: the fringe by climate, each over the same CAD mat.
  // Giant cane: tall, narrow, buff plumes.
  'f03-bank-reed-margin-cane': {
    blade: '#5E7A46',
    plume: '#C8BC9A',
    keepBelowMm: 160,
    shape: { extent: { x: [-4.0, 4.0], z: [-1.8, 1.4] }, minShare: 0.55, widthShare: 0.18 },
    rungs: { '': 30, '.lod0_hq': 50 },
  },
  // Cattails: broad blades, the dark brown heads in the plume's place.
  'f03-bank-reed-margin-cattail': {
    blade: '#5E7A46',
    plume: '#6E5A42',
    keepBelowMm: 160,
    shape: { extent: { x: [-4.0, 4.0], z: [-2.0, 1.8] }, minShare: 0.5, widthShare: 0.26 },
    rungs: { '': 28, '.lod0_hq': 48 },
  },
  // Papyrus: bare stems under starburst umbels, its own texture (`papyrus.mjs`).
  'f03-bank-reed-margin-papyrus': {
    blade: '#5E7A46',
    texture: PAPYRUS_URI,
    keepBelowMm: 160,
    shape: { extent: { x: [-4.0, 4.0], z: [-1.8, 1.5] }, minShare: 0.6, plumes: false, fullTexture: true, widthShare: 0.75 },
    rungs: { '': 18, '.lod0_hq': 30 },
  },
  // Tussock sedge: low, dense, blades only, the grass margin's tuft texture.
  'f03-bank-reed-margin-tussock': {
    blade: '#8A9A5E',
    texture: GRASS_TUFT_URI,
    keepBelowMm: 160,
    shape: { extent: { x: [-3.8, 3.8], z: [-1.9, 1.5] }, minShare: 0.55, plumes: false, fullTexture: true, widthShare: 0.9 },
    rungs: { '': 26, '.lod0_hq': 40 },
  },
  // A reed stand: the e11 treatment for twelve 22 mm straw stems.
  'f20-reed-stand': { blade: '#5E7A46', plume: '#C8BC9A', shape: { radius: 0.45 }, rungs: { '': 8, '.lod0_hq': 14 } },
  // `bank-grass` — the grass margin: a 4.2 m strip of blades, no plumes,
  // taller toward the water, laid along the bank like the reed margin.
  'f48-grass-margin': {
    blade: '#5E8A46',
    // Its own tuft texture, near solid at the base (`grassTuft.mjs`): the
    // reed tile's thin blades averaged away at bank distance.
    texture: GRASS_TUFT_URI,
    shape: { extent: { x: [-2.0, 2.0], z: [-0.5, 0.45] }, minShare: 0.4, plumes: false, fullTexture: true, widthShare: 0.7 },
    rungs: { '': 20, '.lod0_hq': 30 },
  },
  // `margin-variants` — the same strip in other lies (tussocks; low with tall stalks).
  'f48-grass-margin-b': {
    blade: '#5E8A46',
    texture: GRASS_TUFT_URI,
    shape: { extent: { x: [-2.0, 2.0], z: [-0.5, 0.45] }, minShare: 0.4, plumes: false, fullTexture: true, widthShare: 0.7 },
    rungs: { '': 20, '.lod0_hq': 30 },
  },
  'f48-grass-margin-c': {
    blade: '#5E8A46',
    texture: GRASS_TUFT_URI,
    shape: { extent: { x: [-2.0, 2.0], z: [-0.5, 0.45] }, minShare: 0.4, plumes: false, fullTexture: true, widthShare: 0.7 },
    rungs: { '': 20, '.lod0_hq': 30 },
  },
  // A grass tuft: blades only, in the kit's grass green.
  'f18-grass-tuft-clump': {
    blade: '#5E8A46',
    shape: { radius: 0.22, minShare: 0.6, plumes: false },
    rungs: { '': 5, '.lod0_hq': 8 },
  },
};
/**
 * `mixed-reeds` — the same strips and clumps from whole-plant cards
 * (`standCards.mjs`). A card holds a stand, not a few blades, so fewer do;
 * their colours are in the texture, so one material does.
 */
const STAND = { plumes: false, fullTexture: true, widthShare: 0.7, margin: 0.06, even: true, mound: 0.45 };
const MEADOW = { plumes: false, fullTexture: true, widthShare: 0.95, margin: 0.06, even: true };
const GRASS_STRIP = { x: [-2.0, 2.0], z: [-0.5, 0.45] };
export const MIXED_REEDS = {
  'e11-reed-bed-clump': { blade: '#7E9058', texture: REED_STAND_URI, heightShare: 0.72, shape: { ...STAND, radius: 0.95, minShare: 0.5, widthShare: 0.95 }, rungs: { '': 7, '.lod0_hq': 11 } },
  'f03-bank-reed-margin': {
    blade: '#7E9058', texture: REED_STAND_URI, keepBelowMm: 160,
    shape: { ...STAND, extent: { x: [-4.0, 4.0], z: [-1.8, 2.2] }, minShare: 0.38, widthShare: 0.95 }, rungs: { '': 30, '.lod0_hq': 44 },
  },
  'f20-reed-stand': { blade: '#7E9058', texture: REED_STAND_URI, heightShare: 0.74, shape: { ...STAND, radius: 0.85, minShare: 0.5, widthShare: 0.95 }, rungs: { '': 7, '.lod0_hq': 11 } },
  'f48-grass-margin': { blade: '#869455', texture: MEADOW_GRASS_URI, shape: { ...MEADOW, extent: GRASS_STRIP, minShare: 0.4 }, rungs: { '': 22, '.lod0_hq': 32 } },
  'f48-grass-margin-b': { blade: '#869455', texture: MEADOW_GRASS_URI, shape: { ...MEADOW, extent: GRASS_STRIP, minShare: 0.3 }, rungs: { '': 20, '.lod0_hq': 30 } },
  'f48-grass-margin-c': { blade: '#869455', texture: MEADOW_GRASS_URI, shape: { ...MEADOW, extent: GRASS_STRIP, minShare: 0.5 }, rungs: { '': 18, '.lod0_hq': 28 } },
  'f18-grass-tuft-clump': { blade: '#869455', texture: MEADOW_GRASS_URI, shape: { ...MEADOW, radius: 0.18, minShare: 0.6 }, rungs: { '': 4, '.lod0_hq': 6 } },
};
const MIXED_OUT = path.join(ROOT, 'public', 'assets', 'flora', 'mixed-reeds');

const TIER_OF = (id) => path.join(ROOT, 'public', 'assets', 'scenery', `tier-${id[0]}`);

/** A CAD model's height (m), and the primitives lying wholly below `belowMm` (the f03 mat), as plain geometry. */
const readCadGround = async (id, belowMm) => {
  const doc = await io.read(path.join(TIER_OF(id), `${id}.glb`));
  const b = getBounds(doc.getRoot().listScenes()[0]);
  const ground = [];
  if (belowMm !== undefined) {
    for (const node of doc.getRoot().listNodes()) {
      const mesh = node.getMesh();
      if (!mesh) continue;
      const m = node.getWorldMatrix();
      for (const prim of mesh.listPrimitives()) {
        const pos = prim.getAttribute('POSITION');
        const count = pos.getCount();
        const positions = new Float32Array(count * 3);
        let top = -Infinity;
        let bottom = Infinity;
        for (let i = 0; i < count; i += 1) {
          const [x, y, z] = pos.getElement(i, []);
          positions.set([m[0] * x + m[4] * y + m[8] * z + m[12], m[1] * x + m[5] * y + m[9] * z + m[13], m[2] * x + m[6] * y + m[10] * z + m[14]], i * 3);
          top = Math.max(top, positions[i * 3 + 1]);
          bottom = Math.min(bottom, positions[i * 3 + 1]);
        }
        // The mat only: not the stems, nor their bottom caps standing on it.
        if (top > belowMm || bottom > 30) continue;
        const nrm = prim.getAttribute('NORMAL');
        const normals = new Float32Array(count * 3);
        for (let i = 0; i < count; i += 1) normals.set(nrm ? nrm.getElement(i, []) : [0, 1, 0], i * 3);
        const idx = prim.getIndices();
        ground.push({
          positions,
          normals,
          indices: idx ? Uint32Array.from(idx.getArray()) : Uint32Array.from({ length: count }, (_, i) => i),
          colour: prim.getMaterial()?.getBaseColorFactor() ?? [0.5, 0.5, 0.5, 1],
        });
      }
    }
  }
  return { height: b.max[1] / 1000, ground };
};

const srgbToLinear = (hex) =>
  [0, 2, 4].map((i) => {
    const c = parseInt(hex.slice(1 + i, 3 + i), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });

const buildReedRung = async (id, cad, reed, count) => {
  const { blades, plumes } = reedClump({ ...reed.shape, height: cad.height * (reed.heightShare ?? 1), count }, seedOf(id) + count);
  const doc = new Document();
  const buffer = doc.createBuffer();
  const mesh = doc.createMesh(id);
  const accessor = (type, array) => doc.createAccessor().setType(type).setArray(array).setBuffer(buffer);
  // The CAD ground kept under the cards (flat colour, no texture).
  cad.ground.forEach((g, k) => {
    const mat = doc.createMaterial(`ground-${k}`).setBaseColorFactor(g.colour).setMetallicFactor(0).setRoughnessFactor(0.9);
    mesh.addPrimitive(
      doc
        .createPrimitive()
        .setAttribute('POSITION', accessor('VEC3', g.positions))
        .setAttribute('NORMAL', accessor('VEC3', g.normals))
        .setIndices(accessor('SCALAR', g.indices))
        .setMaterial(mat),
    );
  });
  const layers = [
    ['leaf:reed', blades.filter((q) => !q.tan), reed.blade],
    ...(reed.tan ? [['leaf:reed-tan', blades.filter((q) => q.tan), reed.tan]] : []),
    ['leaf:reed-plume', plumes, reed.plume],
  ].filter(([, quads]) => quads.length > 0);
  for (const [name, quads, hex] of layers) {
    const geom = quadMesh(quads, reed.texture ? { u0: 0, tw: 1 } : undefined);
    const mat = doc
      .createMaterial(name)
      .setBaseColorFactor([...srgbToLinear(hex), 1])
      .setMetallicFactor(0)
      .setRoughnessFactor(0.8)
      .setAlphaMode('MASK')
      .setAlphaCutoff(0.5);
    mat.setExtras({ leaf: true, card: true });
    mesh.addPrimitive(
      doc
        .createPrimitive()
        .setAttribute('POSITION', accessor('VEC3', new Float32Array(mm(Array.from(geom.positions)))))
        .setAttribute('NORMAL', accessor('VEC3', geom.normals))
        .setAttribute('TEXCOORD_0', accessor('VEC2', geom.uvs))
        .setIndices(accessor('SCALAR', geom.indices))
        .setMaterial(mat),
    );
    // Dark at the foot, light at the tips (`mound`), as the trees' `crownAo`.
    if (geom.ao) mesh.listPrimitives().at(-1).setAttribute('_AO', accessor('SCALAR', geom.ao).setNormalized(true));
  }
  doc.createScene().addChild(doc.createNode(id).setMesh(mesh));
  await doc.transform(weld(), quantize({ pattern: /^(POSITION|NORMAL)$/ }), meshopt({ encoder: MeshoptEncoder }));
  const glb = Buffer.from(await io.writeBinary(doc));
  const json = readJson(glb);
  json.images = [{ uri: reed.texture ?? ATLAS_URI, mimeType: 'image/png' }];
  json.samplers = [{ magFilter: 9729, minFilter: 9987, wrapS: 33071, wrapT: 33071 }];
  json.textures = [{ sampler: 0, source: 0 }];
  for (const m of json.materials) if (m.extras?.card) m.pbrMetallicRoughness.baseColorTexture = { index: 0 };
  return { bytes: withJson(glb, json), cards: blades.length + plumes.length };
};

/** `mixed-reeds` — the two plant textures, the {@link MIXED_REEDS} models and their id list. */
const buildMixedReeds = async (prefixes) => {
  fs.mkdirSync(MIXED_OUT, { recursive: true });
  for (const [uri, image] of [[REED_STAND_URI, paintReedStand()], [MEADOW_GRASS_URI, paintMeadowGrass()]]) {
    await sharp(Buffer.from(image.data), { raw: { width: image.width, height: image.height, channels: 4 } })
      .png({ compressionLevel: 9, palette: false })
      .toFile(path.join(MIXED_OUT, uri));
  }
  for (const [id, reed] of Object.entries(MIXED_REEDS)) {
    if (prefixes.length > 0 && !prefixes.some((p) => id.startsWith(p))) continue;
    const cad = await readCadGround(id, reed.keepBelowMm);
    for (const [suffix, count] of Object.entries(reed.rungs)) {
      if (suffix && !fs.existsSync(path.join(TIER_OF(id), `${id}${suffix}.glb`))) continue;
      const out = await buildReedRung(id, cad, reed, count);
      fs.writeFileSync(path.join(MIXED_OUT, `${id}${suffix}.glb`), out.bytes);
    }
  }
  fs.writeFileSync(
    path.join(ROOT, 'src', 'lib', 'scenery', 'mixedReedIds.ts'),
    `// Generated by scripts/build-tree-cards.mjs — do not edit.
/** \`mixed-reeds\` — the reeds and grasses on whole-plant cards under \`public/assets/flora/mixed-reeds/\`. */
export const MIXED_REED_IDS: ReadonlySet<string> = new Set<string>([
${Object.keys(MIXED_REEDS).map((id) => `  '${id}',`).sort().join('\n')}
]);
`,
  );
  console.log(`${Object.keys(MIXED_REEDS).length} mixed reeds → ${path.relative(ROOT, MIXED_OUT)}`);
};

const main = async () => {
  await MeshoptEncoder.ready;
  await MeshoptDecoder.ready;
  const prefixes = process.argv.slice(2);
  fs.mkdirSync(OUT, { recursive: true });
  fs.mkdirSync(path.dirname(ATLAS), { recursive: true });

  const bark = {};
  for (const [family, tile] of Object.entries(BARK_TILES)) {
    bark[tile] = await sharp(path.join(BARK_DIR, `${family}.png`)).resize(256, 256).ensureAlpha().raw().toBuffer();
  }
  const atlas = paintLeafAtlas(256, 7, bark);
  await sharp(Buffer.from(atlas.data), { raw: { width: atlas.width, height: atlas.height, channels: 4 } })
    .png({ compressionLevel: 9, palette: false })
    .toFile(ATLAS);
  const tuft = paintGrassTuft(256);
  await sharp(Buffer.from(tuft.data), { raw: { width: tuft.width, height: tuft.height, channels: 4 } })
    .png({ compressionLevel: 9, palette: false })
    .toFile(path.join(OUT, GRASS_TUFT_URI));
  const papyrus = paintPapyrus(256);
  await sharp(Buffer.from(papyrus.data), { raw: { width: papyrus.width, height: papyrus.height, channels: 4 } })
    .png({ compressionLevel: 9, palette: false })
    .toFile(path.join(OUT, PAPYRUS_URI));
  const coverage = [0, 1, 2, 3, 4, 5, 6, 7, 11].map((t) => tileCoverage(atlas, t).toFixed(2)).join(' ');
  console.log(`atlas  ${path.relative(ROOT, ATLAS)}  coverage per tile ${coverage}`);

  // `leaf-photo` — the same atlas with photographed leaves (ambientCG, CC0;
  // `assets-src/flora/leaf-photos/README.md`), read in place of this one
  // when the flag is on (`withLeafPhotoAtlas`).
  const sprites = async (prefixes) => {
    const files = fs.readdirSync(LEAF_PHOTOS).filter((f) => f.endsWith('.png') && prefixes.some((p) => f.startsWith(p))).sort();
    return Promise.all(files.map(async (f) => {
      const { data, info } = await sharp(path.join(LEAF_PHOTOS, f)).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
      return { width: info.width, height: info.height, data: new Uint8Array(data) };
    }));
  };
  if (fs.existsSync(LEAF_PHOTOS)) {
    const photo = paintLeafAtlas(256, 7, bark, { broadleaf: await sprites(PHOTO_SETS.broadleaf), small: await sprites(PHOTO_SETS.small) });
    await sharp(Buffer.from(photo.data), { raw: { width: photo.width, height: photo.height, channels: 4 } })
      .png({ compressionLevel: 9, palette: false })
      .toFile(PHOTO_ATLAS);
    const photoCoverage = [0, 1, 2, 3, 6, 7].map((t) => tileCoverage(photo, t).toFixed(2)).join(' ');
    console.log(`atlas  ${path.relative(ROOT, PHOTO_ATLAS)}  coverage per leaf tile ${photoCoverage}`);
  }

  await buildMixedReeds(prefixes);
  const built = [];
  for (const [base, plain] of Object.entries(SPECIES)) {
    const habit = { ...plain, skirt: FULL_CROWNS[base] ?? 0, lobes: LOBES[base] ?? 0 };
    for (const id of [base, `${base}-autumn`]) {
      if (!fs.existsSync(path.join(TIER_E, `${id}.glb`))) continue;
      if (prefixes.length > 0 && !prefixes.some((p) => id.startsWith(p))) {
        if (fs.existsSync(path.join(OUT, `${id}.glb`))) built.push(id);
        continue;
      }
      const cad = await readCadTree(id);
      const summary = [];
      for (const [suffix, rung] of Object.entries(RUNGS)) {
        if (suffix && !fs.existsSync(path.join(TIER_E, `${id}${suffix}.glb`))) continue;
        const out = await buildRung(id, cad, habit, rung);
        fs.writeFileSync(path.join(OUT, `${id}${suffix}.glb`), out.bytes);
        summary.push(`${suffix || 'lod0'} ${out.cards} cards ${(out.bytes.length / 1024).toFixed(0)} KB`);
      }
      const far = path.join(TIER_E, `${id}.far.glb`);
      if (fs.existsSync(far)) {
        fs.copyFileSync(far, path.join(OUT, `${id}.far.glb`));
        // A column (a Lombardy poplar) keeps the CAD rung: at the far rung's
        // budget its cards left a short, dotted column (reports/gfx/fc3).
        if (isColumnar(cad)) {
          fs.copyFileSync(far, path.join(OUT, `${id}.far-cards.glb`));
          summary.push('far-cards = CAD far');
        } else {
          const farCards = await buildRung(id, cad, habit, FAR_CARDS_RUNG);
          fs.writeFileSync(path.join(OUT, `${id}.far-cards.glb`), farCards.bytes);
          summary.push(`far-cards ${farCards.cards} cards ${(farCards.bytes.length / 1024).toFixed(0)} KB`);
        }
      }
      console.log(`${id.padEnd(36)} ${cad.height.toFixed(1)} m × ⌀${(cad.crownRadius * 2).toFixed(1)} m  ${summary.join(' · ')}`);
      built.push(id);
    }
  }
  for (const [id, reed] of Object.entries(REEDS)) {
    if (prefixes.length > 0 && !prefixes.some((p) => id.startsWith(p))) {
      if (fs.existsSync(path.join(OUT, `${id}.glb`))) built.push(id);
      continue;
    }
    const cad = await readCadGround(id, reed.keepBelowMm);
    const summary = [];
    for (const [suffix, count] of Object.entries(reed.rungs)) {
      if (suffix && !fs.existsSync(path.join(TIER_OF(id), `${id}${suffix}.glb`))) continue;
      const out = await buildReedRung(id, cad, reed, count);
      fs.writeFileSync(path.join(OUT, `${id}${suffix}.glb`), out.bytes);
      summary.push(`${suffix || 'lod0'} ${out.cards} cards ${(out.bytes.length / 1024).toFixed(0)} KB`);
    }
    console.log(`${id.padEnd(36)} ${cad.height.toFixed(1)} m  ${summary.join(' · ')}`);
    built.push(id);
  }
  built.sort();
  fs.writeFileSync(
    IDS_TS,
    `// Generated by scripts/build-tree-cards.mjs — do not edit.
/**
 * \`foliage-cards\` — the kit trees and reeds with a leaf-card build under
 * \`public/assets/flora/tree-cards/\` (every rung the CAD tree has).
 */
export const TREE_CARD_IDS: ReadonlySet<string> = new Set<string>([
${built.map((id) => `  '${id}',`).join('\n')}
]);
`,
  );
  console.log(`${built.length} trees → ${path.relative(ROOT, OUT)}`);
};

if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
